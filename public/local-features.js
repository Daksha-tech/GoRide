/* GoRide local demo: per-tab login + shared same-browser GPS map. */
(() => {
  const AUTH_KEY = 'goride_demo_session_v1';
  const USERS_KEY = 'goride_local_users_v1';
  const LOCATIONS_KEY = 'goride_demo_locations_v2';
  const ROUTE_KEY = 'goride_assigned_route_v1';
  window.goridePickupCoordinates = null;
  const $ = id => document.getElementById(id);

  let currentSession = null;
  let watchId = null;
  let lastCoords = null;
  let maps = [];
  let ownMarkers = [];
  let sharedMarkers = [];
  let locationRequestPending = false;
  let pickupManuallyEdited = false;
  let lastReverseGeocodeAt = 0;
  let routeLayers = {};
  let routeFittedRideIds = {};
  let lastRouteFetchAt = 0;
  let routeFetchInFlight = false;

  const style = document.createElement('style');
  style.textContent = `
    #gorideLoginCover{
      position:fixed;inset:0;z-index:9999;
      background:rgba(8,17,32,.94);
      display:flex;align-items:flex-start;justify-content:center;
      overflow-y:auto;overflow-x:hidden;
      padding:12px;
      overscroll-behavior:contain;
      -webkit-overflow-scrolling:touch;
    }
    #gorideLoginCard{
      width:min(440px,100%);
      max-height:calc(100vh - 24px);
      max-height:calc(100dvh - 24px);
      overflow-y:auto;overflow-x:hidden;
      overscroll-behavior:contain;
      -webkit-overflow-scrolling:touch;
      margin:auto 0;
      background:#fff;border-radius:22px;padding:28px;
      box-shadow:0 25px 80px #0006;color:#172238;
    }
    #gorideLoginCard input[type="file"]{font-size:13px;padding:9px}
    #gorideLoginCard button{flex-shrink:0}
    #gorideLoginCard h2{margin:0 0 8px;font-size:27px}
    #gorideLoginCard p{color:#667085;line-height:1.5}
    #gorideLoginCard label{display:block;font-weight:700;margin:14px 0 6px;font-size:13px}
    #gorideLoginCard input,#gorideLoginCard select{width:100%;padding:13px;border:1px solid #d7dce5;border-radius:10px;font:inherit;background:white}
    #gorideLoginCard button{width:100%;margin-top:18px;padding:14px;border:0;border-radius:11px;background:#1769e0;color:white;font-weight:800;font-size:15px}
    #gorideLoginNote{font-size:12px!important;margin-bottom:0}
    #gorideSessionBar{display:flex;align-items:center;gap:10px;font-size:12px;color:#667085}
    #gorideLogout{border:1px solid #d8deea;border-radius:9px;padding:7px 10px;background:#fff;color:#24324a;font-weight:700}
    #gorideLocationTools{display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin:12px 0}
    #gorideLocationTools button{border:0;border-radius:9px;padding:10px 13px;background:#1769e0;color:white;font-weight:700}
    #gorideGpsStatus{font-size:12px;color:#667085}
    #gorideLiveMap,#gorideDriverMap{height:330px;width:100%;border-radius:14px;overflow:hidden;background:#e9edf2;z-index:1}
    .goride-map-panel{margin-bottom:16px}
    .map-art{height:auto!important;min-height:0!important;background:transparent!important}
    .map-art>.map-grid,.map-art>.road,.map-art>.map-label,.map-art>.driver-marker,.map-art>.you-marker,.map-art>.map-legend{display:none!important}
    @media(max-width:520px){#gorideLoginCard{padding:22px}#gorideLiveMap,#gorideDriverMap{height:280px}}
  `;
  document.head.appendChild(style);

  const cover = document.createElement('div');
  cover.id = 'gorideLoginCover';
  cover.innerHTML = `<form id="gorideLoginCard">
    <div style="font-size:13px;font-weight:800;letter-spacing:2px;color:#1769e0;margin-bottom:14px">GORIDE</div>
    <h2>Welcome aboard</h2>
    <p>Sign in to continue to GoRide.</p>
    <label for="grName">Full name</label>
    <input id="grName" required minlength="2" maxlength="50" placeholder="Enter your name" autocomplete="name">
    <label for="grPhone">Phone number / Admin number</label>
    <input id="grPhone" required inputmode="tel" maxlength="20" placeholder="Enter your number" autocomplete="tel">
    <label for="grPassword">Password</label>
    <input id="grPassword" type="password" required minlength="1" placeholder="Enter your password" autocomplete="current-password">
    <label for="grRole">Account type</label>
    <select id="grRole">
      <option value="passenger">Passenger</option>
      <option value="driver">Driver</option>
      <option value="admin">Admin</option>
    </select>
    <label for="grGender">Gender (optional)</label>
    <select id="grGender">
      <option value="prefer_not_to_say">Prefer not to say</option>
      <option value="female">Female</option>
      <option value="male">Male</option>
      <option value="non_binary">Non-binary</option>
    </select>
    <p id="gorideGenderNote" style="font-size:11px;color:#667085">This is optional and used only for your profile and any matching preference you choose.</p>

    <button type="submit">Continue</button>
    <p id="gorideLoginNote">New passenger or driver? Your first sign-in creates a local demo account. Admin demo: Daksha Mishra / 1000 / 1000.</p>
  </form>`;
  document.body.appendChild(cover);

  function readSession() {
    try {
      let s = JSON.parse(sessionStorage.getItem(AUTH_KEY));
      if (s) return s;

      // Migrate an older single-browser session into this tab.
      s = JSON.parse(localStorage.getItem(AUTH_KEY));
      if (s) {
        sessionStorage.setItem(AUTH_KEY, JSON.stringify(s));
        localStorage.removeItem(AUTH_KEY);
        return s;
      }
    } catch {}
    return null;
  }

  function readLocations() {
    try {
      const value = JSON.parse(localStorage.getItem(LOCATIONS_KEY));
      return Array.isArray(value) ? value : [];
    } catch {
      return [];
    }
  }

  function writeLocations(list) {
    localStorage.setItem(LOCATIONS_KEY, JSON.stringify(list));
    renderAllMaps();
  }

  function locationId(session) {
    return `${session.role}:${session.phone}`;
  }

  function removeMyLocation() {
    if (!currentSession) return;
    const id = locationId(currentSession);
    writeLocations(readLocations().filter(p => p.id !== id));
  }

  function driverIsApprovedAndOnline() {
    if (!currentSession || currentSession.role !== 'driver') return false;
    try {
      const db = JSON.parse(localStorage.getItem('goride_local_v1')) || {};
      const approved = (db.applications || []).some(a =>
        a.status === 'approved' && String(a.phone) === String(currentSession.phone)
      );
      const hasAcceptedRide = (db.rides || []).some(r => r.status === 'accepted' && String(r.driverPhone) === String(currentSession.phone));
      return approved && (db.driverOnline === true || hasAcceptedRide);
    } catch {
      return false;
    }
  }

  function saveMyLocation(lat, lng) {
    if (!currentSession) return;

    // Drivers are visible only after approval and when marked online.
    if (currentSession.role === 'driver' && !driverIsApprovedAndOnline()) {
      removeMyLocation();
      return;
    }

    const id = locationId(currentSession);
    const list = readLocations().filter(p => p.id !== id);
    list.push({
      id,
      name: currentSession.name,
      phone: currentSession.phone,
      role: currentSession.role,
      lat,
      lng,
      updatedAt: Date.now()
    });
    writeLocations(list);
  }

  function showSession(session) {
    currentSession = session;
    cover.style.display = 'none';

    document.querySelectorAll('.role-tab').forEach(tab => {
      tab.hidden = tab.dataset.view !== session.role;
    });

    const right = document.querySelector('.topbar-right');
    if (right && !document.getElementById('gorideSessionBar')) {
      const bar = document.createElement('div');
      bar.id = 'gorideSessionBar';
      bar.innerHTML = `<span id="gorideWho"></span><button id="gorideLogout" type="button">Log out</button>`;
      right.insertBefore(bar, right.firstChild);

      $('gorideLogout').addEventListener('click', () => {
        removeMyLocation();
        if (watchId !== null) navigator.geolocation.clearWatch(watchId);
        sessionStorage.removeItem(AUTH_KEY);
        location.reload();
      });
    }

    $('gorideWho').textContent = `${session.name} · ${session.role}`;
    const tab = document.querySelector(`.role-tab[data-view="${session.role}"]`);
    if (tab) tab.click();
  }

  const existingSession = readSession();
  if (
    existingSession &&
    existingSession.name &&
    existingSession.phone &&
    ['passenger', 'driver', 'admin'].includes(existingSession.role)
  ) {
    showSession(existingSession);
  }

  $('gorideLoginCard').addEventListener('submit', async e => {
    e.preventDefault();

    const name = $('grName').value.trim();
    const phone = $('grPhone').value.trim();
    const password = $('grPassword').value;
    const role = $('grRole').value;
    const note = $('gorideLoginNote');

    if (name.length < 2 || !phone || password.length < 1) {
      note.textContent = 'Please enter your name, number and password.';
      return;
    }

    if (role === 'admin') {
      if (name !== 'Daksha Mishra' || phone !== '1000' || password !== '1000') {
        note.textContent = 'Incorrect admin name, number or password.';
        return;
      }

      const adminSession = {
        name: 'Daksha Mishra',
        phone: '1000',
        role: 'admin',
        signedInAt: new Date().toISOString()
      };
      sessionStorage.setItem(AUTH_KEY, JSON.stringify(adminSession));
      showSession(adminSession);
      return;
    }

    let users = [];
    try {
      users = JSON.parse(localStorage.getItem(USERS_KEY)) || [];
      if (!Array.isArray(users)) users = [];
    } catch {}

    const existing = users.find(u => u.phone === phone && u.role === role);

    if (existing && existing.password !== password) {
      note.textContent = 'Incorrect password. Please try again.';
      return;
    }


    if (!existing) {
      users.push({ name, phone, password, role, gender: $('grGender').value });
      localStorage.setItem(USERS_KEY, JSON.stringify(users));
    }

    const userSession = {
      name: existing ? existing.name : name,
      phone,
      role,
      gender: existing ? (existing.gender || 'prefer_not_to_say') : $('grGender').value,
      signedInAt: new Date().toISOString()
    };

    sessionStorage.setItem(AUTH_KEY, JSON.stringify(userSession));
    showSession(userSession);
  });

  // Passenger map
  const passengerMapArt = document.querySelector('#passengerView .map-art');
  if (passengerMapArt) {
    passengerMapArt.innerHTML = `
      <div id="gorideLiveMap"></div>
      <div id="gorideLocationTools">
        <button id="gorideLocate" type="button">Use my current location</button>
        <span id="gorideGpsStatus">Allow location access to detect your pickup automatically.</span>
      </div>
      <p id="gorideRouteStatus" class="fine-print" aria-live="polite">Your driver's road route will appear after a ride is accepted.</p>`;
    const pickupInput = $('pickup');
    if (pickupInput) pickupInput.addEventListener('input', () => { pickupManuallyEdited = true; window.goridePickupCoordinates = null; });
  }

  // Add a separate live map to the driver dashboard.
  const requestPanel = document.querySelector('#driverView .request-panel');
  if (requestPanel) {
    const driverMapPanel = document.createElement('section');
    driverMapPanel.className = 'panel goride-map-panel';
    driverMapPanel.innerHTML = `
      <div class="map-top">
        <div><p class="eyebrow">LIVE MAP</p><h2>Nearby passengers</h2></div>
        <span class="live-badge"><i></i> Same-browser demo</span>
      </div>
      <div id="gorideDriverMap"></div>
      <div id="gorideLocationTools">
        <button id="gorideDriverLocate" type="button">Share my current location</button>
        <span id="gorideDriverGpsStatus">Go online and allow GPS to share your position.</span>
      </div>
      <p id="gorideDriverRouteStatus" class="fine-print" aria-live="polite">The route to your passenger will appear after you accept a ride.</p>`;
    requestPanel.parentNode.insertBefore(driverMapPanel, requestPanel);
  }

  function initMaps() {
    if (!window.L) {
      setGpsStatus('Free map library could not load. Check your internet connection and refresh.');
      return;
    }

    const mapDefinitions = [
      { id: 'gorideLiveMap', role: 'passenger' },
      { id: 'gorideDriverMap', role: 'driver' }
    ];

    mapDefinitions.forEach(def => {
      const el = $(def.id);
      if (!el || maps.some(item => item.role === def.role)) return;

      const map = L.map(el, { scrollWheelZoom: true }).setView([26.4525, 87.2718], 13);
      L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
        maxZoom: 19,
        attribution: '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a> contributors'
      }).addTo(map);

      maps.push({ map, role: def.role });
      setTimeout(() => map.invalidateSize(), 250);
    });

    if ($('gorideLocate')) $('gorideLocate').addEventListener('click', () => locateMe(true));
    if ($('gorideDriverLocate')) $('gorideDriverLocate').addEventListener('click', () => locateMe(true));
    document.querySelectorAll('.role-tab').forEach(tab => tab.addEventListener('click', () => {
      if (tab.dataset.view === 'passenger' && currentSession && currentSession.role === 'passenger' && !lastCoords) setTimeout(() => locateMe(false), 400);
    }));
    renderAllMaps();
    if (currentSession && currentSession.role === 'passenger') setTimeout(() => locateMe(false), 450);
  }

  function renderAllMaps() {
    if (!window.L || !maps.length) return;

    const now = Date.now();
    const locations = readLocations().filter(p =>
      Number.isFinite(p.lat) &&
      Number.isFinite(p.lng) &&
      now - Number(p.updatedAt) < 120000
    );

    maps.forEach(({ map, role }) => {
      if (sharedMarkers[role]) sharedMarkers[role].forEach(marker => map.removeLayer(marker));
      sharedMarkers[role] = [];

      locations.forEach(person => {
        if (currentSession && person.id === locationId(currentSession)) return;

        const shouldShow =
          (role === 'passenger' && person.role === 'driver') ||
          (role === 'driver' && person.role === 'passenger');

        if (!shouldShow) return;

        const isDriver = person.role === 'driver';
        const marker = L.marker([person.lat, person.lng])
          .bindPopup(isDriver ? 'Available driver' : 'Passenger')
          .addTo(map);
        sharedMarkers[role].push(marker);
      });

      if (lastCoords && currentSession && currentSession.role === role) {
        if (ownMarkers[role]) map.removeLayer(ownMarkers[role]);
        ownMarkers[role] = L.marker([lastCoords.lat, lastCoords.lng])
          .bindPopup('Your current location')
          .addTo(map);
      }
    });
    renderAssignedRoute(locations);
  }

  function routeStatus(message) {
    const p = $('gorideRouteStatus'), d = $('gorideDriverRouteStatus');
    if (p) p.textContent = message;
    if (d) d.textContent = message;
  }

  function currentAssignedRide() {
    if (!currentSession) return null;
    try {
      const db = JSON.parse(localStorage.getItem('goride_local_v1')) || {};
      return (db.rides || []).find(r => r.status === 'accepted' && (
        (currentSession.role === 'driver' && String(r.driverPhone) === String(currentSession.phone)) ||
        (currentSession.role === 'passenger' && String(r.passengerPhone) === String(currentSession.phone))
      )) || null;
    } catch { return null; }
  }

  function renderAssignedRoute(locations) {
    if (!window.L || !maps.length || !currentSession) return;
    const ride = currentAssignedRide();
    let cached = null;
    try { cached = JSON.parse(localStorage.getItem(ROUTE_KEY)); } catch {}
    if (!ride) {
      maps.forEach(({ map, role }) => { if (routeLayers[role]) { map.removeLayer(routeLayers[role]); routeLayers[role] = null; } });
      routeStatus('A road route will appear after a driver accepts your ride.');
      if (cached) localStorage.removeItem(ROUTE_KEY);
      return;
    }
    const pickup = ride.pickupCoords;
    if (!pickup || !Number.isFinite(Number(pickup.lat)) || !Number.isFinite(Number(pickup.lng))) {
      routeStatus('Pickup GPS coordinates are missing. Use the current-location button before booking to enable road routing.');
      return;
    }
    const driver = locations.find(p => p.role === 'driver' && String(p.phone) === String(ride.driverPhone));
    if (!driver) { routeStatus('Ride accepted. Waiting for the driver to share GPS location...'); return; }
    if (currentSession.role === 'driver' && String(currentSession.phone) === String(ride.driverPhone)) requestRoadRoute(ride, driver, pickup);
    try { cached = JSON.parse(localStorage.getItem(ROUTE_KEY)); } catch { cached = null; }
    if (!cached || cached.rideId !== ride.id || !cached.geometry || !Array.isArray(cached.geometry.coordinates)) {
      routeStatus('Driver and passenger locations found. Calculating the road route...');
      return;
    }
    maps.forEach(({ map, role }) => {
      if (routeLayers[role]) map.removeLayer(routeLayers[role]);
      routeLayers[role] = L.geoJSON(cached.geometry, { style: { color: '#1769e0', weight: 6, opacity: 0.88 } }).addTo(map);
      if (routeFittedRideIds[role] !== ride.id && routeLayers[role].getBounds().isValid()) {
        routeFittedRideIds[role] = ride.id;
        map.fitBounds(routeLayers[role].getBounds().pad(0.18), { maxZoom: 16 });
      }
    });
    const km = (Number(cached.distance) / 1000).toFixed(1);
    const mins = Math.max(1, Math.round(Number(cached.duration) / 60));
    routeStatus('Road route to pickup: about ' + km + ' km · ' + mins + ' min. Blue line follows mapped roads; ETA is an estimate.');
  }

  function requestRoadRoute(ride, driver, pickup) {
    const now = Date.now();
    if (routeFetchInFlight || now - lastRouteFetchAt < 15000) return;
    let old = null;
    try { old = JSON.parse(localStorage.getItem(ROUTE_KEY)); } catch {}
    const moved = !old || old.rideId !== ride.id || Math.abs(Number(old.driverLat) - Number(driver.lat)) > 0.00035 || Math.abs(Number(old.driverLng) - Number(driver.lng)) > 0.00035;
    const expired = !old || now - Number(old.updatedAt || 0) > 30000;
    if (!moved && !expired && old.geometry) return;
    routeFetchInFlight = true;
    lastRouteFetchAt = now;
    const url = 'https://router.project-osrm.org/route/v1/driving/' + encodeURIComponent(driver.lng) + ',' + encodeURIComponent(driver.lat) + ';' + encodeURIComponent(pickup.lng) + ',' + encodeURIComponent(pickup.lat) + '?overview=full&geometries=geojson&steps=false';
    fetch(url, { headers: { 'Accept': 'application/json' } })
      .then(response => { if (!response.ok) throw new Error('Routing service unavailable'); return response.json(); })
      .then(data => {
        const best = data && data.code === 'Ok' && data.routes && data.routes[0];
        if (!best || !best.geometry || !Array.isArray(best.geometry.coordinates)) throw new Error('No road route found');
        localStorage.setItem(ROUTE_KEY, JSON.stringify({ rideId: ride.id, geometry: best.geometry, distance: best.distance, duration: best.duration, driverLat: driver.lat, driverLng: driver.lng, updatedAt: Date.now() }));
        renderAllMaps();
      })
      .catch(() => routeStatus('Road route is temporarily unavailable. Check the driver GPS and try again.'))
      .finally(() => { routeFetchInFlight = false; });
  }

  function escapeText(value) {
    return String(value).replace(/[&<>"']/g, ch => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    })[ch]);
  }

  function locateMe(fromButton) {
    if (!currentSession) return;
    if (fromButton) pickupManuallyEdited = false;
    if (!navigator.geolocation) { setGpsStatus('GPS is not supported by this browser.'); return; }
    if (!window.isSecureContext && location.hostname !== 'localhost' && location.hostname !== '127.0.0.1') { setGpsStatus('GPS requires HTTPS or localhost.'); return; }
    if (locationRequestPending) return;
    locationRequestPending = true;
    setGpsStatus('Requesting GPS permission and finding your location...');
    navigator.geolocation.getCurrentPosition(pos => {
      locationRequestPending = false;
      updateMyPosition(pos, true);
      if (watchId === null) watchId = navigator.geolocation.watchPosition(nextPos => updateMyPosition(nextPos, false), err => setGpsStatus(gpsError(err)), { enableHighAccuracy: true, maximumAge: 10000, timeout: 20000 });
    }, err => { locationRequestPending = false; setGpsStatus(gpsError(err)); }, { enableHighAccuracy: true, maximumAge: 10000, timeout: 20000 });
  }

  async function reverseGeocode(lat, lng) {
    if (Date.now() - lastReverseGeocodeAt < 1100) return;
    lastReverseGeocodeAt = Date.now();
    const pickup = $('pickup');
    if (!pickup || pickupManuallyEdited) return;
    setGpsStatus('GPS found. Finding the nearby address...');
    try {
      const url = 'https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=' + encodeURIComponent(lat) + '&lon=' + encodeURIComponent(lng) + '&zoom=18&addressdetails=1';
      const response = await fetch(url, { headers: { 'Accept': 'application/json' } });
      if (!response.ok) throw new Error('Address lookup unavailable');
      const data = await response.json();
      if (data && data.display_name && !pickupManuallyEdited) { pickup.value = data.display_name; setGpsStatus('Pickup address detected. You can edit it if needed.'); }
      else setGpsStatus('GPS found. You can edit your pickup address if needed.');
    } catch (error) {
      if (!pickupManuallyEdited) pickup.value = 'Current location (' + lat.toFixed(5) + ', ' + lng.toFixed(5) + ')';
      setGpsStatus('GPS found, but address lookup is unavailable. Coordinates are shown instead.');
    }
  }

  function updateMyPosition(pos, resolveAddress) {
    const lat = pos.coords.latitude, lng = pos.coords.longitude, accuracy = pos.coords.accuracy;
    lastCoords = { lat, lng };
    if (currentSession && currentSession.role === 'passenger') window.goridePickupCoordinates = { lat, lng };
    saveMyLocation(lat, lng);
    maps.forEach(({ map, role }) => { if (currentSession && currentSession.role === role) map.setView([lat, lng], 16); });
    if (currentSession && currentSession.role === 'passenger') {
      const pickup = $('pickup');
      if (pickup && !pickupManuallyEdited && !resolveAddress) pickup.value = 'Current location (' + lat.toFixed(5) + ', ' + lng.toFixed(5) + ')';
      if (resolveAddress) reverseGeocode(lat, lng);
    }
    setGpsStatus('Location shared. GPS accuracy about ' + Math.round(accuracy) + ' m.');
    renderAllMaps();
  }

  function setGpsStatus(message) {
    const passengerStatus = $('gorideGpsStatus');
    const driverStatus = $('gorideDriverGpsStatus');
    if (passengerStatus) passengerStatus.textContent = message;
    if (driverStatus) driverStatus.textContent = message;
  }

  function gpsError(err) {
    if (err.code === 1) return 'Location permission denied. Allow location access in browser settings.';
    if (err.code === 2) return 'Location unavailable. Check your device location setting.';
    if (err.code === 3) return 'Location request timed out. Try again.';
    return 'Could not get your location.';
  }

  window.addEventListener('storage', e => {
    if (e.key === LOCATIONS_KEY || e.key === 'goride_local_v1' || e.key === ROUTE_KEY) {
      renderAllMaps();
    }
  });

  // Keep driver visibility synchronized with the existing online toggle.
  setInterval(() => {
    if (!currentSession || currentSession.role !== 'driver' || !lastCoords) return;

    if (driverIsApprovedAndOnline()) {
      saveMyLocation(lastCoords.lat, lastCoords.lng);
    } else {
      removeMyLocation();
      setGpsStatus('You are offline or awaiting admin approval.');
    }
  }, 5000);

  // Periodically refresh map overlays; only the assigned driver requests route data.
  setInterval(() => { if (currentSession) renderAllMaps(); }, 8000);

  // Initialize the free Leaflet + OpenStreetMap maps.
  initMaps();
})();
