# GoRide — database and authentication handoff

Owner: **Kamran** (database). Shared database-upgrades work reserves migrations 002–006;
this line adds migrations 007 (Neon Auth identity link, ride declines) and 008 (Realtime demo table).

## Environment

| Variable | Default | Purpose |
|---|---|---|
| `DATABASE_URL` | required | Postgres connection string |
| `APP_PORT` / `HOST` | `3000` / `127.0.0.1` | HTTP server bind |
| `PG_POOL_MAX` | `5` | Postgres pool size; keep low on Neon free tier |
| `PG_CONNECT_TIMEOUT_MS` | `15000` | Connection timeout |
| `PG_STATEMENT_TIMEOUT_MS` | `15000` | Per-query timeout |
| `NEON_AUTH_BASE_URL` | required | Neon Managed Auth URL for the same branch |
| `NEON_AUTH_COOKIE_SECRET` | required | At least 32 characters; signs the same-origin session cookie |
| `GORIDE_ADMIN_AUTH_USER_IDS` | unset | Comma-separated trusted Neon Auth user IDs allowed to map to the existing admin row |
| `SEED_ADMIN` | `false` | Opt-in only; enables controlled first-admin bootstrap |
| `ADMIN_NAME` / `ADMIN_PHONE` / `ADMIN_PASSWORD` | unset | Required together if `SEED_ADMIN=true`; password must be at least 12 characters |
| `DEMO_DRIVER_PASSWORD` | `demo1234` | Local-only demo seed password; never use demo seed data in a shared database |
| `NEON_REALTIME_URL` / `NEON_REALTIME_SECRET` | unset | Server-only Realtime credentials; never expose them to the browser |

Admin seeding is disabled by default. No default admin password is published or created.

## Commands

```bash
cp .env.example .env
npm install
npm test
npm run db:check
npm run db:migrate
npm run db:seed  # disposable local database only
npm start
```

`db:check` exits non-zero when a migration is still pending afterwards or a required
auth/ride-integrity object is missing, so it doubles as a CI smoke test.

## Migration rule

- `db/schema.sql` is the idempotent baseline and runs on every boot.
- Never change an existing table or index in `schema.sql`: a database already in use keeps
  its old shape, so the change would land only on fresh installs.
- Changes to existing objects go in ordered `db/migrations/NNN_description.sql` files.
- Migrations run once in filename order inside a transaction under a Postgres advisory lock,
  and are recorded with checksums in `schema_migrations`.
- A new table or index nothing depends on may live in either place; a column, constraint,
  enum value, rename or backfill goes in a migration only.
- Destructive migrations stay a manual decision: take a Neon branch or snapshot first.
- The shared database-upgrades work reserves migrations 002–006. This line adds 007 for Neon
  Auth identity linking, per-driver ride declines and the one-active-ride guard, and 008 for
  the Realtime demo table.
- Migration 007 adds a unique partial index allowing only one accepted ride per driver. It
  stops if duplicate accepted rides already exist; resolve those explicitly before rollout.
- Do not apply 007/008 to a shared branch until migrations 002–006 are integrated and run in
  order. No production database changes are part of this branch.

## Authentication boundary

- Neon Auth email/password is the login provider. The API resolves the signed HttpOnly
  same-origin cookie to a Neon Auth user ID and then maps that ID to a GoRide profile.
- New profiles may be Passenger or Driver applicant only. Admin is never a browser-selectable role.
- Existing phone-keyed users and driver applications are not claimable by typing their phone
  number. A verified administrator-assisted identity-linking process is required.
- Admin mapping requires an exact Neon Auth user ID in `GORIDE_ADMIN_AUTH_USER_IDS` and
  exactly one existing admin row.
- The old phone/password API routes return HTTP 410. The legacy `sessions` table is retained
  for historical compatibility but is no longer the API authentication source.

## Ride and location integrity

- Ride acceptance uses a conditional update and maps unique-index conflicts to HTTP 409.
- A driver's decline is stored in `ride_declines`; it does not change the ride's global status.
- Completion and cancellation use conditional updates and explicit role/owner checks.
- Only approved drivers may publish coordinates, and coordinate ranges are validated.
- Passengers see only online, approved drivers or drivers on an accepted ride. API location
  responses do not expose phone numbers.

## Rollout requirements

Before public launch, verify email ownership, configure custom SMTP and trusted domains,
deploy behind HTTPS, add rate limiting/monitoring/backups, and establish secure admin
recovery and legacy-account linking procedures. Use a disposable local database or Neon
child branch for testing.

## Team workflow

- Each developer uses their own Neon branch (Neon → Branches) so demo data doesn't collide.
- Never commit `.env`; share variable *names* via `.env.example`.
- After pulling: `npm run db:migrate`, then `npm run db:seed` if you need demo rows.
- Docker: `docker compose up -d --build` runs migrations on boot; `docker compose down -v`
  wipes the local volume and rebuilds from scratch.
