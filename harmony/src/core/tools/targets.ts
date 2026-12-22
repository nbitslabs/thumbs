import type { Bounds, Point } from "../coordinates.ts";
import type { Layout, UiNode } from "../layout.ts";
import { attr, descendsFrom, editable, focusedEditor } from "../layout.ts";
import type { Input } from "../ports.ts";
import { toolNumber } from "../tool-schemas.ts";
import type { Args } from "../value.ts";
export interface Target {
  point: Point;
  nodes: UiNode[];
}
function selectedNode(layout: Layout, args: Args, typing: boolean): UiNode | undefined {
  const ref = args.string("ref");
  const text = args.string(typing ? "target_text" : "text");
  const count = Number(Boolean(ref)) + Number(Boolean(text)) + Number(args.has("x") || args.has("y"));
  if (count > 1) throw new Error("Use one target: ref, text or x/y.");
  if (ref) return layout.resolve(ref);
  if (text) {
    const matches = layout.find(text);
    const best = matches[0];
    const second = matches[1];
    if (!best || (second && layout.compareText(best, second, text) === 0)) {
      const candidates = matches.slice(0, 5).map((node) => layout.describe(node));
      throw new Error(
        `Text target is missing or ambiguous. Use a ref.${candidates.length ? `\nTop candidates:\n${candidates.join("\n")}` : ""}`,
      );
    }
    return best;
  }
  return undefined;
}
function sameField(node: UiNode, previous: UiNode): boolean {
  if (node.ref === previous.ref) return true;
  // Editing changes text and therefore refs. Re-identify only a stable, named field.
  if (!attr(previous, "id") && !attr(previous, "accessibilityId")) return false;
  return ["bundleName", "hostWindowId", "pagePath", "type", "id", "accessibilityId", "key"].every(
    (name) => attr(node, name) === attr(previous, name),
  );
}
export function focusedField(layout: Layout, previous: UiNode | null = null): UiNode {
  // Focus on an editable container does not compete with its focused child field.
  // Independent leaves always compete, regardless of depth or an explicit target.
  const field = focusedEditor(layout);
  const matches = previous ? layout.nodes.filter((node) => sameField(node, previous)) : [];
  const preferred = matches.length === 1 ? matches[0] : null;
  // Preserve the guard's specific credential/non-editable refusal for a sole focused node.
  if (
    previous &&
    (!preferred ||
      (field !== preferred &&
        !descendsFrom(field, preferred) &&
        !(editable(preferred) && descendsFrom(preferred, field))))
  )
    throw new Error("No unique focused field. Observe and target a field first.");
  return field;
}
function center(layout: Layout, node: UiNode): Point {
  const point = {
    x: Math.floor((node.bounds.left + node.bounds.right) / 2),
    y: Math.floor((node.bounds.top + node.bounds.bottom) / 2),
  };
  if (
    point.x < 0 ||
    point.y < 0 ||
    point.x >= layout.space.screenWidth ||
    point.y >= layout.space.screenHeight
  ) {
    throw new Error("Target is outside the display. Observe again.");
  }
  return point;
}
export function target(layout: Layout, args: Args, typing = false): Target {
  const node = selectedNode(layout, args, typing);
  if (node) {
    const point = center(layout, node);
    return { point, nodes: [node] };
  }
  if (!args.has("x") || !args.has("y")) throw new Error("Specify ref, text or x and y.");
  const tool = typing ? "type_text" : "tap";
  const point = layout.space.point(toolNumber(tool, args, "x", 0), toolNumber(tool, args, "y", 0));
  return { point, nodes: pointTargets(layout, point) };
}
function pointTargets(layout: Layout, point: Point): UiNode[] {
  const nodes = layout.at(point);
  const nodeAtPoint = nodes.findLast((candidate) => layout.actionOwner(candidate)) ?? nodes.at(-1);
  return nodeAtPoint ? [nodeAtPoint] : [];
}

function fingerPath(bounds: Bounds, direction: string): [Point, Point] {
  const x = (bounds.left + bounds.right) / 2;
  const y = (bounds.top + bounds.bottom) / 2;
  const dx = (bounds.right - bounds.left) * 0.3;
  const dy = (bounds.bottom - bounds.top) * 0.3;
  switch (direction) {
    case "up":
      return [
        { x, y: y + dy },
        { x, y: y - dy },
      ];
    case "down":
      return [
        { x, y: y - dy },
        { x, y: y + dy },
      ];
    case "left":
      return [
        { x: x + dx, y },
        { x: x - dx, y },
      ];
    case "right":
      return [
        { x: x - dx, y },
        { x: x + dx, y },
      ];
    default:
      throw new Error("Specify swipe direction or all four coordinates.");
  }
}

function swipePoints(layout: Layout, args: Args): [Point, Point] {
  const keys = ["x1", "y1", "x2", "y2"];
  if (keys.some((k) => args.has(k))) {
    if (args.has("direction") || args.has("ref") || !keys.every((k) => args.has(k))) {
      throw new Error("Use all four swipe coordinates, or direction with optional ref.");
    }
    return [
      layout.space.point(toolNumber("swipe", args, "x1", 0), toolNumber("swipe", args, "y1", 0)),
      layout.space.point(toolNumber("swipe", args, "x2", 0), toolNumber("swipe", args, "y2", 0)),
    ];
  }
  const region = args.has("ref")
    ? layout.resolve(args.required("ref")).bounds
    : { left: 0, top: 0, right: layout.space.screenWidth, bottom: layout.space.screenHeight };
  return fingerPath(region, args.required("direction"));
}
export function swipe(layout: Layout, args: Args): { input: Input; targets: UiNode[] } {
  const [from, to] = swipePoints(layout, args);
  const duration = toolNumber("swipe", args, "duration_ms", 150);
  const speed = Math.round(
    Math.min(15000, Math.max(200, (Math.hypot(to.x - from.x, to.y - from.y) * 1000) / duration)),
  );
  return {
    input: {
      kind: "swipe",
      x1: Math.round(from.x),
      y1: Math.round(from.y),
      x2: Math.round(to.x),
      y2: Math.round(to.y),
      speed,
    },
    targets: pointTargets(layout, { x: Math.round(from.x), y: Math.round(from.y) }),
  };
}
export function inputPoints(input: Input): Point[] {
  if (input.kind === "click") return [{ x: input.x1 ?? -1, y: input.y1 ?? -1 }];
  if (input.kind === "swipe")
    return [
      { x: input.x1 ?? -1, y: input.y1 ?? -1 },
      { x: input.x2 ?? -1, y: input.y2 ?? -1 },
    ];
  return [];
}
