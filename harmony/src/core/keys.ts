export type Scope = "read" | "navigate" | "trusted";
export interface ApiKey {
  id: string;
  name: string;
  hash: string;
  scope: Scope;
  createdAt: number;
  expiresAt: number | null;
  revoked: boolean;
}
export interface KeyRepository {
  read(): ApiKey[];
  write(keys: ApiKey[]): void;
}
export interface CryptoAdapter {
  hash(value: string): string;
  equal(a: string, b: string): boolean;
  randomToken(): string;
  id(): string;
}
export type KeyStore = KeyRepository;
export type CryptoPort = CryptoAdapter;
export interface CreatedKey {
  key: ApiKey;
  token: string;
}
export class Keys {
  private store: KeyRepository;
  private crypto: CryptoAdapter;
  private clock: () => number;
  constructor(store: KeyRepository, crypto: CryptoAdapter, clock: () => number = Date.now) {
    this.store = store;
    this.crypto = crypto;
    this.clock = clock;
  }
  create(name: string, scope: string, expiry = ""): CreatedKey {
    if (!name.trim() || name.length > 80 || /[\u0000-\u001f]/.test(name)) throw new Error("Invalid key name.");
    if (!["read", "navigate", "trusted"].includes(scope))
      throw new Error("Scope must be read, navigate, or trusted.");
    const durations = new Map([
      ["1h", 3600000],
      ["1d", 86400000],
      ["30d", 2592000000],
    ]);
    if (expiry && !durations.has(expiry)) throw new Error("Expiry must be 1h, 1d or 30d.");
    const token = this.crypto.randomToken();
    const now = this.clock();
    const key: ApiKey = {
      id: this.crypto.id(),
      name: name.trim(),
      hash: this.crypto.hash(token),
      scope: scope as Scope,
      createdAt: now,
      expiresAt: expiry ? now + (durations.get(expiry) ?? 0) : null,
      revoked: false,
    };
    this.store.write([...this.store.read(), key]);
    return { key, token };
  }
  list(): ApiKey[] {
    return this.store.read();
  }
  revoke(id: string): void {
    const keys = this.store.read();
    const key = keys.find((item) => item.id === id);
    if (!key) throw new Error("Unknown key id.");
    key.revoked = true;
    this.store.write(keys);
  }
  authenticate(token: string): ApiKey | null {
    if (!/^thumbs_[A-Za-z0-9_-]{43}$/.test(token)) return null;
    const hash = this.crypto.hash(token);
    const key = this.store.read().find((item) => this.crypto.equal(item.hash, hash));
    if (!key || key.revoked || (key.expiresAt !== null && key.expiresAt <= this.clock())) return null;
    return key;
  }
  active(id: string): ApiKey | null {
    return (
      this.store
        .read()
        .find((k) => k.id === id && !k.revoked && (k.expiresAt === null || k.expiresAt > this.clock())) ??
      null
    );
  }
}
