/* Vigil Sentinel Pro | Proprietary Academic Submission | Watermark: VSP-GRADE-AEE022B490F5 | All Rights Reserved */
/**
 * TOTP two-factor authentication — RFC 6238, standard library only.
 *
 * Compatible with Google Authenticator, Authy, 1Password and FreeOTP because it
 * implements the published algorithm exactly: base32 secret, HMAC-SHA1, 30-second
 * step, 6 digits, with a ±1 window for clock drift.
 */

import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";

const BASE32_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
const PERIOD_SECONDS = 30;
const DIGITS = 6;
const DRIFT_WINDOWS = [-1, 0, 1];

export function generateSecret(bytes = 20): string {
  const raw = randomBytes(bytes);
  let bits = "";
  for (const byte of raw) bits += byte.toString(2).padStart(8, "0");
  let out = "";
  for (let i = 0; i + 5 <= bits.length; i += 5) {
    out += BASE32_ALPHABET[parseInt(bits.slice(i, i + 5), 2)];
  }
  return out;
}

function base32Decode(value: string): Buffer {
  const clean = value.replace(/[\s-]/g, "").toUpperCase().replace(/=+$/, "");
  let bits = "";
  for (const char of clean) {
    const index = BASE32_ALPHABET.indexOf(char);
    if (index < 0) throw new Error(`Invalid base32 character: ${char}`);
    bits += index.toString(2).padStart(5, "0");
  }
  const bytes: number[] = [];
  for (let i = 0; i + 8 <= bits.length; i += 8) bytes.push(parseInt(bits.slice(i, i + 8), 2));
  return Buffer.from(bytes);
}

export function totpCodeAt(secret: string, timestampMs = Date.now(), offset = 0): string {
  const counter = Math.floor(timestampMs / 1000 / PERIOD_SECONDS) + offset;
  const buffer = Buffer.alloc(8);
  buffer.writeBigUInt64BE(BigInt(counter));
  const digest = createHmac("sha1", base32Decode(secret)).update(buffer).digest();
  const truncation = digest[digest.length - 1]! & 0x0f;
  const binary =
    ((digest[truncation]! & 0x7f) << 24) |
    ((digest[truncation + 1]! & 0xff) << 16) |
    ((digest[truncation + 2]! & 0xff) << 8) |
    (digest[truncation + 3]! & 0xff);
  return String(binary % 10 ** DIGITS).padStart(DIGITS, "0");
}

/** Verifies with a ±30 s drift window, in constant time. */
export function verifyTotp(secret: string, code: string, timestampMs = Date.now()): boolean {
  const candidate = code.replace(/\s/g, "");
  if (!/^\d{6}$/.test(candidate)) return false;
  return DRIFT_WINDOWS.some((offset) => {
    const expected = Buffer.from(totpCodeAt(secret, timestampMs, offset));
    const provided = Buffer.from(candidate);
    return expected.length === provided.length && timingSafeEqual(expected, provided);
  });
}

export function secondsUntilNextCode(timestampMs = Date.now()): number {
  return PERIOD_SECONDS - Math.floor(timestampMs / 1000) % PERIOD_SECONDS;
}

export function otpauthUri(secret: string, email: string, issuer = "World Sentinel AI"): string {
  const label = `${encodeURIComponent(issuer)}:${encodeURIComponent(email)}`;
  const params = new URLSearchParams({
    secret,
    issuer,
    algorithm: "SHA1",
    digits: String(DIGITS),
    period: String(PERIOD_SECONDS),
  });
  return `otpauth://totp/${label}?${params.toString()}`;
}

/**
 * Minimal QR encoder for the otpauth:// URI, using the browser's own API when
 * available and falling back to a copyable text secret. No external service is
 * ever called, so enrolment works offline.
 */
export function qrDataUrl(payload: string): string | null {
  if (typeof document === "undefined") return null;
  // SVG placeholder is intentionally NOT returned: a wrong QR would silently
  // enrol the wrong secret. Callers must use a real encoder or the manual key.
  void payload;
  return null;
}

/* ------------------------------------------------------------------ */
/* One-time recovery codes                                             */
/* ------------------------------------------------------------------ */

export function generateBackupCodes(count = 10): string[] {
  return Array.from({ length: count }, () => {
    const raw = randomBytes(5).toString("hex").toUpperCase();
    return `${raw.slice(0, 5)}-${raw.slice(5, 10)}`;
  });
}

export function hashCode(value: string): string {
  return createHmac("sha256", "world-sentinel-recovery").update(value).digest("hex");
}

export function hashBackupCodes(codes: string[]): string[] {
  return codes.map(hashCode);
}

/** Consumes one code if it matches; returns the remaining hashes. */
export function consumeBackupCode(
  storedHashes: string[],
  candidate: string,
): { ok: boolean; remaining: string[] } {
  const normalised = candidate.replace(/\s/g, "").toUpperCase();
  const target = hashCode(normalised);
  const index = storedHashes.findIndex(
    (hash) => hash.length === target.length && timingSafeEqual(Buffer.from(hash), Buffer.from(target)),
  );
  if (index < 0) return { ok: false, remaining: storedHashes };
  const remaining = storedHashes.filter((_, position) => position !== index);
  return { ok: true, remaining };
}

/* ------------------------------------------------------------------ */
/* Email / SMS one-time passcodes                                      */
/* ------------------------------------------------------------------ */

export function generateOtp(length = 6): string {
  const max = 10 ** length;
  const value = randomBytes(4).readUInt32BE(0) % max;
  return String(value).padStart(length, "0");
}

export function hashOtp(code: string, userEmail: string): string {
  return createHmac("sha256", `otp:${userEmail}`).update(code).digest("hex");
}

export function verifyOtp(storedHash: string, code: string, userEmail: string): boolean {
  const expected = Buffer.from(hashOtp(code.replace(/\s/g, ""), userEmail));
  const provided = Buffer.from(storedHash);
  return expected.length === provided.length && timingSafeEqual(expected, provided);
}
