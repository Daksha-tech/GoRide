const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const read = file => fs.readFileSync(path.join(__dirname, "..", file), "utf8");
const server = read("server.js");
const admin = read("public/admin-console.js");
const page = read("public/admin.html");

test("operations overview is admin-only and paginated", () => {
  const start = server.indexOf('route("GET", "/api/admin/overview"');
  const end = server.indexOf('route("GET", "/api/state"', start);
  assert.ok(start >= 0 && end > start, "admin overview route exists before general state route");
  const route = server.slice(start, end);
  assert.match(route, /user\.role !== "admin"/);
  assert.match(route, /limit = Math\.max\(10, Math\.min\(100/);
  assert.match(route, /limit \$3 offset \$4/);
  assert.match(route, /section/);
  assert.match(route, /ride_events/);
  assert.match(route, /application_events/);
  assert.match(route, /account_link_audit/);
});

test("admin overview exposes operational fields, never authentication secrets", () => {
  const start = server.indexOf('route("GET", "/api/admin/overview"');
  const end = server.indexOf('route("GET", "/api/state"', start);
  const route = server.slice(start, end);
  assert.match(route, /select id, name, phone, email, role, created_at/);
  assert.doesNotMatch(route, /password_hash|otp_hash|token_hash|neon_auth_user_id|goride_admin_session/);
  assert.match(route, /onlineDrivers/);
  assert.match(route, /completedFare/);
});

test("admin console escapes displayed values and calls the protected API", () => {
  assert.match(admin, /\/api\/admin\/overview\?/);
  assert.match(admin, /replace\(\/\[&<>/);
  assert.match(admin, /credentials:"same-origin"/);
  assert.match(page, /admin-console\.js/);
  assert.match(page, /adminOpsRows/);
});


test("admin login asks for an administrator name, not a contact phone in its identity field", () => {
  const start = page.indexOf('<section id="adminLoginGate"');
  const end = page.indexOf('</section>', start);
  const gate = page.slice(start, end);
  assert.match(gate, /id="adminName" name="name" type="text"/);
  assert.match(gate, /name: document\.getElementById\("adminName"\)\.value\.trim\(\)/);
  assert.doesNotMatch(gate, /id="adminEmail"[^>]*name="name"/);
  assert.match(gate, /id="adminPhone" name="phone" type="tel"/);
});
