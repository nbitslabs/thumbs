import type { Bounds, Point } from "./coordinates.ts";
import type { Layout, UiNode } from "./layout.ts";
import { attr, editable, INPUT_METHOD, SCENEBOARD, visible } from "./layout.ts";

export type ScrollDirection = "down" | "up" | "left" | "right";
export interface ScrollOptions {
  direction: ScrollDirection;
  amount: "page" | "half" | number;
  container?: UiNode;
}
export interface ScrollPlan {
  from: Point;
  to: Point;
  durationMs: number;
  container: UiNode | null;
  bounds: Bounds;
}
export interface ScrollLabel {
  text: string;
  x: number;
  y: number;
}
/** Capture before and after using each layout's own container, then compareScroll.
 * Refs and nodes are deliberately absent: recycled refs do not identify content. */
export interface ScrollFingerprint {
  signature: string;
  labels: ScrollLabel[];
  context: string;
}
export interface ScrollComparison {
  moved: "yes" | "no" | "unknown";
  newItems: number;
  reason: string;
  needsImageCheck: boolean;
}

const SCROLL_SPEED_PX_PER_SECOND = 800;

function checkDirection(direction: ScrollDirection): void {
  if (!["down", "up", "left", "right"].includes(direction))
    throw new Error("Scroll direction must be down, up, left or right.");
}
function intersect(a: Bounds, b: Bounds): Bounds {
  return {
    left: Math.max(a.left, b.left),
    top: Math.max(a.top, b.top),
    right: Math.min(a.right, b.right),
    bottom: Math.min(a.bottom, b.bottom),
  };
}
function area(bounds: Bounds): number {
  return Math.max(0, bounds.right - bounds.left) * Math.max(0, bounds.bottom - bounds.top);
}
function metadata(node: UiNode): string {
  return `${attr(node, "type")} ${attr(node, "id")} ${attr(node, "key")} ${attr(node, "role")}`;
}
function shown(node: UiNode): boolean {
  let current: UiNode | null = node;
  while (current) {
    if (!visible(current) || (attr(current, "opacity") !== "" && Number(attr(current, "opacity")) === 0))
      return false;
    current = current.parent;
  }
  return true;
}
function screen(layout: Layout): Bounds {
  return { left: 0, top: 0, right: layout.space.screenWidth, bottom: layout.space.screenHeight };
}
function viewport(layout: Layout, node: UiNode): Bounds {
  let bounds = intersect(node.bounds, screen(layout));
  let parent = node.parent;
  while (parent) {
    if (attr(parent, "clip") === "true" || attr(parent, "scrollable") === "true")
      bounds = intersect(bounds, parent.bounds);
    parent = parent.parent;
  }
  return bounds;
}
function fallbackBounds(layout: Layout): Bounds {
  const bounds = screen(layout);
  // Without bar metadata, reserve 5% at each end for status/gesture navigation.
  bounds.top = Math.ceil(bounds.bottom * 0.05);
  bounds.bottom = Math.floor(bounds.bottom * 0.95);
  for (const node of layout.nodes) {
    if (attr(node, "bundleName") !== SCENEBOARD || !shown(node)) continue;
    const b = node.bounds;
    if (b.right - b.left < layout.space.screenWidth / 2) continue;
    if (/status[_ ]?bar/i.test(metadata(node)) && b.top <= layout.space.screenHeight * 0.1)
      bounds.top = Math.max(bounds.top, b.bottom);
    if (/navigation[_ ]?bar|gesture[_ ]?bar|navibar/i.test(metadata(node)) && b.bottom >= bounds.bottom)
      bounds.bottom = Math.min(bounds.bottom, b.top);
  }
  return bounds;
}
function largestContainer(layout: Layout): UiNode | null {
  let best: UiNode | null = null;
  let bestArea = 0;
  for (const node of layout.nodes) {
    if (
      attr(node, "scrollable") !== "true" ||
      !shown(node) ||
      editable(node) ||
      /ScrollBar/i.test(attr(node, "type")) ||
      [SCENEBOARD, INPUT_METHOD].includes(attr(node, "bundleName"))
    )
      continue;
    const size = area(viewport(layout, node));
    if (size > bestArea || (size > 0 && size === bestArea && node.depth > (best?.depth ?? -1))) {
      best = node;
      bestArea = size;
    }
  }
  return best;
}
function region(layout: Layout, container: UiNode | null): Bounds {
  if (container && (!layout.nodes.includes(container) || !shown(container)))
    throw new Error("Scroll container is stale or hidden. Observe again.");
  return container ? viewport(layout, container) : fallbackBounds(layout);
}

/** All geometry is in physical screen pixels, never the scaled screenshot grid.
 * page traverses the inset region, half traverses half; numeric amounts are fractions
 * of the same region. Insets are 8% on each axis (at least one pixel). */
export function planScroll(layout: Layout, options: ScrollOptions): ScrollPlan {
  checkDirection(options.direction);
  const fraction = scrollFraction(options.amount);
  const container = options.container ?? largestContainer(layout);
  const bounds = region(layout, container);
  const width = bounds.right - bounds.left;
  const height = bounds.bottom - bounds.top;
  if (width < 4 || height < 4) throw new Error("Scroll container has no usable gesture area.");
  const horizontal = options.direction === "left" || options.direction === "right";
  const length = horizontal ? width : height;
  const travel = (length - 2 * Math.max(1, length * 0.08)) * fraction;
  const sign = options.direction === "down" || options.direction === "right" ? -1 : 1;
  const center = { x: (bounds.left + bounds.right) / 2, y: (bounds.top + bounds.bottom) / 2 };
  const delta = (sign * travel) / 2;
  const from = {
    x: Math.round(center.x - (horizontal ? delta : 0)),
    y: Math.round(center.y - (horizontal ? 0 : delta)),
  };
  const to = {
    x: Math.round(center.x + (horizontal ? delta : 0)),
    y: Math.round(center.y + (horizontal ? 0 : delta)),
  };
  if (from.x === to.x && from.y === to.y) throw new Error("Scroll amount is too small for this container.");
  const distance = Math.hypot(to.x - from.x, to.y - from.y);
  return {
    from,
    to,
    durationMs: Math.max(300, Math.ceil((distance * 1000) / SCROLL_SPEED_PX_PER_SECOND)),
    container,
    bounds,
  };
}

function scrollFraction(amount: ScrollOptions["amount"]): number {
  const fraction = amount === "page" ? 1 : amount === "half" ? 0.5 : amount;
  if (typeof fraction !== "number" || !Number.isFinite(fraction) || fraction < 0.1 || fraction > 1)
    throw new Error("Scroll amount must be page, half or a number from 0.1 to 1.");
  return fraction;
}

function normalise(text: string): string {
  return text.normalize("NFKC").replace(/\s+/gu, " ").trim();
}
function volatile(node: UiNode): boolean {
  if ([SCENEBOARD, INPUT_METHOD].includes(attr(node, "bundleName"))) return true;
  // Metadata only: do not mistake restaurant names containing "banner" for ads.
  if (/clock|timeview|timer|countdown|badge|red[_-]?alert|carousel|banner/i.test(metadata(node))) return true;
  if (["autoPlay", "autoplay", "autoLoop"].some((key) => attr(node, key) === "true")) return true;
  const axis = ["axis", "direction", "scrollDirection", "orientation"]
    .map((name) => attr(node, name))
    .join(" ");
  return (
    (attr(node, "scrollable") === "true" &&
      (/horizontal/i.test(axis) || attr(node, "horizontal") === "true")) ||
    (attr(node, "type") === "Swiper" && !/vertical/i.test(axis) && attr(node, "vertical") !== "true")
  );
}
function contentTexts(node: UiNode): string[] {
  if (editable(node)) return [];
  // ids/keys are locator metadata, not visible text. Pure clock/countdown labels
  // are ignored even without metadata; ordinary prices/ratings/counts are retained.
  return [
    ...new Set(["text", "originalText", "description", "hint"].map((key) => normalise(attr(node, key)))),
  ].filter((text) => Boolean(text) && !/^\d{1,2}:\d{2}(?::\d{2})?(?:\s*[AP]M)?$/i.test(text));
}
function inContent(node: UiNode, container: UiNode | null): boolean {
  let current: UiNode | null = node;
  // Stop before the chosen container: an explicit horizontal target is observable.
  while (current && current !== container) {
    if (volatile(current)) return false;
    current = current.parent;
  }
  return !container || current === container;
}

/** Ordered visible labels and integer positions relative to the clipped container.
 * Ignores changing system chrome, timer/badge metadata, autoplay/banner subtrees,
 * and nested horizontal scrollers. Ancestors outside the container are not
 * classified as banners (some apps wrap vertical lists in a Swiper). */
export function fingerprint(layout: Layout, container: UiNode | null): ScrollFingerprint {
  const bounds = region(layout, container);
  const visibleNodes: { node: UiNode; texts: string[] }[] = [];
  for (const node of layout.nodes) {
    if (node === container || !shown(node) || !inContent(node, container)) continue;
    const texts = contentTexts(node);
    if (!texts.length || area(intersect(viewport(layout, node), bounds)) <= 0) continue;
    visibleNodes.push({ node, texts });
  }
  visibleNodes.sort(
    (a, b) => a.node.bounds.top - b.node.bounds.top || a.node.bounds.left - b.node.bounds.left,
  );
  const labels = visibleNodes.flatMap(({ node, texts }) =>
    texts.map((text) => ({
      text,
      x: Math.round(node.bounds.left - bounds.left),
      y: Math.round(node.bounds.top - bounds.top),
    })),
  );
  const identity: string[][] = [];
  for (let ancestor = container; ancestor; ancestor = ancestor.parent) {
    identity.push([
      attr(ancestor, "bundleName"),
      attr(ancestor, "type"),
      attr(ancestor, "id"),
      attr(ancestor, "key"),
    ]);
  }
  return {
    signature: JSON.stringify(labels),
    labels,
    context: JSON.stringify([layout.foreground, identity, bounds]),
  };
}

/** A changed text/position signature is movement evidence, not proof of direction:
 * asynchronous replacements can also change it. Sparse text or a changed viewport
 * needs the caller's screenshot diff. newItems counts distinct unseen label texts. */
export function compareScroll(
  before: ScrollFingerprint,
  after: ScrollFingerprint,
  direction: ScrollDirection,
): ScrollComparison {
  checkDirection(direction);
  if (before.context !== after.context)
    return { moved: "unknown", newItems: 0, reason: "Container or viewport changed.", needsImageCheck: true };
  const enough = (snapshot: ScrollFingerprint): boolean =>
    new Set(snapshot.labels.map((l) => l.text)).size >= 2;
  if (!enough(before) || !enough(after))
    return {
      moved: "unknown",
      newItems: 0,
      reason: "Too few stable labels to judge movement.",
      needsImageCheck: true,
    };
  if (before.signature === after.signature)
    return {
      moved: "no",
      newItems: 0,
      reason: "Content fingerprint unchanged; end may be reached.",
      needsImageCheck: false,
    };
  const known = new Set(before.labels.map((label) => label.text));
  const newItems = new Set(after.labels.map((label) => label.text).filter((text) => !known.has(text))).size;
  return {
    moved: "yes",
    newItems,
    reason: `Content fingerprint changed after scrolling ${direction}.`,
    needsImageCheck: false,
  };
}
