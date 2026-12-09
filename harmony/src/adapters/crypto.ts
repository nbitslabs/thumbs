import { createHash, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import type { CryptoAdapter } from "../core/keys.ts";

export class NodeCrypto implements CryptoAdapter {
  hash(value: string): string {
    return createHash("sha256").update(value).digest("hex");
  }

  equal(a: string, b: string): boolean {
    const left = Buffer.from(a);
    const right = Buffer.from(b);
    return left.length === right.length && timingSafeEqual(left, right);
  }

  randomToken(): string {
    return `thumbs_${randomBytes(32).toString("base64url")}`;
  }

  id(): string {
    return randomUUID();
  }
}
