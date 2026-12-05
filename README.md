# GoRide — Driver Review Workflow Prototype

## Run locally
1. Extract this folder.
2. Open a terminal inside `GoRide_FullStack_Starter`.
3. Run `node server.js`.
4. Open `http://localhost:3000`.

## Demo roles
- Passenger: create a local demo account using any fictional name, phone and password.
- Driver: choose Driver and complete the driver registration fields, including fictional licence/vehicle details and a sample QR image.
- Admin: demo credentials are shown on the login screen (`Daksha Mishra` / `1000` / `1000`).

## Driver application workflow
- Driver registration creates a Pending application.
- Admin can search by name, phone, vehicle details or application ID and filter by status.
- Admin can open an application to inspect the submitted details, payment QR preview and review timeline.
- Admin can mark an application Under review, Approve, Reject, Request correction (Action required), or Suspend an approved driver.
- Rejection, correction requests and suspension require an admin reason.
- When an application is marked Action required, the driver can open the application form, edit the details and resubmit. The timeline records the resubmission.
- Only an Approved driver can switch availability on.
- Admin decisions and resubmissions are recorded in a local application history.

## Other demo features
- Passenger ride booking and local ride history.
- Approved demo driver can accept/decline a pending local ride.
- Completing a ride calculates a demo 10% platform commission.
- Driver QR can be displayed to the passenger after a completed local ride. The app does not verify whether a payment was made.

## Important limitations — not production-ready
This is still a **localStorage prototype**, not a live ride-hailing platform:
- Data exists only in the same browser profile on the same device. Admin and driver on separate devices cannot share applications or approve each other.
- Login and role checks are demo-only. Passwords are stored in browser localStorage and the admin credentials are visible in the frontend code. Do not use real passwords.
- Local browser data can be edited or deleted by anyone with access to the browser.
- Do not enter real identity, licence, vehicle registration, payment, bank or personal information. Use fictional demo data and a sample QR image only.
- QR display is not payment verification; no payment is collected or confirmed.
- No secure identity verification, server-side admin access control, live ride dispatch, cross-device database, push notifications or payouts are implemented.
- Do not deploy this version for public use or real passenger/driver operations.

## Next production step
Replace localStorage with a server-side API, authenticated user accounts, role-based authorization, database storage, secure document upload and audit logging. The frontend demo is useful for testing the review flow, but it does not provide those production protections.
