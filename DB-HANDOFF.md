# GoRide — database handoff

Owner: **Kamran**. Database work is isolated to `db/`, `lib/`, and `.env.example`.
The frontend and `server.js` remain a localStorage/static prototype and are not made production-ready by these database changes.

## Neon connection strings

- `DATABASE_URL`: pooled Neon connection string for application queries (hostname contains `-pooler`).
- `DATABASE_URL_UNPOOLED`: direct Neon connection string for schema bootstrap and migrations (hostname does not contain `-pooler`).

The migration runner uses the direct connection when supplied. Do not commit either secret; keep values in `.env` only.

## Commands

```bash
cp .env.example .env          # set both Neon connection strings
npm run db:check              # bootstraps schema + migrations and verifies required indexes
npm run db:migrate            # applies pending migrations only
npm run db:seed               # idempotent demo data; use only on a personal/dev Neon branch
```

## Migration rules

- `db/schema.sql` is the idempotent baseline. Do not edit existing objects there.
- Every change to an existing object belongs in a new `db/migrations/NNN_description.sql` file.
- Migrations run once in filename order, in a transaction under a PostgreSQL transaction-scoped advisory lock.
- SHA-256 checksums are stored in `schema_migrations`; editing an applied migration causes a clear error. Add a new migration instead.
- Constraints marked `NOT VALID` protect new writes immediately. Validate them after checking legacy rows.
- Test migrations on a Neon child branch before applying them to production.

## Implemented database upgrades

1. UUID references from rides, driver status, locations, applications and application events to `users`; phone fields remain for compatibility.
2. One-active-ride-per-driver partial unique indexes.
3. `ride_events` history table and a transaction-safe `acceptRide({ rideId, driverId })` helper. Backend routes should return HTTP 409 when it returns `null`.
4. `db/drivers.js` helpers for online status and one-row-per-driver location upserts.
5. `db/applications.js` helper that updates an application and writes its audit event in one transaction.
6. `db/sessions.js` helpers for revocation and expired-session cleanup.
7. Additional fare/commission/payout/completion constraints.
8. Automatic `updated_at` triggers and session revocation metadata.
9. Direct-vs-pooled Neon connection separation and migration checksums.

## Atomic ride acceptance

Use the helper from a backend route:

```js
const { acceptRide } = require("./db/rides");
const ride = await acceptRide({ rideId, driverId: authenticatedDriver.id });
if (!ride) {
  // Respond with HTTP 409: ride unavailable or driver already has an active ride.
}
```

The database unique indexes are the final concurrency guard. Do not implement ride acceptance as a separate read followed by an unconditional update.

## Driver and application helpers

- `setDriverOnline({ driverId, online })` updates a driver's online state by user UUID.
- `upsertDriverLocation({ driverId, lat, lng })` keeps one current location row per driver.
- `updateApplicationStatus({ applicationId, status, note, actorUserId })` changes the application and appends its audit event in one transaction.
- `revokeSession(token)` and `revokeUserSessions(userId)` mark sessions revoked; `cleanupExpiredSessions()` removes expired or revoked rows.

## Important application boundary

The current `public/app.js` and `public/local-features.js` still read/write browser `localStorage`; `server.js` still serves static files only. A separate backend/API integration task is required before users on different devices share live rides or driver applications. Do not describe the current frontend as connected to PostgreSQL.

## Safety notes

- Never run `db:seed` against production.
- Change the demo admin credentials before public deployment; production refuses the default demo password/phone combination.
- Keep real identity, licence, vehicle and payment information out of demo data.
- Do not apply schema changes to the Neon `production` branch until the child-branch migration and application integration have been reviewed.
