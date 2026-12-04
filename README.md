# GoRide — Driver Review Workflow Prototype

## Run locally

1. Install dependencies: `npm install`
2. Copy `.env.example` to `.env` and set `DATABASE_URL` to your Postgres connection string (Neon, Supabase or a local Postgres server).
3. Start the app: `npm start` (or `node server.js`).
4. Open `http://localhost:3000`.

The server creates its tables on start (`db/schema.sql`), seeds the demo admin and then serves both the frontend and the API. Check the database with `npm run db:check`.

## Demo roles

- Passenger: create an account using any fictional name, phone and password.
- Driver: choose Driver and complete the driver registration fields, including fictional licence/vehicle details and a sample QR image.
- Admin: demo credentials are shown on the login screen (`Daksha Mishra` / `1000` / `1000`).

Accounts are created in the database on first sign-in; sign-in later uses the same phone, role and password.

## Driver application workflow

- Driver registration creates a Pending application.
- Admin can search by name, phone, vehicle details or application ID and filter by status.
- Admin can open an application to inspect the submitted details, payment QR preview and review timeline.
- Admin can mark an application Under review, Approve, Reject, Request correction (Action required), or Suspend an approved driver.
- Rejection, correction requests and suspension require an admin reason.
- When an application is marked Action required, the driver can open the application form, edit the details and resubmit. The timeline records the resubmission.
- Only an Approved driver can switch availability on.
- Admin decisions and resubmissions are recorded in the application timeline.

## Other demo features

- Passenger ride booking and ride history.
- Approved driver can accept/decline a pending ride.
- Completing a ride calculates a 10% platform commission.
- Driver QR is shown to the passenger after a completed ride. The app does not verify whether a payment was made.
- Passenger and driver positions are shared through the database while the map is open (last two minutes).

## Database

Tables (see `db/schema.sql`):

| Table | Purpose |
| --- | --- |
| `users` | Passenger, driver and admin accounts with scrypt password hashes |
| `sessions` | Bearer tokens for signed-in users (12 hour expiry) |
| `driver_applications` | Driver onboarding applications and current status |
| `application_events` | Append-only review timeline for each application |
| `rides` | Ride requests, assignment, commission and earnings |
| `driver_status` | Online/offline flag per driver |
| `driver_locations` | Shared GPS positions for the live map |

API routes (all JSON, `Authorization: Bearer <token>` except health and sign-in):

```
GET    /api/health
POST   /api/auth/login          POST /api/auth/lookup
POST   /api/auth/logout         GET  /api/state
POST   /api/rides               PATCH /api/rides/:id        (accept | decline | complete | cancel)
POST   /api/applications        PATCH /api/applications/:id  (admin review)
POST   /api/driver/availability
GET    /api/locations           POST /api/locations          DELETE /api/locations/mine
```

## Important limitations — not production-ready

- Login and role checks are demo-level: passwords are hashed server-side, but there is no OTP, email verification or password reset.
- The admin demo account credentials are published in the frontend.
- Do not enter real identity, licence, vehicle registration, payment, bank or personal information. Use fictional demo data and a sample QR image only.
- QR display is not payment verification; no payment is collected or confirmed.
- No live ride dispatch, push notifications, GPS routing or payouts are implemented.
- Do not deploy this version for public use or real passenger/driver operations.
