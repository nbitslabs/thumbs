export function booleanField(text: string, field: string): boolean | null {
  const values = [...text.matchAll(new RegExp(`\\b${field}\\s*[:=]?\\s*(true|false)\\b`, "gi"))].map(
    (match) => match[1]?.toLowerCase(),
  );
  const unique = new Set(values);
  return unique.size === 1 ? unique.has("true") : null;
}
export function lockState(text: string): boolean | null {
  const screen = booleanField(text, "screenLocked");
  const device = booleanField(text, "deviceLocked");
  return screen === true || device === true ? true : screen === false && device === false ? false : null;
}
export function powerState(text: string): boolean | null {
  const state = /Current State:\s*([A-Z_]+)/i.exec(text)?.[1]?.toUpperCase();
  return state === "AWAKE"
    ? true
    : ["ASLEEP", "INACTIVE", "SLEEP", "SUSPEND"].includes(state ?? "")
      ? false
      : null;
}
export interface Battery {
  level: number | null;
  charging: boolean | null;
}
export function batteryState(text: string): Battery {
  const match = /\b(?:battery\s*)?(?:level|capacity|soc)\s*[:=]\s*(\d+)\b/i.exec(text);
  const value = match ? Number(match[1]) : NaN;
  const charge = /\b(?:charging|chargeState|charge state)\s*[:=]\s*([^\r\n]+)/i
    .exec(text)?.[1]
    ?.trim()
    .toLowerCase();
  return {
    level: value >= 0 && value <= 100 ? value : null,
    charging: ["true", "charging", "full", "enabled"].includes(charge ?? "")
      ? true
      : ["false", "discharging", "not charging", "disabled"].includes(charge ?? "")
        ? false
        : null,
  };
}
