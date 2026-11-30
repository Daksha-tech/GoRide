/* GoRide local demo: per-tab login + shared same-browser GPS map. */
(() => {
  const AUTH_KEY = 'goride_demo_session_v1';
  const USERS_KEY = 'goride_local_users_v1';
  const LOCATIONS_KEY = 'goride_demo_locations_v2';
  const $ = id => document.getElementById(id);

  let currentSession = null;
  let watchId = null;
  let lastCoords = null;
  let maps = [];
  let ownMarkers = [];
  let sharedMarkers = [];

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

    <div id="grDriverFields" hidden>
      <p style="font-weight:800;margin-top:18px;color:#1769e0">Driver registration details</p>

      <label for="grLicense">Driving licence number</label>
      <input id="grLicense" maxlength="40" placeholder="Enter licence number">

      <label for="grVehicleNumber">Vehicle registration number</label>
      <input id="grVehicleNumber" maxlength="30" placeholder="Example: Ko 1 Pa 1234">

      <label for="grVehicleType">Vehicle type</label>
      <select id="grVehicleType">
        <option value="Bike">Bike</option>
        <option value="Auto / E-rickshaw">Auto / E-rickshaw</option>
        <option value="Car">Car</option>
      </select>

      <label for="grVehicleModel">Vehicle model</label>
      <input id="grVehicleModel" maxlength="60" placeholder="Vehicle model">

      <label for="grVehicleColor">Vehicle colour</label>
      <input id="grVehicleColor" maxlength="30" placeholder="Vehicle colour">
<label for="grQr">Payment QR code image</label>
<input id="grQr" type="file" accept="image/png,image/jpeg,image/webp">
<small style="display:block;margin:6px 0 12px;color:#667085">PNG, JPG or WEBP; maximum 700 KB. Use a fictional QR image for testing.</small>
    </div>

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
      return approved && db.driverOnline === true;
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

  function updateDriverRegistrationFields() {
    const role = $('grRole').value;
    const phone = $('grPhone').value.trim();
    let users = [];
    try { users = JSON.parse(localStorage.getItem(USERS_KEY)) || []; } catch {}
    const existing = users.find(u => u.phone === phone && u.role === role);
    const box = $('grDriverFields');
    const isNewDriver = role === 'driver' && !existing;
    box.hidden = !isNewDriver;

    ['grLicense', 'grVehicleNumber', 'grVehicleModel', 'grVehicleColor', 'grQr'].forEach(id => {
      $(id).required = isNewDriver;
    });
    $('grVehicleType').required = isNewDriver;
  }

  $('grRole').addEventListener('change', updateDriverRegistrationFields);
  $('grPhone').addEventListener('input', updateDriverRegistrationFields);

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

    if (!existing && role === 'driver') {
      const license = $('grLicense').value.trim();
      const vehicleNumber = $('grVehicleNumber').value.trim();
      const vehicle = $('grVehicleType').value;
      const vehicleModel = $('grVehicleModel').value.trim();
      const vehicleColor = $('grVehicleColor').value.trim();
      const qrFile = $('grQr').files[0];

      if (!license || !vehicleNumber || !vehicleModel || !vehicleColor || !qrFile) {
        note.textContent = 'Complete all driver details and upload a QR image.';
        return;
      }
      if (!['image/png','image/jpeg','image/webp'].includes(qrFile.type) || qrFile.size > 700*1024) {
        note.textContent = 'Use a PNG, JPG or WEBP image smaller than 700 KB.';
        return;
      }
      const qrImage = await new Promise(resolve => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result);
        reader.onerror = () => resolve(null);
        reader.readAsDataURL(qrFile);
      });
      if (!qrImage) { note.textContent = 'Could not read the QR image.'; return; }

      let db = {};
      try { db = JSON.parse(localStorage.getItem('goride_local_v1')) || {}; } catch {}
      db.applications = Array.isArray(db.applications) ? db.applications : [];

      if (db.applications.some(a => String(a.phone) === phone)) {
        note.textContent = 'An application already exists for this phone number.';
        return;
      }

      db.applications.unshift({
        id: 'A' + Date.now(),
        name,
        phone,
        license,
        vehicle,
        vehicleNumber,
        vehicleModel,
        vehicleColor,
        qrImage,
        status: 'pending',
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        history: [{ status: 'pending', note: 'Application submitted.', at: new Date().toISOString(), by: 'Applicant' }]
      });

      localStorage.setItem('goride_local_v1', JSON.stringify(db));
      note.textContent = 'Driver application submitted. It is waiting for admin approval.';
    }

    if (!existing) {
      users.push({ name, phone, password, role });
      localStorage.setItem(USERS_KEY, JSON.stringify(users));
    }

    const userSession = {
      name: existing ? existing.name : name,
      phone,
      role,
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
        <button id="gorideLocate" type="button">Share my current location</button>
        <span id="gorideGpsStatus">Allow GPS to set your pickup and share your position.</span>
      </div>`;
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
      </div>`;
    requestPanel.parentNode.insertBefore(driverMapPanel, requestPanel);
  }

  function initMaps() {
    if (!window.L) return;

    const mapDefinitions = [
      { id: 'gorideLiveMap', role: 'passenger' },
      { id: 'gorideDriverMap', role: 'driver' }
    ];

    mapDefinitions.forEach(def => {
      const el = $(def.id);
      if (!el) return;

      const map = L.map(def.id).setView([26.4525, 87.2718], 13);
      L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
        maxZoom: 19,
        attribution: '&copy; OpenStreetMap contributors'
      }).addTo(map);

      maps.push({ map, role: def.role });
      setTimeout(() => map.invalidateSize(), 300);
    });

    if ($('gorideLocate')) $('gorideLocate').addEventListener('click', locateMe);
    if ($('gorideDriverLocate')) $('gorideDriverLocate').addEventListener('click', locateMe);

    renderAllMaps();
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
      if (sharedMarkers[role]) {
        sharedMarkers[role].forEach(marker => map.removeLayer(marker));
      }
      sharedMarkers[role] = [];

      locations.forEach(person => {
        if (currentSession && person.id === locationId(currentSession)) return;

        const shouldShow =
          (role === 'passenger' && person.role === 'driver') ||
          (role === 'driver' && person.role === 'passenger');

        if (!shouldShow) return;

        const isDriver = person.role === 'driver';
        const marker = L.circleMarker([person.lat, person.lng], {
          radius: 9,
          color: isDriver ? '#16834a' : '#1769e0',
          fillColor: isDriver ? '#20b66a' : '#4389f5',
          fillOpacity: 0.95,
          weight: 2
        }).addTo(map);

        marker.bindPopup(
          `<b>${escapeText(person.name)}</b><br>${isDriver ? 'Available driver' : 'Passenger'}`
        );
        sharedMarkers[role].push(marker);
      });

      if (lastCoords && currentSession && currentSession.role === role) {
        if (ownMarkers[role]) map.removeLayer(ownMarkers[role]);
        ownMarkers[role] = L.marker([lastCoords.lat, lastCoords.lng])
          .addTo(map)
          .bindPopup('Your current location');
      }
    });
  }

  function escapeText(value) {
    return String(value).replace(/[&<>"']/g, ch => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    })[ch]);
  }

  function locateMe() {
    if (!currentSession) return;

    if (!navigator.geolocation) {
      setGpsStatus('GPS is not supported by this browser.');
      return;
    }

    if (!window.isSecureContext && location.hostname !== 'localhost' && location.hostname !== '127.0.0.1') {
      setGpsStatus('GPS requires HTTPS or localhost.');
      return;
    }

    setGpsStatus('Requesting location permission…');

    navigator.geolocation.getCurrentPosition(pos => {
      updateMyPosition(pos);
      if (watchId === null) {
        watchId = navigator.geolocation.watchPosition(
          updateMyPosition,
          err => setGpsStatus(gpsError(err)),
          { enableHighAccuracy: true, maximumAge: 5000, timeout: 15000 }
        );
      }
    }, err => setGpsStatus(gpsError(err)), {
      enableHighAccuracy: true,
      maximumAge: 5000,
      timeout: 15000
    });
  }

  function updateMyPosition(pos) {
    const lat = pos.coords.latitude;
    const lng = pos.coords.longitude;
    const accuracy = pos.coords.accuracy;

    lastCoords = { lat, lng };
    saveMyLocation(lat, lng);

    maps.forEach(({ map, role }) => {
      if (currentSession && currentSession.role === role) {
        map.setView([lat, lng], 16);
      }
    });

    if (currentSession.role === 'passenger') {
      const pickup = $('pickup');
      if (pickup) pickup.value = `Current location (${lat.toFixed(5)}, ${lng.toFixed(5)})`;
    }

    setGpsStatus(`Location shared. GPS accuracy about ${Math.round(accuracy)} m.`);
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
    if (e.key === LOCATIONS_KEY || e.key === 'goride_local_v1') {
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

  // Load Leaflet and initialize both maps.
  const leafletCss = document.createElement('link');
  leafletCss.rel = 'stylesheet';
  leafletCss.href = 'https://unpkg.com/leaflet@1.9.4/dist/leaflet.css';
  document.head.appendChild(leafletCss);

  const leafletJs = document.createElement('script');
  leafletJs.src = 'https://unpkg.com/leaflet@1.9.4/dist/leaflet.js';
  leafletJs.onload = initMaps;
  document.head.appendChild(leafletJs);
})();
