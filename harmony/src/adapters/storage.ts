import { randomUUID } from "node:crypto";
import { appendFileSync, chmodSync, existsSync, lstatSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Apps } from "../core/apps.ts";
import type { AuditRecord, AuditSink } from "../core/audit.ts";
import type { ApiKey, KeyRepository } from "../core/keys.ts";
import { objectMap } from "../core/value.ts";
import type { Privacy } from "./privacy.ts";

export function secureDirectory(path: string): void {
  mkdirSync(path, { recursive: true, mode: 0o700 });
  const stat = lstatSync(path);
  if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error("State directory is unsafe.");
  if (process.getuid === undefined || stat.uid === process.getuid()) chmodSync(path, 0o700);
}

export function atomicWritePrivate(path: string, content: string): void {
  const temp = `${path}.${randomUUID()}.tmp`;
  writeFileSync(temp, content, { flag: "wx", mode: 0o600 });
  renameSync(temp, path);
}

function readPrivateText(path: string, label: string): string | null {
  try {
    const stat = lstatSync(path);
    if (!stat.isFile() || stat.isSymbolicLink()) throw new Error(`${label} is unsafe.`);
    chmodSync(path, 0o600);
    return readFileSync(path, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
}

export class FileKeys implements KeyRepository {
  private path: string;
  constructor(directory: string) {
    secureDirectory(directory);
    this.path = join(directory, "keys.json");
  }
  read(): ApiKey[] {
    let raw: unknown;
    try {
      const text = readPrivateText(this.path, "Key store");
      if (text === null) return [];
      raw = JSON.parse(text) as unknown;
    } catch (error) {
      if (error instanceof Error && error.message === "Key store is unsafe.") throw error;
      throw new Error("Cannot read key store. Restore it before serving.");
    }
    if (!Array.isArray(raw)) throw new Error("Invalid key store.");
    return raw.map((value) => {
      const m = objectMap(value);
      const [id, name, hash, scope, createdAt, expiresAt, revoked] = [
        m.get("id"), m.get("name"), m.get("hash"), m.get("scope"),
        m.get("createdAt"), m.get("expiresAt"), m.get("revoked"),
      ];
      if (
        typeof id !== "string" || typeof name !== "string" || typeof hash !== "string" ||
        !/^[a-f0-9]{64}$/.test(hash) || (scope !== "read" && scope !== "navigate" && scope !== "trusted") ||
        typeof createdAt !== "number" || (expiresAt !== null && typeof expiresAt !== "number") ||
        typeof revoked !== "boolean"
      ) throw new Error("Invalid key record.");
      return { id, name, hash, scope, createdAt, expiresAt, revoked };
    });
  }
  write(keys: ApiKey[]): void {
    atomicWritePrivate(this.path, `${JSON.stringify(keys, null, 2)}\n`);
  }
}

export class FileAudit implements AuditSink {
  private path: string;
  private privacy: Privacy;
  constructor(directory: string, privacy: Privacy) {
    secureDirectory(directory);
    this.path = join(directory, "audit.jsonl");
    this.privacy = privacy;
    if (!existsSync(this.path)) writeFileSync(this.path, "", { mode: 0o600 });
    else readPrivateText(this.path, "Audit log");
  }
  append(record: AuditRecord): void {
    appendFileSync(this.path, `${this.privacy.mask(JSON.stringify(record))}\n`, { mode: 0o600 });
  }
  tail(count: number): string {
    const text = (readPrivateText(this.path, "Audit log") ?? "").trimEnd();
    return text ? this.privacy.mask(text.split("\n").slice(-count).join("\n")) : "";
  }
}

export class FileApps {
  private path: string;
  constructor(directory: string) {
    secureDirectory(directory);
    this.path = join(directory, "apps.json");
    if (!existsSync(this.path)) atomicWritePrivate(this.path, `${JSON.stringify({ apps: new Apps().list() }, null, 2)}\n`);
  }
  read(): Apps {
    try {
      const text = readPrivateText(this.path, "App settings");
      if (text === null) throw new Error("missing");
      const raw = objectMap(JSON.parse(text) as unknown);
      if (raw.size !== 1 || !raw.has("apps")) throw new Error("invalid");
      return new Apps(raw.get("apps"));
    } catch {
      throw new Error("Cannot load apps.json: malformed, missing or unsafe app settings.");
    }
  }
  write(apps: Apps): void {
    this.read();
    atomicWritePrivate(this.path, `${JSON.stringify({ apps: apps.list() }, null, 2)}\n`);
  }
}
