"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const { digestOtp, safeEqualHex, OTP_TTL_SECONDS, MAX_ATTEMPTS } = require("../lib/account-linking");

test("account-link OTP digest is bound to identity, challenge and phone", () => {
  const secret = "test-secret-that-is-long-enough-for-hmac";
  const base = { secret, authUserId: "auth-1", challengeId: crypto.randomUUID(), phone: "9841234567", code: "012345" };
  const digest = digestOtp(base);
  assert.match(digest, /^[a-f0-9]{64}$/);
  assert.equal(safeEqualHex(digest, digestOtp(base)), true);
  assert.equal(safeEqualHex(digest, digestOtp({ ...base, code: "999999" })), false);
  assert.equal(safeEqualHex(digest, digestOtp({ ...base, authUserId: "auth-2" })), false);
  assert.equal(safeEqualHex(digest, "not-a-digest"), false);
});

test("account-link OTP policy has a five-minute lifetime and five attempts", () => {
  assert.equal(OTP_TTL_SECONDS, 300);
  assert.equal(MAX_ATTEMPTS, 5);
});
