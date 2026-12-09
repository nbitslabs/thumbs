// JSON is converted to Maps at the untrusted boundary. Tool logic never indexes by user strings.
export function objectMap(value: unknown): Map<string, unknown> {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("Expected an object.");
  }
  return new Map(Object.entries(value));
}

export class Args {
  values: Map<string, unknown>;
  constructor(value: unknown) {
    this.values = objectMap(value);
  }
  has(name: string): boolean {
    return this.values.has(name);
  }
  string(name: string, fallback = ""): string {
    const value = this.values.get(name);
    if (value === undefined) return fallback;
    if (typeof value !== "string" || value.includes("\0") || value.length > 16000) {
      throw new Error(`Invalid ${name}.`);
    }
    return value;
  }
  required(name: string): string {
    const value = this.string(name);
    if (!value.trim()) throw new Error(`Missing ${name}.`);
    return value;
  }
  number(name: string, fallback: number, min: number, max: number): number {
    const value = this.values.get(name);
    if (value === undefined) return fallback;
    if (typeof value !== "number" || !Number.isFinite(value) || value < min || value > max) {
      throw new Error(`Invalid ${name}.`);
    }
    return value;
  }
  boolean(name: string, fallback = false): boolean {
    const value = this.values.get(name);
    if (value === undefined) return fallback;
    if (typeof value !== "boolean") throw new Error(`Invalid ${name}.`);
    return value;
  }
}

export interface TextContent {
  type: "text";
  text: string;
}
export interface ImageContent {
  type: "image";
  data: string;
  mimeType: "image/jpeg" | "image/png";
}
export type Content = TextContent | ImageContent;
export interface ToolResult {
  content: Content[];
  isError: boolean;
}
export function textResult(text: string): ToolResult {
  return { content: [{ type: "text", text }], isError: false };
}
