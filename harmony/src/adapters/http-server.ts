import type { IncomingMessage, Server, ServerResponse } from "node:http";
import { createServer } from "node:http";
import { BlockList, isIP } from "node:net";
import type { ApiKey, Keys } from "../core/keys.ts";
import type { Mcp } from "../core/mcp.ts";
import type { RequestLifetime } from "../core/request.ts";
import type { Privacy } from "./privacy.ts";
import { hdcRequest } from "./request.ts";

export interface HttpOptions {
  allowAnyNetwork: boolean;
  clock?: () => number;
}

const LOCKOUT_MS = 300_000;
const ALLOWED_NETWORKS = new BlockList();
ALLOWED_NETWORKS.addSubnet("127.0.0.0", 8, "ipv4");
ALLOWED_NETWORKS.addSubnet("100.64.0.0", 10, "ipv4");
ALLOWED_NETWORKS.addAddress("::1", "ipv6");
ALLOWED_NETWORKS.addSubnet("fd7a:115c:a1e0::", 48, "ipv6");
ALLOWED_NETWORKS.addSubnet("::ffff:127.0.0.0", 104, "ipv6");
ALLOWED_NETWORKS.addSubnet("::ffff:100.64.0.0", 106, "ipv6");

function normalizeAddress(raw: string): { ip: string; family: "ipv4" | "ipv6" } | null {
  const clean = (raw.split("%")[0] ?? "").trim().toLowerCase();
  const family = isIP(clean);
  if (family === 4) return { ip: clean, family: "ipv4" };
  if (family !== 6) return null;
  const mapped = /^(?:::(?:0{1,4}:)*|(?:0{1,4}:){1,5}:?(?:0{1,4}:)*)ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(clean);
  return mapped?.[1] && isIP(mapped[1]) === 4 ? { ip: mapped[1], family: "ipv4" } : { ip: clean, family: "ipv6" };
}

export function isAllowedAddress(address: string, allowAny = false): boolean {
  if (allowAny) return true;
  const normalized = normalizeAddress(address);
  return normalized !== null && ALLOWED_NETWORKS.check(normalized.ip, normalized.family);
}

export function httpServer(mcp: Mcp, keys: Keys, privacy: Privacy, options: HttpOptions): Server {
  const clock = options.clock ?? Date.now;
  const failures = new Map<string, { count: number; firstAt: number; until: number }>();

  const reply = (res: ServerResponse, status: number, value: string): void => {
    res.writeHead(status, {
      "Content-Type": "application/json",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    });
    res.end(privacy.mask(value));
  };
  const deny = (res: ServerResponse, status: number, message: string): void =>
    reply(res, status, JSON.stringify({ jsonrpc: "2.0", id: null, error: { code: -32001, message } }));

  const authorize = (req: IncomingMessage, res: ServerResponse): ApiKey | null => {
    const raw = req.socket.remoteAddress ?? "";
    if (!isAllowedAddress(raw, options.allowAnyNetwork) || req.headers.origin !== undefined) {
      deny(res, 403, "Request rejected by access policy.");
      return null;
    }
    const bucket = normalizeAddress(raw)?.ip ?? raw;
    const token = /^Bearer\s+(\S+)$/i.exec(req.headers.authorization ?? "")?.[1] ?? "";
    const key = keys.authenticate(token);
    const now = clock();
    if (!key) {
      const prior = failures.get(bucket);
      if (prior && prior.until > now) {
        deny(res, 429, "Too many failed authentications. Try again in five minutes.");
        return null;
      }
      for (const [k, item] of failures) {
        if (item.until <= now && now - item.firstAt >= LOCKOUT_MS) failures.delete(k);
      }
      const entry = prior && now - prior.firstAt < LOCKOUT_MS ? prior : { count: 0, firstAt: now, until: 0 };
      if (++entry.count >= 10) entry.until = now + LOCKOUT_MS;
      failures.set(bucket, entry);
      deny(res, 401, "Unauthorized");
      return null;
    }
    failures.delete(bucket);
    return key;
  };

  const handle = async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    const lifetime: RequestLifetime = { deadline: Date.now() + 60000, cancelled: false };
    const cancel = (): void => { lifetime.cancelled = true; };
    req.once("aborted", cancel);
    res.once("close", () => { if (!res.writableFinished) cancel(); });
    const key = authorize(req, res);
    if (!key) return;
    const invalid = requestError(req);
    if (invalid) {
      if (invalid[0] === 405) res.setHeader("Allow", "POST");
      deny(res, invalid[0], invalid[1]);
      return;
    }
    const body = await readBody(req);
    if (body === null) {
      deny(res, 413, "Request body exceeds 1 MiB.");
      return;
    }
    const result = await hdcRequest.run(lifetime, () => mcp.handle(body, key, lifetime));
    if (res.destroyed) return;
    if (result === null) {
      res.writeHead(202, { "Cache-Control": "no-store" });
      res.end();
    } else reply(res, 200, result);
  };

  const server = createServer((req, res) => {
    void handle(req, res).catch(() => {
      if (!res.headersSent) deny(res, 500, "Request failed. Check local configuration and state files.");
      else res.end();
    });
  });
  server.requestTimeout = 60000;
  server.headersTimeout = 10000;
  server.keepAliveTimeout = 5000;
  return server;
}

function requestError(req: IncomingMessage): [number, string] | null {
  if (req.url !== "/mcp") return [404, "Not found"];
  if (req.method !== "POST") return [405, "Use POST /mcp."];
  if ((req.headers["content-type"] ?? "").split(";")[0]?.trim().toLowerCase() !== "application/json") {
    return [415, "Content-Type must be application/json."];
  }
  const accept = req.headers.accept;
  if (accept && !accept.split(",").some((v) => ["application/json", "*/*", "application/*"].includes(v.trim().split(";")[0] ?? ""))) {
    return [406, "Accept must include application/json."];
  }
  return null;
}

async function readBody(req: IncomingMessage): Promise<string | null> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const value of req) {
    const chunk = Buffer.isBuffer(value) ? value : Buffer.from(String(value));
    if ((size += chunk.length) > 1024 * 1024) return null;
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString("utf8");
}
