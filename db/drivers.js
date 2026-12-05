/* Driver presence and latest-location writes, keyed by users.id. */
const { query } = require("./index");

async function setDriverOnline({ driverId, online }) {
  if (!driverId || typeof online !== "boolean") {
    throw new TypeError("driverId and boolean online are required");
  }
  const result = await query(
    `INSERT INTO driver_status (phone, user_id, online, updated_at)
     SELECT phone, id, $2, now()
     FROM users
     WHERE id = $1 AND role = 'driver'
     ON CONFLICT (phone) DO UPDATE
       SET user_id = EXCLUDED.user_id,
           online = EXCLUDED.online,
           updated_at = now()
     RETURNING *`,
    [driverId, online]
  );
  return result.rows[0] || null;
}

async function upsertDriverLocation({ driverId, lat, lng }) {
  if (!driverId || !Number.isFinite(lat) || !Number.isFinite(lng)) {
    throw new TypeError("driverId and finite latitude/longitude are required");
  }
  const result = await query(
    `INSERT INTO driver_locations
       (id, name, phone, role, lat, lng, user_id, updated_at)
     SELECT gen_random_uuid()::text, name, phone, role, $2, $3, id, now()
     FROM users
     WHERE id = $1 AND role = 'driver'
     ON CONFLICT (user_id) WHERE user_id IS NOT NULL
     DO UPDATE SET
       name = EXCLUDED.name,
       phone = EXCLUDED.phone,
       role = EXCLUDED.role,
       lat = EXCLUDED.lat,
       lng = EXCLUDED.lng,
       updated_at = now()
     RETURNING *`,
    [driverId, lat, lng]
  );
  return result.rows[0] || null;
}

module.exports = { setDriverOnline, upsertDriverLocation };
