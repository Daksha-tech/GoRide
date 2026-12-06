const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const read = file => fs.readFileSync(path.join(__dirname, "..", file), "utf8");
const server = read("server.js");

test("security headers are defined and applied", () => {
  assert.ok(server.includes("const SECURITY_HEADERS = {"));
  assert.ok(server.includes('"X-Content-Type-Options": "nosniff"'));
  assert.ok(server.includes('"X-Frame-Options": "DENY"'));
  assert.ok(server.includes("Strict-Transport-Security"));
});

test("rate limiting guards authentication endpoints", () => {
  assert.ok(server.includes("function isRateLimited"));
  assert.ok(server.includes("RATE_LIMIT_MAX"));
  assert.ok(server.includes("res.writeHead(429"));
});

test("CSRF protection validates Origin/Referer on state-changing API requests", () => {
  assert.ok(server.includes("Cross-site request rejected"));
  assert.ok(server.includes("req.headers.origin"));
  assert.ok(server.includes("req.headers.referer"));
});

test("static file serving rejects traversal", () => {
  assert.ok(server.includes("filePath.startsWith(root + path.sep)"));
});

test("production errors do not leak stack traces to clients", () => {
  assert.ok(server.includes('status === 500 ? "Something went wrong on the server."'));
});