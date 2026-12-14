// Secure password storage: scrypt with a random salt, stored as `scrypt$N$r$p$salt$hash` (base64url).
import { randomBytes, scryptSync, timingSafeEqual } from "node:crypto";

const N = 16384;
const R = 8;
const P = 1;
const KEY_LENGTH = 32;
// Stored parameters are bounded so a tampered value cannot make verification arbitrarily expensive.
const MIN_N = 2 ** 10;
const MAX_N = 2 ** 20;

export function hashPassword(password: string): string {
  const salt = randomBytes(16);
  const hash = scryptSync(password, salt, KEY_LENGTH, { N, r: R, p: P });
  return ["scrypt", N, R, P, salt.toString("base64url"), hash.toString("base64url")].join("$");
}

/** True when the password matches the stored value. Malformed values never match and never throw. */
export function verifyPassword(password: string, stored: string): boolean {
  const parts = stored.split("$");
  if (parts.length !== 6 || parts[0] !== "scrypt") return false;
  const [n, r, p] = parts.slice(1, 4).map(Number) as [number, number, number];
  const [saltText, hashText] = parts.slice(4) as [string, string];
  const powerOfTwo = Number.isInteger(n) && n > 0 && (n & (n - 1)) === 0;
  if (!powerOfTwo || n < MIN_N || n > MAX_N || !Number.isInteger(r) || !Number.isInteger(p) || r < 1 || r > 16 || p < 1 || p > 4) {
    return false;
  }
  const expected = Buffer.from(hashText, "base64url");
  if (expected.length === 0 || saltText.length === 0) return false;
  const actual = scryptSync(password, Buffer.from(saltText, "base64url"), expected.length, {
    N: n,
    r,
    p,
    maxmem: 256 * n * r + 1024 * 1024,
  });
  return timingSafeEqual(actual, expected);
}
