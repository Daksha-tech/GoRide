/* Session revocation and cleanup helpers. */
const { query } = require("./index");

async function revokeSession(token) {
  if (!token) throw new TypeError("session token is required");
  const result = await query(
    `UPDATE sessions
     SET revoked_at = COALESCE(revoked_at, now())
     WHERE token = $1
     RETURNING token, user_id, expires_at, revoked_at`,
    [token]
  );
  return result.rows[0] || null;
}

async function revokeUserSessions(userId) {
  if (!userId) throw new TypeError("userId is required");
  const result = await query(
    `UPDATE sessions
     SET revoked_at = COALESCE(revoked_at, now())
     WHERE user_id = $1 AND revoked_at IS NULL
     RETURNING token`,
    [userId]
  );
  return result.rowCount;
}

async function cleanupExpiredSessions() {
  const result = await query(
    "DELETE FROM sessions WHERE expires_at <= now() OR revoked_at IS NOT NULL"
  );
  return result.rowCount;
}

module.exports = { revokeSession, revokeUserSessions, cleanupExpiredSessions };
