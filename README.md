# GoRide — Local MVP + Cloudflare Worker preview

## Current features
- Passenger, driver and admin demo views.
- Optional gender field on account creation.
- Driver licence, vehicle and payment-QR details are collected in the driver dashboard application, not on the login screen.
- Driver application review workflow with approval states and a local timeline.
- Google Maps JavaScript API integration for the passenger and driver maps.
- GPS sharing and local ride markers (same browser profile only).
- Optional nighttime female-driver preference stored with the ride request.
- Local ride chat after a driver accepts a request.
- Passenger ride ratings and a local driver rating average.
- Gemini demand-insights preview that accepts only aggregate area labels and counts.
- A reusable driver-ranking helper: verified and online drivers first; if the passenger explicitly opts in for a nighttime female-driver preference, female drivers are considered first, followed by rating and distance.

## Run locally
1. Install Node.js.
2. From the project folder, run `npm install`.
3. Run `npm run dev` to start Wrangler locally, or `node server.js` for the original static local server.
4. Open the local address printed by Wrangler (or `http://localhost:3000` for `node server.js`).

## Configure Google Maps
1. Create a Google Maps JavaScript API key in Google Cloud.
2. Enable Maps JavaScript API and configure billing if Google requires it.
3. Restrict the browser key to your own website referrers and only the Maps JavaScript API.
4. Put the browser key in `public/config.js` in place of `ADD_GOOGLE_MAPS_BROWSER_KEY`.

A browser key is visible to users by design, so referrer and API restrictions are essential. Google Maps billing may create costs; have a parent/guardian review billing and quotas before enabling it.

## Configure Gemini on Cloudflare
Set both values as Worker secrets (never put them in frontend files or Git):
- `GEMINI_API_KEY` — your Gemini API key.
- `GORIDE_INSIGHTS_ACCESS_TOKEN` — a separate private token used to protect the preview endpoint.

Commands:
```bash
npx wrangler secret put GEMINI_API_KEY
npx wrangler secret put GORIDE_INSIGHTS_ACCESS_TOKEN
```

Optional model override:
```bash
npx wrangler secret put GEMINI_MODEL
```
If no model override is configured, the Worker currently defaults to `gemini-3.8-flash`. Check the model available to your own Gemini API project before use.

The Driver Centre contains a demand-insights preview. Enter aggregate counts and the private access token. Do not share the token. The Worker validates input, limits request size, applies a basic per-isolate request limit, and sends only area labels and aggregate demand/driver counts to Gemini.

Deploy with `npm run deploy` after configuring the Cloudflare account and secrets.

## Important limitations — not production-ready
This project is still a prototype:
- Accounts, passwords, rides, applications, ratings and chat are stored in browser localStorage. Passwords are not securely hashed; do not use real credentials or identity information.
- LocalStorage does not synchronize across different devices. GPS visibility, chat, ratings, matching and driver applications are not a real multi-user service.
- The optional gender preference is saved on a local ride and the ranking helper is prepared, but it is not yet connected to a trusted server-side dispatch system.
- Driver demand counts are manually entered sample aggregates. No live city-wide supply/demand feed is connected.
- The access token is a preview safeguard, not a real paid subscription or payment-verification system. No subscription billing is implemented.
- The Worker in-memory rate limiter is best-effort and is not sufficient for a public production service.
- No secure shared database, OTP authentication, server-side role authorization, real-time cross-device chat, push notifications, payment processing, verified payouts or production driver dispatch are implemented.
- Google Maps requires a valid restricted browser key and may incur usage charges.
- Do not deploy this version for real passenger or driver operations. A production release needs secure authentication, database-backed records, server-side dispatch and subscription authorization, robust rate limiting, privacy controls, monitoring and independent security review.

Use fictional test information only.
