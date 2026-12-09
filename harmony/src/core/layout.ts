import type { Bounds, Point } from "./coordinates.ts";
import { CoordinateSpace, contains } from "./coordinates.ts";
import { objectMap } from "./value.ts";

export const SCENEBOARD = "com.ohos.sceneboard";
export const INPUT_METHOD = "com.huawei.hmos.inputmethod";

export interface UiNode {
  ref: string;
  identity: string;
  /** Identity without rotating text, plus exact bounds; null inside a recycler. */
  anchor: string | null;
  attributes: Map<string, string>;
  bounds: Bounds;
  depth: number;
  parent: UiNode | null;
}
export function attr(node: UiNode, name: string): string {
  return node.attributes.get(name) ?? "";
}
// Hints and placeholders rotate (search suggestions) without the control changing.
const ROTATING = ["hint", "placeholder", "placeholderText", "placeholder_text"];
function labelNames(node: UiNode): string[] {
  const names = ["hint", "description", "id", "key", "placeholder", "placeholderText", "placeholder_text"];
  if (!editable(node)) names.push("text", "originalText");
  return names;
}
function present(node: UiNode, names: string[]): string[] {
  return names.map((name) => attr(node, name)).filter(Boolean);
}
export function labels(node: UiNode): string[] {
  return present(node, labelNames(node));
}
function fixedLabels(node: UiNode): string[] {
  return present(
    node,
    labelNames(node).filter((name) => !ROTATING.includes(name)),
  );
}
export function enabled(node: UiNode): boolean {
  return attr(node, "enabled") !== "false";
}
export function actionable(node: UiNode): boolean {
  return attr(node, "clickable") === "true" || attr(node, "longClickable") === "true" || checkable(node);
}
function actionOwner(node: UiNode): UiNode | null {
  let current: UiNode | null = node;
  while (current) {
    if (actionable(current)) return current;
    current = current.parent;
  }
  return null;
}
export function checkable(node: UiNode): boolean {
  return attr(node, "checkable") === "true" || /^(Toggle|Switch|Checkbox)$/i.test(attr(node, "type"));
}
export function credentialAttribute(name: string): "password" | "inputType" | null {
  const flag = name.replace(/[_-]/g, "").toLowerCase();
  if (flag.includes("password") || flag === "securetextentry") return "password";
  return flag.endsWith("inputtype") ? "inputType" : null;
}
export function editable(node: UiNode): boolean {
  return (
    /^(Search|SearchField|SearchTextField|TextInput|TextArea|TextField|RichEditor)$/i.test(
      attr(node, "type"),
    ) ||
    (attr(node, "clickable") !== "true" &&
      (attr(node, "editable") === "true" ||
        (attr(node, "focusable") === "true" &&
          [...node.attributes].some(([name, value]) =>
            credentialAttribute(name) === "inputType"
              ? Boolean(value)
              : /^(?:textEntry|isTextEntry|isEditable)$/i.test(name) && value === "true",
          ))))
  );
}
export function searchField(node: UiNode): boolean {
  const type = attr(node, "type");
  return (
    /^(Search|SearchField|SearchTextField)$/i.test(type) ||
    (/^(TextInput|TextField)$/i.test(type) &&
      ["id", "hint", "description"].some((name) => /search|搜索/i.test(attr(node, name))))
  );
}
export function descendsFrom(node: UiNode, ancestor: UiNode): boolean {
  let parent = node.parent;
  while (parent) {
    if (parent === ancestor) return true;
    parent = parent.parent;
  }
  return false;
}
export function visible(node: UiNode): boolean {
  return (
    attr(node, "visible") !== "false" &&
    attr(node, "opacity") !== "0" &&
    node.bounds.right > node.bounds.left &&
    node.bounds.bottom > node.bounds.top
  );
}
export function focusedNodes(layout: Layout): UiNode[] {
  return layout.nodes.filter(
    (node) =>
      attr(node, "focused") === "true" && visible(node) && attr(node, "bundleName") === layout.foreground,
  );
}
export function focusedEditor(layout: Layout): UiNode {
  const focused = focusedNodes(layout);
  const fields = focused.filter(editable);
  const candidates = fields.length
    ? fields.filter((node) => !fields.some((other) => descendsFrom(other, node)))
    : focused;
  const field = candidates[0];
  if (candidates.length !== 1 || !field)
    throw new Error("No unique focused field. Observe and target a field first.");
  return field;
}
function parseBounds(value: string): Bounds {
  const match = /^\[(-?\d+),(-?\d+)\]\[(-?\d+),(-?\d+)\]$/.exec(value);
  if (!match) throw new Error("Malformed layout bounds.");
  const bounds = {
    left: Number(match[1]),
    top: Number(match[2]),
    right: Number(match[3]),
    bottom: Number(match[4]),
  };
  if (bounds.right < bounds.left || bounds.bottom < bounds.top) throw new Error("Inverted layout bounds.");
  return bounds;
}

function normaliseLabel(label: string): string {
  return label.normalize("NFKC").replace(/\s+/gu, " ").trim();
}
function labelRank(label: string, query: string): number {
  const value = normaliseLabel(label).toLowerCase();
  if (value === query) return 0;
  if (value.startsWith(query)) return 1;
  return value.includes(query) ? 2 : 3;
}
function compareRanks(left: number[], right: number[]): number {
  for (let i = 0; i < left.length; i++) {
    const delta = (left[i] ?? 0) - (right[i] ?? 0);
    if (delta) return delta;
  }
  return 0;
}
function attributes(value: unknown, parent: UiNode | null): Map<string, string> {
  const attrs = new Map<string, string>();
  for (const entry of objectMap(value)) {
    if (["string", "boolean", "number"].includes(typeof entry[1])) {
      attrs.set(entry[0], String(entry[1]));
    } else if (credentialAttribute(entry[0])) {
      // Preserve malformed credential metadata so the guard can fail closed in context.
      attrs.set(entry[0], JSON.stringify(entry[1]) ?? "");
    }
  }
  if (!attrs.get("bundleName") && parent) attrs.set("bundleName", attr(parent, "bundleName"));
  return attrs;
}
function identityLabels(node: UiNode, names: string[]): string[] {
  return normaliseIdentityLabels(
    node,
    names.map((name) => attr(node, name)),
  );
}
function normaliseIdentityLabels(node: UiNode, values: string[]): string[] {
  let status = false;
  let ancestor: UiNode | null = node;
  while (ancestor) {
    if (
      attr(ancestor, "bundleName") === SCENEBOARD &&
      /status|clock|time/i.test(`${attr(ancestor, "type")} ${attr(ancestor, "id")} ${attr(ancestor, "key")}`)
    )
      status = true;
    ancestor = ancestor.parent;
  }
  return values.map((value) => {
    const text = normaliseLabel(value);
    return status ? text.replace(/\p{N}/gu, "") : text;
  });
}
function nodeIdentity(node: UiNode, names = ["text", "description", ...ROTATING]): string {
  const attrs = node.attributes;
  return JSON.stringify([
    attrs.get("bundleName"),
    attrs.get("type"),
    attrs.get("id") ?? "",
    attrs.get("key") ?? "",
    identityLabels(node, names),
  ]);
}
interface IdentityRule {
  own: (node: UiNode) => string;
  ownerLabels: (owner: UiNode) => string[];
  contentLabels: (node: UiNode) => string[];
}
const FULL_IDENTITY: IdentityRule = {
  own: (node) => nodeIdentity(node),
  ownerLabels: labels,
  contentLabels: labels,
};
// An editor's own text, hint and placeholder, and every hint or placeholder
// below an action owner, can change while the control stays the same.
const FIXED_IDENTITY: IdentityRule = {
  own: (node) => (editable(node) ? nodeIdentity(node, ["description"]) : nodeIdentity(node)),
  ownerLabels: (owner) => (editable(owner) ? fixedLabels(owner) : labels(owner)),
  contentLabels: fixedLabels,
};
// Nodes on screen: visible themselves and under a visible parent chain (nodes are in tree order).
function shownNodes(nodes: UiNode[]): Set<UiNode> {
  const shown = new Set<UiNode>();
  for (const node of nodes) if (visible(node) && (!node.parent || shown.has(node.parent))) shown.add(node);
  return shown;
}
function visibleActionRowLabels(nodes: UiNode[], rule: IdentityRule): Map<UiNode, string[]> {
  // Recycled row containers and repeated preview/icon children must retain
  // their row's labels as well as their own identity. Independent nested
  // controls belong to their own action owner, not to the surrounding row.
  const rowLabels = new Map<UiNode, string[]>();
  for (const node of shownNodes(nodes)) {
    const owner = actionOwner(node);
    if (!owner || node === owner) continue;
    const content = rowLabels.get(owner) ?? [];
    content.push(...normaliseIdentityLabels(node, rule.contentLabels(node)).filter(Boolean));
    rowLabels.set(owner, content);
  }
  return rowLabels;
}
function actionRowIdentities(nodes: UiNode[], rule: IdentityRule): string[] {
  const rowLabels = visibleActionRowLabels(nodes, rule);
  return nodes.map((node) => {
    const owner = actionOwner(node);
    const content = owner ? rowLabels.get(owner) : undefined;
    if (!owner || (!content?.length && node === owner)) return rule.own(node);
    return JSON.stringify([
      rule.own(node),
      normaliseIdentityLabels(owner, rule.ownerLabels(owner)),
      content ?? [],
    ]);
  });
}
// List-like containers recycle rows into the same slot; Lists may report
// scrollable=false while doing so.
function insideRecycler(node: UiNode): boolean {
  for (let parent = node.parent; parent; parent = parent.parent)
    if (
      attr(parent, "scrollable") === "true" ||
      /^(List|ListItemGroup|Grid|WaterFlow)$/.test(attr(parent, "type"))
    )
      return true;
  return false;
}
function bindIdentities(nodes: UiNode[]): void {
  const full = actionRowIdentities(nodes, FULL_IDENTITY);
  const fixed = actionRowIdentities(nodes, FIXED_IDENTITY);
  nodes.forEach((node, i) => {
    node.identity = full[i] ?? "";
    const b = node.bounds;
    node.anchor = insideRecycler(node) ? null : JSON.stringify([fixed[i], b.left, b.top, b.right, b.bottom]);
  });
}
function shownLabel(node: UiNode): string {
  // Editor contents are user input, not a label; never echo them.
  return (
    ["text", "description", ...ROTATING]
      .filter((name) => name !== "text" || !editable(node))
      .map((name) => attr(node, name).replace(/\s+/gu, " ").trim())
      .find(Boolean) ?? ""
  );
}
function hiddenOrChrome(node: UiNode): boolean {
  for (let current: UiNode | null = node; current; current = current.parent) {
    if (!visible(current) || /TimeView|Wifi|Battery|Signal/i.test(attr(current, "id"))) return true;
  }
  return false;
}
interface RefDescriptor {
  identity: string;
  anchor: string | null;
  bounds: Bounds;
}
function center(bounds: Bounds): Point {
  return { x: (bounds.left + bounds.right) / 2, y: (bounds.top + bounds.bottom) / 2 };
}
function distance(node: UiNode, point: Point): number {
  const middle = center(node.bounds);
  return Math.hypot(middle.x - point.x, middle.y - point.y);
}
function sameBounds(a: Bounds, b: Bounds): boolean {
  return a.left === b.left && a.top === b.top && a.right === b.right && a.bottom === b.bottom;
}
function uniqueRefs(snapshot: Map<string, RefDescriptor>): Map<string, string | null> {
  const unique = new Map<string, string | null>();
  for (const [ref, descriptor] of snapshot)
    unique.set(descriptor.identity, unique.has(descriptor.identity) ? null : ref);
  return unique;
}

export class Layout {
  nodes: UiNode[];
  space: CoordinateSpace;
  foreground: string | null;
  private remembered: Map<string, RefDescriptor>;
  constructor(nodes: UiNode[], space: CoordinateSpace, remembered = new Map<string, RefDescriptor>()) {
    this.nodes = nodes;
    this.space = space;
    this.remembered = remembered;
    const bundles = new Set(
      nodes
        .filter(visible)
        .map((n) => attr(n, "bundleName"))
        .filter((bundle) => Boolean(bundle) && bundle !== INPUT_METHOD),
    );
    if (bundles.size > 1) bundles.delete(SCENEBOARD);
    this.foreground = bundles.size === 1 ? ([...bundles][0] ?? null) : null;
  }
  resolve(ref: string): UiNode {
    const clean = ref.replace(/^\[|\]$/g, "");
    const current = this.nodes.find((n) => n.ref === clean && visible(n));
    if (current) return current;
    const descriptor = this.remembered.get(clean);
    if (!descriptor) throw this.stale();
    const old = center(descriptor.bounds);
    const nearest = this.nodes
      .filter((n) => n.identity === descriptor.identity && visible(n))
      .sort((a, b) => distance(a, old) - distance(b, old))[0];
    if (nearest) return nearest;
    // Only rotating text changed: the one control with the same anchor (same
    // fixed labels, same exact bounds, outside any recycler) is the old one.
    const anchored = descriptor.anchor
      ? this.nodes.filter((n) => n.anchor === descriptor.anchor && visible(n))
      : [];
    const [only, ...others] = anchored;
    if (only && !others.length) return only;
    throw this.stale(descriptor.bounds);
  }
  private stale(old?: Bounds): Error {
    const message = "Element ref is stale. Observe the UI again.";
    if (!old) return new Error(message);
    // The control that now fills the old slot exactly, else the deepest one under its centre.
    const shown = shownNodes(this.nodes);
    const spot = this.at(center(old)).filter((n) => shown.has(n) && actionable(n));
    const exact = spot.filter((n) => sameBounds(n.bounds, old));
    const here = (exact.length ? exact : spot).sort((a, b) => a.depth - b.depth).at(-1);
    if (!here) return new Error(message);
    // The control itself first (actionOwner(here) === here), then what is on screen inside it.
    const content = [...shown].filter((n) => actionOwner(n) === here);
    const label = content.map(shownLabel).find(Boolean) ?? "";
    // Second line on purpose: the audit log keeps only the first line so screen text is never persisted.
    return new Error(
      `${message}\nNow at that spot: [${here.ref}] ${attr(here, "type") || "View"} ${JSON.stringify(label)}.`,
    );
  }
  find(query: string, clickableOnly = false): UiNode[] {
    const q = normaliseLabel(query).toLowerCase();
    if (!q) return [];
    const ranked: { node: UiNode; rank: number[] }[] = [];
    for (const node of this.nodes) {
      if (!visible(node) || (clickableOnly && !this.actionOwner(node))) continue;
      const rank = this.textRank(node, q);
      if ((rank[0] ?? 3) < 3) ranked.push({ node, rank });
    }
    return ranked.sort((a, b) => compareRanks(a.rank, b.rank)).map((item) => item.node);
  }
  compareText(a: UiNode, b: UiNode, query: string): number {
    const q = normaliseLabel(query).toLowerCase();
    return compareRanks(this.textRank(a, q), this.textRank(b, q));
  }
  private textRank(node: UiNode, query: string): number[] {
    // Search may match editor contents, but the guard never treats them as labels.
    const rank = Math.min(
      3,
      ...[...labels(node), attr(node, "text"), attr(node, "originalText")].map((label) =>
        labelRank(label, query),
      ),
    );
    const b = node.bounds;
    const area =
      Math.max(0, Math.min(b.right, this.space.screenWidth) - Math.max(0, b.left)) *
      Math.max(0, Math.min(b.bottom, this.space.screenHeight) - Math.max(0, b.top));
    return [rank, visible(node) && area > 0 ? 0 : 1, this.actionOwner(node) ? 0 : 1, -area, b.top, b.left];
  }
  actionOwner(node: UiNode): UiNode | null {
    return actionOwner(node);
  }
  at(point: Point): UiNode[] {
    return this.nodes.filter((n) => visible(n) && contains(n.bounds, point));
  }
  describe(node: UiNode): string {
    return this.formatNode(node, false);
  }
  private formatNode(node: UiNode, compact: boolean): string {
    const rect = this.space.bounds(node.bounds);
    const label = compact
      ? (["text", "description", "hint"]
          .map((name) => attr(node, name).replace(/\s+/gu, " ").trim())
          .find(Boolean) ?? "")
      : attr(node, "text") || attr(node, "description");
    const flags = compact
      ? [
          ["clickable", "click"],
          ["longClickable", "longClick"],
          ["scrollable", "scroll"],
        ]
          .filter(([name]) => attr(node, name ?? "") === "true")
          .map(([, flag]) => flag ?? "")
      : ["clickable", "longClickable", "scrollable", "checkable", "checked", "focused", "selected"].filter(
          (name) => attr(node, name) === "true",
        );
    if (compact && (editable(node) || attr(node, "editable") === "true")) flags.push("edit");
    if (!enabled(node)) flags.push("disabled");
    const indent = compact ? "" : "  ".repeat(node.depth);
    const idPart = compact ? "" : ` id=${attr(node, "id")}`;
    return `${indent}[${node.ref}] ${attr(node, "type") || "View"} ${JSON.stringify(label)}${idPart} {${flags.join(",")}} @${rect.left},${rect.top},${rect.right},${rect.bottom}`;
  }
  private renderLines(
    nodes: UiNode[],
    limit: number,
    compact: boolean,
    header: string,
    moreHint: string,
  ): string {
    const lines = nodes.slice(0, limit).map((node) => this.formatNode(node, compact));
    if (nodes.length > limit) lines.push(`(+${nodes.length - limit} more — ${moreHint})`);
    return `${header}\nForeground: ${this.foreground ?? "unknown"}\n${lines.join("\n")}`;
  }
  renderCompact(appOnly = false, max = 150): string {
    const nodes = this.nodes.filter(
      (node) =>
        !hiddenOrChrome(node) &&
        (!appOnly || attr(node, "bundleName") !== SCENEBOARD) &&
        (["text", "description", "hint"].some((name) => attr(node, name).trim()) ||
          ["clickable", "longClickable", "scrollable", "editable"].some(
            (name) => attr(node, name) === "true",
          ) ||
          editable(node)),
    );
    return this.renderLines(
      nodes,
      Math.min(max, 150),
      true,
      `Screenshot grid: ${this.space.width}x${this.space.height}`,
      'call get_ui_tree with detail:"full"',
    );
  }
  render(all = false, appOnly = false, max = 600, invisible = false): string {
    const nodes = this.nodes.filter(
      (n) =>
        (invisible || visible(n)) &&
        (!appOnly || attr(n, "bundleName") !== SCENEBOARD) &&
        (all ||
          labels(n).some(Boolean) ||
          ["clickable", "scrollable", "focused", "checkable"].some((k) => attr(n, k) === "true")),
    );
    return this.renderLines(nodes, max, false, this.space.describe(), "raise max_nodes");
  }
}

export class RefRegistry {
  private recent: Map<string, RefDescriptor>[] = [];
  private counter = 0;
  parse(json: string): Layout {
    const nodes: UiNode[] = [];
    const walk = (value: unknown, depth: number, parent: UiNode | null): void => {
      if (depth > 100 || nodes.length >= 10000) throw new Error("Layout exceeds safety limits.");
      const raw = objectMap(value);
      const attrs = attributes(raw.get("attributes"), parent);
      const bounds = parseBounds(attrs.get("bounds") ?? "[0,0][0,0]");
      const node: UiNode = { ref: "", identity: "", anchor: null, attributes: attrs, bounds, depth, parent };
      nodes.push(node);
      const children = raw.get("children") ?? [];
      if (!Array.isArray(children)) throw new Error("Malformed layout children.");
      for (const child of children) walk(child, depth + 1, node);
    };
    walk(JSON.parse(json) as unknown, 0, null);
    bindIdentities(nodes);
    const root = nodes[0];
    if (root?.bounds.left !== 0 || root.bounds.top !== 0)
      throw new Error("Cannot determine full display bounds.");
    const space = new CoordinateSpace(root.bounds.right, root.bounds.bottom);
    return new Layout(nodes, space, this.remember(nodes));
  }
  private remember(nodes: UiNode[]): Map<string, RefDescriptor> {
    const next = new Map<string, RefDescriptor>();
    const counts = new Map<string, number>();
    for (const node of nodes) counts.set(node.identity, (counts.get(node.identity) ?? 0) + 1);
    const previous = new Map<string, string | null>();
    for (const snapshot of this.recent) {
      for (const [identity, ref] of uniqueRefs(snapshot))
        if (!previous.has(identity)) previous.set(identity, ref);
    }
    for (const node of nodes) {
      const old = counts.get(node.identity) === 1 ? previous.get(node.identity) : undefined;
      node.ref = old ?? `e${++this.counter}`;
      next.set(node.ref, { identity: node.identity, anchor: node.anchor, bounds: node.bounds });
    }
    this.recent = [next, ...this.recent].slice(0, 5);
    const remembered = new Map<string, RefDescriptor>();
    for (const snapshot of this.recent.toReversed()) {
      for (const [ref, descriptor] of snapshot) remembered.set(ref, descriptor);
    }
    return remembered;
  }
}
