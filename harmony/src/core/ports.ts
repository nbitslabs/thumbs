import type { CoordinateSpace } from "./coordinates.ts";
import type { Layout } from "./layout.ts";
import type { ImageContent } from "./value.ts";
import type { OcrPort } from "./vision.ts";

export interface Readiness {
  locked: boolean | null;
  awake: boolean | null;
}

export type InputKind = "click" | "swipe" | "text" | "select_all" | "delete" | "key" | "launch";

export interface Input {
  kind: InputKind;
  x1?: number;
  y1?: number;
  x2?: number;
  y2?: number;
  speed?: number;
  text?: string;
  key?: string;
  bundle?: string;
  ability?: string;
}

export interface DevicePort {
  layout(): Promise<Layout>;
  readiness(): Promise<Readiness>;
  overview(layout: Layout): Promise<string>;
  screenshot(space: CoordinateSpace): Promise<ImageContent>;
  rawScreenshot?(): Promise<Uint8Array>;
  ocr?: OcrPort;
  apps(): Promise<string[]>;
  mainAbility(bundle: string): Promise<string>;
  input(action: Input): Promise<void>;
  sleep(ms: number): Promise<void>;
}
