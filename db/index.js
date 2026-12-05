/* Postgres connection pool + schema bootstrap for GoRide. */
const fs = require("fs");
const path = require("path");
const { Pool } = require("pg");
const { loadEnv } = require("../lib/env");
const { hashPassword } = require("../lib/passwords");
const { migrate } = require("./migrate");

loadEnv();

const connectionString = process.env.DATABASE_URL;
if (!connectionString) {
  throw new Error(
    "DATABASE_URL is not set. Copy .env.example to .env and paste your Postgres connection string."
  );
}

const pool = new Pool({
  connectionString,
  max: Number(process.env.PG_POOL_MAX || 5),
  idleTimeoutMillis: 30000,
  connectionTimeoutMillis: Number(process.env.PG_CONNECT_TIMEOUT_MS || 15000),
  // A hung query must not hang the request (and the demo) with it.
  statement_timeout: Number(process.env.PG_STATEMENT_TIMEOUT_MS || 15000),
  application_name: "goride"
});

pool.on("error", err => console.error("Unexpected Postgres error:", err.message));

const query = (text, params) => pool.query(text, params);

async function withClient(fn) {
  const client = await pool.connect();
  try {
    return await fn(client);
  } finally {
    client.release();
  }
}

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

// Pooled/managed Postgres (Neon) suspends when idle and refuses the first
// connection back; a couple of short retries covers a cold start.
const TRANSIENT_CODES = new Set([
  "ECONNREFUSED",
  "ECONNRESET",
  "ENOTFOUND",
  "EAI_AGAIN",
  "ETIMEDOUT",
  "08000",
  "08001",
  "08006",
  "53300",
  "57P03"
]);

function isTransient(err) {
  if (!err) return false;
  if (TRANSIENT_CODES.has(err.code)) return true;
  return /timeout|terminated|starting up|not yet accepting|connection is closed/i.test(
    err.message || ""
  );
}

async function withRetry(label, fn, attempts = 3) {
  let lastError;
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    try {
      return await fn();
    } catch (err) {
      lastError = err;
      if (attempt === attempts || !isTransient(err)) throw err;
      const wait = 500 * 2 ** (attempt - 1);
      console.warn(
        `[db] ${label} failed (${err.code || err.message}); retrying in ${wait}ms`
      );
      await sleep(wait);
    }
  }
  throw lastError;
}

/* ------------------------------ admin seed ------------------------------ */

/**
 * Admin bootstrap is opt-in. Never seed a publicly documented default password.
 * Existing admin rows can be linked only by a server-configured Neon Auth user ID.
 */
function adminSeedConfig() {
  if (String(process.env.SEED_ADMIN || "false").toLowerCase() === "false") return null;
  const name = process.env.ADMIN_NAME;
  const phone = process.env.ADMIN_PHONE;
  const password = process.env.ADMIN_PASSWORD;
  if (!name || !phone || !password || password.length < 12) {
    throw new Error("Admin bootstrap requires ADMIN_NAME, ADMIN_PHONE and an ADMIN_PASSWORD of at least 12 characters.");
  }
  return { name, phone, password };
}

async function seedAdmin() {
  const admin = adminSeedConfig();
  if (!admin) return false;

  // Insert only when no admin exists: rotating ADMIN_PASSWORD later must not
  // silently overwrite a live account.
  const existing = await query("select id from users where role = 'admin' limit 1");
  if (existing.rowCount) return false;

  const inserted = await query(
    `insert into users (name, phone, role, password_hash)
     values ($1, $2, 'admin', $3)
     on conflict (phone, role) do nothing
     returning id`,
    [admin.name, admin.phone, hashPassword(admin.password)]
  );
  if (inserted.rowCount) {
    console.log(`[db] seeded demo admin "${admin.name}" (${admin.phone})`);
  }
  return Boolean(inserted.rowCount);
}

/* -------------------------------- boot --------------------------------- */

async function init() {
  const schema = fs.readFileSync(path.join(__dirname, "schema.sql"), "utf8");

  const migrations = await withRetry("schema bootstrap", async () => {
    await query(schema);
    return migrate({ query, withClient });
  });

  if (migrations.applied.length) {
    console.log(`[db] applied migrations: ${migrations.applied.join(", ")}`);
  }

  await seedAdmin();
  await query("delete from sessions where expires_at <= now()");

  return { migrations };
}

module.exports = { pool, query, withClient, init };
