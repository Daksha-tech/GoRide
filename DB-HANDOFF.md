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
- `GORIDE_OTP_SECRET` is required for phone-OTP account linking; keep it server-side and separate from the Neon Auth cookie secret.
- `SMS_PROVIDER=mock` is for local/demo testing only. Configure a real SMS provider token only in the deployment environment when live delivery is explicitly enabled.

Copy `.env.example` to `.env` locally. Never commit `.env` or paste credentials into chat or source files.

## Database migrations

- `db/schema.sql` creates the baseline tables idempotently.
- `db/migrations/001` through `014` run in filename order and are tracked with checksums.
- Migrations 001–011 come from the database branch.
- Migration 012 adds short-lived phone-OTP account-link challenges and an audit trail.
- Migration 013 adds GoRide feature-branch data: subscription selections, pickup coordinates, optional nighttime driver preference, ride chat and ratings.
- Migration 014 validates the new coordinate and rating constraints.
- `db/check.js` verifies all 14 migrations, account-linking tables/indexes and the required database integrity objects.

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


## Phase 2 — legacy account linking

Migration 012 adds short-lived account-link challenges and an audit trail. The API endpoints are:

- `POST /api/auth/link/request` — a signed-in, not-yet-linked Neon Auth identity requests a code for a legacy Nepali mobile number.
- `POST /api/auth/link/verify` — verifies the one-time code and transactionally attaches the Auth identity to the existing passenger or driver profile.
- `POST /api/auth/link/admin` — links the existing admin row only when the signed-in Neon Auth user ID is explicitly present in `GORIDE_ADMIN_AUTH_USER_IDS`. Admin phone numbers are not eligible for OTP self-linking.

OTP codes are HMAC-digested (never stored in plaintext), expire after five minutes, allow at most five attempts, and are throttled to three requests per identity/hour, five requests per phone/hour, and one request per identity/minute. A code is consumed exactly once. Requests for unmatched/ineligible profiles receive the same generic response. Development mock mode returns a debug code only outside production. Production must use a real provider or keep SMS disabled.

Never put `GORIDE_OTP_SECRET`, SMS provider tokens, or `NEON_AUTH_COOKIE_SECRET` in source control. Set them as server-side environment secrets. Do not send live SMS during automated tests.

## Integrated migration order

The shared migration history is intentionally linear: 001–011 (database/auth/ride integrity), 012 (Phase 2 account linking), 013 (feature-branch fields), and 014 (validation of feature constraints). Do not reuse a migration number or edit an already-applied migration; add a new numbered migration instead.
