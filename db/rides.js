/* Transaction-safe ride operations for backend routes.
 * The API should return HTTP 409 when acceptRide returns null.
 */
const { withClient } = require("./index");

async function acceptRide({ rideId, driverId }) {
  if (!rideId || !driverId) {
    throw new TypeError("rideId and driverId are required");
  }

  return withClient(async client => {
    await client.query("BEGIN");
    try {
      const result = await client.query(
        `UPDATE rides AS r
         SET status = 'accepted',
             driver_id = u.id,
             driver_phone = u.phone,
             accepted_at = now(),
             updated_at = now()
         FROM users AS u
         WHERE r.id = $1
           AND r.status = 'searching'
           AND u.id = $2
           AND u.role = 'driver'
           AND NOT EXISTS (
             SELECT 1
             FROM rides AS active
             WHERE active.driver_id = u.id
               AND active.status = 'accepted'
           )
         RETURNING r.*`,
        [rideId, driverId]
      );

      if (!result.rowCount) {
        await client.query("COMMIT");
        return null;
      }

      const ride = result.rows[0];
      await client.query(
        `INSERT INTO ride_events (ride_id, status, actor_user_id, note)
         VALUES ($1, 'accepted', $2, 'Driver accepted ride')`,
        [ride.id, driverId]
      );

      await client.query("COMMIT");
      return ride;
    } catch (error) {
      await client.query("ROLLBACK");
      // The partial unique indexes are the final concurrency guard.
      if (
        error &&
        error.code === "23505" &&
        ["rides_one_active_driver_id_idx", "rides_one_active_driver_phone_idx"].includes(error.constraint)
      ) return null;
      throw error;
    }
  });
}

module.exports = { acceptRide };
