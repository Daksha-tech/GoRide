/* End-to-end proof that the admin routes write an admin_action_log row.
 *
 * Loopback only. Boots the real server against a disposable database, points
 * Neon Auth at a local stub that reports "no session", then signs a Neon Auth
 * session cookie for a locally created identity with the same HS256 scheme the
 * app validates in production (lib/neon-auth.js -> getNeonAuthSession). The
 * request is therefore authenticated the way production authenticates it, with
 * no production secret and no production database.
 *
 * Proves, in order:
 *   1. POST /api/auth/link/admin without a session is rejected (401).
 *   2. An authenticated admin request to the same route succeeds (200).
 *   3. The resulting admin_action_log rows are read back from Postgres.
 *
 * Usage: DATABASE_URL=postgresql://...@127.0.0.1:PORT/db npm run e2e:admin-audit
 */
const http = require("http");
const crypto = require("crypto");
const { spawn } = require("child_process");
const { Client } = require("pg");

const COOKIE_SECRET = "local-e2e-cookie-secret-0123456789abcdef";
const ADMIN_SECRET = "local-e2e-admin-session-secret-0123456789";
const ADMIN_NAME = "Local E2E Admin";
const ADMIN_NUMBER = "1000";
const ADMIN_PASSWORD = "local-e2e-admin-password";

function fail(message, detail) {
  console.error("admin audit E2E failed:", message);
  if (detail) console.error(detail);
  process.exit(1);
}

function assertLoopback(rawUrl, label) {
  if (!rawUrl) fail(`${label} is not set.`);
  const host = new URL(rawUrl).hostname;
  if (!["localhost", "127.0.0.1", "::1", "[::1]"].includes(host)) {
    fail(`${label} must point at a loopback database, not "${host}".`);
  }
  if (process.env.NODE_ENV === "production") fail("this harness is for local use only.");
  return rawUrl;
}

function listen(server) {
  return new Promise(resolve => server.listen(0, "127.0.0.1", () => resolve(server.address().port)));
}

async function request(port, path, { method = "GET", body, cookie } = {}) {
  const response = await fetch(`http://127.0.0.1:${port}${path}`, {
    method,
    headers: {
      ...(body ? { "Content-Type": "application/json" } : {}),
      ...(cookie ? { Cookie: cookie } : {})
    },
    body: body ? JSON.stringify(body) : undefined
  });
  const text = await response.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* keep raw text */ }
  return { status: response.status, json, text, setCookie: response.headers.getSetCookie?.() || [] };
}

async function waitForHealth(port, attempts = 60) {
  for (let i = 0; i < attempts; i += 1) {
    try {
      const health = await request(port, "/api/health");
      if (health.status === 200) return health.json;
    } catch { /* not up yet */ }
    await new Promise(resolve => setTimeout(resolve, 250));
  }
  fail("the server did not become healthy");
}

/** Sign a session_data cookie with the same HS256 scheme Neon Auth validates. */
async function mintSessionCookie(authUserId) {
  const { SignJWT } = await import("jose");
  const { NEON_AUTH_SESSION_DATA_COOKIE_NAME } = await import("@neon/auth/server");
  const now = new Date();
  const expiresAt = new Date(now.getTime() + 60 * 60 * 1000);
  const payload = {
    session: {
      id: crypto.randomUUID(),
      token: "local-e2e-session-token",
      userId: authUserId,
      createdAt: now.toISOString(),
      updatedAt: now.toISOString(),
      expiresAt: expiresAt.toISOString()
    },
    user: {
      id: authUserId,
      email: "local.e2e.admin@goride.test",
      emailVerified: true,
      name: ADMIN_NAME,
      createdAt: now.toISOString(),
      updatedAt: now.toISOString()
    }
  };
  const jwt = await new SignJWT(payload)
    .setProtectedHeader({ alg: "HS256", typ: "JWT" })
    .setIssuedAt()
    .setExpirationTime(Math.floor(expiresAt.getTime() / 1000))
    .setSubject(authUserId)
    .sign(new TextEncoder().encode(COOKIE_SECRET));
  // trySessionCache requires the session_token cookie name to be present and
  // validates the signed session_data cookie locally.
  return `__Secure-neon-auth.session_token=local-e2e-token; ${NEON_AUTH_SESSION_DATA_COOKIE_NAME}=${jwt}`;
}

async function main() {
  const databaseUrl = assertLoopback(process.env.DATABASE_URL, "DATABASE_URL");
  const authUserId = crypto.randomUUID();

  // Local Neon Auth stand-in: reports "no session" for any unsigned request.
  const authStub = http.createServer((req, res) => {
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ session: null, user: null }));
  });
  const authPort = await listen(authStub);

  const port = 3200 + Math.floor(Math.random() * 200);
  const child = spawn(process.execPath, ["server.js"], {
    cwd: `${__dirname}/..`,
    env: {
      ...process.env,
      HOST: "127.0.0.1",
      APP_PORT: String(port),
      DATABASE_URL: databaseUrl,
      DATABASE_URL_UNPOOLED: databaseUrl,
      NEON_AUTH_BASE_URL: `http://127.0.0.1:${authPort}`,
      NEON_AUTH_COOKIE_SECRET: COOKIE_SECRET,
      GORIDE_ADMIN_SESSION_SECRET: ADMIN_SECRET,
      GORIDE_ADMIN_NAME: ADMIN_NAME,
      GORIDE_ADMIN_NUMBER: ADMIN_NUMBER,
      GORIDE_ADMIN_PASSWORD: ADMIN_PASSWORD,
      GORIDE_ADMIN_AUTH_USER_IDS: authUserId
    },
    stdio: ["ignore", "pipe", "pipe"]
  });
  let serverLog = "";
  child.stdout.on("data", chunk => { serverLog += chunk.toString(); });
  child.stderr.on("data", chunk => { serverLog += chunk.toString(); });

  const stop = () => {
    child.kill();
    authStub.close();
  };
  process.on("exit", () => { try { child.kill(); } catch { /* already gone */ } });

  try {
    await waitForHealth(port);

    // 1. No session at all must still be rejected.
    const anonymous = await request(port, "/api/auth/link/admin", { method: "POST", body: {} });
    if (anonymous.status !== 401) {
      fail(`expected 401 without a session, got ${anonymous.status}`, anonymous.text);
    }
    console.log(`anonymous POST /api/auth/link/admin -> ${anonymous.status} ${anonymous.json?.error || ""}`);

    // 2. Bootstrap the single admin profile through the real admin login.
    const login = await request(port, "/api/admin/login", {
      method: "POST",
      body: { name: ADMIN_NAME, adminNumber: ADMIN_NUMBER, password: ADMIN_PASSWORD }
    });
    if (login.status !== 200) fail(`admin login failed (${login.status})`, login.text);
    console.log(`admin login -> ${login.status} (${login.json?.user?.role})`);

    // 3. Authenticated, allowlisted identity links the admin profile.
    const cookie = await mintSessionCookie(authUserId);
    const link = await request(port, "/api/auth/link/admin", { method: "POST", body: {}, cookie });
    if (link.status !== 200) {
      fail(`authenticated link failed (${link.status})`, `${link.text}\n--- server log ---\n${serverLog}`);
    }
    console.log(`authenticated POST /api/auth/link/admin -> ${link.status} ${JSON.stringify(link.json)}`);

    // 4. The review route must write its own row through the same helper.
    const adminCookie = login.setCookie.map(value => value.split(";")[0]).join("; ");
    const applicationId = "E2E-AUDIT-" + Date.now();
    const seedClient = new Client({ connectionString: databaseUrl });
    await seedClient.connect();
    await seedClient.query(
      `insert into driver_applications (id, phone, name, vehicle, subscription_plan, status)
       values ($1, '+15550008888', 'Audit E2E Driver', 'Bike', 'demo_free', 'pending')`,
      [applicationId]
    );
    await seedClient.end();
    const review = await request(port, `/api/applications/${applicationId}`, {
      method: "PATCH",
      body: { status: "approved", note: "Approved by the admin audit E2E." },
      cookie: adminCookie
    });
    if (review.status !== 200) fail(`admin review failed (${review.status})`, review.text);
    console.log(`admin PATCH /api/applications/${applicationId} -> ${review.status}`);

    // 5. Read the audit rows straight from Postgres.
    const client = new Client({ connectionString: databaseUrl });
    await client.connect();
    const reviewRows = await client.query(
      `select id, actor_user_id, actor_label, action, target_id, before_state, after_state
         from admin_action_log where action = 'application.review' and target_id = $1`,
      [applicationId]
    );
    console.log(`admin_action_log rows for the review: ${reviewRows.rowCount}`);
    for (const row of reviewRows.rows) console.log(JSON.stringify(row));
    if (reviewRows.rowCount !== 1) fail(`expected one review audit row, found ${reviewRows.rowCount}`);
    const rows = await client.query(
      `select id, actor_user_id, actor_label, action, target_table, target_id,
              before_state, after_state, created_at
         from admin_action_log where action = 'admin.link' order by id`
    );
    console.log(`admin_action_log rows with action "admin.link": ${rows.rowCount}`);
    for (const row of rows.rows) console.log(JSON.stringify(row));
    const identity = await client.query(
      `select id, name, phone, role, (neon_auth_user_id = $1) as linked_to_e2e_identity
         from users where role = 'admin'`,
      [authUserId]
    );
    console.log("admin profile:", JSON.stringify(identity.rows[0]));
    await client.end();

    if (rows.rowCount !== 1) fail(`expected exactly one admin.link audit row, found ${rows.rowCount}`);
    if (rows.rows[0].actor_user_id !== identity.rows[0]?.id) {
      fail("audit row actor_user_id does not reference the admin GoRide profile");
    }
    if (rows.rows[0].after_state?.authUserId !== authUserId) {
      fail("audit row does not record the authenticated Neon Auth identity");
    }
    if (!identity.rows[0]?.linked_to_e2e_identity) fail("admin profile was not linked to the identity");

    stop();
    console.log("\nAdmin audit E2E passed.");
    process.exit(0);
  } catch (error) {
    stop();
    fail(error.message, serverLog);
  }
}

main().catch(error => fail(error.message));
