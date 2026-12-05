/* Applies db/migrations/*.sql once each, in filename order.
 * Runs inside one transaction under a Postgres advisory lock so two app
 * instances booting at the same time cannot apply the same migration twice.
 */
const fs = require("fs");
const path = require("path");

const MIGRATIONS_DIR = path.join(__dirname, "migrations");
// Stable key for pg_advisory_xact_lock; any constant works as long as it is shared.
const LOCK_KEY = "8123456789";

function readMigrations() {
  if (!fs.existsSync(MIGRATIONS_DIR)) return [];
  return fs
    .readdirSync(MIGRATIONS_DIR)
    .filter(file => file.endsWith(".sql"))
    .sort()
    .map(file => ({
      version: path.basename(file, ".sql"),
      sql: fs.readFileSync(path.join(MIGRATIONS_DIR, file), "utf8")
    }));
}

async function ensureMigrationsTable(db) {
  await db.query(
    `create table if not exists schema_migrations (
       version    text primary key,
       applied_at timestamptz not null default now()
     )`
  );
}

async function appliedVersions(runner) {
  const result = await runner.query("select version from schema_migrations");
  return new Set(result.rows.map(row => row.version));
}

/**
 * Applies every pending migration.
 * @param {{query: Function, withClient: Function}} db
 * @returns {Promise<{applied: string[], total: number}>}
 */
async function migrate(db) {
  await ensureMigrationsTable(db);

  const migrations = readMigrations();
  if (!migrations.length) return { applied: [], total: 0 };

  const already = await appliedVersions(db);
  if (migrations.every(migration => already.has(migration.version))) {
    return { applied: [], total: migrations.length };
  }

  const applied = [];
  await db.withClient(async client => {
    await client.query("begin");
    try {
      await client.query("select pg_advisory_xact_lock($1::bigint)", [LOCK_KEY]);
      // Re-read under the lock: another instance may have applied while we waited.
      const fresh = await appliedVersions(client);
      for (const migration of migrations) {
        if (fresh.has(migration.version)) continue;
        await client.query(migration.sql);
        await client.query("insert into schema_migrations (version) values ($1)", [
          migration.version
        ]);
        applied.push(migration.version);
      }
      await client.query("commit");
    } catch (err) {
      await client.query("rollback");
      throw err;
    }
  });

  return { applied, total: migrations.length };
}

module.exports = { migrate, readMigrations };

if (require.main === module) {
  const db = require("./index");
  db.init()
    .then(result => {
      const list = result && result.migrations ? result.migrations.applied : [];
      console.log(list.length ? `Applied: ${list.join(", ")}` : "No pending migrations.");
    })
    .catch(err => {
      console.error("Migration failed:", err.message);
      process.exitCode = 1;
    })
    .finally(() => db.pool.end());
}
