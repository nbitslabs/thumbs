import { contains, type Point } from "./coordinates.ts";
import type { Scope } from "./keys.ts";
import type { Layout, UiNode } from "./layout.ts";
import {
  attr,
  credentialAttribute,
  editable,
  focusedEditor,
  labels,
  searchField,
  visible,
} from "./layout.ts";
import type { InputKind, Readiness } from "./ports.ts";
import type { Approval } from "./risky-actions.ts";
import { DenyRisky, riskyMatch } from "./risky-actions.ts";

export const SETTINGS = "com.huawei.hmos.settings";
const protectedPrefixes = [
  "entry_toggle_development",
  "entry_id_recall_usb_authorize",
  "entry_id_system_wireless_commissioning",
  "entry_toggle_usb",
  "entry_toggle_charge_temperature",
  "entry_toggle_automatic_system_update",
  "text_title_#sub_header#-usb_debug_group",
  "entry_id_insight_intent_settings",
  "entry_title_insight_intent_settings",
  "entry_text_insight_intent_settings",
  "entry_symbolIcon_insight_intent_settings",
  "entry_toggle_real_time_refresh_rate",
  "entry_title_recall_usb_authorize",
  "entry_title_system_wireless_commissioning",
  "entry_text_system_wireless_commissioning",
  "entry_symbolIcon_system_wireless_commissioning",
  "entry_toggle_sunlight_readability",
  "entry_toggle_debug_system_trace",
];
export function isDraftInput(kind: InputKind): boolean {
  return kind === "text" || kind === "select_all" || kind === "delete";
}
const credentialKinds = new Map<string, RegExp>([
  ["password", /password|passcode|密码|口令/i],
  ["PIN", /\bpin\b/i],
  ["code", /\b(?:otp|2fa)\b|(?:verification|security)\s*code|one\s*time\s*code|动态码|验证码|安全码/i],
  ["card", /\b(?:cvv|cvc)\b/i],
]);
const plainInputType = /^(?:(?:Text)?InputType\.)?(?:Normal|Text|Search|Number|PhoneNumber|Email|URL)$/i;
export interface GuardContext {
  scope?: Scope;
  layout: Layout;
  inputKind: InputKind;
  targets: UiNode[];
  points: Point[];
}
export class Guard {
  private allowed: Set<string>;
  private approval: Approval;
  constructor(allowed: Iterable<string> = [SETTINGS], approval: Approval = new DenyRisky()) {
    this.allowed = new Set(allowed);
    this.approval = approval;
  }
  scope(): string {
    return [...this.allowed].join(", ") || "none";
  }
  checkReadiness(state: Readiness): void {
    if (state.locked !== false || state.awake !== true) {
      throw new Error(
        "Phone is locked, asleep, or state is unknown. Ask the owner to unlock and wake it. Never enter a PIN or code.",
      );
    }
  }
  checkPage(context: { launchBundle?: string; layout: Layout; scope?: Scope }): void {
    const { layout, launchBundle, scope = "navigate" } = context;
    if (launchBundle !== undefined) {
      this.checkLaunchBundle(launchBundle, scope);
      return;
    }
    if (scope !== "trusted" && (!layout.foreground || !this.allowed.has(layout.foreground))) {
      throw new Error(`Control is restricted to allow-listed foreground apps (${this.scope()}).`);
    }
    this.checkProtectedPage(layout);
    this.checkSecretEntry(layout);
    for (const field of layout.nodes.filter(
      (node) => visible(node) && editable(node) && attr(node, "focused") === "true",
    ))
      this.checkCredentials(field);
  }
  check(context: GuardContext): void {
    const { layout, inputKind, targets, scope = "navigate" } = context;
    if (inputKind === "key") {
      if (scope !== "trusted") this.checkSearchSubmit(layout);
      return;
    }
    if (isDraftInput(inputKind)) {
      for (const field of targets) {
        this.checkCredentials(field);
        if (attr(field, "focused") !== "true" || !editable(field))
          throw new Error("Typing requires a focused editable field. Observe and target a field first.");
      }
      return;
    }
    if (scope === "trusted") return;
    if (inputKind === "swipe") {
      const [from, to] = context.points;
      const inStartTarget = Boolean(to && targets.some((node) => contains(node.bounds, to)));
      if (!from || !to || (Math.hypot(to.x - from.x, to.y - from.y) >= 25 && !inStartTarget)) return;
    } else if (inputKind !== "click") {
      return;
    }
    for (const target of targets) this.checkTap(layout, target);
  }
  private checkTap(layout: Layout, target: UiNode): void {
    const actionOwner = layout.actionOwner(target);
    const owner = actionOwner ?? target;
    const ownLabels = labels(owner);
    // Unlabeled controls may render their action label in nested text or icons.
    if (!attr(owner, "text") && !attr(owner, "description")) {
      const included = new Set<UiNode>([owner]);
      for (const child of layout.nodes) {
        if (!child.parent || !included.has(child.parent) || !visible(child)) continue;
        included.add(child);
        ownLabels.push(...labels(child));
      }
    }
    for (const label of ownLabels) {
      const reason = riskyMatch(label, layout, owner);
      if (!reason || this.approval.allowRisky(reason)) continue;
      throw new Error(
        `Risky action refused ("${reason}") for allow-listed apps (${this.scope()}). Stop and tell the owner; never pay.`,
      );
    }
  }

  checkSearchSubmit(layout: Layout): void {
    const field = focusedEditor(layout);
    if (!searchField(field))
      throw new Error("Submission requires a focused search field. Message submission stays refused.");
    this.checkCredentials(field);
  }
  private checkProtectedPage(layout: Layout): void {
    // Fail closed for every action on a protected page, including coordinate gestures and typing.
    if (
      layout.nodes.some(
        (n) =>
          visible(n) &&
          (protectedPrefixes.some((prefix) => attr(n, "id").startsWith(prefix)) ||
            (attr(n, "type") === "Text" &&
              isPageTitle(n) &&
              labels(n).some((label) =>
                /^(开发者选项|无线调试|developer options|wireless debugging)$/i.test(label.trim()),
              ))),
      )
    ) {
      throw new Error(
        'Protected page ("developer options"): debugging controls are on screen. Stop and tell the owner. Only Back/Home are allowed.',
      );
    }
  }
  private checkSecretEntry(layout: Layout): void {
    const digits = new Set<string>();
    let digitNodes = 0;
    const secret = layout.nodes.filter(visible).some((node) => {
      if (attr(node, "clickable") === "true") {
        const digitLabels = labels(node).filter((label) => /^[0-9]$/.test(label));
        if (digitLabels.length) digitNodes++;
        for (const digit of digitLabels) digits.add(digit);
      }
      if (
        attr(node, "type") === "Text" &&
        labels(node).some((label) =>
          /请输入(支付)?密码|输入支付密码|支付密码|请输入验证码|输入验证码|短信验证码|指纹支付|面容支付|Enter (payment )?password|Enter (verification )?code/i.test(
            label,
          ),
        )
      )
        return true;
      return (
        editable(node) &&
        [
          ...labels(node),
          attr(node, "type"),
          ...[...node.attributes]
            .filter(([name]) => credentialAttribute(name) === "inputType")
            .map(([, value]) => value),
        ].some((label) => credentialKind(label) !== null)
      );
    });
    if (secret || (digitNodes >= 10 && digits.size === 10)) {
      throw new Error(
        "Secret entry on screen (payment/verification code). The owner must type it. Only Back/Home are allowed.",
      );
    }
  }
  checkLaunchBundle(bundle: string, scope: Scope = "navigate"): void {
    if (scope !== "trusted" && !this.allowed.has(bundle))
      throw new Error("Opening this app is outside the allow-list.");
  }
  private checkCredentials(node: UiNode): void {
    for (const label of [...labels(node), attr(node, "type")]) {
      this.checkCredentialLabel(label);
    }
    for (const [name, value] of node.attributes) {
      const flag = credentialAttribute(name);
      if (flag === "password" && !["false", "0"].includes(value.trim().toLowerCase())) {
        throw new Error("Protected password field. Ask the owner to act.");
      }
      if (flag === "inputType") {
        this.checkCredentialLabel(value);
        // Numeric enums and unknown names cannot be verified as non-secret.
        if (!plainInputType.test(value)) {
          throw new Error("Protected credential field: unrecognized inputType. Ask the owner to act.");
        }
      }
    }
  }
  private checkCredentialLabel(label: string): void {
    const kind = credentialKind(label);
    if (kind) throw new Error(`Protected ${kind} field. Ask the owner to act.`);
  }
}
function isPageTitle(node: UiNode): boolean {
  let ancestor: UiNode | null = node;
  while (ancestor) {
    if (attr(ancestor, "clickable") === "true" || attr(ancestor, "longClickable") === "true") return false;
    ancestor = ancestor.parent;
  }
  return true;
}
function credentialKind(label: string): string | null {
  const words = label
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/([A-Z])([A-Z][a-z])/g, "$1 $2")
    .replace(/[_-]+/g, " ");
  for (const [kind, pattern] of credentialKinds) {
    if (pattern.test(words)) return kind;
  }
  return null;
}
