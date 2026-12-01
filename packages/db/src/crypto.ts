import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { isProd } from "@wapsi/config";

/**
 * PII protection (ADR-009). Phone numbers are stored as AES-256-GCM ciphertext plus a
 * peppered HMAC for lookups. Keys come from the environment / secrets manager.
 * Format: v<keyVersion>:<base64url(iv | tag | ciphertext)>
 */

const DEV_KEY = Buffer.alloc(32, 7).toString("base64");
const DEV_PEPPER = "dev-only-pepper-do-not-use-in-prod";

function key(): { version: string; key: Buffer } {
  const raw = process.env.PII_ENC_KEY ?? (isProd() ? undefined : DEV_KEY);
  if (!raw) throw new Error("PII_ENC_KEY is required");
  const k = Buffer.from(raw, "base64");
  if (k.length !== 32) throw new Error("PII_ENC_KEY must be 32 bytes, base64-encoded");
  return { version: process.env.PII_KEY_VERSION ?? "1", key: k };
}

function pepper(): string {
  const p = process.env.PII_HASH_PEPPER ?? (isProd() ? undefined : DEV_PEPPER);
  if (!p) throw new Error("PII_HASH_PEPPER is required");
  return p;
}

export function encryptPII(plaintext: string): string {
  const { version, key: k } = key();
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", k, iv);
  const ct = Buffer.concat([c.update(plaintext, "utf8"), c.final()]);
  return `v${version}:${Buffer.concat([iv, c.getAuthTag(), ct]).toString("base64url")}`;
}

export function decryptPII(stored: string): string {
  const m = /^v(\d+):(.+)$/.exec(stored);
  if (!m) throw new Error("unrecognised ciphertext format");
  const { key: k } = key(); // single active key in Phase 1; rotation reads old keys by version
  const buf = Buffer.from(m[2]!, "base64url");
  const d = createDecipheriv("aes-256-gcm", k, buf.subarray(0, 12));
  d.setAuthTag(buf.subarray(12, 28));
  return Buffer.concat([d.update(buf.subarray(28)), d.final()]).toString("utf8");
}

export function lookupHash(value: string): string {
  return createHmac("sha256", pepper()).update(value).digest("hex");
}

export function sha256(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

export function randomToken(bytes = 32): string {
  return randomBytes(bytes).toString("base64url");
}

export function constantTimeEqual(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

/** 6-digit numeric OTP using rejection-free modulo on 32 random bits (bias < 1e-3, acceptable for OTP). */
export function numericOtp(digits = 6): string {
  const n = randomBytes(4).readUInt32BE(0) % 10 ** digits;
  return n.toString().padStart(digits, "0");
}

/** Stateless signed token: base64url(payload).sig. Used for guest wallet links. */
export function signToken(payload: string, secret: string): string {
  const body = Buffer.from(payload).toString("base64url");
  const sig = createHmac("sha256", secret).update(body).digest("base64url").slice(0, 22);
  return `${body}.${sig}`;
}

export function verifyToken(token: string, secret: string): string | null {
  const [body, sig] = token.split(".");
  if (!body || !sig) return null;
  const expected = createHmac("sha256", secret).update(body).digest("base64url").slice(0, 22);
  if (!constantTimeEqual(sig, expected)) return null;
  return Buffer.from(body, "base64url").toString("utf8");
}
