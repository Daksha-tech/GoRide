/* Prints a database summary and verifies expected migrations/indexes. */
const db = require("./index");

async function main() {
  const { migrations } = await db.init();

  const tables = await db.query(
    `select table_name from information_schema.tables
      where table_schema = 'public'
      order by table_name`
  );
  const counts = await db.query(
    `select
       (select count(*)::int from users) as users,
       (select count(*)::int from sessions) as sessions,
       (select count(*)::int from driver_applications) as applications,
       (select count(*)::int from application_events) as application_events,
       (select count(*)::int from rides) as rides,
       (select count(*)::int from ride_events) as ride_events,
       (select count(*)::int from driver_status) as driver_status,
       (select count(*)::int from driver_locations) as driver_locations`
  );
  const applied = await db.query(
    "select version, checksum is not null as checksum_present from schema_migrations order by version"
  );

  const expectedIndexes = [
    "driver_locations_updated_idx",
    "driver_locations_user_id_uidx",
    "driver_status_user_id_uidx",
    "rides_one_active_driver_phone_idx",
    "rides_one_active_driver_id_idx",
    "rides_passenger_id_created_idx",
    "rides_driver_id_created_idx",
    "ride_events_ride_created_idx"
  ];
  const indexResult = await db.query(
    `select indexname from pg_indexes
      where schemaname = 'public' and indexname = any($1::text[])`,
    [expectedIndexes]
  );
  const present = new Set(indexResult.rows.map(row => row.indexname));
  const missing = expectedIndexes.filter(name => !present.has(name));

  const unvalidated = await db.query(
    `select conname from pg_constraint
      where connamespace = 'public'::regnamespace
        and not convalidated
      order by conname`
  );

  console.log("Tables:", tables.rows.map(row => row.table_name).join(", "));
  console.log("Rows:", counts.rows[0]);
  console.log(
    "Migrations:",
    applied.rows.map(row => `${row.version}${row.checksum_present ? "" : " (no checksum)"}`).join(", ") || "(none)"
  );

  if (missing.length) {
    console.error("Missing indexes:", missing.join(", "));
    process.exitCode = 1;
  } else {
    console.log("Required indexes: present");
  }

  if (migrations.total && applied.rows.length < migrations.total) {
    console.error("Pending migrations remain after init()");
    process.exitCode = 1;
  }

  if (unvalidated.rowCount) {
    console.warn(
      "Constraints awaiting validation (legacy rows should be checked first):",
      unvalidated.rows.map(row => row.conname).join(", ")
    );
  }

  await db.close();
}

main().catch(async error => {
  console.error("Database check failed:", error.message);
  process.exitCode = 1;
  try { await db.close(); } catch {}
});
