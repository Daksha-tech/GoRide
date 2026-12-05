/* Verify critical database invariants with transaction-scoped test rows. */
const db = require("../db");

async function main() {
  await db.init();
  await db.withClient(async client => {
    await client.query("begin");
    try {
      const suffix = Date.now().toString();
      const firstRide = "CI-INTEGRITY-" + suffix + "-1";
      const secondRide = "CI-INTEGRITY-" + suffix + "-2";
      const driverPhone = "+1555" + suffix.slice(-7);

      await client.query(
        \`insert into rides
           (id, passenger_phone, pickup, destination, vehicle, payment, fare, status, driver_phone)
         values ($1, '+15550000002', 'CI pickup', 'CI destination', 'Bike', 'Cash', 100, 'accepted', $2)\`,
        [firstRide, driverPhone]
      );

      await client.query("savepoint duplicate_active_ride");
      let duplicateBlocked = false;
      try {
        await client.query(
          \`insert into rides
             (id, passenger_phone, pickup, destination, vehicle, payment, fare, status, driver_phone)
           values ($1, '+15550000003', 'CI pickup 2', 'CI destination 2', 'Bike', 'Cash', 100, 'accepted', $2)\`,
          [secondRide, driverPhone]
        );
      } catch (error) {
        duplicateBlocked = error.code === "23505";
        await client.query("rollback to savepoint duplicate_active_ride");
      }
      if (!duplicateBlocked) throw new Error("Unique active-driver ride constraint did not reject a duplicate.");

      await client.query("savepoint negative_fare");
      let negativeFareBlocked = false;
      try {
        await client.query("update rides set fare = -1 where id = $1", [firstRide]);
      } catch (error) {
        negativeFareBlocked = error.code === "23514";
        await client.query("rollback to savepoint negative_fare");
      }
      if (!negativeFareBlocked) throw new Error("Non-negative fare constraint did not reject a negative fare.");

      await client.query(
        "insert into ride_declines (ride_id, driver_phone) values ($1, $2)",
        [firstRide, driverPhone]
      );
      await client.query("savepoint duplicate_decline");
      let duplicateDeclineBlocked = false;
      try {
        await client.query(
          "insert into ride_declines (ride_id, driver_phone) values ($1, $2)",
          [firstRide, driverPhone]
        );
      } catch (error) {
        duplicateDeclineBlocked = error.code === "23505";
        await client.query("rollback to savepoint duplicate_decline");
      }
      if (!duplicateDeclineBlocked) throw new Error("Duplicate ride decline was not rejected.");

      await client.query("rollback");
      console.log("Database integrity smoke test passed; all test rows rolled back.");
    } catch (error) {
      await client.query("rollback");
      throw error;
    }
  });
}

main()
  .catch(error => {
    console.error("Database integrity smoke test failed:", error.message);
    process.exitCode = 1;
  })
  .finally(() => db.close().catch(error => {
    console.error("Database close failed:", error.message);
    process.exitCode = 1;
  }));
