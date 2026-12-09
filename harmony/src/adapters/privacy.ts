import { isIP } from "node:net";

export class Privacy {
  private readonly secrets = new Set<string>();
  private values: string[] = [];

  constructor(initial: string | string[] = []) {
    for (const secret of Array.isArray(initial) ? initial : [initial]) this.add(secret);
  }

  add(secret: string): void {
    const trimmed = secret.trim();
    if (!trimmed || trimmed === "usb") return;
    let changed = false;
    const record = (item: string): void => {
      if (item && !this.secrets.has(item)) {
        this.secrets.add(item);
        changed = true;
      }
    };
    const normalized = trimmed.replaceAll("：", ":");
    const match = /^(?:\[([^\]]+)\]|([^:]+)):(\d+)$/.exec(normalized);
    const host = match?.[1] ?? match?.[2] ?? "";
    if (host && isIP(host) !== 0) {
      record(trimmed);
      record(normalized);
      record(host);
    } else if (isIP(normalized) !== 0) {
      record(trimmed);
      record(normalized);
    } else {
      const serial = normalized.startsWith("usb:") ? normalized.slice(4) : normalized;
      // Never mask short USB bus IDs (e.g. "1-1", "1-2"), which corrupt ordinary output.
      if (serial.length >= 8) {
        record(trimmed);
        record(serial);
      }
    }
    if (changed) this.values = [...this.secrets].sort((a, b) => b.length - a.length);
  }

  mask(value: string): string {
    let result = value;
    for (const secret of this.values) result = result.split(secret).join("[phone]");
    return result;
  }
}
