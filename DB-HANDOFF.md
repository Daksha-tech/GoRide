# GoRide database integration handoff

This document describes the integration branch `integration/neon-database`. It is based on `feature/goride-smart-upgrade` and incorporates the PostgreSQL/Neon backend from `feat/neon-realtime`.

## Branch safety

- Integration branch: `integration/neon-database`
- UI/feature base: `feature/goride-smart-upgrade`
- Database source: `feat/neon-realtime`
- `main` has not been modified or merged.
- The existing feature branch has not been overwritten.

## Environment

Required server-side variables:

- `DATABASE_URL`: PostgreSQL pooled connection string.
- `NEON_AUTH_BASE_URL`: Neon Auth base URL for the same Neon project/branch.
- `NEON_AUTH_COOKIE_SECRET`: random secret of at least 32 characters.

Recommended/optional:

- `DATABASE_URL_UNPOOLED`: direct connection for migrations.
- `APP_PORT=3000`.
- `HOST=0.0.0.0` for local-network testing.
- `PG_POOL_MAX=5`.
- `GORIDE_ADMIN_AUTH_USER_IDS`: trusted Neon Auth user IDs allowed to map to the configured admin row.
- `SEED_ADMIN=false` by default. Set to true only for a controlled initial admin setup, together with `ADMIN_NAME`, `ADMIN_PHONE` and a strong `ADMIN_PASSWORD` of at least 12 characters.
- `NEON_REALTIME_URL` and `NEON_REALTIME_SECRET` are optional server-side Realtime demo configuration. Never expose the secret in browser code.

Copy `.env.example` to `.env` locally. Never commit `.env` or paste credentials into chat or source files.

## Database migrations

- `db/schema.sql` creates the baseline tables idempotently.
- `db/migrations/001` through `013` run in filename order and are tracked with checksums.
- Migrations 001–011 come from the database branch.
- Migration 012 adds GoRide feature-branch data: subscription selections, pickup coordinates, optional nighttime driver preference, ride chat and ratings.
- Migration 013 validates the new coordinate and rating constraints.
- `db/check.js` verifies all 13 migrations and the required database integrity objects.

Commands:

```bash
npm install
npm run db:check
npm test
npm run db:smoke
npm start
```

The server runs pending migrations during startup. Use a disposable database or a separate Neon branch for development and testing.

## What is connected

- Neon Auth email/password sign-in and sign-up through a same-origin server proxy.
- Server-resolved user identity and server-side passenger/driver/admin role checks.
- PostgreSQL-backed driver applications and review history.
- PostgreSQL-backed ride requests, assignment, completion and driver availability.
- Database-backed driver subscription-plan selections.
- Ride chat and passenger ratings persisted with the ride record.
- Driver GPS updates shared through authenticated API endpoints.
- Passenger/driver map UI and automatic pickup-area suggestions using current database demand and available driver locations.
- Optional nighttime female-driver preference stored with the ride request.

## Important limitations

- Subscription plans are stored as selections only. No payment gateway, payment verification or expiry enforcement is implemented.
- Driver suggestions are based on current database requests and locations; they are not Gemini-generated forecasts.
- The app is still a prototype and has not completed a full live Neon deployment test from this branch.
- Real production operations require HTTPS, email verification/SMTP configuration, rate limiting, backups, monitoring, account recovery, privacy review and independent security testing.
- Use fictional test information only until those controls are in place.
