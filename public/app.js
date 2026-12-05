/* GoRide frontend: every record is read from and written to the Postgres API. */
const $ = id => document.getElementById(id);
const money = n => `NPR ${Math.round(Number(n) || 0).toLocaleString("en-IN")}`;
const AUTH_SESSION_PATH = "/api/auth/session";
const FARE_BY_VEHICLE = { Bike: 110, "Auto / E-rickshaw": 140, Auto: 140, Car: 300 };

let session = null;
let state = {
  user: null,
  application: null,
  applications: [],
  rides: [],
  driver: { online: false, wallet: 0, completedRides: 0 },
  locations: [],
  driverQr: ""
};
let reviewApplicationId = null;

function readSession() {
  // Authentication is held in the signed, HttpOnly Neon Auth cookie.
  return null;
}

function getSession() {
  return session ? session.user : null;
}

function setSession(next) {
  session = next && next.user ? next : null;
}

async function api(pathname, { method = "GET", body } = {}) {
  const headers = {};
  if (body !== undefined) headers["Content-Type"] = "application/json";

  const response = await fetch(pathname, {
    method,
    credentials: "same-origin",
    headers,
    body: body === undefined ? undefined : JSON.stringify(body)
  });

  let data = null;
  try {
    data = await response.json();
  } catch {}

  if (response.status === 401) {
    setSession(null);
    if (!location.pathname.endsWith("/auth.html")) location.replace("/auth.html");
    throw new Error("Please sign in again.");
  }
  if (!response.ok) throw new Error((data && data.error) || `Request failed (${response.status}).`);
  return data;
}

async function refresh() {
  if (!session) return;
  state = await api("/api/state");
  if (state.user) setSession({ user: state.user });
  render();
}

async function bootstrap() {
  try {
    const auth = await api(AUTH_SESSION_PATH);
    if (!auth.user) {
      location.replace("/auth.html");
      return;
    }
    setSession({ user: auth.user });\n    window.dispatchEvent(new CustomEvent("goride:authenticated", { detail: { role: auth.user.role } }));
    document.querySelectorAll(".role-tab").forEach(tab => {
      tab.hidden = tab.dataset.view !== auth.user.role;
    });
    await refresh();
  } catch (error) {
    if (!location.pathname.endsWith("/auth.html")) location.replace("/auth.html");
  }
}

window.GoRide = {
  api,
  refresh,
  getSession,
  setSession,
  clearSession: () => setSession(null),
  state: () => state,
  statusLabel,
  escapeHTML,
  money
};

function escapeHTML(value) {
  return String(value ?? "").replace(
    /[&<>"']/g,
    c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c])
  );
}

function safeQrImage(value) {
  return typeof value === "string" && /^data:image\/(png|jpeg|webp);base64,/i.test(value) ? value : "";
}

function fareFor(type) {
  return FARE_BY_VEHICLE[type] || 140;
}

function statusLabel(status) {
  return (
    {
      pending: "Pending",
      under_review: "Under review",
      action_required: "Action required",
      approved: "Approved",
      rejected: "Rejected",
      suspended: "Suspended"
    }[status] || "Pending"
  );
}

function setStatus(message, good = false) {
  const box = $("rideStatus");
  box.textContent = message;
  box.className = "status-box" + (good ? " success" : "");
}

function switchView(view) {
  const current = getSession();
  if (!current || current.role !== view) return;
  document.querySelectorAll(".role-tab").forEach(tab => tab.classList.toggle("active", tab.dataset.view === view));
  Object.entries({ passenger: $("passengerView"), driver: $("driverView"), admin: $("adminView") }).forEach(([key, element]) =>
    element.classList.toggle("active", key === view)
  );
  render();
}

document.querySelectorAll(".role-tab").forEach(tab => tab.addEventListener("click", () => switchView(tab.dataset.view)));

const vehicle = $("vehicleType");
function updateFare() {
  $("fare").textContent = money(fareFor(vehicle.value)) + " (estimate)";
}
vehicle.addEventListener("change", updateFare);
$("destination").addEventListener("input", () => {
  if ($("destination").value.trim()) setStatus("Destination entered. Submit to save the ride request to the database.");
});

$("bookingForm").addEventListener("submit", async event => {
  event.preventDefault();
  const pickup = $("pickup").value.trim();
  const destination = $("destination").value.trim();
  if (!pickup || !destination) {
    setStatus("Enter both pickup and destination.");
    return;
  }
  try {
    const ride = await api("/api/rides", {
      method: "POST",
      body: { pickup, destination, vehicle: vehicle.value, payment: $("paymentMethod").value }
    });
    await refresh();
    setStatus(`Ride ${ride.id} saved. It is waiting for an approved driver to accept.`, true);
  } catch (err) {
    setStatus(err.message);
  }
});

$("availabilityToggle").addEventListener("click", async () => {
  try {
    await api("/api/driver/availability", { method: "POST", body: { online: !state.driver.online } });
    await refresh();
  } catch (err) {
    $("availabilityHelp").textContent = err.message;
  }
});

function readQrImage(file) {
  return new Promise((resolve, reject) => {
    if (!file) {
      reject(new Error("Please select a QR image."));
      return;
    }
    if (!["image/png", "image/jpeg", "image/webp"].includes(file.type)) {
      reject(new Error("Choose a PNG, JPG or WEBP image."));
      return;
    }
    if (file.size > 700 * 1024) {
      reject(new Error("QR image must be smaller than 700 KB."));
      return;
    }
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(new Error("Could not read the QR image."));
    reader.readAsDataURL(file);
  });
}

$("driverApply").addEventListener("click", () => {
  const app = state.application;
  const form = $("applicationForm");
  form.reset();
  form.querySelectorAll("input,select").forEach(element => (element.disabled = false));
  $("driverPhone").readOnly = false;
  $("driverQr").required = true;
  const submitButton = form.querySelector('[type="submit"]');
  submitButton.disabled = false;

  if (app) {
    $("driverName").value = app.name || "";
    $("driverPhone").value = app.phone || "";
    $("driverLicense").value = app.license || "";
    $("driverVehicleNumber").value = app.vehicleNumber || "";
    $("driverVehicle").value = app.vehicle || "Bike";
    $("driverVehicleModel").value = app.vehicleModel || "";
    $("driverVehicleColor").value = app.vehicleColor || "";
    $("driverPhone").readOnly = true;
    $("driverQr").required = app.status === "action_required" && !safeQrImage(app.qrImage);
    $("applicationMessage").textContent =
      app.status === "action_required"
        ? "The admin requested corrections. Update the fields and resubmit your application."
        : `Your application is ${statusLabel(app.status)}.`;
    submitButton.textContent = app.status === "action_required" ? "Resubmit corrected application" : "Application details";
    if (app.status !== "action_required") {
      form.querySelectorAll("input,select").forEach(element => (element.disabled = true));
      submitButton.disabled = true;
    }
  } else {
    $("applicationMessage").textContent = "Complete the form using fictional demo information.";
    submitButton.textContent = "Submit application";
  }
  $("applicationDialog").showModal();
});

$("closeApplication").addEventListener("click", () => $("applicationDialog").close());

$("applicationForm").addEventListener("submit", async event => {
  event.preventDefault();
  const message = $("applicationMessage");
  try {
    const license = $("driverLicense").value.trim();
    const vehicleNumber = $("driverVehicleNumber").value.trim();
    const vehicleModel = $("driverVehicleModel").value.trim();
    const vehicleColor = $("driverVehicleColor").value.trim();
    if (!license || !vehicleNumber || !vehicleModel || !vehicleColor) {
      message.textContent = "Complete all required driver and vehicle fields.";
      return;
    }
    const qrFile = $("driverQr").files[0];
    const qrImage = qrFile ? await readQrImage(qrFile) : "";
    await api("/api/applications", {
      method: "POST",
      body: {
        license,
        vehicle: $("driverVehicle").value,
        vehicleNumber,
        vehicleModel,
        vehicleColor,
        qrImage
      }
    });
    await refresh();
    message.textContent = "Application saved. It is pending admin review.";
    $("applicationForm").reset();
    $("applicationForm").querySelector('[type="submit"]').textContent = "Submit application";
  } catch (err) {
    message.textContent = err.message;
  }
});

async function rideAction(id, action) {
  try {
    await api(`/api/rides/${encodeURIComponent(id)}`, { method: "PATCH", body: { action } });
    await refresh();
  } catch (err) {
    alert(err.message);
  }
}

async function changeApplicationStatus(id, status) {
  const reasonNeeded = ["action_required", "rejected", "suspended"].includes(status);
  let note = "";
  if (reasonNeeded) {
    note = prompt(
      status === "action_required"
        ? "Tell the driver what needs correction:"
        : status === "rejected"
        ? "Enter the reason for rejection:"
        : "Enter the reason for suspension:"
    );
    if (note === null) return;
    note = note.trim();
    if (!note) {
      alert("A reason is required for this decision.");
      return;
    }
  }
  try {
    await api(`/api/applications/${encodeURIComponent(id)}`, { method: "PATCH", body: { status, note } });
    if ($("applicationReviewDialog").open) $("applicationReviewDialog").close();
    await refresh();
  } catch (err) {
    alert(err.message);
  }
}

function openApplicationReview(id) {
  const app = state.applications.find(a => a.id === id);
  if (!app) return;
  reviewApplicationId = id;
  const qr = safeQrImage(app.qrImage);
  const history = Array.isArray(app.history) ? app.history : [];
  $("applicationReviewContent").innerHTML = `
    <p class="eyebrow">DRIVER VERIFICATION · ${escapeHTML(app.id)}</p>
    <h2>${escapeHTML(app.name)}</h2>
    <span class="application-status status-${escapeHTML(app.status)}">${escapeHTML(statusLabel(app.status))}</span>
    <div class="review-details">
      <div><small>Phone</small><strong>${escapeHTML(app.phone)}</strong></div>
      <div><small>Driving licence (demo)</small><strong>${escapeHTML(app.license || "Not supplied")}</strong></div>
      <div><small>Vehicle type</small><strong>${escapeHTML(app.vehicle)}</strong></div>
      <div><small>Registration (demo)</small><strong>${escapeHTML(app.vehicleNumber || "Not supplied")}</strong></div>
      <div><small>Model and colour</small><strong>${escapeHTML(app.vehicleModel || "")} · ${escapeHTML(app.vehicleColor || "")}</strong></div>
      <div><small>Submitted</small><strong>${escapeHTML(new Date(app.createdAt).toLocaleString())}</strong></div>
    </div>
    <div class="qr-review">${qr ? `<h3>Payment QR preview</h3><img src="${qr}" alt="Driver payment QR preview">` : "<p>No QR image supplied.</p>"}</div>
    ${app.adminNote ? `<p class="admin-note"><b>Latest admin note:</b> ${escapeHTML(app.adminNote)}</p>` : ""}
    <h3>Application timeline</h3>
    <ol class="application-timeline">${
      history
        .map(
          h =>
            `<li><b>${escapeHTML(statusLabel(h.status))}</b><span>${escapeHTML(h.note || "")}</span><small>${escapeHTML(
              h.by || "System"
            )} · ${escapeHTML(new Date(h.at).toLocaleString())}</small></li>`
        )
        .join("") || "<li>Application submitted.</li>"
    }</ol>
    <div class="review-actions">
      <button type="button" class="secondary-btn" data-review-status="under_review">Mark under review</button>
      <button type="button" class="secondary-btn" data-review-status="action_required">Request correction</button>
      <button type="button" class="approve-btn" data-review-status="approved">Approve</button>
      <button type="button" class="secondary-btn" data-review-status="rejected">Reject</button>
      ${
        app.status === "approved"
          ? '<button type="button" class="secondary-btn" data-review-status="suspended">Suspend</button>'
          : ""
      }
    </div>`;
  $("applicationReviewContent").querySelectorAll("[data-review-status]").forEach(button =>
    button.addEventListener("click", () => {
      changeApplicationStatus(reviewApplicationId, button.dataset.reviewStatus);
    })
  );
  $("applicationReviewDialog").showModal();
}

$("applicationSearch").addEventListener("input", renderApplications);
$("applicationStatusFilter").addEventListener("change", renderApplications);

function renderApplications() {
  const query = ($("applicationSearch").value || "").trim().toLowerCase();
  const filter = $("applicationStatusFilter").value;
  const apps = state.applications.filter(app => {
    const hay = [app.id, app.name, app.phone, app.vehicle, app.vehicleNumber, app.vehicleModel, app.license]
      .join(" ")
      .toLowerCase();
    return (!query || hay.includes(query)) && (filter === "all" || app.status === filter);
  });
  const rows = $("applicationRows");
  rows.innerHTML = apps.length
    ? apps
        .map(
          app => `<tr>
    <td><strong>${escapeHTML(app.name)}</strong><small>${escapeHTML(app.phone)}</small><small>${escapeHTML(app.id)}</small></td>
    <td>${escapeHTML(app.vehicle)}<small>${escapeHTML(app.vehicleNumber || "No registration")}</small><small>${escapeHTML(
            app.vehicleModel || ""
          )} · ${escapeHTML(app.vehicleColor || "")}</small></td>
    <td><span class="application-status status-${escapeHTML(app.status)}">${escapeHTML(statusLabel(app.status))}</span><small>Updated: ${escapeHTML(
            new Date(app.updatedAt || app.createdAt).toLocaleDateString()
          )}</small></td>
    <td><button class="secondary-btn" data-review="${escapeHTML(app.id)}">Review details</button></td>
  </tr>`
        )
        .join("")
    : `<tr><td colspan="4">${
        state.applications.length ? "No matching applications." : "No applications submitted yet."
      }</td></tr>`;
  rows.querySelectorAll("[data-review]").forEach(button =>
    button.addEventListener("click", () => openApplicationReview(button.dataset.review))
  );
}

function render() {
  const current = getSession();
  if (!current) return;

  const driverApplication = current.role === "driver" ? state.application : null;
  const approved = !!(driverApplication && driverApplication.status === "approved");
  const toggle = $("availabilityToggle");
  toggle.disabled = !approved;
  toggle.setAttribute("aria-pressed", String(state.driver.online && approved));

  const approvalBanner = $("driverView").querySelector(".approval-banner");
  if (approvalBanner) {
    const status = driverApplication?.status || "not submitted";
    const messages = {
      pending: "Your application is waiting for admin review.",
      under_review: "An admin is reviewing your application.",
      action_required: "The admin requested corrections. Check the latest note with the company admin.",
      approved: "Your application is approved. You can now go online.",
      rejected: "Your application was rejected. Review the admin's reason.",
      suspended: "Your driver access is suspended. Contact the company admin.",
      "not submitted": "Submit your driver application before going online."
    };
    approvalBanner.innerHTML = `<span class="approval-icon">${approved ? "✓" : "!"}</span><div><strong>Driver application: ${escapeHTML(
      statusLabel(status)
    )}</strong><small>${messages[status] || messages["not submitted"]}</small>${
      driverApplication?.adminNote
        ? `<small class="driver-admin-note">Admin note: ${escapeHTML(driverApplication.adminNote)}</small>`
        : ""
    }</div>`;
  }

  let driverQrCard = document.getElementById("driverQrCard");
  if (!driverQrCard) {
    driverQrCard = document.createElement("section");
    driverQrCard.id = "driverQrCard";
    driverQrCard.className = "panel";
    driverQrCard.style.marginBottom = "18px";
    const requestPanel = $("driverView").querySelector(".request-panel");
    if (requestPanel) requestPanel.before(driverQrCard);
  }
  const ownQr = safeQrImage(driverApplication?.qrImage);
  driverQrCard.innerHTML = ownQr
    ? `<h3>My payment QR code</h3><img src="${ownQr}" alt="Driver payment QR" style="display:block;width:190px;max-width:100%;height:auto;margin:12px auto;background:white;padding:8px;border:1px solid #ddd;border-radius:10px">`
    : `<h3>My payment QR code</h3><p class="fine-print">No QR uploaded yet.</p>`;

  $("availabilityDot").style.background = state.driver.online ? "#16a36a" : "#9aa4b3";
  $("availabilityText").textContent = state.driver.online ? "Available" : "Offline";
  $("availabilityHelp").textContent = !approved
    ? "Admin approval required."
    : state.driver.online
    ? "You are online and can receive ride requests."
    : "You are offline.";
  $("earnings").textContent = money(state.driver.wallet);
  $("completedRides").textContent = String(state.driver.completedRides);

  const active = state.rides.find(ride => ride.status === "accepted" && ride.driverPhone === current.phone);
  const available = state.driver.online && approved ? state.rides.filter(ride => ride.status === "searching") : [];
  $("requestCount").textContent = String(available.length);
  $("requestEmpty").classList.toggle("hidden", available.length > 0);
  $("requestCard").classList.toggle("hidden", available.length === 0);
  if (available.length) {
    const ride = available[0];
    $("requestCard").innerHTML = `<div class="request-top"><strong>Ride request · ${escapeHTML(
      ride.id
    )}</strong><span class="new-tag">NEW</span></div><p><b>Pickup</b><span>${escapeHTML(
      ride.pickup
    )}</span></p><p><b>Drop-off</b><span>${escapeHTML(ride.destination)}</span></p><p><b>Ride</b><span>${escapeHTML(
      ride.vehicle
    )}</span></p><div class="request-fare"><span>Estimated fare</span><strong>${money(
      ride.fare
    )}</strong></div><div class="button-row"><button class="secondary-btn" id="rejectRide">Decline</button><button class="primary-btn" id="acceptRide">Accept ride</button></div>`;
    $("rejectRide").onclick = () => rideAction(ride.id, "decline");
    $("acceptRide").onclick = () => rideAction(ride.id, "accept");
  }

  $("activeRide").classList.toggle("hidden", !active);
  if (active) {
    $("activeRide").innerHTML = `<span class="live-badge"><i></i> Ride accepted</span><h3>Passenger trip</h3><p>${escapeHTML(
      active.pickup
    )} → ${escapeHTML(active.destination)}</p><p>Estimated fare: <b>${money(
      active.fare
    )}</b></p><button id="completeRide" class="primary-btn">Complete ride</button>`;
    $("completeRide").onclick = () => rideAction(active.id, "complete");
  }

  const pending = state.applications.filter(app =>
    ["pending", "under_review", "action_required"].includes(app.status)
  ).length;
  $("pendingCount").textContent = String(pending).padStart(2, "0");
  renderApplications();

  const notice = $("adminView").querySelector(".notice span");
  if (notice) notice.textContent = "Records are stored in the GoRide Postgres database and shared across devices.";

  const stats = $("adminView").querySelectorAll(".admin-stats>div");
  if (stats.length >= 4) {
    stats[0].querySelector("strong").textContent = state.applications.filter(app => app.status === "approved").length;
    stats[1].querySelector("strong").textContent = state.rides.filter(ride => ride.status === "accepted").length;
    stats[2].querySelector("strong").textContent = state.rides.filter(ride => ride.status === "completed").length;
    stats[3].querySelector("strong").textContent = pending;
  }
  const pendingLabel = $("adminView").querySelector(".pending-label");
  if (pendingLabel) pendingLabel.textContent = `${pending} awaiting action`;

  let history = document.getElementById("rideHistory");
  if (!history) {
    history = document.createElement("section");
    history.id = "rideHistory";
    history.className = "panel";
    history.style.marginTop = "18px";
    $("passengerView").appendChild(history);
  }
  history.innerHTML =
    `<div class="panel-heading"><div><p class="eyebrow">DATABASE RECORDS</p><h2>Your ride history</h2></div><button id="refreshRecords" class="secondary-btn">Refresh</button></div>` +
    (state.rides.length
      ? `<div class="table-scroll"><table><thead><tr><th>Route</th><th>Vehicle</th><th>Fare</th><th>Status</th></tr></thead><tbody>${state.rides
          .map(
            ride =>
              `<tr><td>${escapeHTML(ride.pickup)} → ${escapeHTML(ride.destination)}</td><td>${escapeHTML(
                ride.vehicle
              )}</td><td>${money(ride.fare)}</td><td>${escapeHTML(ride.status)}</td></tr>`
          )
          .join("")}</tbody></table></div>`
      : `<p class="fine-print">No rides booked yet.</p>`);
  document.getElementById("refreshRecords").onclick = () => refresh();

  let passengerQrCard = document.getElementById("passengerDriverQr");
  if (!passengerQrCard) {
    passengerQrCard = document.createElement("section");
    passengerQrCard.id = "passengerDriverQr";
    passengerQrCard.className = "panel";
    passengerQrCard.style.marginTop = "18px";
    history.after(passengerQrCard);
  }
  const paidRide = [...state.rides].reverse().find(ride => ride.status === "completed");
  const passengerQr = safeQrImage(state.driverQr);
  passengerQrCard.hidden = !paidRide;
  passengerQrCard.innerHTML = passengerQr
    ? `<h3>Driver payment QR code</h3><p>Payment is not verified by this app.</p><img src="${passengerQr}" alt="Driver payment QR" style="display:block;width:190px;max-width:100%;height:auto;margin:12px auto;background:white;padding:8px;border:1px solid #ddd;border-radius:10px">`
    : paidRide
    ? `<h3>Driver payment QR code</h3><p>The driver has not uploaded a QR image.</p>`
    : "";
}

$("profileBtn").addEventListener("click", () => $("profileDialog").showModal());
updateFare();

$("signOutBtn").addEventListener("click", async () => {
  try {
    await fetch("/api/auth/neon/sign-out", { method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json" }, body: "{}" });
  } finally {
    setSession(null);
    location.replace("/auth.html");
  }
});

bootstrap();
