# GoRide — Postgres-backed ride-booking prototype

## Run locally

1. Install dependencies: `npm install`.
2. Copy `.env.example` to `.env` and configure `DATABASE_URL`.
3. Configure the Neon Auth values for the same Neon branch: `NEON_AUTH_BASE_URL` and `NEON_AUTH_COOKIE_SECRET`.
4. Run `npm start` and open `http://localhost:3000/auth.html`.

The server applies ordered SQL migrations at startup. Use a disposable local database or Neon child branch for development.

## Authentication and account roles

- GoRide uses Neon Managed Auth email/password sessions. The browser keeps the signed same-origin session cookie; application API requests do not accept browser-supplied user IDs or roles.
- New profiles may be Passenger or Driver applicant. Driver operations remain blocked until the application is approved by an administrator.
- Admin access is never selectable in the UI. An existing admin row can be linked only when its Neon Auth user ID is explicitly listed in `GORIDE_ADMIN_AUTH_USER_IDS`.
- Phone/password API login is retired. Existing phone-keyed accounts are **not** automatically claimable by entering their phone number. They require a verified, administrator-assisted identity-linking process.
- Do not share `.env`, auth cookies, passwords, database URLs or other credentials.

## Driver application workflow

- A Driver account can submit an application.
- Admin can review an application and approve, reject, request corrections or suspend a driver.
- Only an approved driver can go online, share location or accept rides.
- Application status changes are recorded in the application event timeline.

## Ride operations

- Passengers can create and cancel their own rides.
- Approved drivers can accept and complete rides.
- A database partial unique index enforces at most one accepted ride per driver.
- A conditional update ensures only one driver can accept a searching ride.
- Declining a ride is recorded per driver; it does not globally hide the ride from other drivers.
- Fare and commission values are computed by the server, not trusted from the browser.

## Database

The baseline schema is in `db/schema.sql`; changes to existing tables belong in ordered files under `db/migrations/`. Migration 007 adds the Neon Auth identity link, per-driver decline records and the one-active-ride guard. It intentionally stops if duplicate active rides already exist so an operator can resolve them explicitly.

## Environment

Required:
- `DATABASE_URL`
- `NEON_AUTH_BASE_URL`
- `NEON_AUTH_COOKIE_SECRET` (at least 32 characters)

Optional:
- `GORIDE_ADMIN_AUTH_USER_IDS`: comma-separated trusted Neon Auth user IDs allowed to link to the existing admin row.
- `SEED_ADMIN=false` by default. Admin seeding is opt-in and requires explicit `ADMIN_NAME`, `ADMIN_PHONE` and a strong `ADMIN_PASSWORD`.

## Important rollout limits

- Neon Auth is configured on a branch. Do not assume a local Docker/Postgres database shares the same Neon Auth service.
- Existing users need a verified linking procedure before they can use Neon Auth. Do not link accounts based only on a submitted phone number.
- Production rollout requires email verification, custom SMTP, trusted production domains, secure HTTPS deployment, rate limiting, monitoring, backups and an administrator recovery process.
- The prototype does not provide live dispatch, push notifications, route navigation, payment collection/verification or driver payouts.
- Use fictional demo data in development. Do not run real rides or enter real identity, licence, vehicle, payment or banking information until the product has completed a security and operational review.


## Neon Realtime live activity feed

GoRide includes a small authenticated live activity panel to verify Neon Realtime end to end.

1. Enable Realtime on the same Neon branch as `DATABASE_URL`, and allow the browser app origin in `neon.ts`.
2. Pull the branch environment locally with `neon env pull --service postgres --service realtime`. Keep `NEON_REALTIME_SECRET` server-side; do not prefix it with `VITE_` or commit `.env.local`.
3. Install dependencies with `npm install`, then start with `npm start`. The start command bundles the official browser SDK entrypoint.
4. The API checks the signed Neon Auth session and seals a parameterized read-only query. The browser subscribes through one Realtime client and renews the sealed query before expiry.
5. An administrator can use **Insert a live test event**. The server inserts one row and returns the transaction ID; the feed updates from the subscription without polling.

For a direct SDK verification that inserts a fresh test row and waits until the subscriber receives it, run:

```bash
npm run realtime:smoke
```

The smoke test requires `DATABASE_URL`, `NEON_REALTIME_URL`, and `NEON_REALTIME_SECRET` from the same Neon branch. It prints the received row only, never environment values. The demo table has a primary key and intentionally does not use row-level security, which is currently unsupported by Realtime subscriptions.
