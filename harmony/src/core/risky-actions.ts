import type { Layout, UiNode } from "./layout.ts";
import { attr, focusedEditor, labels, searchField, visible } from "./layout.ts";

const phrases = [
  "send",
  "发送",
  "pay",
  "支付",
  "付款",
  "立即支付",
  "去支付",
  "提交订单",
  "下单",
  "立即购买",
  "去结算",
  "确认收货",
  "购买",
  "book",
  "预订",
  "确认订单",
  "delete",
  "删除",
  "清空",
  "transfer",
  "转账",
  "红包",
  "call",
  "拨打",
  "语音通话",
  "视频通话",
  "post",
  "发布",
  "uninstall",
  "卸载",
  "reset",
  "重置",
  "恢复出厂",
  "log out",
  "退出登录",
  "注销",
  "submit",
  "enter",
].sort((a, b) => b.length - a.length);
function normalizeLabel(label: string): string {
  return label
    .normalize("NFKC")
    .toLowerCase()
    .trim()
    .replace(/\s*\(\s*\d+\s*(?:s|秒)?\s*\)[\p{P}\s]*$/u, "")
    .replace(/\p{P}/gu, " ")
    .replace(/\s+/gu, " ")
    .trim();
}
function dialogText(layout: Layout, owner: UiNode): string {
  let dialog: UiNode | null = owner;
  while (dialog && !/^(Dialog|Popup|Sheet|BindSheet)$/i.test(attr(dialog, "type"))) dialog = dialog.parent;
  if (!dialog) return "";
  const content: string[] = [];
  const included = new Set<UiNode>([dialog]);
  for (const node of layout.nodes) {
    if (node !== dialog && (!node.parent || !included.has(node.parent))) continue;
    if (!visible(node)) continue;
    included.add(node);
    content.push(...labels(node));
  }
  return content.join(" ");
}
function searchSubmission(layout: Layout, owner: UiNode): boolean {
  if (searchField(owner) || labels(owner).some((value) => /search|搜索/i.test(value))) return true;
  try {
    return searchField(focusedEditor(layout));
  } catch {
    return false;
  }
}
function bracketedLabels(text: string): string[] {
  const candidates = [text];
  const closing = new Map([
    ["(", ")"],
    ["[", "]"],
    ["【", "】"],
    ["{", "}"],
  ]);
  const opened: { start: number; close: string }[] = [];
  for (let index = 0; index < text.length; index++) {
    const char = text[index] ?? "";
    const close = closing.get(char);
    if (close) opened.push({ start: index + 1, close });
    else if (char === opened.at(-1)?.close) {
      const part = opened.pop();
      if (part) candidates.push(text.slice(part.start, index));
    }
  }
  return candidates;
}
export function riskyMatch(label: string, layout: Layout, owner: UiNode): string | null {
  // Sales counts describe other shoppers, rather than an action to perform.
  if (/^[\d.,]+\s*[万千+]*\s*人(?:已)?(?:付款|购买|收货)$/u.test(label.normalize("NFKC").trim())) return null;
  for (const candidate of bracketedLabels(label.normalize("NFKC"))) {
    const reason = matchAction(candidate, layout, owner);
    if (reason) return reason;
  }
  return null;
}
function matchAction(label: string, layout: Layout, owner: UiNode): string | null {
  const text = normalizeLabel(label);
  // Decoration affects length, but must not hide a risky phrase inside brackets.
  const action = normalizeLabel(
    label
      .normalize("NFKC")
      .replace(/\([^)]*\)|\[[^\]]*\]|【[^】]*】|\{[^}]*\}/gu, " ")
      .replace(/[\p{Sc}\p{N}]+(?:[.,]\p{N}+)*/gu, " "),
  );
  // Measure and match the same undecorated text; bracket contents are matched as their own candidates.
  const short = /\p{Script=Han}/u.test(action)
    ? [...action.replace(/\s/gu, "")].length <= 6
    : /\p{Script=Latin}/u.test(action) && action.split(/\s+/u).length <= 3;
  const context = ["确定", "确认", "ok"].includes(text) ? normalizeLabel(dialogText(layout, owner)) : action;
  const reason =
    phrases.find((phrase) => {
      if (!short && !action.startsWith(phrase)) return false;
      return /^[a-z ]+$/.test(phrase)
        ? new RegExp(`(?<![\\p{L}\\p{N}])${phrase}(?![\\p{L}\\p{N}])`, "u").test(context)
        : context.includes(phrase);
    }) ?? null;
  if (reason === "submit" || reason === "enter") return searchSubmission(layout, owner) ? null : reason;
  return reason;
}

export interface Approval {
  allowRisky(reason: string): boolean;
}
export class DenyRisky implements Approval {
  allowRisky(_reason: string): boolean {
    return false;
  }
}
