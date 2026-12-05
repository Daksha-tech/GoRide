/* GoRide live-map enhancements. Authentication is handled by Neon Auth in app.js. */
(() => {
  const GoRide = window.GoRide;
  const $ = id => document.getElementById(id);
  let watchId = null;
  let lastCoords = null;
  let maps = [];
  let ownMarkers = {};
  let sharedMarkers = {};
  let locations = [];

  const style = document.createElement("style");
  style.textContent = `
    #gorideLiveMap,#gorideDriverMap{height:330px;width:100%;border-radius:14px;overflow:hidden;background:#e9edf2;z-index:1}
    .goride-map-panel{margin-bottom:16px}
    .map-art{height:auto!important;min-height:0!important;background:transparent!important}
    .map-art>.map-grid,.map-art>.road,.map-art>.map-label,.map-art>.driver-marker,.map-art>.you-marker,.map-art>.map-legend{display:none!important}
    #gorideLocationTools{display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin:12px 0}
    #gorideLocationTools button{border:0;border-radius:9px;padding:10px 13px;background:#1769e0;color:white;font-weight:700}
    #gorideGpsStatus{font-size:12px;color:#667085}
    @media(max-width:520px){#gorideLiveMap,#gorideDriverMap{height:280px}}
  `;
  document.head.appendChild(style);

  const passengerMapArt = document.querySelector("#passengerView .map-art");
  if (passengerMapArt) {
    passengerMapArt.innerHTML = `
      <div id="gorideLiveMap"></div>
      <div id="gorideLocationTools">
        <button id="gorideLocate" type="button">Use my current location</button>
        <span id="gorideGpsStatus">GPS is optional. Your passenger location is not broadcast.</span>
      </div>`;
  }

  const requestPanel = document.querySelector("#driverView .request-panel");
  if (requestPanel) {
    const panel = document.createElement("section");
    panel.className = "panel goride-map-panel";
    panel.innerHTML = `
      <div class="map-top"><div><p class="eyebrow">LIVE MAP</p><h2>My location</h2></div>
      <span class="live-badge"><i></i> Private preview</span></div>
      <div id="gorideDriverMap"></div>
      <div id="gorideLocationTools"><button id="gorideDriverLocate" type="button">Share driver location</button>
      <span id="gorideDriverGpsStatus">Only approved drivers who are online can share their location.</span></div>`;
    requestPanel.parentNode.insertBefore(panel, requestPanel);
  }

  function driverCanShare() {
    const user = GoRide.getSession();
    const state = GoRide.state();
    const activeRide = state.rides.some(ride => ride.status === "accepted" && ride.driverPhone === user?.phone);
    return Boolean(user && user.role === "driver" && state.application?.status === "approved" && (state.driver.online || activeRide));
  }

  function setGpsStatus(message) {
    if ($("gorideGpsStatus")) $("gorideGpsStatus").textContent = message;
    if ($("gorideDriverGpsStatus")) $("gorideDriverGpsStatus").textContent = message;
  }

  function escapeText(value) {
    return String(value ?? "").replace(/[&<>"']/g, ch => ({
      "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
    })[ch]);
  }

  function renderMaps() {
    if (!window.L || !maps.length) return;
    const user = GoRide.getSession();
    const now = Date.now();
    const fresh = locations.filter(item =>
      Number.isFinite(item.lat) && Number.isFinite(item.lng) &&
      now - Number(item.updatedAt) < 120000
    );

    maps.forEach(({ map, role }) => {
      if (sharedMarkers[role]) sharedMarkers[role].forEach(marker => map.removeLayer(marker));
      sharedMarkers[role] = [];
      if (role === "passenger") {
        fresh.forEach(person => {
          const marker = L.circleMarker([person.lat, person.lng], {
            radius: 9, color: "#16834a", fillColor: "#20b66a", fillOpacity: .95, weight: 2
          }).addTo(map);
          marker.bindPopup(`<b>${escapeText(person.name)}</b><br>Available driver location`);
          sharedMarkers[role].push(marker);
        });
      }
      if (lastCoords && user && user.role === role) {
        if (ownMarkers[role]) map.removeLayer(ownMarkers[role]);
        ownMarkers[role] = L.marker([lastCoords.lat, lastCoords.lng]).addTo(map).bindPopup("Your current location");
      }
    });
  }

  async function refreshLocations() {
    if (!GoRide.getSession()) return;
    try {
      locations = await GoRide.api("/api/locations");
      renderMaps();
    } catch {}
  }

  async function saveDriverLocation(lat, lng) {
    if (!driverCanShare()) return;
    try {
      const result = await GoRide.api("/api/locations", { method: "POST", body: { lat, lng } });
      if (!result.shared) setGpsStatus(result.reason || "Driver location is not being shared.");
      else refreshLocations();
    } catch {}
  }

  async function removeDriverLocation() {
    const user = GoRide.getSession();
    if (!user || user.role !== "driver") return;
    try {
      await GoRide.api("/api/locations/mine", { method: "DELETE" });
      await refreshLocations();
    } catch {}
  }

  function gpsError(error) {
    if (error.code === 1) return "Location permission was denied. You can enable it in browser settings.";
    if (error.code === 2) return "Location is unavailable. Check your device location setting.";
    if (error.code === 3) return "The location request timed out. Try again.";
    return "Could not get your location.";
  }

  function updatePosition(position) {
    const lat = position.coords.latitude;
    const lng = position.coords.longitude;
    lastCoords = { lat, lng };
    const user = GoRide.getSession();

    maps.forEach(({ map, role }) => {
      if (user && user.role === role) map.setView([lat, lng], 16);
    });

    if (user?.role === "passenger") {
      const pickup = $("pickup");
      if (pickup) pickup.value = `Current location (${lat.toFixed(5)}, ${lng.toFixed(5)})`;
      setGpsStatus("Pickup updated locally. Your passenger location is not broadcast.");
    } else if (user?.role === "driver") {
      if (driverCanShare()) {
        setGpsStatus(`Driver location shared. Approximate GPS accuracy: ${Math.round(position.coords.accuracy)} m.`);
        saveDriverLocation(lat, lng);
      } else {
        setGpsStatus("Your location stays private until your driver application is approved and you are online.");
        removeDriverLocation();
      }
    }
    renderMaps();
  }

  function locateMe() {
    if (!GoRide.getSession()) return;
    if (!navigator.geolocation) return setGpsStatus("GPS is not supported by this browser.");
    if (!window.isSecureContext && location.hostname !== "localhost" && location.hostname !== "127.0.0.1") {
      return setGpsStatus("GPS requires HTTPS or localhost.");
    }
    setGpsStatus("Requesting location permission…");
    navigator.geolocation.getCurrentPosition(
      position => {
        updatePosition(position);
        if (watchId === null) {
          watchId = navigator.geolocation.watchPosition(
            updatePosition,
            error => setGpsStatus(gpsError(error)),
            { enableHighAccuracy: true, maximumAge: 5000, timeout: 15000 }
          );
        }
      },
      error => setGpsStatus(gpsError(error)),
      { enableHighAccuracy: true, maximumAge: 5000, timeout: 15000 }
    );
  }

  function initMaps() {
    if (!window.L) return;
    [
      { id: "gorideLiveMap", role: "passenger" },
      { id: "gorideDriverMap", role: "driver" }
    ].forEach(def => {
      if (!$(def.id)) return;
      const map = L.map(def.id).setView([26.4525, 87.2718], 13);
      L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
        maxZoom: 19, attribution: "&copy; OpenStreetMap contributors"
      }).addTo(map);
      maps.push({ map, role: def.role });
      setTimeout(() => map.invalidateSize(), 300);
    });
    if ($("gorideLocate")) $("gorideLocate").addEventListener("click", locateMe);
    if ($("gorideDriverLocate")) $("gorideDriverLocate").addEventListener("click", locateMe);
    renderMaps();
  }

  setInterval(() => {
    const user = GoRide.getSession();
    if (!user || user.role !== "driver" || !lastCoords) return;
    if (driverCanShare()) saveDriverLocation(lastCoords.lat, lastCoords.lng);
    else removeDriverLocation();
  }, 15000);
  setInterval(refreshLocations, 10000);
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) refreshLocations();
  });

  const leafletCss = document.createElement("link");
  leafletCss.rel = "stylesheet";
  leafletCss.href = "https://unpkg.com/leaflet@1.9.4/dist/leaflet.css";
  document.head.appendChild(leafletCss);
  const leafletJs = document.createElement("script");
  leafletJs.src = "https://unpkg.com/leaflet@1.9.4/dist/leaflet.js";
  leafletJs.onload = initMaps;
  leafletJs.onerror = () => setGpsStatus("The map library could not be loaded.");
  document.head.appendChild(leafletJs);
  refreshLocations();
})();
