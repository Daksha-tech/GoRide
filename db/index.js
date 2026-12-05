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
    "DATABASE_URL is not set. Copy .env.example to .env and paste your Neon pooled connection string."
  );
}

const poolOptions = {
  max: Number(process.env.PG_POOL_MAX || 5),
  idleTimeoutMillis: 30000,
  connectionTimeoutMillis: Number(process.env.PG_CONNECT_TIMEOUT_MS || 15000),
  statement_timeout: Number(process.env.PG_STATEMENT_TIMEOUT_MS || 15000),
  application_name: "goride"
};

const pool = new Pool({ connectionString, ...poolOptions });
const unpooledConnectionString = process.env.DATABASE_URL_UNPOOLED;
const migrationPool = unpooledConnectionString
  ? new Pool({ connectionString: unpooledConnectionString, ...poolOptions })
  : pool;

pool.on("error", error =>
  console.error("Unexpected Postgres pool error:", error.message)
);
if (migrationPool !== pool) {
  migrationPool.on("error", error =>
    console.error("Unexpected Postgres migration-pool error:", error.message)
  );
} else if (/-pooler\./i.test(connectionString)) {
  console.warn(
    "[db] DATABASE_URL is pooled. Set DATABASE_URL_UNPOOLED to Neon's direct URL for schema migrations."
  );
}

const query = (text, params) => pool.query(text, params);

async function withPoolClient(targetPool, fn) {
  const client = await targetPool.connect();
  try {
    return await fn(client);
  } finally {
    client.release();
  }
}

const withClient = fn => withPoolClient(pool, fn);
const migrationDb = {
  query: sql => migrationPool.query(sql),
  withClient: fn => withPoolClient(migrationPool, fn)
};

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const TRANSIENT_CODES = new Set([
  "ECONNREFUSED", "ECONNRESET", "ENOTFOUND", "EAI_AGAIN", "ETIMEDOUT",
  "08000", "08001", "08006", "53300", "57P03"
]);

function isTransient(error) {
  if (!error) return false;
  if (TRANSIENT_CODES.has(error.code)) return true;
  return /timeout|terminated|starting up|not yet accepting|connection is closed/i.test(
    error.message || ""
  );
}

async function withRetry(label, fn, attempts = 3) {
  let lastError;
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    try {
      return await fn();
    } catch (error) {
      lastError = error;
      if (attempt === attempts || !isTransient(error)) throw error;
      const wait = 500 * 2 ** (attempt - 1);
      console.warn(
        `[db] ${label} failed (${error.code || error.message}); retrying in ${wait}ms`
      );
      await sleep(wait);
    }
  }
  throw lastError;
}

const DEMO_ADMIN = {
  name: "Daksha Mishra",
  phone: "1000",
  password: "1000"
};

function adminSeedConfig() {
  if (String(process.env.SEED_ADMIN || "true").toLowerCase() === "false") return null;
  const password = process.env.ADMIN_PASSWORD || DEMO_ADMIN.password;
  if (!password) return null;
  if (
    process.env.NODE_ENV === "production" &&
    password === DEMO_ADMIN.password &&
    (process.env.ADMIN_PHONE || DEMO_ADMIN.phone) === DEMO_ADMIN.phone
  ) {
    throw new Error(
      "Refusing to seed the demo admin credentials in production. Set a unique ADMIN_PHONE and strong ADMIN_PASSWORD, or SEED_ADMIN=false."
    );
  }
  return {
    name: process.env.ADMIN_NAME || DEMO_ADMIN.name,
    phone: process.env.ADMIN_PHONE || DEMO_ADMIN.phone,
    password
  };
}

async function seedAdmin() {
  const existing = await query(
    "select id from users where role = 'admin' limit 1"
  );
  if (existing.rowCount) return false;

  const admin = adminSeedConfig();
  if (!admin) return false;

  const inserted = await query(
    `insert into users (name, phone, role, password_hash)
     values ($1, $2, 'admin', $3)
     on conflict (phone, role) do nothing
     returning id`,
    [admin.name, admin.phone, hashPassword(admin.password)]
  );
  if (inserted.rowCount) {
    console.log(`[db] seeded admin "${admin.name}" (${admin.phone})`);
  }
  return Boolean(inserted.rowCount);
}

async function init() {
  const schema = fs.readFileSync(path.join(__dirname, "schema.sql"), "utf8");

  const migrations = await withRetry("schema bootstrap", async () => {
    await migrationDb.query(schema);
    return migrate(migrationDb);
  });

  if (migrations.applied.length) {
    console.log(`[db] applied migrations: ${migrations.applied.join(", ")}`);
  }

  await seedAdmin();
  await query("delete from sessions where expires_at <= now() or revoked_at is not null");
  return { migrations };
}

async function close() {
  if (migrationPool === pool) {
    await pool.end();
  } else {
    await Promise.all([pool.end(), migrationPool.end()]);
  }
}

module.exports = { pool, query, withClient, init, close };
