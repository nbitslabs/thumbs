import { Guard } from "../guard.ts";
import type { Layout } from "../layout.ts";
import type { DevicePort } from "../ports.ts";
import { toolNumber } from "../tool-schemas.ts";
import type { Args, ToolResult } from "../value.ts";
import { textResult } from "../value.ts";
import { renderOcr, screenText } from "../vision.ts";

export async function observeTool(
  device: DevicePort,
  name: string,
  args: Args,
  scope = new Guard().scope(),
): Promise<ToolResult> {
  if (name === "phone_status") return phoneStatus(device, scope);
  if (name === "list_apps") {
    const filter = args.string("filter").toLowerCase();
    return textResult(
      (await device.apps()).filter((bundle) => bundle.toLowerCase().includes(filter)).join("\n"),
    );
  }
  if (name === "wait_for") return waitFor(device, args);
  const layout = await device.layout();
  switch (name) {
    case "get_device_state":
      return textResult(`${await device.overview(layout)}\nControls: ${scope}.`);
    case "get_ui_tree":
      if (args.string("detail", "compact") === "compact")
        return textResult(
          layout.renderCompact(args.boolean("app_only"), toolNumber(name, args, "max_nodes", 150)),
        );
      return textResult(
        layout.render(
          args.boolean("all_nodes"),
          args.boolean("app_only"),
          toolNumber(name, args, "max_nodes", 600),
          args.boolean("include_invisible"),
        ),
      );
    case "find_elements": {
      const matches = layout
        .find(args.required("query"), args.boolean("clickable_only"))
        .slice(0, toolNumber(name, args, "limit", 20));
      return textResult(
        matches.length ? matches.map((n) => layout.describe(n)).join("\n") : "No elements match.",
      );
    }
    case "screenshot": {
      const image = await device.screenshot(layout.space);
      return {
        content: args.boolean("include_tree") ? [image, { type: "text", text: layout.render() }] : [image],
        isError: false,
      };
    }
    case "read_screen_text":
      return readScreenText(device, layout, args);
    default:
      throw new Error("Unknown observation tool.");
  }
}

async function readScreenText(device: DevicePort, layout: Layout, args: Args): Promise<ToolResult> {
  if (!device.ocr || !device.rawScreenshot) {
    throw new Error("OCR is unavailable on this server.");
  }
  const image = await device.rawScreenshot();
  const page = await device.ocr.recognize(image);
  const query = args.has("query") ? args.string("query") : undefined;
  const lines = screenText(page, layout.space, query !== undefined ? { query } : {});
  return textResult(renderOcr(lines, toolNumber("read_screen_text", args, "max_lines", 100)));
}

async function phoneStatus(device: DevicePort, scope: string): Promise<ToolResult> {
  try {
    const [layout, state] = await Promise.all([device.layout(), device.readiness()]);
    return textResult(
      `hdc reachable: yes. Link up: yes. Screen locked: ${state.locked === null ? "unknown" : state.locked ? "yes — ask the owner to unlock" : "no"}. Screen awake: ${state.awake ?? "unknown"}. Foreground app: ${layout.foreground ?? "unknown"}. Controls: ${scope}.`,
    );
  } catch (error) {
    if (error instanceof Error && error.name === "LayoutUnavailableError") {
      const state = await device.readiness();
      return textResult(
        `hdc reachable: yes. Link up: yes. Screen locked: ${state.locked ?? "unknown"}. Screen awake: ${state.awake ?? "unknown"}. Layout unavailable: duplicate node identities. Observe again before acting. Back/Home remain available.`,
      );
    }
    return textResult(
      "hdc reachable: unknown. Link up: not confirmed. Screen locked: unknown. Foreground app: unknown. Check the local hdc connection and ask the owner to unlock the phone.",
    );
  }
}

async function waitFor(device: DevicePort, args: Args): Promise<ToolResult> {
  const query = args.required("text");
  const timeout = toolNumber("wait_for", args, "timeout_ms", 10000);
  const poll = toolNumber("wait_for", args, "poll_ms", 300);
  const gone = args.boolean("gone");
  const deadline = Date.now() + timeout;
  // Keep an attempt budget too, so even an early-waking sleep cannot spin indefinitely.
  let remaining = timeout;
  while (true) {
    const layout = await device.layout();
    const matches = layout.find(query);
    if (gone && matches.length === 0) return textResult("Matching element is gone.");
    if (!gone && matches.length) return textResult(matches.map((n) => layout.describe(n)).join("\n"));
    remaining = Math.min(remaining, deadline - Date.now());
    if (remaining <= 0) throw new Error("Timed out waiting for UI text. Observe again.");
    const delay = Math.min(poll, remaining);
    await device.sleep(delay);
    remaining -= delay;
  }
}
