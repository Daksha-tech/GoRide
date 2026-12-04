/* Prints a quick summary of the GoRide database: run with `npm run db:check`. */
const db = require("./index");

async function main() {
  await db.init();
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
  console.log("Tables:", tables.rows.map(row => row.table_name).join(", "));
  console.log("Rows:", counts.rows[0]);
  await db.pool.end();
}

main().catch(err => {
  console.error("Database check failed:", err.message);
  process.exit(1);
});
