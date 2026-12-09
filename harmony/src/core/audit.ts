import type { Point } from "./coordinates.ts";
import type { ApiKey } from "./keys.ts";
import type { Args } from "./value.ts";
export interface SafeArgs {
  ref?: string;
  observe?: string;
  key?: string;
  x?: number;
  y?: number;
  text?: string;
}
export interface ActionAudit {
  foregroundApp: string | null;
  points: Point[];
  refusalReason?: string;
  errorMessage?: string;
}
export interface AuditRecord extends ActionAudit {
  time: string;
  keyId: string;
  keyName: string;
  tool: string;
  args: SafeArgs;
  result: "intent" | "ok" | "error";
}
export interface AuditSink {
  append(record: AuditRecord): void;
}
export function auditRecord(
  key: ApiKey,
  tool: string,
  args: Args,
  ok: boolean | "intent",
  now: number,
  context: ActionAudit = { foregroundApp: null, points: [] },
): AuditRecord {
  return {
    points: context.points,
    foregroundApp:
      context.foregroundApp && /^[a-zA-Z][\w]*(?:\.[\w]+)+$/.test(context.foregroundApp)
        ? context.foregroundApp
        : null,
    ...(context.refusalReason ? { refusalReason: context.refusalReason } : {}),
    ...(context.errorMessage ? { errorMessage: auditErrorMessage(context.errorMessage) } : {}),
    time: new Date(now).toISOString(),
    keyId: key.id,
    keyName: key.name,
    tool,
    args: safeArgs(tool, args),
    result: ok === "intent" ? "intent" : ok ? "ok" : "error",
  };
}

function safeArgs(tool: string, args: Args): SafeArgs {
  const safe: SafeArgs = {};
  const value = args.values.get("key");
  const commandKey = typeof value === "string" ? value.toLowerCase() : "";
  if (tool === "press_key" && ["back", "home"].includes(commandKey)) safe.key = commandKey;
  const ref = args.values.get("ref");
  const observe = args.values.get("observe");
  const x = args.values.get("x");
  const y = args.values.get("y");
  if (typeof ref === "string" && /^\[?e\d+\]?$/.test(ref)) safe.ref = ref;
  if (typeof observe === "string" && ["none", "tree", "screenshot", "both"].includes(observe))
    safe.observe = observe;
  if (typeof x === "number" && Number.isFinite(x)) safe.x = x;
  if (typeof y === "number" && Number.isFinite(y)) safe.y = y;
  if (args.has("text") || args.has("target_text") || args.has("query")) safe.text = "[redacted]";
  return safe;
}

// Keep a stable category alongside the server's diagnostic message.
export function refusalReason(error: unknown): string {
  const message = error instanceof Error ? error.message : "";
  if (message.startsWith("Risky action refused")) return "risky action";
  if (message.startsWith("Protected page")) return "protected developer page";
  if (/^Protected .*field/.test(message)) return "protected credential field";
  if (/cancelled|timed out/.test(message)) return "request cancelled or timed out";
  if (/allow-list/.test(message)) return "outside allow-list";
  if (/locked|asleep|wake/.test(message)) return "phone not ready";
  return "action refused or failed";
}

// Server error text only: later lines can list on-screen candidates and parser errors can quote screen data,
// and the audit log must never persist screen content.
function auditErrorMessage(message: string): string {
  const first = message.split("\n", 1)[0] ?? "";
  return /is not valid JSON|Unexpected token|Unexpected end of JSON/.test(first)
    ? "Layout data could not be parsed."
    : first;
}
