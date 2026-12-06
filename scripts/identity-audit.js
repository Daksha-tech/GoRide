/* Read-only audit of identity-linking readiness.
 *
 * Every query runs inside a READ ONLY transaction, so this can be pointed at the
 * shared database to see what still needs linking before account-linking rollout.
 * It never migrates, seeds or writes.
 */
const db = require("../db");

async function main() {
  await db.withClient(async client => {
    await client.query("begin transaction read only");
    try {
      const users = (await client.query(
        `select
           count(*)::int as total,
           count(*) filter (where role = 'passenger')::int as passengers,
           count(*) filter (where role = 'driver')::int as drivers,
           count(*) filter (where role = 'admin')::int as admins,
           count(*) filter (where email is null)::int as without_email,
           count(*) filter (where neon_auth_user_id is null)::int as without_auth_identity,
           count(*) filter (where email is not null and neon_auth_user_id is null)::int as email_only
         from users`
      )).rows[0];

      const duplicatePhones = (await client.query(
        `select phone, count(*)::int as profiles
           from users group by phone having count(*) > 1
          order by profiles desc, phone`
      )).rows;

      const adminRows = (await client.query(
        `select name, phone,
                (email is not null) as has_email,
                (neon_auth_user_id is not null) as has_auth_identity,
                created_at
           from users where role = 'admin' order by created_at`
      )).rows;

      const linkRequests = (await client.query(
        `select status, count(*)::int as total
           from account_link_requests group by status order by status`
      )).rows;

      const pendingLinks = (await client.query(
        `select count(*)::int as total
           from account_link_requests
          where status = 'pending' and expires_at > now()`
      )).rows[0];

      const allowlist = String(process.env.GORIDE_ADMIN_AUTH_USER_IDS || "")
        .split(",").map(value => value.trim()).filter(Boolean);

      const linkedAllowlist = allowlist.length
        ? (await client.query(
            "select count(*)::int as total from users where neon_auth_user_id = any($1::uuid[])",
            [allowlist]
          )).rows[0].total
        : 0;

      console.log("Profiles:", users);
      console.log("Duplicate phone numbers:", duplicatePhones.length ? duplicatePhones : "none");
      console.log("Admin profiles:", adminRows.length ? adminRows : "none");
      console.log("Account-link challenges by status:", linkRequests.length ? linkRequests : "none");
      console.log("Unexpired pending challenges:", pendingLinks.total);
      console.log(
        `Admin allowlist: ${allowlist.length} configured id(s), ${linkedAllowlist} matched to a profile`
      );

      const blockers = [];
      if (users.without_auth_identity > 0) blockers.push(`${users.without_auth_identity} profile(s) without a Neon Auth identity`);
      if (duplicatePhones.length) blockers.push(`${duplicatePhones.length} phone number(s) used by more than one profile`);
      if (adminRows.some(row => !row.has_auth_identity)) blockers.push("an admin profile is not linked to a Neon Auth identity");
      if (allowlist.length && linkedAllowlist === 0) blockers.push("no allowlisted Neon Auth id matches a profile");
      console.log("Readiness blockers:", blockers.length ? blockers : "none");
    } finally {
      await client.query("rollback");
    }
  });
}

main()
  .catch(error => {
    console.error("Identity audit failed:", error.message);
    process.exitCode = 1;
  })
  .finally(() => db.close().catch(error => {
    console.error("Database close failed:", error.message);
    process.exitCode = 1;
  }));
