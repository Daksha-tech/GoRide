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
  const indexes = await db.query(
    `select indexname from pg_indexes
      where schemaname = 'public'
        and indexname = any($1::text[])`,
    [["driver_locations_updated_idx", "users_neon_auth_user_id_uidx", "rides_one_active_driver_phone_auth_idx", "ride_declines_driver_idx"]]
  );
  const declineTable = await db.query(
    "select to_regclass('public.ride_declines') as table_name"
  );

  console.log("Tables:", tables.rows.map(row => row.table_name).join(", "));
  console.log("Rows:", counts.rows[0]);
  console.log(
    "Migrations:",
    applied.rows.map(row => row.version).join(", ") || "(none)"
  );

  const expectedIndexes = [
    "driver_locations_updated_idx",
    "users_neon_auth_user_id_uidx",
    "rides_one_active_driver_phone_auth_idx",
    "ride_declines_driver_idx"
  ];
  const foundIndexes = new Set(indexes.rows.map(row => row.indexname));
  const missingIndexes = expectedIndexes.filter(name => !foundIndexes.has(name));
  if (missingIndexes.length || !declineTable.rows[0].table_name) {
    console.error("Missing database objects:", [...missingIndexes, ...(!declineTable.rows[0].table_name ? ["ride_declines"] : [])].join(", "));
    process.exitCode = 1;
  } else {
    console.log("Required auth and ride-integrity indexes/tables are present.");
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
