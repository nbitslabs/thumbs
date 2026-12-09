import { mkdtempSync, readFileSync, rmdirSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { CoordinateSpace } from "../core/coordinates.ts";
import type { ImageContent } from "../core/value.ts";
import { CaptureCleanupError, DeviceUnauthorizedError, type Hdc, HdcNotFoundError, LinkDownError } from "./hdc.ts";

interface Dimensions { width: number; height: number; format: "jpeg" | "png"; }
const PNG_MAGIC = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
const JPEG_SOF = new Set([192, 193, 194, 195, 197, 198, 199, 201, 202, 203, 205, 206, 207]);

function dimensions(data: Buffer): Dimensions {
  if (data.length >= 24 && data.subarray(0, 8).equals(PNG_MAGIC)) {
    return { width: data.readUInt32BE(16), height: data.readUInt32BE(20), format: "png" };
  }
  if (data[0] !== 255 || data[1] !== 216) throw new Error("Capture is not JPEG or PNG.");
  for (let i = 2; i + 4 <= data.length; ) {
    if (data[i] !== 255) break;
    const marker = data[i + 1] ?? 0;
    i += 2;
    if (marker === 255) { i--; continue; }
    if (marker === 216 || marker === 217 || marker === 1 || (marker >= 208 && marker <= 215)) continue;
    const length = data.readUInt16BE(i);
    if (length < 2 || i + length > data.length) break;
    if (length >= 8 && JPEG_SOF.has(marker)) {
      return { width: data.readUInt16BE(i + 5), height: data.readUInt16BE(i + 3), format: "jpeg" };
    }
    i += length;
  }
  throw new Error("Capture has no readable dimensions.");
}

export async function captureImage(hdc: Hdc, space: CoordinateSpace): Promise<ImageContent> {
  let data = await captureAttempts(hdc, [
    { extension: ".jpeg", command: (p) => ["snapshot_display", "-f", p, "-w", String(space.width), "-h", String(space.height)] },
    { extension: ".jpeg", command: (p) => ["snapshot_display", "-f", p] },
    { extension: ".png", command: (p) => ["uitest", "screenCap", "-p", p] },
  ]);
  const size = dimensions(data);
  const desired = size.width === space.width && size.height === space.height;
  if (!desired && (size.width !== space.screenWidth || size.height !== space.screenHeight)) {
    throw new Error("Display geometry changed. Observe again before using coordinates.");
  }
  if (!desired || size.format !== "jpeg") data = await convertToJpeg(hdc, data, space);
  const final = dimensions(data);
  if (final.width !== space.width || final.height !== space.height || final.format !== "jpeg") {
    throw new Error("Screenshot size/format does not match the coordinate space.");
  }
  return { type: "image", data: data.toString("base64"), mimeType: "image/jpeg" };
}

export async function captureRawImage(hdc: Hdc): Promise<Buffer> {
  return captureAttempts(hdc, [
    { extension: ".jpeg", command: (p) => ["snapshot_display", "-f", p] },
    { extension: ".png", command: (p) => ["uitest", "screenCap", "-p", p] },
  ]);
}

async function captureAttempts(hdc: Hdc, attempts: { extension: string; command: (p: string) => string[] }[]): Promise<Buffer> {
  for (const attempt of attempts) {
    try {
      return await hdc.fetch(attempt.extension, async (path) => {
        const output = await hdc.shell(attempt.command(path));
        if (attempt.extension === ".png" && !output.includes("ScreenCap saved")) throw new Error("Screen capture was not confirmed.");
        return output;
      });
    } catch (error) {
      if (error instanceof CaptureCleanupError || error instanceof LinkDownError || error instanceof HdcNotFoundError || error instanceof DeviceUnauthorizedError) {
        throw error;
      }
    }
  }
  throw new Error("Screenshot capture failed for [phone].");
}

async function convertToJpeg(hdc: Hdc, original: Buffer, space: CoordinateSpace): Promise<Buffer> {
  if (process.platform !== "darwin") throw new Error("Fallback screenshot resizing requires macOS (/usr/bin/sips).");
  const directory = mkdtempSync(join(tmpdir(), "thumbs-h-resize-"));
  const [source, destination] = [join(directory, "source"), join(directory, "resized")];
  let data = original;
  let failure: unknown;
  try {
    writeFileSync(source, original, { mode: 0o600 });
    const args = ["-s", "format", "jpeg", "-s", "formatOptions", "75", "-z", String(space.height), String(space.width), source, "--out", destination];
    if ((await hdc.runner.run("/usr/bin/sips", args)).code !== 0) throw new Error("macOS sips conversion failed.");
    data = readFileSync(destination);
  } catch (error) { failure = error; }
  let cleanupFailed = false;
  for (const file of [source, destination]) {
    try { unlinkSync(file); } catch (e) { if ((e as NodeJS.ErrnoException).code !== "ENOENT") cleanupFailed = true; }
  }
  try { rmdirSync(directory); } catch { cleanupFailed = true; }
  if (cleanupFailed) throw new CaptureCleanupError("Image cleanup failed. Stop and check temp files.");
  if (failure) throw failure;
  return data;
}
