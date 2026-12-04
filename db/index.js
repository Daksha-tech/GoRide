/* Postgres connection pool + schema bootstrap for GoRide. */
const fs = require("fs");
const path = require("path");
const { Pool } = require("pg");
const { loadEnv } = require("../lib/env");
const { hashPassword } = require("../lib/passwords");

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
  connectionTimeoutMillis: 15000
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

const DEMO_ADMIN = {
  name: "Daksha Mishra",
  phone: "1000",
  password: "1000",
  role: "admin"
};

async function seedAdmin() {
  const existing = await query("select id from users where phone = $1 and role = 'admin'", [
    DEMO_ADMIN.phone
  ]);
  if (existing.rowCount) return;

  await query(
    `insert into users (name, phone, role, password_hash)
     values ($1, $2, $3, $4)
     on conflict (phone, role) do nothing`,
    [DEMO_ADMIN.name, DEMO_ADMIN.phone, DEMO_ADMIN.role, hashPassword(DEMO_ADMIN.password)]
  );
}

async function init() {
  const schema = fs.readFileSync(path.join(__dirname, "schema.sql"), "utf8");
  await query(schema);
  await seedAdmin();
  await query("delete from sessions where expires_at <= now()");
}

module.exports = { pool, query, withClient, init };
