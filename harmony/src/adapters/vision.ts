import childProcess from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { accessSync, constants, readFileSync, statSync } from "node:fs";
import { access, chmod, lstat, mkdir, readFile, rename, unlink } from "node:fs/promises";
import os from "node:os";
import { join } from "node:path";
import type { Bounds } from "../core/coordinates.ts";
import type { OcrLine, OcrPage, OcrPort } from "../core/vision.ts";

const sourceUrl = new URL("../../tools/ocr/ocr.swift", import.meta.url);
const builds = new Map<string, Promise<string>>();
const okNum = (v: unknown, min: number, max: number): v is number =>
  typeof v === "number" && Number.isFinite(v) && v >= min && v <= max;
const isExec = (path: string): boolean => {
  try { return statSync(path).isFile() && (accessSync(path, constants.X_OK), true); } catch { return false; }
};

function run(command: string, args: string[], input?: Uint8Array, timeout = 20_000): Promise<string> {
  return new Promise((resolve, reject) => {
    let inputFailed = false;
    const child = childProcess.execFile(command, args, { timeout, maxBuffer: 4 * 1024 * 1024, encoding: "utf8" }, (err, out) => {
      if (err || inputFailed) reject(new Error("OCR subprocess failed or exceeded its budget."));
      else resolve(out);
    });
    child.stdin?.on("error", () => { inputFailed = true; child.kill(); });
    child.stdin?.end(input);
  });
}

async function privateDir(path: string): Promise<void> {
  await mkdir(path, { recursive: true, mode: 0o700 });
  const stat = await lstat(path);
  if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error("Unsafe OCR cache directory.");
  await chmod(path, 0o700);
}

function cachePaths(source: Uint8Array): { parent: string; dir: string; binary: string } {
  const parent = join(os.homedir(), "Library", "Caches", "thumbs-harmony");
  const dir = join(parent, `ocr-${createHash("sha256").update(source).digest("hex")}`);
  return { parent, dir, binary: join(dir, "ocr") };
}

async function executable(): Promise<string> {
  const source = await readFile(sourceUrl);
  const { parent, dir, binary } = cachePaths(source);
  let build = builds.get(dir);
  if (!build) {
    build = (async () => {
      await privateDir(parent);
      await privateDir(dir);
      try {
        const stat = await lstat(binary);
        if (!stat.isFile() || stat.isSymbolicLink()) throw new Error("Unsafe OCR executable.");
        await access(binary, constants.X_OK);
        return binary;
      } catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; }
      const temp = join(dir, `ocr-${randomUUID()}.tmp`);
      try {
        await run("/usr/bin/swiftc", ["-O", "-module-cache-path", join(dir, "modules"), "-o", temp, "-"], source, 120_000);
        await chmod(temp, 0o700);
        await rename(temp, binary);
        return binary;
      } finally {
        await unlink(temp).catch((e: NodeJS.ErrnoException) => { if (e.code !== "ENOENT") throw e; });
      }
    })();
    builds.set(dir, build);
    build.catch(() => builds.delete(dir));
  }
  return build;
}

export function ocrToolStatus(): { available: boolean; cached: boolean } {
  if (process.platform !== "darwin") return { available: false, cached: false };
  let cached = false;
  try { cached = isExec(cachePaths(readFileSync(sourceUrl)).binary); } catch { cached = false; }
  return { available: cached || isExec("/usr/bin/swiftc"), cached };
}

export async function precompileOcr(): Promise<void> {
  if (process.platform !== "darwin") throw new Error("Apple Vision OCR requires macOS.");
  await executable();
}

function parsePage(json: string): OcrPage {
  let raw: unknown;
  try { raw = JSON.parse(json); } catch { throw new Error("Malformed OCR JSON."); }
  const p = raw as { width?: unknown; height?: unknown; lines?: unknown };
  if (!p || typeof p !== "object" || !okNum(p.width, 1, 16384) || !Number.isInteger(p.width) ||
      !okNum(p.height, 1, 16384) || !Number.isInteger(p.height) || p.width * p.height > 40_000_000 ||
      !Array.isArray(p.lines) || p.lines.length > 10000) throw new Error("Malformed OCR page.");
  const [w, h] = [p.width, p.height];
  const lines: OcrLine[] = p.lines.map((item: unknown) => {
    const l = item as { text?: unknown; confidence?: unknown; box?: unknown };
    const [left, top, right, bottom] = Array.isArray(l?.box) && l.box.length === 4 ? (l.box as unknown[]) : [];
    if (typeof l?.text !== "string" || l.text.length > 16000 || l.text.includes("\0") || !okNum(l.confidence, 0, 1) ||
        !okNum(left, 0, w) || !okNum(right, 0, w) || !okNum(top, 0, h) || !okNum(bottom, 0, h) || left >= right || top >= bottom) {
      throw new Error("Malformed OCR line.");
    }
    return { text: l.text, confidence: l.confidence, box: { left, top, right, bottom } };
  });
  return { width: w, height: h, lines };
}

export class AppleVision implements OcrPort {
  async warmup(): Promise<void> { await precompileOcr(); }
  async recognize(image: Uint8Array, crop?: Bounds): Promise<OcrPage> {
    if (process.platform !== "darwin") throw new Error("Apple Vision OCR requires macOS.");
    if (image.byteLength === 0 || image.byteLength > 32 * 1024 * 1024) throw new Error("OCR image must contain 1 byte to 32 MiB.");
    const args: string[] = [];
    if (crop) {
      const { left, top, right, bottom } = crop;
      if (![left, top, right, bottom].every((n) => Number.isSafeInteger(n) && n >= 0 && n <= 16384) || right <= left || bottom <= top) {
        throw new Error("Invalid OCR crop in image pixels.");
      }
      args.push("--crop", `${left},${top},${right - left},${bottom - top}`);
    }
    return parsePage(await run(await executable(), args, image));
  }
}
