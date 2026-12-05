# GoRide — PostgreSQL integration branch

This branch integrates the existing GoRide passenger/driver/admin interface with a shared PostgreSQL database and Neon Auth. It is a development integration, not a production ride-hailing service.

## Included
- Neon Auth email/password sign-up and sign-in with a same-origin, HttpOnly session cookie.
- PostgreSQL-backed user profiles, driver applications, ride requests, driver availability and location records.
- Ordered SQL migrations with checksums and transactional application.
- Server-side role and ride-participant checks.
- Database-backed ride chat and passenger ratings.
- Vehicle-specific driver subscription selections:
  - Bike and Auto / E-rickshaw: NPR 40 daily, NPR 250 weekly, NPR 900 monthly.
  - Car: NPR 100 daily, NPR 2,000 monthly, NPR 20,000 yearly.
  - Free demo selection remains available.
- Automatic driver-area suggestions based on open ride demand and the count of other verified online drivers within approximately 2.5 km, when pickup and driver GPS coordinates are available.
- Existing Leaflet map enhancements and driver application review UI.

## Requirements
- Node.js 20.12 or newer.
- A PostgreSQL database. Neon is the intended hosted option.
- A Neon Auth project/configuration for email sign-in.

## Setup
1. Clone this branch:
   ```bash
   git clone -b feature/goride-database-integration https://github.com/Daksha-tech/GoRide.git
   cd GoRide
   ```
2. Install dependencies:
   ```bash
   npm install
   ```
3. Copy `.env.example` to `.env`.
4. In the Neon dashboard, create or select a PostgreSQL project and copy its pooled connection string into `DATABASE_URL`. If available, put the direct (unpooled) connection string in `DATABASE_URL_UNPOOLED` for migrations.
5. Configure Neon Auth and set `NEON_AUTH_BASE_URL` and a strong `NEON_AUTH_COOKIE_SECRET` (at least 32 characters). The Neon Auth deployment/configuration process may also provide the JWKS URL.
6. Configure the initial administrator through a controlled, private setup. Do not put admin passwords, API keys or database credentials in frontend files or Git. Only set `GORIDE_ADMIN_AUTH_USER_IDS` after verifying the intended Neon Auth user ID and admin account.
7. Start GoRide:
   ```bash
   npm start
   ```
8. Open `http://localhost:3000` and create a passenger or driver account. Admin accounts require separate server-side authorization.

## Optional Gemini demand insights
Set `GEMINI_API_KEY` in the server-side `.env` file to enable the manual aggregate-demand analysis panel. The browser does not receive this key. The endpoint accepts only area labels and aggregate request/driver counts; if the key is absent, the panel reports that insights are not configured.

## Database commands
- `npm run db:check` — check database connectivity and migration state.
- `npm run db:migrate` — apply pending migrations.
- `npm test` — run the included automated tests.

The server applies the schema and pending migrations during startup. Review migration output in the terminal.

## Important behavior and limitations
- Data is stored in PostgreSQL and can be shared across devices when the app is deployed behind HTTPS and all clients use the same server/database.
- Browser GPS requires HTTPS or localhost. A plain HTTP LAN address may block geolocation.
- Driver subscriptions are recorded as selections only. No payment gateway, payment verification, paid activation or expiry enforcement is implemented.
- Driver suggestions are algorithmic, not Gemini-generated. They need pickup GPS and recent verified driver GPS records; areas without sufficient coordinates are not guessed.
- The optional female-driver preference is recorded with a ride request. It is not yet used to guarantee or filter driver assignment; no gender-based assumption is made.
- Public OpenStreetMap tiles and public routing/geocoding services are demo dependencies with fair-use limits.
- SMS, push notifications, automatic dispatch, real-time map broadcasting, insurance/safety operations, payouts and production payment processing are not complete.
- Neon Realtime demo dependencies/routes are included from the backend branch, but the ride chat currently uses authenticated API polling rather than a dedicated Realtime subscription.
- Existing localStorage demo data is not automatically migrated into PostgreSQL. The old browser records remain local to the browser and should not be assumed to be imported.
- Never test with real identity documents, real driving-licence numbers, passwords reused elsewhere, or real payment credentials until the system has received an independent security review.

## Branch safety
This is a separate integration branch based on `feature/goride-smart-upgrade`. It does not change `main` or merge the existing draft pull request.
