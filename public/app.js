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
    setSession({ user: auth.user });
    window.dispatchEvent(new CustomEvent("goride:authenticated", { detail: { role: auth.user.role } }));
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

const subscriptionCatalog = {
  Car: [{ value: "daily", label: "Daily", price: 100, days: 1 }, { value: "monthly", label: "Monthly", price: 2000, days: 30 }, { value: "yearly", label: "Yearly", price: 20000, days: 365 }],
  Bike: [{ value: "daily", label: "Daily", price: 40, days: 1 }, { value: "weekly", label: "Weekly", price: 250, days: 7 }, { value: "monthly", label: "Monthly", price: 900, days: 30 }],
  "Auto / E-rickshaw": [{ value: "daily", label: "Daily", price: 40, days: 1 }, { value: "weekly", label: "Weekly", price: 250, days: 7 }, { value: "monthly", label: "Monthly", price: 900, days: 30 }]
};
function renderDriverSubscriptionOptions(vehicleType, selectedValue = "demo_free") {
  const fieldset = document.querySelector(".subscription-picker");
  if (!fieldset) return;
  const plans = subscriptionCatalog[vehicleType] || subscriptionCatalog.Bike;
  const selected = plans.some(plan => plan.value === selectedValue) ? selectedValue : "demo_free";
  fieldset.innerHTML = '<legend class="field-label">Choose a driver subscription</legend>' + plans.map(plan => `<label class="subscription-option"><input type="radio" name="driverSubscription" value="${plan.value}" ${selected === plan.value ? "checked" : ""}><span><strong>${plan.label}</strong><b>NPR ${plan.price.toLocaleString("en-IN")}</b><small>Valid for ${plan.days} day${plan.days === 1 ? "" : "s"}</small></span></label>`).join("") + '<label class="subscription-option demo-plan"><input type="radio" name="driverSubscription" value="demo_free" ' + (selected === "demo_free" ? "checked" : "") + '><span><strong>Free demo</strong><b>NPR 0</b><small>For testing only · no payment</small></span></label>';
}
function subscriptionSummary(vehicleType, planValue) {
  if (planValue === "demo_free") return "Free demo · NPR 0";
  const plan = (subscriptionCatalog[vehicleType] || []).find(item => item.value === planValue);
  return plan ? `${plan.label} · NPR ${plan.price.toLocaleString("en-IN")}` : "Not selected";
}
$("driverVehicle").addEventListener("change", () => {
  const selected = document.querySelector('input[name="driverSubscription"]:checked')?.value || "demo_free";
  renderDriverSubscriptionOptions($("driverVehicle").value, selected);
});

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
      body: { pickup, destination, vehicle: vehicle.value, payment: $("paymentMethod").value, requestedFemaleDriver: Boolean($("preferFemaleDriver")?.checked), pickupLat: window.goridePickupCoordinates?.lat ?? null, pickupLng: window.goridePickupCoordinates?.lng ?? null }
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

$("driverApply").addEventListener("click", () => {
  const app = state.application;
  const form = $("applicationForm");
  form.reset();
  form.querySelectorAll("input,select").forEach(element => (element.disabled = false));
  const current = getSession();
  $("driverName").value = current?.name || "";
  $("driverPhone").value = current?.phone || "";
  $("driverPhone").readOnly = true;
  $("driverName").readOnly = true;
  const submitButton = form.querySelector('[type="submit"]');
  submitButton.disabled = false;
  if (app) {
    $("driverLicense").value = app.license || "";
    $("driverVehicleNumber").value = app.vehicleNumber || "";
    $("driverVehicle").value = app.vehicle || "Bike";
    $("driverVehicleModel").value = app.vehicleModel || "";
    $("driverVehicleColor").value = app.vehicleColor || "";
    renderDriverSubscriptionOptions(app.vehicle || "Bike", app.subscriptionPlan || "demo_free");
    $("applicationMessage").textContent = app.status === "action_required" ? "The admin requested corrections. Update the fields and resubmit your application." : `Your application is ${statusLabel(app.status)}.`;
    submitButton.textContent = app.status === "action_required" ? "Resubmit corrected application" : "Application details";
    if (app.status !== "action_required") {
      form.querySelectorAll("input,select").forEach(element => (element.disabled = true));
      submitButton.disabled = true;
    }
  } else {
    renderDriverSubscriptionOptions($("driverVehicle").value, "demo_free");
    $("applicationMessage").textContent = "Complete the form and choose a subscription plan. Plan selection is a demo only; no payment is collected.";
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
    const selectedPlan = document.querySelector('input[name="driverSubscription"]:checked')?.value;
    if (!license || !vehicleNumber || !vehicleModel || !vehicleColor || !selectedPlan) {
      message.textContent = "Complete all required fields and choose a subscription plan.";
      return;
    }
    await api("/api/applications", {
      method: "POST",
      body: { license, vehicle: $("driverVehicle").value, vehicleNumber, vehicleModel, vehicleColor, subscriptionPlan: selectedPlan }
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
      <div><small>Selected subscription</small><strong>${escapeHTML(subscriptionSummary(app.vehicle, app.subscriptionPlan))}</strong></div>
      <div><small>Submitted</small><strong>${escapeHTML(new Date(app.createdAt).toLocaleString())}</strong></div>
    </div>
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

async function renderDriverSuggestions() {
  const host = $("driverSuggestionContent");
  if (!host || getSession()?.role !== "driver") return;
  try {
    const suggestions = await api("/api/driver/suggestions");
    if (!suggestions.length) {
      host.innerHTML = "<strong>No location-based suggestions yet.</strong><p>Suggestions need open ride requests with pickup GPS coordinates. Enable GPS and wait for requests in the database.</p>";
      return;
    }
    const top = suggestions[0];
    host.innerHTML = `<strong>Recommended area: ${escapeHTML(top.pickup)}</strong><p>${top.demand} open request(s) · ${top.nearbyDrivers} other online driver(s) within about 2.5 km.</p><small>Demand score: ${Number(top.score).toFixed(2)} · Automatically refreshed from database activity.</small>`;
  } catch (error) { host.innerHTML = `<p>${escapeHTML(error.message)}</p>`; }
}

async function renderRideChat(ride, hostId) {
  const host = $(hostId);
  if (!host || !ride || ride.status !== "accepted") return;
  let panel = host.querySelector(".goride-chat-panel");
  if (!panel) { panel = document.createElement("section"); panel.className = "goride-chat-panel panel"; panel.style.marginTop = "14px"; host.appendChild(panel); }
  try {
    const messages = await api(`/api/rides/${encodeURIComponent(ride.id)}/messages`);
    panel.innerHTML = `<h3>Ride chat</h3><div class="goride-chat-messages" style="max-height:150px;overflow:auto">${messages.map(m => `<p><b>${escapeHTML(m.sender)}:</b> ${escapeHTML(m.text)}</p>`).join("") || "<p>No messages yet.</p>"}</div><form class="goride-chat-form" style="display:flex;gap:8px"><input maxlength="300" placeholder="Message your ride partner" required style="flex:1;min-width:0"><button class="primary-btn" type="submit">Send</button></form>`;
    panel.querySelector("form").addEventListener("submit", async event => {
      event.preventDefault();
      const input = event.currentTarget.querySelector("input");
      const message = input.value.trim();
      if (!message) return;
      try { await api(`/api/rides/${encodeURIComponent(ride.id)}/messages`, { method: "POST", body: { message } }); await renderRideChat(ride, hostId); }
      catch (error) { alert(error.message); }
    });
  } catch (error) { panel.textContent = error.message; }
}

function renderPassengerRatings(history) {
  let box = document.getElementById("rideRatingBox");
  const unrated = state.rides.filter(ride => ride.status === "completed" && !ride.rating);
  if (!unrated.length) { if (box) box.remove(); return; }
  if (!box) { box = document.createElement("section"); box.id = "rideRatingBox"; box.className = "panel"; box.style.marginTop = "16px"; history.after(box); }
  box.innerHTML = `<h3>Rate your completed rides</h3>${unrated.map(ride => `<div style="padding:10px 0;border-bottom:1px solid #eee"><b>${escapeHTML(ride.id)}</b> · ${escapeHTML(ride.destination)}<div style="display:flex;gap:6px;margin-top:8px">${[1,2,3,4,5].map(n => `<button type="button" class="secondary-btn" data-rate="${n}" data-ride="${escapeHTML(ride.id)}">${n} ★</button>`).join("")}</div></div>`).join("")}`;
  box.querySelectorAll("[data-rate]").forEach(button => button.addEventListener("click", async () => {
    try { await api(`/api/rides/${encodeURIComponent(button.dataset.ride)}/rating`, { method: "POST", body: { rating: Number(button.dataset.rate) } }); await refresh(); }
    catch (error) { alert(error.message); }
  }));
}

function renderDriverRating() {
  if (getSession()?.role !== "driver") return;
  let box = document.getElementById("driverRatingBox");
  if (!box) { box = document.createElement("section"); box.id = "driverRatingBox"; box.className = "panel"; box.style.marginTop = "16px"; $("driverView").appendChild(box); }
  const ratings = state.rides.filter(ride => ride.driverPhone === getSession().phone && Number(ride.rating) > 0).map(ride => Number(ride.rating));
  const average = ratings.length ? (ratings.reduce((sum, n) => sum + n, 0) / ratings.length).toFixed(1) : "Not rated yet";
  box.innerHTML = `<h3>Driver rating</h3><strong>${average}${ratings.length ? " ★" : ""}</strong><p class="fine-print">${ratings.length} database rating(s).</p>`;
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

  $("availabilityDot").style.background = state.driver.online ? "#16a36a" : "#9aa4b3";
  $("availabilityText").textContent = state.driver.online ? "Available" : "Offline";
  $("availabilityHelp").textContent = !approved
    ? "Admin approval required."
    : state.driver.online
    ? "You are online and can receive ride requests."
    : "You are offline.";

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
    )}</strong></div>${ride.requestedFemaleDriver ? `<p class="fine-print">Passenger selected an optional female-driver preference. This is informational; automatic gender-based matching is not implemented.</p>` : ""}<div class="button-row"><button class="secondary-btn" id="rejectRide">Decline</button><button class="primary-btn" id="acceptRide">Accept ride</button></div>`;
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
    renderRideChat(active, "activeRide");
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
  renderPassengerRatings(history);
  const passengerActiveRide = state.rides.find(ride => ride.status === "accepted");
  if (passengerActiveRide) renderRideChat(passengerActiveRide, "rideHistory");
  else document.querySelector("#rideHistory .goride-chat-panel")?.remove();
  renderDriverSuggestions();
  renderDriverRating();


}

$("profileBtn").addEventListener("click", () => $("profileDialog").showModal());
updateFare();
renderDriverSubscriptionOptions("Bike", "demo_free");

$("signOutBtn").addEventListener("click", async () => {
  try {
    await fetch("/api/auth/neon/sign-out", { method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json" }, body: "{}" });
  } finally {
    setSession(null);
    location.replace("/auth.html");
  }
});

bootstrap();
setInterval(() => { if (session) refresh().catch(() => {}); }, 8000);
