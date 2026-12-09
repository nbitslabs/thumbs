import { SETTINGS } from "./guard.ts";
import { objectMap } from "./value.ts";

export interface AppEntry {
  names: string[];
  bundle: string;
}

export class Apps {
  private entries: AppEntry[];
  private lookup = new Map<string, string>();
  constructor(entries: unknown = [{ names: ["Settings", "设置"], bundle: SETTINGS }]) {
    if (!Array.isArray(entries)) throw new Error("apps must be an array.");
    this.entries = entries.map((entry) => {
      const map = objectMap(entry);
      const names = map.get("names");
      const bundle = map.get("bundle");
      if (
        map.size !== 2 ||
        typeof bundle !== "string" ||
        !/^[a-zA-Z][a-zA-Z0-9_]*(?:\.[a-zA-Z0-9_]+)+$/.test(bundle) ||
        !Array.isArray(names) ||
        !names.length ||
        names.some((name) => !validName(name))
      )
        throw new Error("Each app needs names and a valid bundle.");
      return { names: names as string[], bundle };
    });
    const bundles = new Set<string>();
    for (const entry of this.entries) {
      const bundleKey = entry.bundle.toLowerCase();
      if (bundles.has(bundleKey)) throw new Error("Duplicate app bundle.");
      bundles.add(bundleKey);
      for (const name of [...entry.names, entry.bundle]) {
        const normalized = name.toLowerCase();
        const existing = this.lookup.get(normalized);
        if (existing && existing !== entry.bundle) throw new Error("Ambiguous app name or bundle.");
        this.lookup.set(normalized, entry.bundle);
      }
    }
    this.entries = this.entries.map((entry) => ({ names: [...entry.names], bundle: entry.bundle }));
  }
  list(): AppEntry[] {
    return this.entries.map((entry) => ({ names: [...entry.names], bundle: entry.bundle }));
  }
  bundles(): string[] {
    return this.entries.map((entry) => entry.bundle);
  }
  describe(): string {
    return this.entries.map((entry) => `${entry.names.join(" / ")} (${entry.bundle})`).join(", ") || "none";
  }
  resolve(name: string, allowUnlisted = false): string {
    const bundle = this.lookup.get(name.trim().toLowerCase());
    if (!bundle && allowUnlisted && /^[a-zA-Z][a-zA-Z0-9_]*(?:\.[a-zA-Z0-9_]+)+$/.test(name)) return name;
    if (!bundle)
      throw new Error(`App is not in your app list (allow-list). Allowed names: ${this.describe()}.`);
    return bundle;
  }
}

function validName(value: unknown): boolean {
  if (typeof value !== "string" || value.length > 80 || !value.trim() || value !== value.trim()) return false;
  return !/[\u0000-\u001f\u007f]/.test(value);
}
