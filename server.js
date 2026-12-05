/* GoRide server: static frontend + Postgres-backed JSON API. */
const http = require("http");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

// Load local Neon CLI output before the legacy .env file; shell-injected
// variables always take precedence. Keep .env.local and .env out of Git.
for (const file of [".env.local", ".env"]) {
  if (fs.existsSync(path.join(__dirname, file))) process.loadEnvFile(path.join(__dirname, file));
}
const db = require("./db");
const { handleAuthRoute, getNeonAuthSession } = require("./lib/neon-auth");

const PORT = Number(process.env.APP_PORT || process.env.PORT || 3000);
const HOST = process.env.HOST || "0.0.0.0";
const root = path.join(__dirname, "public");
const types = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon"
};

const FARE_BY_VEHICLE = { Bike: 110, "Auto / E-rickshaw": 140, Auto: 140, Car: 300 };
const APPLICATION_STATUSES = ["pending", "under_review", "action_required", "approved", "rejected", "suspended"];
const REVIEW_STATUSES = ["under_review", "approved", "rejected", "action_required", "suspended"];
const REASON_REQUIRED = ["action_required", "rejected", "suspended"];
const QR_IMAGE_RE = /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=\s]+$/i;

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

/* ------------------------------- helpers ------------------------------- */

function sendJson(res, status, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store"
  });
  res.end(body);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on("data", chunk => {
      size += chunk.length;
      if (size > 2 * 1024 * 1024) {
        reject(new HttpError(413, "Request body is too large."));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      if (!chunks.length) return resolve({});
      try {
        const parsed = JSON.parse(Buffer.concat(chunks).toString("utf8"));
        resolve(parsed && typeof parsed === "object" ? parsed : {});
      } catch {
        reject(new HttpError(400, "Invalid JSON body."));
      }
    });
    req.on("error", reject);
  });
}

const clean = (value, max = 200) => String(value ?? "").trim().slice(0, max);

function newId(prefix) {
  return prefix + Date.now() + crypto.randomBytes(2).toString("hex").toUpperCase();
}

function mapApplication(row) {
  return {
    id: row.id,
    name: row.name,
    phone: row.phone,
    license: row.license || "",
    vehicle: row.vehicle,
    vehicleNumber: row.vehicle_number || "",
    vehicleModel: row.vehicle_model || "",
    vehicleColor: row.vehicle_color || "",
    qrImage: row.qr_image || "",
    subscriptionPlan: row.subscription_plan || "demo_free",
    subscriptionExpiresAt: row.subscription_expires_at ? row.subscription_expires_at.toISOString() : null,
    status: row.status,
    adminNote: row.admin_note || "",
    createdAt: row.created_at.toISOString(),
    updatedAt: row.updated_at.toISOString(),
    history: []
  };
}

function mapRide(row, viewer = {}) {
  const isAdmin = viewer.role === "admin";
  const isPassenger = viewer.role === "passenger";
  const isAssignedDriver = viewer.role === "driver" && row.driver_phone === viewer.phone;
  return {
    id: row.id,
    pickup: row.pickup,
    destination: row.destination,
    vehicle: row.vehicle,
    payment: row.payment,
    fare: row.fare,
    status: row.status,
    // Keep contact numbers private; a driver only receives their own assignment number.
    passengerPhone: isAdmin || isPassenger ? row.passenger_phone || "" : "",
    driverPhone: isAdmin || isAssignedDriver ? row.driver_phone || "" : "",
    commission: row.commission,
    driverEarning: row.driver_earning,
    requestedFemaleDriver: Boolean(row.requested_female_driver),
    pickupLat: row.pickup_lat == null ? null : Number(row.pickup_lat),
    pickupLng: row.pickup_lng == null ? null : Number(row.pickup_lng),
    rating: row.rating == null ? null : Number(row.rating),
    ratingComment: row.rating_comment || "",
    createdAt: row.created_at.toISOString(),
    completedAt: row.completed_at ? row.completed_at.toISOString() : null
  };
}

async function loadApplications(whereSql = "", params = []) {
  const apps = await db.query(
    `select * from driver_applications ${whereSql} order by updated_at desc limit 200`,
    params
  );
  if (!apps.rowCount) return [];

  const ids = apps.rows.map(row => row.id);
  const events = await db.query(
    `select application_id, status, note, actor, created_at
       from application_events
      where application_id = any($1::text[])
      order by created_at desc, id desc`,
    [ids]
  );

  const history = new Map();
  for (const event of events.rows) {
    const list = history.get(event.application_id) || [];
    list.push({
      status: event.status,
      note: event.note,
      by: event.actor,
      at: event.created_at.toISOString()
    });
    history.set(event.application_id, list);
  }

  return apps.rows.map(row => ({ ...mapApplication(row), history: history.get(row.id) || [] }));
}

async function approvedDriver(phone) {
  const result = await db.query(
    "select status from driver_applications where phone = $1",
    [phone]
  );
  return result.rows[0]?.status === "approved";
}

async function driverOnline(phone) {
  const result = await db.query("select online from driver_status where phone = $1", [phone]);
  return Boolean(result.rows[0]?.online);
}

async function setDriverOffline(phone) {
  await db.query(
    `insert into driver_status (phone, online, updated_at) values ($1, false, now())
     on conflict (phone) do update set online = false, updated_at = now()`,
    [phone]
  );
  await db.query("delete from driver_locations where phone = $1 and role = 'driver'", [phone]);
}

function readDriverFields(body, { allowMissingQr = false } = {}) {
  const source = body.driver && typeof body.driver === "object" ? body.driver : body;
  const fields = {
    license: clean(source.license, 40),
    vehicleNumber: clean(source.vehicleNumber, 30),
    vehicle: clean(source.vehicle, 30) || "Bike",
    vehicleModel: clean(source.vehicleModel, 60),
    vehicleColor: clean(source.vehicleColor, 30),
    qrImage: String(source.qrImage || ""),
    subscriptionPlan: clean(source.subscriptionPlan, 20) || "demo_free"
  };

  if (!fields.license || !fields.vehicleNumber || !fields.vehicleModel || !fields.vehicleColor) {
    throw new HttpError(400, "Complete all required driver and vehicle fields.");
  }
  if (fields.qrImage && (!QR_IMAGE_RE.test(fields.qrImage) || fields.qrImage.length > 1_400_000)) {
    throw new HttpError(400, "QR image must be a valid PNG, JPG or WEBP smaller than 1 MB.");
  }
  const plans = fields.vehicle === "Car" ? ["daily", "monthly", "yearly", "demo_free"] : ["daily", "weekly", "monthly", "demo_free"];
  if (!plans.includes(fields.subscriptionPlan)) throw new HttpError(400, "Choose a valid subscription plan for this vehicle.");
  return fields;
}

/* -------------------------------- routes -------------------------------- */

const routes = [];
const route = (method, pattern, handler) => routes.push({ method, pattern, handler });

function matchRoute(method, pathname) {
  const actual = pathname.split("/");
  for (const entry of routes) {
    if (entry.method !== method) continue;
    const parts = entry.pattern.split("/");
    if (parts.length !== actual.length) continue;
    const params = {};
    let matched = true;
    for (let i = 0; i < parts.length; i += 1) {
      if (parts[i].startsWith(":")) params[parts[i].slice(1)] = decodeURIComponent(actual[i]);
      else if (parts[i] !== actual[i]) {
        matched = false;
        break;
      }
    }
    if (matched) return { handler: entry.handler, params };
  }
  return null;
}

async function currentUser(authSession) {
  const authUser = authSession?.user;
  const authUserId = authUser?.id;
  if (!authUserId) return null;

  // Only copy an email from Neon Auth after Better Auth marks it verified.
  // The unique lower-case email index prevents two GoRide profiles from
  // claiming the same verified address. If another profile owns it, keep
  // the existing profile email and let the authenticated request continue.
  const email = clean(authUser.email, 320).toLowerCase();
  if (authUser.emailVerified === true && email) {
    const synced = await db.query(
      `with updated as (
         update users u
            set email = $2
          where u.neon_auth_user_id = $1
            and u.email is distinct from $2
            and not exists (
              select 1 from users other
               where other.id <> u.id and lower(other.email) = $2
            )
          returning u.id, u.name, u.phone, u.role
       )
       select * from updated
       union all
       select u.id, u.name, u.phone, u.role
         from users u
        where u.neon_auth_user_id = $1
          and not exists (select 1 from updated)
       limit 1`,
      [authUserId, email]
    );
    return synced.rows[0] || null;
  }

  const result = await db.query(
    `select u.id, u.name, u.phone, u.role
       from users u
      where u.neon_auth_user_id = $1
      limit 1`,
    [authUserId]
  );
  return result.rows[0] || null;
}

function adminAuthUserIds() {
  return new Set(
    String(process.env.GORIDE_ADMIN_AUTH_USER_IDS || "")
      .split(",")
      .map(value => value.trim())
      .filter(Boolean)
  );
}

let realtimeServerPromise;

async function getRealtimeServer() {
  if (!process.env.NEON_REALTIME_SECRET) {
    throw new HttpError(503, "Neon Realtime is not configured on this server.");
  }
  if (!realtimeServerPromise) {
    realtimeServerPromise = import("@neon/realtime/server").then(({ createRealtime }) => {
      const databaseUrl = new URL(process.env.DATABASE_URL);
      const databaseName = decodeURIComponent(databaseUrl.pathname.replace(/^\//, "")) || "neondb";
      return createRealtime({
        secret: process.env.NEON_REALTIME_SECRET,
        db: databaseName
      });
    }).catch(error => {
      realtimeServerPromise = null;
      throw error;
    });
  }
  return realtimeServerPromise;
}

route("GET", "/api/realtime/config", async () => {
  const url = clean(process.env.NEON_REALTIME_URL, 2048);
  if (!url) throw new HttpError(503, "Neon Realtime URL is not configured on this server.");
  return { url };
});

route("GET", "/api/realtime/demo/sealed", async () => {
  const { rawSql } = await import("@neon/realtime/server");
  const realtime = await getRealtimeServer();
  const query = rawSql(
    `select id, message, created_at
       from goride_realtime_demo_events
      where topic = $1
      order by id desc
      limit 25`,
    ["goride-demo"]
  );
  return realtime.seal({ query });
});

route("POST", "/api/realtime/demo/events", async ({ user, body }) => {
  if (user.role !== "admin") throw new HttpError(403, "Only an admin can create a Realtime test event.");
  const message = clean(body.message, 180);
  if (!message) throw new HttpError(400, "Enter a short test message.");
  const result = await db.query(
    `insert into goride_realtime_demo_events (topic, message)
     values ('goride-demo', $1)
     returning id, pg_current_xact_id()::text as txid`,
    [message]
  );
  return { id: result.rows[0].id, txid: result.rows[0].txid };
});

route("GET", "/api/health", async () => {
  const result = await db.query("select now() as at");
  return { ok: true, database: "up", at: result.rows[0].at.toISOString() };
});

route("GET", "/api/auth/session", async ({ user, authUser }) => ({
  user: user ? { name: user.name, phone: user.phone, role: user.role } : null,
  profileRequired: Boolean(authUser && !user),
  authUser: authUser ? { id: authUser.id, name: authUser.name || "", email: authUser.email || "" } : null
}));

route("POST", "/api/auth/profile", async ({ authUser, body }) => {
  if (!authUser?.id) throw new HttpError(401, "Sign in with email before creating your GoRide profile.");

  const linked = await db.query(
    "select id, name, phone, role from users where neon_auth_user_id = $1",
    [authUser.id]
  );
  if (linked.rowCount) {
    const row = linked.rows[0];
    return { user: { name: row.name, phone: row.phone, role: row.role } };
  }

  // Admin privileges are granted only to server-configured Neon Auth user IDs.
  if (adminAuthUserIds().has(authUser.id)) {
    const admins = await db.query("select id, name, phone from users where role = 'admin' order by created_at asc limit 2");
    if (admins.rowCount !== 1) {
      throw new HttpError(503, "Admin account mapping needs administrator setup before this account can continue.");
    }
    const mapped = await db.query(
      "update users u set neon_auth_user_id = $1, email = case when $3::boolean and nullif(btrim($4), '') is not null then lower(btrim($4)) else u.email end where u.id = $2 and (u.neon_auth_user_id is null or u.neon_auth_user_id = $1) and (not $3::boolean or nullif(btrim($4), '') is null or not exists (select 1 from users other where other.id <> u.id and lower(other.email) = lower(btrim($4)))) returning u.name, u.phone, u.role",
      [authUser.id, admins.rows[0].id, authUser.emailVerified === true, clean(authUser.email, 320)]
    );
    if (!mapped.rowCount) throw new HttpError(409, "This admin account is already linked to another sign-in.");
    const row = mapped.rows[0];
    return { user: { name: row.name, phone: row.phone, role: row.role } };
  }

  const name = clean(body.name || authUser.name, 80);
  const phone = clean(body.phone, 30);
  const role = clean(body.accountType, 20) || "passenger";
  if (name.length < 2) throw new HttpError(400, "Enter your name.");
  if (!/^[0-9+() .-]{7,30}$/.test(phone)) throw new HttpError(400, "Enter a valid contact phone number.");
  if (!["passenger", "driver"].includes(role)) throw new HttpError(400, "Choose Passenger or Driver.");

  // Serialize profile creation by phone so concurrent sign-ups cannot claim
  // the same contact number under different roles.
  try {
    const row = await db.withClient(async client => {
      await client.query("begin");
      try {
        await client.query("select pg_advisory_xact_lock(hashtextextended($1, 0))", [phone]);
        const existingPhone = await client.query(
          `select 1 from users where phone = $1
           union all
           select 1 from driver_applications where phone = $1
           union all
          select 1 from rides where passenger_phone = $1 or driver_phone = $1
           union all
          select 1 from driver_status where phone = $1
           union all
          select 1 from driver_locations where phone = $1
           limit 1`,
          [phone]
        );
        if (existingPhone.rowCount) {
          throw new HttpError(409, "This phone number is already attached to an existing GoRide account. It needs verified administrator-assisted linking.");
        }
        const inserted = await client.query(
          `insert into users (name, phone, role, password_hash, neon_auth_user_id, email)
           values ($1, $2, $3, $4, $5, case when $6::boolean then lower(nullif(btrim($7), '')) else null end)
           returning name, phone, role`,
          [name, phone, role, "neon-auth-only:" + crypto.randomBytes(24).toString("hex"), authUser.id, authUser.emailVerified === true, clean(authUser.email, 320)]
        );
        await client.query("commit");
        return inserted.rows[0];
      } catch (err) {
        await client.query("rollback");
        throw err;
      }
    });
    return { user: { name: row.name, phone: row.phone, role: row.role } };
  } catch (err) {
    if (err.code === "23505") throw new HttpError(409, "This GoRide profile is already linked or the phone number is in use.");
    throw err;
  }
});

route("POST", "/api/auth/lookup", async () => {
  throw new HttpError(410, "Phone/password sign-in has been retired. Use Neon email sign-in.");
});

route("POST", "/api/auth/login", async () => {
  throw new HttpError(410, "Phone/password sign-in has been retired. Use Neon email sign-in.");
});

route("POST", "/api/auth/logout", async () => {
  throw new HttpError(410, "Use the Neon Auth sign-out endpoint.");
});

route("GET", "/api/state", async ({ user }) => {
  const isAdmin = user.role === "admin";
  const isDriver = user.role === "driver";

  const applications = isAdmin
    ? await loadApplications()
    : await loadApplications("where phone = $1", [user.phone]);

  let rides = [];
  if (isAdmin) {
    const result = await db.query("select * from rides order by created_at desc limit 200");
    rides = result.rows.map(row => mapRide(row, user));
  } else if (isDriver) {
    const online = await driverOnline(user.phone);
    const approved = await approvedDriver(user.phone);
    const showRequests = online && approved;
    const result = await db.query(
      `select r.* from rides r
        where r.driver_phone = $1
           or ($2::boolean and r.status = 'searching'
               and not exists (
                 select 1 from ride_declines d
                  where d.ride_id = r.id and d.driver_phone = $1
               ))
        order by r.created_at desc limit 100`,
      [user.phone, showRequests]
    );
    rides = result.rows.map(row => mapRide(row, user));
  } else {
    const result = await db.query(
      "select * from rides where passenger_phone = $1 order by created_at desc limit 100",
      [user.phone]
    );
    rides = result.rows.map(row => mapRide(row, user));
  }

  const summary = await db.query(
    `select coalesce(sum(driver_earning), 0)::int as wallet, count(*)::int as completed
       from rides where driver_phone = $1 and status = 'completed'`,
    [user.phone]
  );

  // Location sharing is exposed through the role-scoped /api/locations route.
  // Do not duplicate live coordinates into the general state payload.
  const locations = { rows: [] };

  let driverQr = "";
  if (user.role === "passenger") {
    const completed = await db.query(
      `select a.qr_image
         from rides r
         join driver_applications a on a.phone = r.driver_phone
        where r.passenger_phone = $1 and r.status = 'completed'
        order by r.completed_at desc nulls last
        limit 1`,
      [user.phone]
    );
    driverQr = completed.rows[0]?.qr_image || "";
  }

  return {
    user: { name: user.name, phone: user.phone, role: user.role },
    application: applications.find(app => app.phone === user.phone) || null,
    applications: isAdmin ? applications : [],
    rides,
    driver: {
      online: isDriver ? await driverOnline(user.phone) : false,
      wallet: summary.rows[0].wallet,
      completedRides: summary.rows[0].completed
    },
    locations: locations.rows.map(row => ({
      id: row.id,
      name: row.name,
      phone: row.phone,
      role: row.role,
      lat: row.lat,
      lng: row.lng,
      updatedAt: row.updated_at.getTime()
    })),
    driverQr
  };
});

route("POST", "/api/rides", async ({ user, body }) => {
  if (user.role !== "passenger") throw new HttpError(403, "Only passengers can book a ride.");

  const pickup = clean(body.pickup, 200);
  const destination = clean(body.destination, 200);
  if (!pickup || !destination) throw new HttpError(400, "Enter both pickup and destination.");

  const vehicle = clean(body.vehicle, 30) || "Bike";
  const payment = clean(body.payment, 30) || "Cash";
  const fare = FARE_BY_VEHICLE[vehicle] ?? 140;
  const requestedFemaleDriver = Boolean(body.requestedFemaleDriver);
  const pickupLat = body.pickupLat == null ? null : Number(body.pickupLat);
  const pickupLng = body.pickupLng == null ? null : Number(body.pickupLng);
  if ((pickupLat == null) !== (pickupLng == null) || (pickupLat != null && (!Number.isFinite(pickupLat) || !Number.isFinite(pickupLng) || pickupLat < -90 || pickupLat > 90 || pickupLng < -180 || pickupLng > 180))) {
    throw new HttpError(400, "Pickup coordinates are invalid.");
  }

  const result = await db.query(
    `insert into rides (id, passenger_phone, pickup, destination, vehicle, payment, fare, status, requested_female_driver, pickup_lat, pickup_lng)
     values ($1, $2, $3, $4, $5, $6, $7, 'searching', $8, $9, $10) returning *`,
    [newId("R"), user.phone, pickup, destination, vehicle, payment, fare, requestedFemaleDriver, pickupLat, pickupLng]
  );
  return mapRide(result.rows[0], user);
});

route("PATCH", "/api/rides/:id", async ({ user, params, body }) => {
  const action = clean(body.action, 20);
  const result = await db.query("select * from rides where id = $1", [params.id]);
  const ride = result.rows[0];
  if (!ride) throw new HttpError(404, "Ride not found.");

  if (action === "accept") {
    if (user.role !== "driver") throw new HttpError(403, "Only drivers can accept rides.");
    if (!(await approvedDriver(user.phone))) {
      throw new HttpError(403, "Your driver application must be approved before accepting rides.");
    }
    if (!(await driverOnline(user.phone))) {
      throw new HttpError(403, "Go online before accepting a ride request.");
    }
    if (ride.status !== "searching") throw new HttpError(409, "This ride is no longer available.");

    let updated;
    try {
      updated = await db.query(
        `update rides
            set status = 'accepted', driver_phone = $2
          where id = $1 and status = 'searching'
            and not exists (
              select 1 from rides
               where driver_phone = $2 and status = 'accepted'
            )
          returning *`,
        [ride.id, user.phone]
      );
    } catch (err) {
      if (err.code === "23505") throw new HttpError(409, "Complete your current ride first.");
      throw err;
    }
    if (!updated.rowCount) throw new HttpError(409, "This ride is no longer available, or you already have an active ride.");
    await db.query(
      `insert into driver_status (phone, online, updated_at) values ($1, false, now())
       on conflict (phone) do update set online = false, updated_at = now()`,
      [user.phone]
    );
    return mapRide(updated.rows[0], user);
  }

  if (action === "decline") {
    if (user.role !== "driver") throw new HttpError(403, "Only drivers can decline rides.");
    if (!(await approvedDriver(user.phone)) || !(await driverOnline(user.phone))) {
      throw new HttpError(403, "Only approved drivers who are online can decline ride requests.");
    }
    if (ride.status !== "searching") throw new HttpError(409, "This ride is no longer available.");
    const declined = await db.query(
      `insert into ride_declines (ride_id, driver_phone)
       select id, $2 from rides where id = $1 and status = 'searching'
       on conflict (ride_id, driver_phone) do nothing`,
      [ride.id, user.phone]
    );
    if (!declined.rowCount) throw new HttpError(409, "This ride is no longer available.");
    return { id: ride.id, declined: true };
  }

  if (action === "complete") {
    if (user.role !== "driver") throw new HttpError(403, "Only drivers can complete rides.");
    if (ride.status !== "accepted" || ride.driver_phone !== user.phone) {
      throw new HttpError(409, "This ride is not assigned to you.");
    }
    const commission = Math.round(ride.fare * 0.1);
    const earning = ride.fare - commission;
    const updated = await db.query(
      `update rides
          set status = 'completed', commission = $2, driver_earning = $3, completed_at = now()
        where id = $1 and status = 'accepted' and driver_phone = $4
        returning *`,
      [ride.id, commission, earning, user.phone]
    );
    if (!updated.rowCount) throw new HttpError(409, "This ride is no longer assigned to you.");
    return mapRide(updated.rows[0], user);
  }

  if (action === "cancel") {
    if (user.role !== "passenger" || ride.passenger_phone !== user.phone) {
      throw new HttpError(403, "Only the passenger who booked this ride can cancel it.");
    }
    const updated = await db.query(
      `update rides set status = 'cancelled'
        where id = $1 and passenger_phone = $2 and status in ('searching', 'accepted')
        returning *`,
      [ride.id, user.phone]
    );
    if (!updated.rowCount) throw new HttpError(409, "This ride can no longer be cancelled.");
    return mapRide(updated.rows[0], user);
  }

  throw new HttpError(400, "Unknown ride action.");
});

route("POST", "/api/applications", async ({ user, body }) => {
  if (user.role !== "driver") throw new HttpError(403, "Only drivers can submit applications.");

  const existing = await db.query("select * from driver_applications where phone = $1", [user.phone]);
  const current = existing.rows[0];
  const fields = readDriverFields(body, { allowMissingQr: Boolean(current) });
  const qrImage = fields.qrImage || (current ? current.qr_image : "");

  if (current) {
    if (current.status !== "action_required") {
      throw new HttpError(
        409,
        `This application is ${APPLICATION_STATUSES.includes(current.status) ? current.status.replace("_", " ") : current.status}. Only applications marked Action required can be resubmitted.`
      );
    }
    await db.withClient(async client => {
      await client.query(
        `update driver_applications
            set name = $2, license = $3, vehicle = $4, vehicle_number = $5,
                vehicle_model = $6, vehicle_color = $7, qr_image = $8, subscription_plan = $9,
                status = 'pending', admin_note = '', updated_at = now()
          where id = $1`,
        [
          current.id,
          user.name,
          fields.license,
          fields.vehicle,
          fields.vehicleNumber,
          fields.vehicleModel,
          fields.vehicleColor,
          qrImage,
          fields.subscriptionPlan
        ]
      );
      await client.query(
        `insert into application_events (application_id, status, note, actor)
         values ($1, 'pending', 'Corrected application resubmitted by driver.', 'Applicant')`,
        [current.id]
      );
    });
  } else {
    const applicationId = newId("A");
    await db.withClient(async client => {
      await client.query(
        `insert into driver_applications
           (id, phone, name, license, vehicle, vehicle_number, vehicle_model, vehicle_color, qr_image, subscription_plan)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
        [
          applicationId,
          user.phone,
          user.name,
          fields.license,
          fields.vehicle,
          fields.vehicleNumber,
          fields.vehicleModel,
          fields.vehicleColor,
          qrImage,
          fields.subscriptionPlan
        ]
      );
      await client.query(
        `insert into application_events (application_id, status, note, actor)
         values ($1, 'pending', 'Application submitted.', 'Applicant')`,
        [applicationId]
      );
    });
  }

  const [application] = await loadApplications("where phone = $1", [user.phone]);
  return application;
});

route("PATCH", "/api/applications/:id", async ({ user, params, body }) => {
  if (user.role !== "admin") throw new HttpError(403, "Only an admin can review applications.");

  const status = clean(body.status, 20);
  if (!REVIEW_STATUSES.includes(status)) throw new HttpError(400, "Choose a valid review decision.");

  let note = clean(body.note, 500);
  if (REASON_REQUIRED.includes(status) && !note) {
    throw new HttpError(400, "A reason is required for this decision.");
  }
  if (!note) {
    note = status === "under_review" ? "Application opened for admin review." : "Application approved by admin.";
  }

  const application = await db.query("select * from driver_applications where id = $1", [params.id]);
  if (!application.rowCount) throw new HttpError(404, "Application not found.");

  await db.withClient(async client => {
    await client.query(
      `update driver_applications
          set status = $2, admin_note = $3, updated_at = now()
        where id = $1`,
      [params.id, status, note]
    );
    await client.query(
      `insert into application_events (application_id, status, note, actor)
       values ($1, $2, $3, 'Admin')`,
      [params.id, status, note]
    );
  });

  if (status !== "approved") await setDriverOffline(application.rows[0].phone);

  const [updated] = await loadApplications("where id = $1", [params.id]);
  return updated;
});

route("POST", "/api/driver/availability", async ({ user, body }) => {
  if (user.role !== "driver") throw new HttpError(403, "Only drivers can change availability.");
  if (!(await approvedDriver(user.phone))) {
    throw new HttpError(403, "Your driver application must be approved by the admin first.");
  }

  const online = Boolean(body.online);
  await db.query(
    `insert into driver_status (phone, online, updated_at) values ($1, $2, now())
     on conflict (phone) do update set online = excluded.online, updated_at = now()`,
    [user.phone, online]
  );
  if (!online) {
    await db.query("delete from driver_locations where phone = $1 and role = 'driver'", [user.phone]);
  }
  return { online };
});

route("POST", "/api/driver-insights", async ({ user, body }) => {
  if (!["driver", "admin"].includes(user.role)) throw new HttpError(403, "Driver access required.");
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) throw new HttpError(503, "Gemini insights are not configured on the server yet.");
  const zones = Array.isArray(body.zones) ? body.zones.slice(0, 10).map(item => ({
    zone: clean(item.zone, 60), demand: Number(item.demand), availableDrivers: Number(item.availableDrivers)
  })) : [];
  if (!zones.length || zones.some(item => !item.zone || !Number.isInteger(item.demand) || !Number.isInteger(item.availableDrivers) || item.demand < 0 || item.availableDrivers < 0 || item.demand > 500 || item.availableDrivers > 500)) {
    throw new HttpError(400, "Provide up to 10 areas with whole-number demand and driver counts from 0 to 500.");
  }
  const prompt = "You are a cautious ride-demand assistant for a driver in Biratnagar, Nepal. Analyze only these aggregate area counts and give concise practical positioning suggestions. Do not guarantee income, infer personal traits, or ask the driver to speed or break rules. Clearly state that the counts are estimates. Data: " + JSON.stringify(zones);
  const response = await fetch("https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=" + encodeURIComponent(apiKey), {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ contents: [{ parts: [{ text: prompt }] }], generationConfig: { temperature: 0.3, maxOutputTokens: 450 } })
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw new HttpError(502, payload.error?.message || "Gemini could not generate insights.");
  const insights = payload.candidates?.[0]?.content?.parts?.map(part => part.text || "").join("\n").trim();
  if (!insights) throw new HttpError(502, "Gemini returned no insight text.");
  return { insights };
});
route("GET", "/api/driver/suggestions", async ({ user }) => {
  if (user.role !== "driver") throw new HttpError(403, "Driver access required.");
  const demands = await db.query("select pickup, pickup_lat, pickup_lng, count(*)::int as demand from rides where status = 'searching' group by pickup, pickup_lat, pickup_lng order by demand desc limit 100");
  const drivers = await db.query("select l.lat, l.lng from driver_locations l join driver_status s on s.phone = l.phone and s.online = true join driver_applications a on a.phone = l.phone and a.status = 'approved' where l.role = 'driver' and l.phone <> $1 and l.updated_at > now() - interval '2 minutes'", [user.phone]);
  const areas = new Map();
  for (const row of demands.rows) {
    if (row.pickup_lat == null || row.pickup_lng == null) continue;
    const key = `${Number(row.pickup_lat).toFixed(2)},${Number(row.pickup_lng).toFixed(2)}`;
    const area = areas.get(key) || { pickup: row.pickup, lat: Number(row.pickup_lat), lng: Number(row.pickup_lng), demand: 0, nearbyDrivers: 0 };
    area.demand += Number(row.demand);
    areas.set(key, area);
  }
  const distanceKm = (a, b) => {
    const rad = value => value * Math.PI / 180;
    const dLat = rad(b.lat - a.lat), dLng = rad(b.lng - a.lng);
    const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
    return 6371 * 2 * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
  };
  for (const area of areas.values()) {
    area.nearbyDrivers = drivers.rows.filter(driver => distanceKm(area, { lat: Number(driver.lat), lng: Number(driver.lng) }) <= 2.5).length;
    area.score = area.demand / (area.nearbyDrivers + 1);
  }
  return [...areas.values()].sort((a, b) => b.score - a.score).slice(0, 5).map(({ lat, lng, ...area }) => area);
});
route("GET", "/api/locations", async ({ user }) => {
  let result;
  if (user.role === "admin") {
    result = await db.query(
      `select id, name, lat, lng, updated_at
         from driver_locations
        where role = 'driver' and updated_at > now() - interval '2 minutes'`
    );
  } else if (user.role === "passenger") {
    result = await db.query(
      `select l.id, l.name, l.lat, l.lng, l.updated_at
         from driver_locations l
         join driver_status s on s.phone = l.phone
         join driver_applications a on a.phone = l.phone and a.status = 'approved'
        where l.role = 'driver'
          and (s.online = true or exists (
            select 1 from rides active
             where active.driver_phone = l.phone and active.status = 'accepted'
          ))
          and l.updated_at > now() - interval '2 minutes'`
    );
  } else {
    result = await db.query(
      `select id, name, lat, lng, updated_at
         from driver_locations
        where role = 'driver' and phone = $1
          and updated_at > now() - interval '2 minutes'`,
      [user.phone]
    );
  }
  return result.rows.map(row => ({
    id: row.id,
    name: row.name,
    lat: row.lat,
    lng: row.lng,
    updatedAt: row.updated_at.getTime()
  }));
});

route("POST", "/api/locations", async ({ user, body }) => {
  const lat = Number(body.lat);
  const lng = Number(body.lng);
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || lat < -90 || lat > 90 || lng < -180 || lng > 180) {
    throw new HttpError(400, "Latitude must be between -90 and 90 and longitude between -180 and 180.");
  }
  if (user.role !== "driver") throw new HttpError(403, "Only approved drivers can share a location.");

  if (user.role === "driver") {
    const approved = await approvedDriver(user.phone);
    const online = await driverOnline(user.phone);
    const activeRide = await db.query(
      "select 1 from rides where driver_phone = $1 and status = 'accepted' limit 1",
      [user.phone]
    );
    if (!approved || (!online && !activeRide.rowCount)) {
      await db.query("delete from driver_locations where phone = $1 and role = 'driver'", [user.phone]);
      return { shared: false, reason: "Go online, or continue an accepted ride, to share your location." };
    }
  }

  await db.query(
    `insert into driver_locations (id, name, phone, role, lat, lng, updated_at)
     values ($1, $2, $3, $4, $5, $6, now())
     on conflict (id) do update
       set name = excluded.name, lat = excluded.lat, lng = excluded.lng, updated_at = now()`,
    [`${user.role}:${user.phone}`, user.name, user.phone, user.role, lat, lng]
  );
  return { shared: true };
});

route("DELETE", "/api/locations/mine", async ({ user }) => {
  await db.query("delete from driver_locations where id = $1", [`${user.role}:${user.phone}`]);
  return { ok: true };
});

route("GET", "/api/rides/:id/messages", async ({ user, params }) => {
  const rideResult = await db.query("select passenger_phone, driver_phone from rides where id = $1", [params.id]);
  const ride = rideResult.rows[0];
  if (!ride) throw new HttpError(404, "Ride not found.");
  if (user.role !== "admin" && user.phone !== ride.passenger_phone && user.phone !== ride.driver_phone) throw new HttpError(403, "You are not a participant in this ride.");
  const messages = await db.query("select m.id, m.message, m.sender_role, u.name as sender_name, m.created_at from ride_messages m join users u on u.id = m.sender_user_id where m.ride_id = $1 order by m.created_at asc limit 200", [params.id]);
  return messages.rows.map(row => ({ id: row.id, sender: row.sender_name, role: row.sender_role, text: row.message, at: row.created_at.toISOString() }));
});

route("POST", "/api/rides/:id/messages", async ({ user, params, body }) => {
  const rideResult = await db.query("select status, passenger_phone, driver_phone from rides where id = $1", [params.id]);
  const ride = rideResult.rows[0];
  if (!ride) throw new HttpError(404, "Ride not found.");
  if (user.role === "admin" || (user.phone !== ride.passenger_phone && user.phone !== ride.driver_phone)) throw new HttpError(403, "Only the passenger and assigned driver can chat.");
  if (ride.status !== "accepted") throw new HttpError(409, "Ride chat is available only while a ride is active.");
  const message = clean(body.message, 300);
  if (!message) throw new HttpError(400, "Enter a message.");
  const result = await db.query("insert into ride_messages (ride_id, sender_user_id, sender_role, message) values ($1, $2, $3, $4) returning id, message, sender_role, created_at", [params.id, user.id, user.role, message]);
  return { id: result.rows[0].id, text: result.rows[0].message, role: result.rows[0].sender_role, at: result.rows[0].created_at.toISOString() };
});

route("POST", "/api/rides/:id/rating", async ({ user, params, body }) => {
  if (user.role !== "passenger") throw new HttpError(403, "Only passengers can rate a ride.");
  const rating = Number(body.rating);
  if (!Number.isInteger(rating) || rating < 1 || rating > 5) throw new HttpError(400, "Choose a rating from 1 to 5.");
  const result = await db.query("update rides set rating = $3, rating_comment = $4, rated_at = now() where id = $1 and passenger_phone = $2 and status = 'completed' and rating is null returning id, rating", [params.id, user.phone, rating, clean(body.comment, 300)]);
  if (!result.rowCount) throw new HttpError(409, "This ride cannot be rated or has already been rated.");
  return result.rows[0];
});
/* -------------------------------- server -------------------------------- */

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url || "/", `http://${req.headers.host || "localhost"}`);
  const pathname = decodeURIComponent(url.pathname);

  // Neon Auth (email/password) is proxied as-is; see lib/neon-auth.js.
  try {
    if (await handleAuthRoute(req, res, pathname)) return;
  } catch (err) {
    console.error(`AUTH ${req.method} ${pathname} failed:`, err.message);
    if (!res.writableEnded) sendJson(res, 502, { error: "Neon Auth is unreachable. Please try again." });
    return;
  }

  if (pathname.startsWith("/api/")) {
    try {
      const matched = matchRoute(req.method, pathname);
      if (!matched) return sendJson(res, 404, { error: "Unknown API route." });

      const authSession = pathname === "/api/health" ? null : await getNeonAuthSession(req);
      const authUser = authSession?.user || null;
      const user = authSession ? await currentUser(authSession) : null;
      const publicRoutes = ["/api/health", "/api/auth/session", "/api/auth/profile", "/api/auth/login", "/api/auth/lookup", "/api/auth/logout"];
      if (!user && !publicRoutes.includes(pathname)) {
        return sendJson(res, 401, { error: "Please sign in with your GoRide email account." });
      }

      const body = ["POST", "PATCH", "PUT"].includes(req.method) ? await readBody(req) : {};
      const result = await matched.handler({ req, res, params: matched.params, body, user, authUser });
      if (result !== undefined && !res.writableEnded) sendJson(res, 200, result);
    } catch (err) {
      if (res.writableEnded) return;
      const status = err instanceof HttpError ? err.status : 500;
      if (status === 500) console.error(`${req.method} ${pathname} failed:`, err.message);
      sendJson(res, status, { error: status === 500 ? "Something went wrong on the server." : err.message });
    }
    return;
  }

  let target = pathname === "/" ? "/index.html" : pathname;
  const filePath = path.resolve(root, "." + target);
  if (!filePath.startsWith(root + path.sep) && filePath !== path.join(root, "index.html")) {
    res.writeHead(403, { "Content-Type": "text/plain" });
    return res.end("Forbidden");
  }

  fs.readFile(filePath, (err, data) => {
    if (err) {
      res.writeHead(404, { "Content-Type": "text/plain" });
      return res.end("Not found");
    }
    res.writeHead(200, { "Content-Type": types[path.extname(filePath)] || "application/octet-stream" });
    res.end(data);
  });
});

db.init()
  .then(() => {
    server.listen(PORT, HOST, () => {
      console.log(`GoRide running at http://localhost:${PORT} (Postgres connected)`);
    });
  })
  .catch(err => {
    console.error("GoRide could not start:", err.message);
    process.exit(1);
  });
