import { realpathSync } from "node:fs";
import { resolve } from "node:path";
import { clientConfig } from "./adapters/client-config.ts";
import {
  type Config,
  isHdcAvailable,
  loadConfig,
  parseTarget,
  readConfiguredTarget,
  saveTarget,
} from "./adapters/config.ts";
import { NodeCrypto } from "./adapters/crypto.ts";
import { HdcDevice } from "./adapters/device.ts";
import { DeviceUnauthorizedError, Hdc, HdcNotFoundError, LinkDownError, NodeRunner } from "./adapters/hdc.ts";
import { httpServer } from "./adapters/http-server.ts";
import { Privacy } from "./adapters/privacy.ts";
import { FileApps, FileAudit, FileKeys } from "./adapters/storage.ts";
import { AppleVision, ocrToolStatus } from "./adapters/vision.ts";
import { Apps } from "./core/apps.ts";
import { Guard } from "./core/guard.ts";
import type { ApiKey } from "./core/keys.ts";
import { Keys } from "./core/keys.ts";
import type { Layout } from "./core/layout.ts";
import { Mcp } from "./core/mcp.ts";

const HELP = `Thumbs Harmony (Node 24, computer-side HarmonyOS hdc MCP)
  node src/cli.ts connect [usb | <serial> | <ip>:<port>]
  node src/cli.ts status
  node src/cli.ts serve
  node src/cli.ts keys create --name N --scope read|navigate|trusted [--expires 1h|1d|30d]
  node src/cli.ts keys list
  node src/cli.ts keys revoke ID
  node src/cli.ts apps list
  node src/cli.ts apps add --name N [--name N] --bundle B
  node src/cli.ts apps remove --bundle B
  node src/cli.ts audit [--tail N]
Environment: THUMBS_H_TARGET (usb), HDC_PATH (auto-detected), THUMBS_H_STATE_DIR, THUMBS_H_ENV,
THUMBS_H_HOST (127.0.0.1), THUMBS_H_PORT (8765), THUMBS_H_ALLOW_ANY_NETWORK (false),
THUMBS_H_LEASE_SECONDS (90). Reload apps.json with SIGHUP. Stop releases the phone.`;

let failurePrivacy = new Privacy([process.env.THUMBS_H_TARGET ?? "", process.env.PHONE_ADDR ?? ""]);

function flags(values: string[], allowed: string[]): Map<string, string> {
  const result = new Map<string, string>();
  for (let i = 0; i < values.length; i += 2) {
    const [flag, value] = [values[i] ?? "", values[i + 1]];
    if (!allowed.includes(flag) || value === undefined || value.startsWith("--") || result.has(flag)) {
      throw new Error("Invalid command options. Use --help.");
    }
    result.set(flag, value);
  }
  return result;
}

export async function main(argv: string[] = process.argv.slice(2)): Promise<void> {
  if (argv.length === 0 || (argv.length === 1 && ["--help", "-h"].includes(argv[0] ?? ""))) {
    process.stdout.write(`${HELP}\n`);
    return;
  }
  const command = argv[0];
  const config = loadConfig(process.env);
  const privacy = new Privacy([config.target, process.env.THUMBS_H_TARGET ?? "", process.env.PHONE_ADDR ?? ""]);
  failurePrivacy = privacy;
  const print = (text: string): void => {
    process.stdout.write(`${privacy.mask(text)}\n`);
  };
  if (command === "apps") return handleApps(argv, new FileApps(config.stateDir), print);
  if (command === "connect") return handleConnect(argv, config, privacy, print);
  if (command === "status" && argv.length === 1) return runStatusDoctor(config, privacy, print);
  const keys = new Keys(new FileKeys(config.stateDir), new NodeCrypto());
  if (command === "keys") return handleKeys(argv, keys, config, print);
  if (command === "audit") {
    const tail = Number(flags(argv.slice(1), ["--tail"]).get("--tail") ?? "20");
    if (!Number.isInteger(tail) || tail < 1 || tail > 10000) throw new Error("tail must be 1–10000.");
    print(new FileAudit(config.stateDir, privacy).tail(tail));
    return;
  }
  if (command === "serve" && argv.length === 1) return handleServe(config, keys, privacy, print);
  throw new Error("Unknown command. Use --help.");
}

async function handleConnect(argv: string[], config: Config, privacy: Privacy, print: (s: string) => void): Promise<void> {
  if (argv.length > 2) throw new Error("Usage: node src/cli.ts connect [usb | <serial> | <ip>:<port>]");
  const spec = argv[1] !== undefined ? parseTarget(argv[1], "target argument") : { target: config.target, mode: config.targetMode };
  privacy.add(spec.target);
  await new Hdc(config.hdcPath, spec.target, new NodeRunner(), privacy).connect();
  saveTarget(config.envFile, spec.target);
  print(`Connected to Huawei phone over ${spec.mode === "wireless" ? "wireless debugging" : "USB"} ([phone]). Saved target to config.`);
  print("Run `node src/cli.ts status` to verify screen, UI tree, and screenshots.");
}

async function runStatusDoctor(config: Config, privacy: Privacy, print: (s: string) => void): Promise<void> {
  let failed = false;
  const ok = (stage: string, detail: string): void => print(`[ok] ${stage}: ${detail}`);
  const warn = (stage: string, detail: string, fix: string): void => {
    print(`[warn] ${stage}: ${detail}\n  Fix: ${fix}`);
  };
  const fail = (stage: string, detail: string, fix: string): void => {
    failed = true;
    print(`[fail] ${stage}: ${detail}\n  Fix: ${fix}`);
  };

  // 1. hdc binary
  const hdcReady = isHdcAvailable(config.hdcPath, process.env);
  if (hdcReady) ok("hdc binary", config.hdcPath);
  else fail("hdc binary", `not found (${config.hdcPath})`, "Install Huawei DevEco Studio or Command Line Tools, add hdc to PATH, or set HDC_PATH.");

  const hdc = new Hdc(config.hdcPath, config.target, new NodeRunner(), privacy, { usbRetryMs: 0 });
  const device = new HdcDevice(hdc, process.platform === "darwin" ? new AppleVision() : undefined);

  // 2. Phone connection & authorization
  let connected = false;
  if (hdcReady) {
    try {
      const [link, info] = [await hdc.checkConnection(), await device.deviceInfo()];
      connected = true;
      ok("Phone connection", `connected (${link.mode}, [phone], ${info.model}, HarmonyOS API ${info.apiVersion})`);
    } catch (error) {
      const msg = error instanceof Error ? error.message : "Could not connect to phone.";
      const fix =
        error instanceof HdcNotFoundError ? "Install Huawei Command Line Tools or set HDC_PATH=/absolute/path/to/hdc."
        : error instanceof DeviceUnauthorizedError ? "Unlock the phone and tap 始终允许 / 始终信任 (Always allow / Always trust) on 是否信任此设备？, then retry."
        : error instanceof LinkDownError && config.targetMode === "wireless" ? "Check Wi-Fi and 无线调试 (Wireless debugging), then run: node src/cli.ts connect <ip>:<port>"
        : error instanceof LinkDownError ? "Plug in a USB data cable, turn on USB调试 (USB debugging) and 仅充电模式下允许ADB调试 (Allow debugging in charging-only mode), then run: node src/cli.ts connect"
        : "Run `hdc list targets` to inspect devices, then run `node src/cli.ts connect`.";
      fail("Phone connection", error instanceof DeviceUnauthorizedError ? `waiting for authorization (${config.targetMode}, [phone])` : msg, fix);
    }
  }

  // 3. Screen awake & unlocked
  if (connected) {
    const s = await device.readiness();
    if (s.awake === true && s.locked === false) ok("Screen state", "awake and unlocked");
    else if (s.awake === false) warn("Screen state", `asleep (locked: ${s.locked ?? "unknown"})`, "Wake and unlock the phone before running agent actions.");
    else if (s.locked === true) warn("Screen state", `locked (awake: ${s.awake ?? "unknown"})`, "Unlock the phone yourself; agents cannot enter PINs or passwords.");
    else warn("Screen state", `awake=${s.awake ?? "unknown"}, locked=${s.locked ?? "unknown"}`, "Confirm the phone screen is awake and unlocked.");
  }

  // 4. UI tree readable
  let layout: Layout | null = null;
  if (connected) {
    try {
      layout = await device.layout();
      const n = layout.nodes.length;
      ok("UI tree", `readable (${n} element${n === 1 ? "" : "s"}, foreground: ${layout.foreground ?? "unknown"}, ${layout.space.width}x${layout.space.height} grid)`);
    } catch (error) {
      fail("UI tree", error instanceof Error ? error.message : "uitest dumpLayout failed.", "Keep the phone unlocked on a normal screen and verify debugging is enabled.");
    }
  }

  // 5. Screenshot capture
  if (connected) {
    try {
      const detail = layout
        ? `${layout.space.width}x${layout.space.height} ${(await device.screenshot(layout.space)).mimeType}`
        : `${(await device.rawScreenshot()).byteLength} bytes raw`;
      ok("Screenshot", `working (${detail})`);
    } catch (error) {
      fail("Screenshot", error instanceof Error ? error.message : "Screenshot capture failed.", "Ensure the screen is unlocked and not on a protected PIN or password page.");
    }
  }

  // 6. OCR readiness
  if (process.platform !== "darwin") {
    warn("OCR (read_screen_text)", `unavailable on ${process.platform} (macOS Apple Vision only)`, "Core tools and screenshots work without OCR; run on macOS for read_screen_text.");
  } else {
    const ocr = ocrToolStatus();
    if (ocr.cached) ok("OCR (read_screen_text)", "ready (Apple Vision helper cached)");
    else if (ocr.available) ok("OCR (read_screen_text)", "ready (/usr/bin/swiftc available; compiles on first use)");
    else warn("OCR (read_screen_text)", "swiftc not found", "Install Xcode Command Line Tools with: xcode-select --install");
  }

  try {
    print(`App allow-list: ${new FileApps(config.stateDir).read().describe()}.`);
  } catch (error) {
    warn("App allow-list", error instanceof Error ? error.message : "Cannot load apps.json.", "Fix apps.json in the state directory before serving.");
  }
  if (failed) process.exitCode = 1;
}

async function handleServe(config: Config, keys: Keys, privacy: Privacy, print: (s: string) => void): Promise<void> {
  const appsFile = new FileApps(config.stateDir);
  const apps = appsFile.read();
  const hdc = new Hdc(config.hdcPath, config.target, new NodeRunner(), privacy, {
    reloadTarget: () => (process.env.THUMBS_H_TARGET || process.env.PHONE_ADDR ? null : readConfiguredTarget(config.envFile)),
  });
  await hdc.sweepCaptures(() => {
    process.stderr.write(`${privacy.mask("Warning: remote capture cleanup failed for [phone]; continuing to serve.")}\n`);
  });
  const device = new HdcDevice(hdc, process.platform === "darwin" ? new AppleVision() : undefined);
  const mcp = new Mcp(device, keys, new FileAudit(config.stateDir, privacy), new Guard(apps.bundles()), {
    apps: apps.list(),
    leaseMs: config.leaseMs,
  });
  const server = httpServer(mcp, keys, privacy, { allowAnyNetwork: config.allowAnyNetwork });
  const stop = (): void => {
    mcp.stop();
    process.removeListener("SIGHUP", reload);
    process.removeListener("SIGINT", stop);
    process.removeListener("SIGTERM", stop);
    server.close();
    server.closeIdleConnections();
  };
  const reload = (): void => {
    try {
      mcp.configureApps(appsFile.read().list());
      print("App list reloaded.");
    } catch (error) {
      process.stderr.write(`${error instanceof Error ? error.message : "Cannot reload apps.json."}\n`);
      process.exitCode = 1;
      stop();
    }
  };
  server.on("error", (err: NodeJS.ErrnoException) => {
    process.stderr.write(`Server could not listen on port ${config.port} (${err.code ?? "error"}). Check THUMBS_H_HOST and THUMBS_H_PORT.\n`);
    process.exitCode = 1;
  });
  server.listen(config.port, config.host, () =>
    print(`Thumbs Harmony listening on ${config.host}:${config.port}, POST /mcp. Mode: ${config.targetMode} ([phone]).`),
  );
  process.on("SIGHUP", reload);
  for (const sig of ["SIGINT", "SIGTERM"] as const) process.once(sig, stop);
}

function handleKeys(argv: string[], keys: Keys, config: Config, print: (s: string) => void): void {
  const op = argv[1];
  if (op === "create") {
    const opts = flags(argv.slice(2), ["--name", "--scope", "--expires"]);
    const created = keys.create(opts.get("--name") ?? "", opts.get("--scope") ?? "", opts.get("--expires") ?? "");
    print(`Created key ${created.key.id} (${created.key.scope}). Token (shown once):\n${created.token}\n\n${clientConfig(config.port, config.host)}`);
  } else if (op === "list" && argv.length === 2) {
    const status = (k: ApiKey): string => (k.revoked ? "revoked" : k.expiresAt !== null && k.expiresAt <= Date.now() ? "expired" : "active");
    print(
      keys.list().map((k) => `${k.id}\t${k.name}\t${k.scope}\t${status(k)}\t${k.expiresAt === null ? "no expiry" : new Date(k.expiresAt).toISOString()}`).join("\n") || "No keys.",
    );
  } else if (op === "revoke" && argv.length === 3) {
    keys.revoke(argv[2] ?? "");
    print("Key revoked immediately.");
  } else throw new Error("Invalid keys command. Use --help.");
}

function handleApps(argv: string[], file: FileApps, print: (s: string) => void): void {
  const apps = file.read();
  if (argv[1] === "list" && argv.length === 2) {
    print(apps.list().map((a) => `${a.names.join(" / ")}\t${a.bundle}`).join("\n") || "No apps.");
    return;
  }
  const names: string[] = [];
  let bundle = "";
  for (let i = 2; i < argv.length; i += 2) {
    const value = argv[i + 1];
    if (!value || value.startsWith("--")) throw new Error("Invalid apps command. Use --help.");
    if (argv[i] === "--name" && argv[1] === "add") names.push(value);
    else if (argv[i] === "--bundle" && !bundle) bundle = value;
    else throw new Error("Invalid apps command. Use --help.");
  }
  if (!bundle || !["add", "remove"].includes(argv[1] ?? "")) throw new Error("Invalid apps command. Use --help.");
  const remaining = apps.list().filter((a) => a.bundle !== bundle);
  if (argv[1] === "add") remaining.push({ names, bundle });
  else if (remaining.length === apps.list().length) throw new Error("Bundle is not in your app list.");
  file.write(new Apps(remaining));
  print("App list saved. Send SIGHUP to the running server or restart it to apply the change.");
}

function isEntrypoint(argv1: string | undefined): boolean {
  if (!argv1) return false;
  try {
    return import.meta.filename === realpathSync(argv1);
  } catch {
    return import.meta.filename === resolve(argv1);
  }
}

if (isEntrypoint(process.argv[1])) {
  void main().catch((error: unknown) => {
    process.stderr.write(`${failurePrivacy.mask(error instanceof Error ? error.message : "Command failed.")}\n`);
    process.exitCode = 1;
  });
}
