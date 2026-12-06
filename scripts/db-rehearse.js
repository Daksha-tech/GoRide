/* Rehearse the migration chain on a disposable Postgres database.
 *
 * Requires REHEARSE_DATABASE_URL pointing at a loopback, throwaway server. It
 * refuses every other host so this can never run the chain against the shared
 * application database. Two scratch databases are created and dropped:
 *
 *   fresh    empty database -> schema.sql + every migration -> db:check, db:smoke
 *   upgrade  001-011 only   -> db:check applies 012+ -> same shape as fresh
 */
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { spawnSync } = require("child_process");
const { Client } = require("pg");
const { readMigrations } = require("../db/migrate");

const ADMIN_URL = process.env.REHEARSE_DATABASE_URL;
const ROOT = path.join(__dirname, "..");
const UPGRADE_SPLIT = "012";

function fail(message) {
  console.error("Rehearsal failed:", message);
  process.exit(1);
}

function assertLoopback(url) {
  if (!url) fail("REHEARSE_DATABASE_URL is not set. Point it at a disposable local Postgres.");
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    fail("REHEARSE_DATABASE_URL is not a valid connection URL.");
  }
  const host = parsed.hostname;
  if (!["localhost", "127.0.0.1", "::1", "[::1]"].includes(host)) {
    fail(`refusing to rehearse on "${host}"; only a loopback database is allowed.`);
  }
  for (const guarded of [process.env.DATABASE_URL, process.env.DATABASE_URL_UNPOOLED]) {
    if (guarded && guarded === url) fail("REHEARSE_DATABASE_URL must not be the application database.");
  }
  return parsed;
}

function withDatabase(baseUrl, name) {
  const parsed = new URL(baseUrl);
  parsed.pathname = "/" + name;
  return parsed.toString();
}

function databaseName(pathname) {
  return pathname.replace(/^\//, "");
}

function runNode(script, databaseUrl, { expectOutput } = {}) {
  const result = spawnSync(process.execPath, [script], {
    cwd: ROOT,
    encoding: "utf8",
    env: { ...process.env, DATABASE_URL: databaseUrl, DATABASE_URL_UNPOOLED: databaseUrl }
  });
  const output = `${result.stdout || ""}${result.stderr || ""}`.trim();
  if (result.status !== 0) {
    console.error(output);
    fail(`${script} exited ${result.status}`);
  }
  if (expectOutput && !output.includes(expectOutput)) {
    console.error(output);
    fail(`${script} did not report "${expectOutput}"`);
  }
  return output;
}

async function createDatabase(admin, name) {
  await admin.query(`drop database if exists "${name}" with (force)`);
  await admin.query(`create database "${name}"`);
}

async function dropDatabase(admin, name) {
  await admin.query(`drop database if exists "${name}" with (force)`);
}

/* Apply schema.sql plus only the migrations before the upgrade split. */
async function seedPreUpgradeDatabase(url) {
  const client = new Client({ connectionString: url });
  await client.connect();
  try {
    await client.query("begin");
    await client.query(fs.readFileSync(path.join(ROOT, "db", "schema.sql"), "utf8"));
    await client.query(
      `create table if not exists schema_migrations (
         version    text primary key,
         applied_at timestamptz not null default now(),
         checksum   text
       )`
    );
    for (const migration of readMigrations()) {
      if (migration.version >= UPGRADE_SPLIT) continue;
      await client.query(migration.sql);
      await client.query(
        "insert into schema_migrations (version, checksum) values ($1, $2)",
        [migration.version, migration.checksum]
      );
    }
    await client.query("commit");
  } catch (error) {
    await client.query("rollback").catch(() => {});
    throw error;
  } finally {
    await client.end();
  }
}

/* Structural fingerprint: columns, indexes, constraints and triggers. */
async function describe(url) {
  const client = new Client({ connectionString: url });
  await client.connect();
  try {
    const columns = await client.query(
      `select table_name || '.' || column_name || ':' || data_type || ':' || is_nullable as entry
         from information_schema.columns where table_schema = 'public' order by entry`
    );
    const indexes = await client.query(
      "select indexname as entry from pg_indexes where schemaname = 'public' order by indexname"
    );
    const constraints = await client.query(
      `select conname as entry from pg_constraint
        where connamespace = 'public'::regnamespace order by conname`
    );
    const triggers = await client.query(
      `select tgname as entry from pg_trigger
        where not tgisinternal and tgrelid::regclass::text not like 'pg_%' order by tgname`
    );
    return {
      columns: columns.rows.map(row => row.entry),
      indexes: indexes.rows.map(row => row.entry),
      constraints: constraints.rows.map(row => row.entry),
      triggers: triggers.rows.map(row => row.entry)
    };
  } finally {
    await client.end();
  }
}

function diffShape(fresh, upgraded) {
  const differences = [];
  for (const section of ["columns", "indexes", "constraints", "triggers"]) {
    const onlyFresh = fresh[section].filter(entry => !upgraded[section].includes(entry));
    const onlyUpgraded = upgraded[section].filter(entry => !fresh[section].includes(entry));
    if (onlyFresh.length) differences.push(`only in fresh ${section}: ${onlyFresh.join(", ")}`);
    if (onlyUpgraded.length) differences.push(`only in upgraded ${section}: ${onlyUpgraded.join(", ")}`);
  }
  return differences;
}

async function main() {
  const base = assertLoopback(ADMIN_URL);
  const suffix = Date.now().toString(36) + crypto.randomBytes(2).toString("hex");
  const freshName = `goride_rehearse_fresh_${suffix}`;
  const upgradeName = `goride_rehearse_upgrade_${suffix}`;
  const freshUrl = withDatabase(ADMIN_URL, freshName);
  const upgradeUrl = withDatabase(ADMIN_URL, upgradeName);
  const admin = new Client({ connectionString: ADMIN_URL });
  await admin.connect();

  let created = [];
  try {
    console.log(`Rehearsing on ${base.hostname}:${base.port || 5432} (base database "${databaseName(base.pathname)}")`);

    console.log(`\n[fresh] ${freshName}`);
    await createDatabase(admin, freshName);
    created.push(freshName);
    runNode(path.join("db", "check.js"), freshUrl, { expectOutput: "All" });
    runNode(path.join("scripts", "db-integrity-smoke.js"), freshUrl, {
      expectOutput: "Database integrity smoke test passed"
    });
    runNode(path.join("db", "migrate.js"), freshUrl, { expectOutput: "No pending migrations" });
    console.log("[fresh] schema, every migration, db:check and db:smoke succeeded");

    console.log(`\n[upgrade] ${upgradeName}`);
    await createDatabase(admin, upgradeName);
    created.push(upgradeName);
    await seedPreUpgradeDatabase(upgradeUrl);
    runNode(path.join("db", "check.js"), upgradeUrl, { expectOutput: "All" });
    runNode(path.join("scripts", "db-integrity-smoke.js"), upgradeUrl, {
      expectOutput: "Database integrity smoke test passed"
    });
    console.log("[upgrade] recorded 001-011, applied the rest, db:check and db:smoke succeeded");

    const [freshShape, upgradeShape] = await Promise.all([describe(freshUrl), describe(upgradeUrl)]);
    const differences = diffShape(freshShape, upgradeShape);
    if (differences.length) {
      fail(`fresh and upgraded databases do not match:\n- ${differences.join("\n- ")}`);
    }
    console.log(
      `\n[shape] fresh and upgraded databases match: ${freshShape.columns.length} columns, ` +
        `${freshShape.indexes.length} indexes, ${freshShape.constraints.length} constraints, ` +
        `${freshShape.triggers.length} triggers`
    );
    console.log("\nRehearsal passed.");
  } finally {
    for (const name of created) {
      await dropDatabase(admin, name).catch(error => {
        console.error(`Could not drop ${name}:`, error.message);
        process.exitCode = 1;
      });
    }
    await admin.end();
  }
}

main().catch(error => fail(error.message));
