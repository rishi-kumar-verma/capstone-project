import { describe, expect, test } from "@jest/globals";
import { hashPassword, verifyPassword } from "./passwords.js";

describe("password hashing", () => {
  test("round trip", () => {
    const stored = hashPassword("correct horse battery staple");
    expect(stored).toMatch(/^scrypt\$16384\$8\$1\$[A-Za-z0-9_-]+\$[A-Za-z0-9_-]+$/);
    expect(verifyPassword("correct horse battery staple", stored)).toBe(true);
  });

  test("a wrong password fails", () => {
    expect(verifyPassword("wrong", hashPassword("right"))).toBe(false);
  });

  test("the same password hashes differently each time (random salt)", () => {
    expect(hashPassword("same")).not.toBe(hashPassword("same"));
  });

  test.each([
    ["empty", ""],
    ["wrong scheme", "bcrypt$16384$8$1$c2FsdA$aGFzaA"],
    ["too few parts", "scrypt$16384$8$1$c2FsdA"],
    ["non-numeric cost", "scrypt$abc$8$1$c2FsdA$aGFzaA"],
    ["cost not a power of two", "scrypt$1000$8$1$c2FsdA$aGFzaA"],
    ["cost too high", "scrypt$4194304$8$1$c2FsdA$aGFzaA"],
    ["empty hash", "scrypt$16384$8$1$c2FsdA$"],
  ])("a malformed stored value (%s) fails without throwing", (_name, stored) => {
    expect(verifyPassword("anything", stored)).toBe(false);
  });
});
