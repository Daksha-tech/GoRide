/* Keep application status changes and their audit events atomic. */
const { withClient } = require("./index");

const ALLOWED_STATUSES = new Set([
  "pending", "under_review", "action_required", "approved", "rejected", "suspended"
]);

async function updateApplicationStatus({ applicationId, status, note = "", actorUserId = null }) {
  if (!applicationId || !ALLOWED_STATUSES.has(status)) {
    throw new TypeError("applicationId and a valid application status are required");
  }

  return withClient(async client => {
    await client.query("BEGIN");
    try {
      const updated = await client.query(
        `UPDATE driver_applications
         SET status = $2,
             admin_note = $3,
             updated_at = now()
         WHERE id = $1
         RETURNING *`,
        [applicationId, status, String(note)]
      );

      if (!updated.rowCount) {
        await client.query("COMMIT");
        return null;
      }

      await client.query(
        `INSERT INTO application_events
           (application_id, status, note, actor, actor_user_id)
         VALUES ($1, $2, $3, $4, $5)`,
        [
          applicationId,
          status,
          String(note),
          actorUserId ? String(actorUserId) : "System",
          actorUserId
        ]
      );

      await client.query("COMMIT");
      return updated.rows[0];
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    }
  });
}

module.exports = { updateApplicationStatus };
