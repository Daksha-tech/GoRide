/* Prints a quick summary of the GoRide database: run with `npm run db:check`. */
const db = require("./index");

async function main() {
  const { migrations } = await db.init();

  const tables = await db.query(
    `select table_name from information_schema.tables
      where table_schema = 'public' order by table_name`
  );
  const counts = await db.query(
    `select
       (select count(*)::int from users) as users,
       (select count(*)::int from driver_applications) as applications,
       (select count(*)::int from rides) as rides,
       (select count(*)::int from application_events) as events`
  );
  const applied = await db.query("select version from schema_migrations order by version");
  const index = await db.query(
    `select indexname from pg_indexes
      where schemaname = 'public' and indexname = 'driver_locations_updated_idx'`
  );

  console.log("Tables:", tables.rows.map(row => row.table_name).join(", "));
  console.log("Rows:", counts.rows[0]);
  console.log(
    "Migrations:",
    applied.rows.map(row => row.version).join(", ") || "(none)"
  );

  if (!index.rowCount) {
    console.error("Missing index: driver_locations_updated_idx");
    process.exitCode = 1;
  } else {
    console.log("Index: driver_locations_updated_idx present");
  }

  if (migrations.total && applied.rows.length < migrations.total) {
    console.error("Pending migrations remain after init()");
    process.exitCode = 1;
  }

  await db.pool.end();
}

main().catch(err => {
  console.error("Database check failed:", err.message);
  process.exit(1);
});
