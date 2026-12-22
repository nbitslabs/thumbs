import type { ActionAudit } from "../audit.ts";
import { type Guard, SETTINGS } from "../guard.ts";
import type { Scope } from "../keys.ts";
import type { Layout, UiNode } from "../layout.ts";
import { attr, editable } from "../layout.ts";
import type { DevicePort, Input } from "../ports.ts";
import {
  compareScroll,
  fingerprint,
  planScroll,
  type ScrollDirection,
  type ScrollFingerprint,
} from "../scroll.ts";
import { KEY_COMMANDS, toolNumber } from "../tool-schemas.ts";
import type { ToolResult } from "../value.ts";
import { type Args, textResult } from "../value.ts";
import { focusedField, inputPoints, swipe, target } from "./targets.ts";

interface PreparedInput {
  input: Input;
  targets: UiNode[];
}
interface ScrollState {
  direction: ScrollDirection;
  before: ScrollFingerprint;
  containerRef: string | null;
}
export class Controls {
  private device: DevicePort;
  private guard: Guard;
  constructor(device: DevicePort, guard: Guard) {
    this.device = device;
    this.guard = guard;
  }
  private async send(
    name: string,
    args: Args,
    prepare: (layout: Layout) => PreparedInput | null,
    authorize: () => void,
    context: ActionAudit,
    scope: Scope,
  ): Promise<void> {
    const isEscapeKey = name === "press_key" && KEY_COMMANDS.has(args.string("key").toLowerCase());
    if (isEscapeKey) {
      // Back/Home remain available without layout or readiness checks.
      authorize();
      await this.device.input({ kind: "key", key: args.string("key").toLowerCase() });
      return;
    }
    const [layout, state] = await Promise.all([this.device.layout(), this.device.readiness()]);
    context.foregroundApp = layout.foreground;
    this.guard.checkReadiness(state);
    // Launch preparation only supplies a fixed destination, with no target selection.
    const launch = name === "open_app" ? prepare(layout) : null;
    this.guard.checkPage({
      ...(launch ? { launchBundle: launch.input.bundle ?? "" } : {}),
      layout,
      scope,
    });
    const prepared = launch ?? prepare(layout);
    if (!prepared) return;
    context.points = inputPoints(prepared.input);
    this.guard.check({
      layout,
      scope,
      inputKind: prepared.input.kind,
      targets: prepared.targets,
      points: context.points,
    });
    authorize();
    await this.device.input(prepared.input);
  }
  async run(
    name: string,
    args: Args,
    authorize: () => void,
    context: ActionAudit,
    scope: Scope,
  ): Promise<ToolResult> {
    const send = async (prepare: (layout: Layout) => PreparedInput | null): Promise<void> => {
      await this.send(name, args, prepare, authorize, context, scope);
    };
    const { clearedField, scrollState } = await this.dispatch(name, args, send, scope);
    const observeMode = args.string("observe", "tree");
    if (observeMode === "none" && !clearedField) {
      return textResult("Action completed. Verify the resulting screen.");
    }
    let layout: Layout;
    try {
      await this.device.sleep(250);
      layout = await this.device.layout();
    } catch {
      if (clearedField) throw new Error("Could not verify cleared field. Observe before typing again.");
      return textResult("Input sent; observation failed — observe again before acting");
    }
    if (clearedField) this.requireEmpty(focusedField(layout, clearedField));
    try {
      const result = await this.observe(args, layout);
      if (scrollState)
        result.content.unshift({ type: "text", text: formatScrollSummary(layout, scrollState) });
      return result;
    } catch {
      return textResult("Input sent; observation failed — observe again before acting");
    }
  }
  private async dispatch(
    name: string,
    args: Args,
    send: (prepare: (layout: Layout) => PreparedInput | null) => Promise<void>,
    scope: Scope,
  ): Promise<{ clearedField: UiNode | null; scrollState: ScrollState | null }> {
    let clearedField: UiNode | null = null;
    let scrollState: ScrollState | null = null;
    switch (name) {
      case "tap":
        await send((layout) => {
          const found = target(layout, args);
          return { input: { kind: "click", x1: found.point.x, y1: found.point.y }, targets: found.nodes };
        });
        break;
      case "type_text":
        clearedField = await this.typeText(args, send, scope);
        break;
      case "press_key": {
        const key = args.required("key").toLowerCase();
        if (!KEY_COMMANDS.has(key)) throw new Error("Only back and home are supported.");
        const count = toolNumber("press_key", args, "count", 1);
        for (let i = 0; i < count; i++) await send(() => ({ input: { kind: "key", key }, targets: [] }));
        break;
      }
      case "open_app": {
        const nameArg = args.required("name");
        const bundle = ["settings", "设置"].includes(nameArg.toLowerCase()) ? SETTINGS : nameArg;
        // Validate the destination before querying metadata, then refresh safety once before launch.
        this.guard.checkLaunchBundle(bundle, scope);
        const ability = await this.device.mainAbility(bundle);
        await send(() => ({ input: { kind: "launch", bundle, ability }, targets: [] }));
        break;
      }
      case "swipe":
        await send((layout) => swipe(layout, args));
        break;
      case "scroll":
        scrollState = await this.scroll(args, send);
        break;
      default:
        throw new Error("Unknown control tool.");
    }
    return { clearedField, scrollState };
  }
  private async scroll(
    args: Args,
    send: (prepare: (layout: Layout) => PreparedInput | null) => Promise<void>,
  ): Promise<ScrollState | null> {
    const direction = args.required("direction") as ScrollDirection;
    const amount = args.has("fraction")
      ? toolNumber("scroll", args, "fraction", 1)
      : (args.string("amount", "page") as "page" | "half");
    let state: ScrollState | null = null;
    await send((layout) => {
      const container = args.has("ref") ? layout.resolve(args.required("ref")) : undefined;
      const plan = planScroll(layout, {
        direction,
        amount,
        ...(container ? { container } : {}),
      });
      state = {
        direction,
        before: fingerprint(layout, plan.container),
        containerRef: plan.container?.ref ?? null,
      };
      const distance = Math.hypot(plan.to.x - plan.from.x, plan.to.y - plan.from.y);
      const speed = Math.round(Math.min(800, Math.max(200, (distance * 1000) / plan.durationMs)));
      return {
        input: {
          kind: "swipe",
          x1: plan.from.x,
          y1: plan.from.y,
          x2: plan.to.x,
          y2: plan.to.y,
          speed,
        },
        targets: [],
      };
    });
    return state;
  }
  private async typeText(
    args: Args,
    send: (prepare: (layout: Layout) => PreparedInput | null) => Promise<void>,
    scope: Scope,
  ): Promise<UiNode | null> {
    const submit = args.boolean("submit");
    const searchSubmit = submit && scope !== "trusted";
    const clear = args.boolean("clear");
    const value = clear ? args.string("text") : args.required("text");
    const disallowed =
      scope === "trusted"
        ? /[\r\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/
        : /[\r\n\t\u0000-\u001f\u007f]/;
    if (disallowed.test(value))
      throw new Error(
        scope === "trusted"
          ? "Control characters are refused."
          : "Control characters and newlines are refused; type a draft only.",
      );
    let preferred: UiNode | null = null;
    let firstEditSent = false;
    const first: Input = clear ? { kind: "select_all" } : { kind: "text", text: value };
    const edit = async (input: Input, selectTarget = false): Promise<void> => {
      const replacing = clear && input.kind === "text";
      await send((layout) => {
        if (selectTarget && ["ref", "target_text", "x", "y"].some((key) => args.has(key))) {
          const found = target(layout, args, true);
          preferred = found.nodes[0] ?? null;
          if (!this.hasFocus(layout, preferred))
            return { input: { kind: "click", x1: found.point.x, y1: found.point.y }, targets: found.nodes };
        }
        const field = focusedField(layout, preferred);
        preferred = field;
        if (searchSubmit) this.guard.checkSearchSubmit(layout);
        if (replacing) this.requireEmpty(field);
        firstEditSent = true;
        return { input, targets: [field] };
      });
    };
    // Use the first fresh layout for either a needed focus tap or the first edit.
    await edit(first, true);
    if (!firstEditSent) await edit(first);
    if (clear) {
      await edit({ kind: "delete" });
      if (value) await edit({ kind: "text", text: value });
    }
    if (submit)
      await send((layout) => {
        if (clear && !value) this.requireEmpty(focusedField(layout, preferred));
        return { input: { kind: "key", key: "enter" }, targets: [] };
      });
    return clear && !value && !submit ? preferred : null;
  }
  private hasFocus(layout: Layout, previous: UiNode | null): boolean {
    try {
      return editable(focusedField(layout, previous));
    } catch {
      return false;
    }
  }
  private requireEmpty(field: UiNode): void {
    if (attr(field, "text") || attr(field, "originalText"))
      throw new Error("Field is not empty after clearing. Stop and observe before typing again.");
  }
  private async observe(args: Args, layout: Layout): Promise<ToolResult> {
    const result = textResult("Action completed. Verify the resulting screen.");
    const observe = args.string("observe", "tree");
    if (observe !== "none") {
      if (observe === "tree" || observe === "both")
        result.content.push({ type: "text", text: layout.renderCompact() });
      if (observe === "screenshot" || observe === "both")
        result.content.push(await this.device.screenshot(layout.space));
    }
    return result;
  }
}

function formatScrollSummary(layout: Layout, scrollState: ScrollState): string {
  const afterContainer = resolveScrollContainer(layout, scrollState);
  const after = fingerprint(layout, afterContainer);
  const comparison = compareScroll(scrollState.before, after, scrollState.direction);
  return `Scroll ${scrollState.direction}: moved=${comparison.moved}, newItems=${comparison.newItems}. ${comparison.reason}${comparison.needsImageCheck ? " Check a screenshot to confirm." : ""}`;
}

function resolveScrollContainer(
  layout: Layout,
  state: { direction: ScrollDirection; containerRef: string | null },
): UiNode | null {
  if (state.containerRef) {
    try {
      return layout.resolve(state.containerRef);
    } catch {
      // Container ref changed after scrolling; fall back to the largest visible container.
    }
  }
  try {
    return planScroll(layout, { direction: state.direction, amount: "page" }).container;
  } catch {
    return null;
  }
}
