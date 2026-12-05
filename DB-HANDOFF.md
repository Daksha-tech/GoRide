# GoRide — database handoff

Owner: **Kamran** (database). Branch: **`feat/database`** — DB layer only (`db/`, `lib/`, `.env.example`).
`server.js` and `public/` on this branch are the original files, untouched.

## Commands

```bash
cp .env.example .env          # then paste DATABASE_URL (Neon: Connect -> pooled string)
npm run db:check              # bootstraps schema + migrations, prints tables / rows / migrations
npm run db:migrate            # applies pending migrations only
npm run db:seed               # idempotent demo data (safe to re-run)
```

`db:check` exits non-zero if a migration is pending afterwards or the
`driver_locations_updated_idx` index is missing, so it works as a smoke test in CI.

`db:seed` writes demo drivers, applications and rides. Run it on a local or
personal Neon branch, **not** on the shared/production database.

## Migration rule

- `db/schema.sql` is the **baseline**. It is idempotent and runs on every boot.
- **Never change an existing table or index in `schema.sql`.** A database already in
  use keeps its old shape, so the change would land only on fresh installs.
- Any change to an existing object goes in a new file: `db/migrations/NNN_short_description.sql`
  (e.g. `002_ride_cancel_reason.sql`). Files run once each, in filename order, inside a
  single transaction under a Postgres advisory lock, and are recorded in `schema_migrations`.
- So: new table or index that nothing depends on → either place is fine; a column, a
  constraint, an enum value, a rename or a backfill → migration only.
- Destructive migrations are still a manual decision: take a Neon branch/snapshot first.

## Environment variables (`lib/env.js` reads `.env`; compose env wins in Docker)

| Variable | Default | Purpose |
|---|---|---|
| `DATABASE_URL` | — (required) | Postgres connection string |
| `APP_PORT` / `HOST` | `3000` / `127.0.0.1` | HTTP server bind |
| `PG_POOL_MAX` | `5` | Pool size; keep low on Neon free tier |
| `PG_CONNECT_TIMEOUT_MS` | `15000` | Connection timeout |
| `PG_STATEMENT_TIMEOUT_MS` | `15000` | Per-query timeout, so one slow query can't hang the API |
| `ADMIN_NAME` | unset | Initial admin display name (required only for opt-in bootstrap) |
| `ADMIN_PHONE` | unset | Initial admin phone (required only for opt-in bootstrap) |
| `ADMIN_PASSWORD` | unset | Strong initial admin password (required only for opt-in bootstrap) |
| `SEED_ADMIN` | `false` | Set `true` only for a controlled, private bootstrap |
| `GORIDE_ADMIN_AUTH_USER_IDS` | unset | Comma-separated Neon Auth user IDs explicitly allowed to link to the existing admin row |
| `DEMO_DRIVER_PASSWORD` | `demo1234` | Password for the approved drivers created by `db:seed` |

Admin seeding is disabled by default. When deliberately enabled, all three admin values are required and the password must be at least 12 characters. Existing admin accounts are linked to Neon Auth only through the server-side user-ID allowlist.

## Demo logins

| Role | Credentials | Where it comes from |
|---|---|---|
| Admin | `Daksha Mishra` / phone `1000` / password `1000` | created on first boot (`ADMIN_*`) |
| Approved driver | phone `9810000004` / password `demo1234` (or `DEMO_DRIVER_PASSWORD`) | `npm run db:seed` |
| Passenger | any new phone signs itself up in the app | app flow, not seeded |

Both passwords come from the environment (`ADMIN_PASSWORD`, `DEMO_DRIVER_PASSWORD`);
the values above are only the defaults, and `db:seed` prints the driver password it used.

## Backend integrity notes

The DB stores and indexes; it does not make these decisions:

1. **Accepting a ride atomically.** `server.js` currently reads the ride, checks
   `status === 'searching'`, then updates by id — two drivers can both pass that check.
   The fix belongs in his query:
   `update rides set status='accepted', driver_phone=$2 where id=$1 and status='searching' returning *`
   and a 409 when `rowCount === 0`.
2. **One active ride per driver.** I did not add
   `unique index ... on rides (driver_phone) where status='accepted'`, because his accept
   route does not catch unique violations yet and would return 500 instead of 409.
   Say the word and I'll add the constraint once the route handles it.
3. **Admin login rule.** `server.js` additionally requires the name `Daksha Mishra` to match.
   That is his file; the DB authenticates on phone + password + `role='admin'` only.
4. **Error mapping and validation.** No phone/vehicle/payment format checks exist in SQL —
   they belong in the API so users get a 400 instead of a constraint error.
5. **Fare and commission** are computed server-side (integer rupees, 10% commission);
   the DB only stores the result, never trusts a client-sent amount.
6. **Sessions.** Token creation/expiry is `expires_at` in the DB; issuing, rotating and
   revoking tokens is the API's job. Expired rows are cleared on boot.

Known shape limits, on purpose for the prototype: `rides.passenger_phone` and
`driver_phone` are text, not foreign keys; no PostGIS (driver distance is computed in JS);
`driver_applications.phone` is globally unique, so a rejected applicant cannot re-apply
under the same number; one admin per database.

## Team workflow

- Each developer uses their own Neon branch (Neon → Branches) so demo data doesn't collide.
- Never commit `.env`; share variable *names* via `.env.example`.
- After pulling: `npm run db:migrate`, then `npm run db:seed` if you need demo rows.
- Docker: `docker compose up -d --build` runs migrations on boot; `docker compose down -v`
  wipes the local volume and rebuilds from scratch.
