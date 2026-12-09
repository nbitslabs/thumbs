import type { CoordinateSpace } from "../core/coordinates.ts";
import { batteryState, lockState, powerState } from "../core/device-state.ts";
import type { Layout } from "../core/layout.ts";
import { RefRegistry } from "../core/layout.ts";
import type { DevicePort, Input, Readiness } from "../core/ports.ts";
import { InputUncertainError } from "../core/request.ts";
import { KEY_COMMANDS } from "../core/tool-schemas.ts";
import type { ImageContent } from "../core/value.ts";
import { objectMap } from "../core/value.ts";
import type { OcrPort } from "../core/vision.ts";
import { DispatchedCommandError, type Hdc } from "./hdc.ts";
import { captureImage, captureRawImage } from "./images.ts";

export class HdcDevice implements DevicePort {
  private hdc: Hdc;
  private refs = new RefRegistry();
  readonly ocr?: OcrPort;
  constructor(hdc: Hdc, ocr?: OcrPort) {
    this.hdc = hdc;
    if (ocr) this.ocr = ocr;
  }

  async layout(): Promise<Layout> {
    const data = await this.hdc.fetch(".json", async (remote) => {
      const output = await this.hdc.shell(["uitest", "dumpLayout", "-p", remote]);
      if (!output.includes("DumpLayout saved to")) throw new Error("Layout capture was not confirmed.");
      return output;
    });
    try {
      return this.refs.parse(data.toString("utf8"));
    } catch (error) {
      if (error instanceof Error && error.message === "Ambiguous layout element identity.") {
        const unavailable = new Error("Layout unavailable: duplicate node identities. Observe again before acting; Back/Home remain available.");
        unavailable.name = "LayoutUnavailableError";
        throw unavailable;
      }
      throw error;
    }
  }

  private async optional(words: string[]): Promise<string> {
    try { return await this.hdc.shell(words); } catch { return ""; }
  }

  async deviceInfo(): Promise<{ model: string; apiVersion: string }> {
    const [model, apiVersion] = await Promise.all([
      this.optional(["param", "get", "const.product.model"]),
      this.optional(["param", "get", "const.ohos.apiversion"]),
    ]);
    return { model: model || "unknown", apiVersion: apiVersion || "unknown" };
  }

  async readiness(): Promise<Readiness> {
    const [locks, power] = await Promise.all([
      this.optional(["hidumper", "-s", "ScreenlockService", "-a", "-all"]),
      this.optional(["hidumper", "-s", "PowerManagerService", "-a", "-s"]),
    ]);
    return { locked: lockState(locks), awake: powerState(power) };
  }

  async overview(layout: Layout): Promise<string> {
    const [info, state, batteryText] = await Promise.all([
      this.deviceInfo(),
      this.readiness(),
      this.optional(["hidumper", "-s", "BatteryService"]),
    ]);
    const battery = batteryState(batteryText);
    return (
      `Device: ${info.model} · HarmonyOS API ${info.apiVersion}\n${layout.space.describe()}\n` +
      `Screen awake: ${state.awake ?? "unknown"} · locked: ${state.locked ?? "unknown"}\n` +
      `Battery: ${battery.level ?? "unknown"}% · charging: ${battery.charging ?? "unknown"}\n` +
      `Foreground: ${layout.foreground ?? "unknown"}\nRotation and keyboard visibility: unknown.\n` +
      (this.ocr
        ? "OCR: available (read_screen_text). Notifications, clipboard and phone-side approvals: unavailable."
        : "OCR, notifications, clipboard and phone-side approvals: unavailable.")
    );
  }

  async screenshot(space: CoordinateSpace): Promise<ImageContent> { return captureImage(this.hdc, space); }
  async rawScreenshot(): Promise<Uint8Array> { return captureRawImage(this.hdc); }

  async apps(): Promise<string[]> {
    const output = await this.hdc.shell(["bm", "dump", "-a"]);
    return [...new Set(output.split(/\r?\n/).map((l) => l.trim()).filter((l) => /^[a-zA-Z][\w]*(?:\.[\w]+)+$/.test(l)))].sort();
  }

  async mainAbility(bundle: string): Promise<string> {
    const output = await this.hdc.shell(["bm", "dump", "-n", bundle]);
    const [start, end] = [output.indexOf("{"), output.lastIndexOf("}")];
    if (start < 0 || end < start) throw new Error("App information has no JSON.");
    const abilities: { name: string; entry: boolean }[] = [];
    scanAbilities(JSON.parse(output.slice(start, end + 1)) as unknown, 0, false, abilities);
    const ability = abilities.find((c) => c.entry) ?? abilities[0];
    if (!ability) throw new Error("App has no non-empty mainAbility.");
    return ability.name;
  }

  async input(action: Input): Promise<void> {
    switch (action.kind) {
      case "click": return this.uiInput(["click", String(action.x1), String(action.y1)]);
      case "swipe": return this.uiInput(["swipe", String(action.x1), String(action.y1), String(action.x2), String(action.y2), String(action.speed)]);
      case "text": return this.hdc.typeText(action.text ?? "");
      case "select_all": return this.uiInput(["keyEvent", "2072", "2017"]); // CTRL_LEFT + A
      case "delete": return this.uiInput(["keyEvent", "2055"]); // KEYCODE_DEL
      case "key": {
        const key = action.key === "enter" ? "2054" : KEY_COMMANDS.get(action.key ?? "");
        if (!key) throw new Error("Unsupported key.");
        return this.uiInput(["keyEvent", key]);
      }
      case "launch":
        return this.inputCommand(["aa", "start", "-b", action.bundle ?? "", "-a", action.ability ?? ""], (o) => o.includes("start ability successfully."));
    }
  }

  private async uiInput(words: string[]): Promise<void> {
    await this.inputCommand(["uitest", "uiInput", ...words], (output) => output.trim() === "No Error");
  }

  private async inputCommand(words: string[], confirmed: (output: string) => boolean): Promise<void> {
    const uncertain = "Input may have been sent; observe the screen before acting again.";
    let output: string;
    try { output = await this.hdc.shell(words); } catch (error) {
      if (!(error instanceof DispatchedCommandError)) throw error;
      throw new InputUncertainError(uncertain);
    }
    if (!confirmed(output)) throw new InputUncertainError(uncertain);
  }

  async sleep(ms: number): Promise<void> { await new Promise<void>((r) => setTimeout(r, ms)); }
}

function scanAbilities(value: unknown, depth: number, entry: boolean, out: { name: string; entry: boolean }[]): void {
  if (depth > 50) throw new Error("App metadata is too deep.");
  if (Array.isArray(value)) { for (const child of value) scanAbilities(child, depth + 1, entry, out); return; }
  if (!value || typeof value !== "object") return;
  const map = objectMap(value);
  const isEntry = entry || map.get("moduleType") === "entry" || map.get("isEntry") === true;
  const ability = map.get("mainAbility");
  if (typeof ability === "string" && ability.trim()) out.push({ name: ability.trim(), entry: isEntry });
  for (const [, v] of map) if (v && typeof v === "object") scanAbilities(v, depth + 1, isEntry, out);
}
