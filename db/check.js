/* Verify the complete GoRide migration chain and critical database objects. */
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
       (select count(*)::int from application_events) as application_events,
       (select count(*)::int from ride_events) as ride_events,
       (select count(*)::int from ride_declines) as ride_declines`
  );
  const applied = await db.query(
    "select version, checksum from schema_migrations order by version"
  );
  const expectedMigrations = [
    "001_driver_locations_updated_at",
    "002_value_checks",
    "003_query_indexes",
    "004_relational_user_keys",
    "005_ride_integrity_and_events",
    "006_timestamps_and_session_controls",
    "007_neon_auth_and_ride_integrity",
    "008_neon_realtime_demo",
    "009_user_auth_email",
    "010_validate_integrity_constraints",
    "011_relational_refs_and_ride_events",
    "012_account_linking_safety",
    "013_feature_branch_fields",
    "014_validate_feature_constraints",
    "015_ride_lifecycle_arrival_and_start",
    "019_admin_action_log"
  ];
  const expectedIndexes = [
    "driver_locations_updated_idx",
    "driver_locations_user_id_uidx",
    "driver_status_user_id_uidx",
    "users_neon_auth_user_id_uidx",
    "users_email_lower_uidx",
    "rides_one_active_driver_phone_idx",
    "rides_one_active_driver_id_idx",
    "ride_declines_driver_idx",
    "ride_events_ride_created_idx",
    "account_link_requests_auth_created_idx",
    "account_link_requests_phone_created_idx",
    "account_link_requests_target_pending_uidx",
    "account_link_audit_actor_created_idx",
    "account_link_audit_target_created_idx"
  ];
  const indexResult = await db.query(
    "select indexname from pg_indexes where schemaname = 'public' and indexname = any($1::text[])",
    [expectedIndexes]
  );
  const foundIndexes = new Set(indexResult.rows.map(row => row.indexname));
  const missingIndexes = expectedIndexes.filter(name => !foundIndexes.has(name));
  const missingMigrations = expectedMigrations.filter(
    version => !applied.rows.some(row => row.version === version)
  );
  const missingChecksums = applied.rows.filter(row => !row.checksum).map(row => row.version);
  const expectedTables = ["admin_action_log"];
  const tableRows = await db.query(
    "select table_name from information_schema.tables where table_schema = 'public' and table_name = any($1::text[])",
    [expectedTables]
  );
  const foundTables = new Set(tableRows.rows.map(row => row.table_name));
  const missingTables = expectedTables.filter(name => !foundTables.has(name));
  const expectedTriggers = ["admin_action_log_no_update"];
  const triggerRows = await db.query(
    "select tgname from pg_trigger where not tgisinternal and tgname = any($1::text[])",
    [expectedTriggers]
  );
  const foundTriggers = new Set(triggerRows.rows.map(row => row.tgname));
  const missingTriggers = expectedTriggers.filter(name => !foundTriggers.has(name));
  const unvalidated = await db.query(
    "select conname from pg_constraint where connamespace = 'public'::regnamespace and convalidated = false"
  );
  const accountLinkTables = await db.query(
    "select table_name from information_schema.tables where table_schema = 'public' and table_name = any($1::text[])",
    [["account_link_requests", "account_link_audit"]]
  );
  const foundAccountLinkTables = new Set(accountLinkTables.rows.map(row => row.table_name));
  const missingAccountLinkTables = ["account_link_requests", "account_link_audit"].filter(name => !foundAccountLinkTables.has(name));
  const emailColumn = await db.query(
    "select 1 from information_schema.columns where table_schema = 'public' and table_name = 'users' and column_name = 'email'"
  );
  const lifecycleColumns = await db.query(
    "select column_name from information_schema.columns where table_schema = 'public' and table_name = 'rides' and column_name = any($1::text[])",
    [["arrived_at", "started_at"]]
  );

  console.log("Tables:", tables.rows.map(row => row.table_name).join(", "));
  console.log("Rows:", counts.rows[0]);
  console.log("Migrations:", applied.rows.map(row => row.version).join(", "));

  const problems = [
    ...missingMigrations.map(version => `migration ${version}`),
    ...missingChecksums.map(version => `checksum ${version}`),
    ...missingIndexes.map(name => `index ${name}`),
    ...(!emailColumn.rowCount ? ["users.email"] : []),
    ...(lifecycleColumns.rowCount !== 2 ? ["rides.arrived_at / rides.started_at"] : []),
    ...missingTables.map(name => `table ${name}`),
    ...missingTriggers.map(name => `trigger ${name}`),
    ...missingAccountLinkTables.map(name => `table ${name}`),
    ...unvalidated.rows.map(row => `unvalidated constraint ${row.conname}`)
  ];
  if (problems.length || applied.rows.length !== migrations.total) {
    console.error("Database check failed:", problems.join(", ") || "migration count mismatch");
    process.exitCode = 1;
  } else {
    console.log(`All ${migrations.total} migrations, checksums, validated constraints and required integrity objects are present.`);
  }
}

main()
  .catch(error => {
    console.error("Database check failed:", error.message);
    process.exitCode = 1;
  })
  .finally(() => db.close().catch(error => {
    console.error("Database close failed:", error.message);
    process.exitCode = 1;
  }));