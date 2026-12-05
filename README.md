# GoRide

GoRide is a ride-booking web application prototype for passengers, drivers and administrators. This branch connects the application to PostgreSQL and Neon Auth while retaining the existing GoRide interface and feature work.

## Current application features

- Passenger, driver and admin views with role checks enforced by the server.
- Email/password authentication through Neon Auth.
- Shared PostgreSQL records for users, driver applications, ride requests, ride status and driver availability.
- Driver application review and status history.
- Vehicle-based subscription selections:
  - Bike and Auto / E-rickshaw: NPR 40 daily, NPR 250 weekly, NPR 900 monthly.
  - Car: NPR 100 daily, NPR 2,000 monthly, NPR 20,000 yearly.
  - Free demo option.
- Live driver GPS sharing through the authenticated API and Leaflet map.
- Ride chat stored with the ride record and available to its assigned passenger and driver.
- Passenger ride ratings stored in PostgreSQL.
- Automatic driver-area suggestions based on open ride requests and available driver locations.
- Optional nighttime female-driver preference stored with the ride request. It is a preference only; matching must still use verified and available drivers.

## Run locally

Requirements: Node.js 20.12 or newer and a PostgreSQL database.

1. Clone this branch:
   ```bash
   git clone -b integration/neon-database https://github.com/Daksha-tech/GoRide.git
   cd GoRide
   ```
2. Install dependencies:
   ```bash
   npm install
   ```
3. Copy the environment template:
   ```bash
   cp .env.example .env
   ```
4. Fill the required server-side values in `.env` (see the database and authentication setup below).
5. Start GoRide:
   ```bash
   npm start
   ```
6. Open `http://localhost:3000`.

The server binds to `0.0.0.0` by default so another device on the same local network can reach it. Browser GPS access generally requires HTTPS or localhost; a plain HTTP LAN address may not be treated as a secure context.

## Database and authentication setup

Create or select a PostgreSQL database (Neon is supported). In `.env`, configure:

- `DATABASE_URL`: pooled PostgreSQL connection string.
- `DATABASE_URL_UNPOOLED`: direct connection string for migrations, if provided by your database host.
- `NEON_AUTH_BASE_URL`: Neon Auth URL configured for the same Neon project/branch.
- `NEON_AUTH_COOKIE_SECRET`: random secret of at least 32 characters. Generate locally; never commit it.
- `GORIDE_ADMIN_AUTH_USER_IDS`: comma-separated Neon Auth user IDs explicitly authorized for the GoRide admin portal. Never allowlist an email address or a user-controlled value.

### Administrator setup

1. Create the administrator identity in the project's Neon Auth instance.
2. Copy its immutable Neon Auth user ID from the trusted Auth user-management view.
3. Set `GORIDE_ADMIN_AUTH_USER_IDS` on the deployment to that ID (comma-separated only if multiple named administrators are intentionally authorized).
4. Open `/admin` and sign in with that Neon Auth email and password. On a clean database reset, the first allowlisted sign-in creates the single GoRide admin profile and asks for its contact phone. If exactly one legacy admin profile already exists, the allowlisted identity is linked to that profile instead.
5. Keep the allowlist server-side, restrict deployment-variable access, and remove IDs promptly when staff access is revoked.

The admin portal does not use the retired database-backed password/session login. API identity and admin authorization are resolved from the signed Neon Auth session plus the server-side user-ID allowlist.

Then run:

```bash
npm run db:check
npm start
```

The server runs the baseline schema and pending migrations during startup. Migration 012 adds the existing GoRide feature fields for subscription selections, pickup coordinates, chat, ratings and the optional driver preference.

New users can create Passenger or Driver accounts through `/auth.html`. Admin is not a public signup role. Admin access must be configured by the project owner through a controlled server-side process.

## Important limitations

- Subscription selection is stored, but no payment gateway, payment verification or subscription-expiry enforcement is connected.
- Driver suggestions are based on live database records available to the app; they are not Gemini-generated city-wide forecasts.
- Public map tiles and GPS/geocoding services have usage limits and are not guaranteed production infrastructure.
- The application does not yet provide production-grade dispatch, push notifications, emergency response, route navigation, refunds or verified driver payouts.
- Do not use real identity, licence, financial or passenger data until the deployment has completed a security and privacy review.
- Use HTTPS for any deployment accessible outside localhost.

## Development checks

```bash
npm test
npm run db:check
npm run db:smoke
```

Use a disposable development database or a separate Neon branch for tests. Never commit `.env`, database URLs, Neon Auth secrets or other credentials.


### Optional driver demand insights
The driver demand-insights panel is available only to signed-in driver accounts. To enable it, configure `GEMINI_API_KEY` and a long random `GORIDE_INSIGHTS_ACCESS_TOKEN` as server-side deployment secrets. The driver supplies the private access token in the panel; it is never stored in the repository. Requests contain only up to 10 area labels and aggregate request/driver counts (0–500), not names, phone numbers, exact coordinates, or ride chat. Leave either secret unset to keep this optional feature disabled.
