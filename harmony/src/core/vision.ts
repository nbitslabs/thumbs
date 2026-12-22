import type { Bounds, CoordinateSpace } from "./coordinates.ts";

export interface OcrLine {
  text: string;
  confidence: number;
  box: Bounds;
}
export interface OcrPage {
  width: number;
  height: number;
  lines: OcrLine[];
}
export interface OcrPort {
  /** Input and optional crop use full-resolution image pixels. Nothing is persisted. */
  recognize(image: Uint8Array, crop?: Bounds): Promise<OcrPage>;
}
export interface OcrOptions {
  query?: string;
}

function readingOrder(a: OcrLine, b: OcrLine): number {
  return a.box.top - b.box.top || a.box.left - b.box.left;
}

function matches(text: string, query: string): boolean {
  let value = text.normalize("NFKC").toLowerCase();
  let needle = query.normalize("NFKC").toLowerCase();
  if (/\p{Script=Han}/u.test(needle)) {
    value = value.replace(/\s/gu, "");
    needle = needle.replace(/\s/gu, "");
  }
  return value.includes(needle);
}

/** Sort and filter in native pixels, then map exactly once into the agent's screenshot grid. */
export function screenText(page: OcrPage, space: CoordinateSpace, options: OcrOptions = {}): OcrLine[] {
  if (page.width !== space.screenWidth || page.height !== space.screenHeight) {
    throw new Error("OCR image must match the full-resolution screen. Observe again.");
  }
  let lines = [...page.lines].sort(readingOrder);
  if (options.query !== undefined) lines = lines.filter((line) => matches(line.text, options.query ?? ""));
  return lines.map((line) => ({ ...line, box: space.bounds(line.box) }));
}

/** Each escaped item occupies one output line. Long recognized strings are abbreviated. */
export function renderOcr(lines: readonly OcrLine[], maxLines = 100): string {
  if (!Number.isInteger(maxLines) || maxLines < 0 || maxLines > 1000) {
    throw new Error("OCR line cap must be an integer from 0 to 1000.");
  }
  const output = [
    `${lines.length} OCR item${lines.length === 1 ? "" : "s"} (recognition may contain errors).`,
  ];
  for (const line of lines.slice(0, maxLines)) {
    const { left, top, right, bottom } = line.box;
    const text = Array.from(line.text);
    const label = text.length > 300 ? `${text.slice(0, 300).join("")}…` : line.text;
    output.push(
      `${JSON.stringify(label)} (${left},${top},${right},${bottom}) conf ${line.confidence.toFixed(2)}`,
    );
  }
  if (lines.length > maxLines) output.push(`(+${lines.length - maxLines} more)`);
  return output.join("\n");
}
