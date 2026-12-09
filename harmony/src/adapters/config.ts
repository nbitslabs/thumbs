import { accessSync, constants, readFileSync, statSync } from "node:fs";
import { isIP } from "node:net";
import os from "node:os";
import { delimiter, dirname, isAbsolute, join } from "node:path";
import { atomicWritePrivate, secureDirectory } from "./storage.ts";

export type TargetMode = "usb" | "wireless";
export interface TargetSpec { target: string; mode: TargetMode; }
export interface Config {
  target: string;
  targetMode: TargetMode;
  hdcPath: string;
  stateDir: string;
  envFile: string;
  host: string;
  port: number;
  allowAnyNetwork: boolean;
  leaseMs: number;
}

export const USB_TARGET_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;
const BARE_SERIAL_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;

export function isWirelessTarget(value: string): boolean {
  const match = /^(?:\[([^\]]+)\]|([^:]+)):(\d+)$/.exec(value);
  if (!match) return false;
  const port = Number(match[3]);
  return Number.isInteger(port) && port >= 1 && port <= 65535 && (match[1] !== undefined ? isIP(match[1]) === 6 : isIP(match[2] ?? "") === 4);
}

export function parseTarget(raw: string, source = "THUMBS_H_TARGET", legacyPhoneAddr = false): TargetSpec {
  const value = raw.trim().replaceAll("：", ":").replace(/\s*:\s*/g, ":");
  if (!value) return { target: "usb", mode: "usb" };
  if (isWirelessTarget(value)) return { target: value, mode: "wireless" };
  if (value === "usb") return { target: "usb", mode: "usb" };
  if (value.startsWith("usb:")) {
    const serial = value.slice(4);
    if (USB_TARGET_PATTERN.test(serial) && serial !== "usb" && !isWirelessTarget(serial)) {
      return { target: serial, mode: "usb" };
    }
    throw new Error(`Invalid ${source} (value hidden): usb:<serial> must start with a letter or digit.`);
  }
  if (legacyPhoneAddr) {
    throw new Error(`Invalid ${source} (value hidden): expected "usb", "usb:<serial>", or <ip>:<port>.`);
  }
  if (isIP(value) !== 0 || value.includes(":")) {
    throw new Error(`Invalid ${source} (value hidden): wireless target must include a port (<ip>:<port>).`);
  }
  if (BARE_SERIAL_PATTERN.test(value)) return { target: value, mode: "usb" };
  throw new Error(`Invalid ${source} (value hidden): expected "usb", a USB serial, or <ip>:<port>.`);
}

function readEnvironment(path: string): Map<string, string> {
  const values = new Map<string, string>();
  try {
    for (const line of readFileSync(path, "utf8").split(/\r?\n/)) {
      const m = /^\s*(?:export\s+)?([A-Z_][A-Z0-9_]*)\s*=\s*(.*?)\s*$/.exec(line);
      if (!m?.[1]) continue;
      const v = m[2] ?? "";
      values.set(m[1], (v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'")) ? v.slice(1, -1) : v.replace(/\s+#.*$/, "").trim());
    }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw new Error("Cannot read the environment file.");
  }
  return values;
}

function defaultStateDir(env: NodeJS.ProcessEnv): string {
  const home = os.homedir();
  if (process.platform === "darwin") return join(home, "Library", "Application Support", "thumbs-harmony");
  return env.XDG_STATE_HOME && isAbsolute(env.XDG_STATE_HOME)
    ? join(env.XDG_STATE_HOME, "thumbs-harmony")
    : join(home, ".local", "state", "thumbs-harmony");
}

const isExec = (path: string): boolean => {
  try { return statSync(path).isFile() && (accessSync(path, constants.X_OK), true); } catch { return false; }
};

function findInPath(name: string, pathVar: string | undefined): string | null {
  for (const dir of (pathVar ?? "").split(delimiter)) if (dir && isExec(join(dir, name))) return join(dir, name);
  return null;
}

function resolveHdcPath(explicit: string | undefined, env: NodeJS.ProcessEnv): string {
  const bin = process.platform === "win32" ? "hdc.exe" : "hdc";
  if (explicit) {
    if (isAbsolute(explicit)) return explicit;
    if (/^[A-Za-z0-9._-]+$/.test(explicit)) {
      const found = findInPath(explicit, env.PATH);
      if (found) return found;
    }
    throw new Error("Invalid HDC_PATH: must be an absolute path or an executable on PATH.");
  }
  const home = os.homedir();
  const candidates = [
    "/Applications/DevEco-Studio.app/Contents/sdk/default/openharmony/toolchains/hdc",
    "/Applications/DevEco-Studio.app/Contents/sdk/default/hms/toolchains/hdc",
    join(home, "Library", "Huawei", "Sdk", "openharmony", "toolchains", "hdc"),
    join(home, "Library", "OpenHarmony", "Sdk", "toolchains", "hdc"),
    join(home, "command-line-tools", "sdk", "default", "openharmony", "toolchains", "hdc"),
    "/opt/homebrew/bin/hdc",
    "/usr/local/bin/hdc",
  ];
  return findInPath(bin, env.PATH) ?? candidates.find(isExec) ?? bin;
}

export function isHdcAvailable(hdcPath: string, env: NodeJS.ProcessEnv = process.env): boolean {
  return isAbsolute(hdcPath) ? isExec(hdcPath) : findInPath(hdcPath, env.PATH) !== null;
}

export function saveTarget(envFilePath: string, target: string): void {
  const spec = parseTarget(target, "THUMBS_H_TARGET");
  secureDirectory(dirname(envFilePath));
  let existing = "";
  try { existing = readFileSync(envFilePath, "utf8"); } catch (e) { if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e; }
  const lines = existing ? existing.replace(/\r?\n$/, "").split(/\r?\n/) : [];
  let replaced = false;
  const updated = lines.map((line) => (/^\s*(?:export\s+)?THUMBS_H_TARGET\s*=/.test(line) ? ((replaced = true), `THUMBS_H_TARGET=${spec.target}`) : line));
  if (!replaced) updated.push(`THUMBS_H_TARGET=${spec.target}`);
  atomicWritePrivate(envFilePath, `${updated.join("\n")}\n`);
}

export function readConfiguredTarget(envFilePath: string): string | null {
  try {
    const values = readEnvironment(envFilePath);
    if (values.get("THUMBS_H_TARGET")) return parseTarget(values.get("THUMBS_H_TARGET") ?? "", "THUMBS_H_TARGET").target;
    return values.get("PHONE_ADDR") ? parseTarget(values.get("PHONE_ADDR") ?? "", "PHONE_ADDR", true).target : null;
  } catch {
    return null;
  }
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const envFile = env.THUMBS_H_ENV || join(env.THUMBS_H_STATE_DIR || defaultStateDir(env), "config.env");
  const values = readEnvironment(envFile);
  const get = (name: string, fallback: string): string => env[name] ?? values.get(name) ?? fallback;

  const spec = env.THUMBS_H_TARGET ? parseTarget(env.THUMBS_H_TARGET, "THUMBS_H_TARGET")
    : env.PHONE_ADDR ? parseTarget(env.PHONE_ADDR, "PHONE_ADDR", true)
    : values.get("THUMBS_H_TARGET") ? parseTarget(values.get("THUMBS_H_TARGET") ?? "", "THUMBS_H_TARGET")
    : values.get("PHONE_ADDR") ? parseTarget(values.get("PHONE_ADDR") ?? "", "PHONE_ADDR", true)
    : { target: "usb", mode: "usb" as const };

  const stateDir = get("THUMBS_H_STATE_DIR", defaultStateDir(env));
  if (!isAbsolute(stateDir)) throw new Error("Invalid THUMBS_H_STATE_DIR: must be an absolute path.");
  const host = get("THUMBS_H_HOST", "127.0.0.1");
  if (!isIP(host)) throw new Error("Invalid THUMBS_H_HOST: must be an IPv4 or IPv6 address (default 127.0.0.1).");
  const port = Number(get("THUMBS_H_PORT", "8765"));
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error("Invalid THUMBS_H_PORT: must be an integer from 1 to 65535 (default 8765).");
  const allow = get("THUMBS_H_ALLOW_ANY_NETWORK", "false");
  if (allow !== "true" && allow !== "false") throw new Error('Invalid THUMBS_H_ALLOW_ANY_NETWORK: must be "true" or "false".');
  const leaseSeconds = Number(get("THUMBS_H_LEASE_SECONDS", "90"));
  if (!Number.isSafeInteger(leaseSeconds) || leaseSeconds < 1 || leaseSeconds > 86400) {
    throw new Error("Invalid THUMBS_H_LEASE_SECONDS: must be a whole number from 1 to 86400 (default 90).");
  }
  return {
    target: spec.target,
    targetMode: spec.mode,
    hdcPath: resolveHdcPath(env.HDC_PATH ?? values.get("HDC_PATH"), env),
    stateDir,
    envFile: env.THUMBS_H_ENV || join(stateDir, "config.env"),
    host,
    port,
    allowAnyNetwork: allow === "true",
    leaseMs: leaseSeconds * 1000,
  };
}
