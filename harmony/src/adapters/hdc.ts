import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { lstatSync, mkdtempSync, readdirSync, readFileSync, rmdirSync, unlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { checkRequest, InputUncertainError } from "../core/request.ts";
import { isWirelessTarget, USB_TARGET_PATTERN } from "./config.ts";
import type { Privacy } from "./privacy.ts";
import { hdcRequest } from "./request.ts";

export { isWirelessTarget };

export interface ProcessResult { stdout: string; stderr: string; code: number; notFound?: boolean; }
export interface ProcessRunner { run(file: string, args: string[], timeoutMs?: number): Promise<ProcessResult>; }
export interface HdcTarget { key: string; mode: "usb" | "tcp"; state: string; }
export interface HdcOptions { reloadTarget?: () => string | null; usbRetryMs?: number; sleep?: (ms: number) => Promise<void>; }

export class NodeRunner implements ProcessRunner {
  run(file: string, args: string[], timeoutMs = 20000): Promise<ProcessResult> {
    return new Promise((resolve) => {
      execFile(file, args, { timeout: timeoutMs, maxBuffer: 8 * 1024 * 1024, encoding: "utf8", shell: false }, (error, stdout, stderr) => {
        if (error && (error as NodeJS.ErrnoException).code === "ENOENT") {
          resolve({ stdout: "", stderr: "", code: 127, notFound: true });
          return;
        }
        resolve({ stdout, stderr, code: error ? 1 : 0 });
      });
    });
  }
}

export class HdcNotFoundError extends Error {}
export class DeviceUnauthorizedError extends Error {}
export class CaptureCleanupError extends Error {}
export class LinkDownError extends Error {}
export class DispatchedCommandError extends Error {}

const MAX_CLIPBOARD_BYTES = 32768;
const USB_POLL_STEP_MS = 250;
const UNAUTH_MSG =
  "Phone [phone] is unauthorized. Unlock the phone and tap 始终允许 / 始终信任 (Always allow / Always trust) on 是否信任此设备？, then retry.";

function linkDown(mode: "usb" | "wireless", detail?: string): LinkDownError {
  const hint = mode === "wireless"
    ? "Unlock the phone, check Wi-Fi and 无线调试 (Wireless debugging) for [phone], or run `node src/cli.ts connect <ip>:<port>`."
    : "Check the USB data cable and turn on USB调试 (USB debugging) and 仅充电模式下允许ADB调试 (Allow debugging in charging-only mode).";
  return new LinkDownError(`Phone is not connected (${detail ?? `${mode} link down for [phone]`}). ${hint}`);
}

function shellQuote(value: string): string {
  if (value.includes("\0")) throw new Error("NUL is not allowed in shell arguments.");
  return `'${value.replaceAll("'", "'\\''")}'`;
}

export function parseTargets(output: string): HdcTarget[] {
  const results: HdcTarget[] = [];
  for (const rawLine of output.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || /^\[(?:empty|fail|info|warn)\b/i.test(line)) continue;
    const parts = line.split(/\s+/);
    const key = parts[0] ?? "";
    if (!key || (!isWirelessTarget(key) && !USB_TARGET_PATTERN.test(key))) continue;
    if (parts.length >= 2 && /^(?:usb|tcp|uart|bt)$/i.test(parts[1] ?? "")) {
      const mode = (parts[1] ?? "").toLowerCase();
      if (mode === "usb" || mode === "tcp") results.push({ key, mode, state: parts[2] ?? "Connected" });
    } else if (parts.length === 1) {
      results.push({ key, mode: isWirelessTarget(key) ? "tcp" : "usb", state: "Connected" });
    }
  }
  return results;
}

function normalizeTargetArg(raw: string): string {
  const trimmed = raw.trim().replaceAll("：", ":");
  if (!trimmed || trimmed === "usb") return "usb";
  const value = trimmed.startsWith("usb:") ? trimmed.slice(4) : trimmed;
  if (!isWirelessTarget(value) && !USB_TARGET_PATTERN.test(value)) {
    throw new Error("Invalid hdc target (value hidden).");
  }
  return value;
}

export class Hdc {
  runner: ProcessRunner;
  private path: string;
  private configuredTarget: string;
  private activeUsbTarget: string | null;
  private wirelessTarget: string | null;
  private mode: "usb" | "wireless";
  private privacy: Privacy;
  private options: HdcOptions;
  private uitestQueue: Promise<void> = Promise.resolve();
  private resolving: Promise<string> | null = null;
  private reconnecting: Promise<void> | null = null;

  constructor(path: string, target: string, runner: ProcessRunner, privacy: Privacy, options: HdcOptions = {}) {
    const normalized = normalizeTargetArg(target);
    this.path = path;
    this.configuredTarget = normalized;
    this.mode = isWirelessTarget(normalized) ? "wireless" : "usb";
    this.wirelessTarget = this.mode === "wireless" ? normalized : null;
    this.activeUsbTarget = this.mode === "usb" && normalized !== "usb" ? normalized : null;
    this.runner = runner;
    this.privacy = privacy;
    this.options = options;
    if (this.activeTarget) this.privacy.add(this.activeTarget);
  }

  get targetMode(): "usb" | "wireless" { return this.mode; }
  get activeTarget(): string | null { return this.mode === "wireless" ? this.wirelessTarget : this.activeUsbTarget; }

  async command(args: string[], deadline = Date.now() + 20000): Promise<string> {
    return this.privacy.mask((await this.rawCommand(args, true, deadline)).trim());
  }

  async listTargets(deadline = Date.now() + 20000): Promise<HdcTarget[]> {
    try {
      return parseTargets(await this.run(["list", "targets", "-v"], true, deadline));
    } catch (error) {
      if (error instanceof HdcNotFoundError) throw error;
      return parseTargets(await this.run(["list", "targets"], true, deadline));
    }
  }

  private pinTarget(entry: HdcTarget): string {
    if (/unauth/i.test(entry.state)) throw new DeviceUnauthorizedError(UNAUTH_MSG);
    if (/offline/i.test(entry.state)) throw linkDown(this.mode, "device offline");
    if (this.mode === "wireless") this.wirelessTarget = entry.key;
    else this.activeUsbTarget = entry.key;
    this.privacy.add(entry.key);
    return entry.key;
  }

  private selectUsb(targets: HdcTarget[]): HdcTarget {
    const usb = targets.filter((item) => item.mode === "usb");
    if (this.configuredTarget !== "usb") {
      const explicit = usb.find((item) => item.key === this.configuredTarget);
      if (!explicit) throw linkDown("usb", "USB device [phone] not found");
      return explicit;
    }
    if (usb.length === 0) throw linkDown("usb", "no Huawei USB device found");
    if (usb.length > 1) {
      throw new Error("Multiple USB devices found. Run `hdc list targets`, then run `node src/cli.ts connect <serial>` or set THUMBS_H_TARGET=<serial>.");
    }
    return usb[0]!;
  }

  async connect(deadline = Date.now() + 20000): Promise<void> {
    if (this.mode === "usb") {
      // USB mode never calls `hdc tconn` (non-IP tconn is parsed as UART by hdc).
      this.pinTarget(this.selectUsb(await this.listTargets(deadline)));
      return;
    }
    const target = this.wirelessTarget ?? this.configuredTarget;
    const out = await this.run(["tconn", target], true, deadline);
    if (/unauth|authoriz/i.test(out)) throw new DeviceUnauthorizedError(UNAUTH_MSG);
    const entry = (await this.listTargets(deadline)).find((item) => item.key === target);
    if (!entry) throw linkDown("wireless", "phone did not appear after tconn");
    this.pinTarget(entry);
  }

  async checkConnection(deadline = Date.now() + 20000): Promise<{ mode: "usb" | "wireless"; state: string }> {
    if (this.mode === "wireless") {
      const target = this.wirelessTarget ?? this.configuredTarget;
      const entry = (await this.listTargets(deadline)).find((item) => item.key === target);
      if (entry && /connected|unauth/i.test(entry.state)) return { mode: "wireless", state: (this.pinTarget(entry), entry.state) };
    }
    await this.connect(deadline);
    return { mode: this.mode, state: "Connected" };
  }

  private async resolveTarget(deadline: number): Promise<string> {
    if (this.activeTarget) return this.activeTarget;
    this.resolving ??= this.listTargets(deadline)
      .then((targets) => this.pinTarget(this.selectUsb(targets)))
      .finally(() => { this.resolving = null; });
    return this.resolving;
  }

  private async healLink(deadline: number): Promise<void> {
    if (this.mode === "wireless") {
      const updated = this.options.reloadTarget?.();
      if (updated) {
        const next = normalizeTargetArg(updated);
        this.configuredTarget = next;
        if (isWirelessTarget(next)) {
          this.wirelessTarget = next;
          this.privacy.add(next);
        } else {
          this.mode = "usb";
          this.wirelessTarget = null;
          this.activeUsbTarget = next === "usb" ? null : next;
          if (this.activeUsbTarget) this.privacy.add(this.activeUsbTarget);
          return this.waitForUsb(deadline);
        }
      }
      await this.run(["tconn", this.wirelessTarget ?? this.configuredTarget], true, deadline);
      return;
    }
    await this.waitForUsb(deadline);
  }

  private async waitForUsb(deadline: number): Promise<void> {
    // In auto-USB mode, clear the cached bus ID so replugging across USB ports (e.g. 1-1 -> 1-2) recovers.
    if (this.configuredTarget === "usb") this.activeUsbTarget = null;
    const budget = Math.max(0, this.options.usbRetryMs ?? 5000);
    const sleep = this.options.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
    const attempts = Math.max(1, Math.floor(budget / USB_POLL_STEP_MS) + 1);
    for (let i = 0; i < attempts; i++) {
      this.remaining(deadline);
      const usb = (await this.listTargets(deadline)).filter((item) => item.mode === "usb");
      if (!this.activeUsbTarget && usb.length > 1) {
        throw new Error("Multiple USB devices found. Run `hdc list targets`, then run `node src/cli.ts connect <serial>` or set THUMBS_H_TARGET=<serial>.");
      }
      const match = this.activeUsbTarget ? usb.find((item) => item.key === this.activeUsbTarget) : usb[0];
      if (match && /unauth/i.test(match.state)) throw new DeviceUnauthorizedError(UNAUTH_MSG);
      if (match && /connected/i.test(match.state)) {
        this.pinTarget(match);
        return;
      }
      if (i + 1 < attempts) {
        const waitMs = Math.min(USB_POLL_STEP_MS, deadline - Date.now());
        if (waitMs <= 0) break;
        await sleep(waitMs);
      }
    }
    throw linkDown("usb", "USB device disconnected");
  }

  private async rawCommand(args: string[], inspect = true, deadline = Date.now() + 20000): Promise<string> {
    try {
      return await this.run(["-t", await this.resolveTarget(deadline), ...args], inspect, deadline);
    } catch (error) {
      if (!(error instanceof LinkDownError)) throw error;
      try {
        this.reconnecting ??= this.healLink(deadline).finally(() => { this.reconnecting = null; });
        await this.reconnecting;
      } catch (healError) {
        if (healError instanceof HdcNotFoundError || healError instanceof DeviceUnauthorizedError) throw healError;
        if (healError instanceof Error && healError.message.startsWith("Multiple USB")) throw healError;
        throw linkDown(this.mode, "reconnect failed");
      }
      return this.run(["-t", await this.resolveTarget(deadline), ...args], inspect, deadline);
    }
  }

  private remaining(deadline: number): number {
    const request = hdcRequest.getStore();
    if (request) checkRequest(request);
    const left = Math.min(deadline, request?.deadline ?? deadline) - Date.now();
    if (left <= 0) throw new Error("hdc call timed out before execution. No input was sent.");
    return left;
  }

  private async run(args: string[], inspect = true, deadline = Date.now() + 20000): Promise<string> {
    const timeoutMs = this.remaining(deadline);
    try {
      const result = await this.runner.run(this.path, args, timeoutMs);
      if (result.notFound) throw new HdcNotFoundError("hdc not found. Install Huawei Command Line Tools or set HDC_PATH.");
      const combined = `${result.stdout}\n${result.stderr}`;
      const failed = result.code !== 0 || (inspect && /^\s*\[Fail\]|\[E\d{5,}\]|\bDevice not found(?:ed)?\b|Not match target found(?:ed)?|\bConnect failed\b/im.test(combined));
      if (failed) {
        if (/\bDevice not found(?:ed)?\b|Not match target found(?:ed)?|\[E001005\]|ExecuteCommand need connect-key/i.test(combined)) throw linkDown(this.mode);
        // [E001003] is "USB communication abnormal" (mid-flight), NOT unauthorized: let it become DispatchedCommandError.
        if (/\bunauthorized\b/i.test(combined)) throw new DeviceUnauthorizedError(UNAUTH_MSG);
        throw new DispatchedCommandError("hdc command failed for [phone]. Check connection and authorization.");
      }
      return result.stdout;
    } catch (error) {
      if (error instanceof HdcNotFoundError || error instanceof DeviceUnauthorizedError || error instanceof LinkDownError || error instanceof DispatchedCommandError) throw error;
      throw new DispatchedCommandError("hdc command failed for [phone]. Check connection and authorization.");
    }
  }

  async shell(words: string[]): Promise<string> {
    const args = ["shell", words.map(shellQuote).join(" ")];
    return words[0] === "uitest" ? this.serial((d) => this.command(args, d)) : this.command(args);
  }

  private serial<T>(run: (deadline: number) => Promise<T>): Promise<T> {
    const deadline = Date.now() + 20000;
    const result = this.uitestQueue.then(() => { this.remaining(deadline); return run(deadline); });
    this.uitestQueue = result.then(() => undefined, () => undefined);
    return result;
  }

  async typeText(text: string): Promise<void> {
    shellQuote(text);
    await this.serial(async (deadline) => {
      const rawShell = (words: string[], inspect = true): Promise<string> =>
        this.rawCommand(["shell", words.map(shellQuote).join(" ")], inspect, deadline);
      const output = await rawShell(["testhelper", "get-pastedata"], false);
      const prefix = "Pasteboard text: ";
      let saved: string | null = null;
      if (output.startsWith(prefix)) {
        const candidate = output.slice(prefix.length).replace(/\r?\n$/, "");
        if (Buffer.byteLength(candidate, "utf8") <= MAX_CLIPBOARD_BYTES && !candidate.includes("\0")) saved = candidate;
      }
      this.remaining(deadline);
      let confirmed = false;
      try { confirmed = (await rawShell(["uitest", "uiInput", "text", text])).trim() === "No Error"; } catch {}
      try {
        const restore = saved ? ["testhelper", "set-pastedata", saved] : ["testhelper", "clear-pastedata"];
        await hdcRequest.run(undefined, () => this.rawCommand(["shell", restore.map(shellQuote).join(" ")]));
      } catch {
        throw new InputUncertainError(confirmed ? "Typed, but your clipboard could not be restored" : "Input may have been sent; observe before retrying. Your clipboard could not be restored.");
      }
      if (!confirmed) throw new InputUncertainError("Input may have been sent; observe before retrying");
    });
  }

  async sweepCaptures(onRemoteFailure?: () => void): Promise<void> {
    const cutoff = Date.now() - 86400000;
    for (const name of readdirSync(tmpdir())) {
      if (!name.startsWith("thumbs-h-")) continue;
      try { this.sweepLocalCapture(join(tmpdir(), name), cutoff); } catch (e) { if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e; }
    }
    try {
      const out = await this.shell(["find", "/data/local/tmp", "-maxdepth", "1", "-type", "f", "-name", "thumbs-*", "-mmin", "+1440", "-print"]);
      for (const path of out.split(/\r?\n/).filter(Boolean)) {
        if (/^\/data\/local\/tmp\/thumbs-[0-9a-f-]{36}\.(json|jpeg|png)$/.test(path)) await this.shell(["rm", "-f", path]);
      }
    } catch (error) {
      if (!onRemoteFailure) throw error;
      onRemoteFailure();
    }
  }

  private sweepLocalCapture(directory: string, cutoff: number): void {
    const stat = lstatSync(directory);
    if (!stat.isDirectory() || stat.mtimeMs >= cutoff || (process.getuid && stat.uid !== process.getuid())) return;
    const children = readdirSync(directory);
    if (!children.every((child) => /^(capture\.(json|jpeg|png)|source|resized)$/.test(child))) return;
    const paths = children.map((child) => join(directory, child));
    if (!paths.every((p) => { const f = lstatSync(p); return f.isFile() && f.nlink === 1 && f.mtimeMs < cutoff && f.uid === stat.uid; })) return;
    for (const p of paths) unlinkSync(p);
    rmdirSync(directory);
  }

  async fetch(extension: string, capture: (remote: string) => Promise<string>): Promise<Buffer> {
    const remote = `/data/local/tmp/thumbs-${randomUUID()}${extension}`;
    const directory = mkdtempSync(join(tmpdir(), "thumbs-h-"));
    const local = join(directory, `capture${extension}`);
    let data: Buffer | undefined;
    let failure: unknown;
    try {
      await capture(remote);
      await this.command(["file", "recv", remote, local]);
      data = readFileSync(local);
    } catch (error) { failure = error; }
    let cleanupFailure = "";
    try {
      try { unlinkSync(local); } catch (e) { if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e; }
      rmdirSync(directory);
    } catch { cleanupFailure = "Local capture cleanup failed. Stop and check temporary files."; }
    try {
      await hdcRequest.run(undefined, () => this.shell(["rm", "-f", remote]));
    } catch {
      if (failure === undefined) cleanupFailure += " Phone capture cleanup failed for [phone]. Stop and check phone temp files.";
    }
    if (cleanupFailure) throw new CaptureCleanupError(cleanupFailure.trim());
    if (failure) throw failure;
    if (!data) throw new Error("Capture returned no data.");
    return data;
  }
}
