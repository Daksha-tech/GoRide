/* GoRide: server-backed login and shared GPS locations. */
(() => {
  const GoRide = window.GoRide;
  const $ = id => document.getElementById(id);

  let watchId = null;
  let lastCoords = null;
  let maps = [];
  let ownMarkers = [];
  let sharedMarkers = [];
  let locations = [];
  let needsDriverDetails = false;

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
    <p id="gorideLoginNote">New passenger or driver? Your first sign-in creates an account in the GoRide database. Admin demo: Daksha Mishra / 1000 / 1000.</p>
  </form>`;
  document.body.appendChild(cover);

  function escapeText(value) {
    return String(value).replace(/[&<>"']/g, ch => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    })[ch]);
  }

  function locationId(user) {
    return `${user.role}:${user.phone}`;
  }

  function driverApprovedAndOnline() {
    const user = GoRide.getSession();
    const state = GoRide.state();
    return Boolean(
      user &&
        user.role === 'driver' &&
        state.application &&
        state.application.status === 'approved' &&
        state.driver.online
    );
  }

  function syncDriverFields() {
    const isDriver = $('grRole').value === 'driver';
    $('grDriverFields').hidden = !(isDriver && needsDriverDetails);
    ['grLicense', 'grVehicleNumber', 'grVehicleModel', 'grVehicleColor', 'grQr'].forEach(id => {
      $(id).required = isDriver && needsDriverDetails;
    });
  }

  let lookupTimer = null;
  async function checkExistingAccount() {
    const role = $('grRole').value;
    const phone = $('grPhone').value.trim();
    if (role !== 'driver' || phone.length < 3) {
      needsDriverDetails = role === 'driver';
      syncDriverFields();
      return;
    }
    try {
      const result = await GoRide.api('/api/auth/lookup', { method: 'POST', body: { phone, role } });
      needsDriverDetails = !result.exists;
    } catch {
      needsDriverDetails = true;
    }
    syncDriverFields();
  }

  $('grRole').addEventListener('change', () => {
    needsDriverDetails = $('grRole').value === 'driver';
    syncDriverFields();
    checkExistingAccount();
  });
  $('grPhone').addEventListener('input', () => {
    clearTimeout(lookupTimer);
    if ($('grRole').value !== 'driver') return;
    lookupTimer = setTimeout(checkExistingAccount, 350);
  });

  function readQrFile(file) {
    return new Promise((resolve, reject) => {
      if (!file) {
        reject(new Error('Please upload a payment QR image.'));
        return;
      }
      if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) {
        reject(new Error('Use a PNG, JPG or WEBP image.'));
        return;
      }
      if (file.size > 700 * 1024) {
        reject(new Error('QR image must be smaller than 700 KB.'));
        return;
      }
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = () => reject(new Error('Could not read the QR image.'));
      reader.readAsDataURL(file);
    });
  }

  $('gorideLoginCard').addEventListener('submit', async event => {
    event.preventDefault();
    const note = $('gorideLoginNote');
    const name = $('grName').value.trim();
    const phone = $('grPhone').value.trim();
    const password = $('grPassword').value;
    const role = $('grRole').value;

    if (name.length < 2 || !phone || !password) {
      note.textContent = 'Please enter your name, number and password.';
      return;
    }

    const payload = { name, phone, password, role };

    if (role === 'driver' && needsDriverDetails) {
      const license = $('grLicense').value.trim();
      const vehicleNumber = $('grVehicleNumber').value.trim();
      const vehicleModel = $('grVehicleModel').value.trim();
      const vehicleColor = $('grVehicleColor').value.trim();
      if (!license || !vehicleNumber || !vehicleModel || !vehicleColor) {
        note.textContent = 'Complete all driver details to create the account.';
        return;
      }
      try {
        const qrImage = await readQrFile($('grQr').files[0]);
        payload.driver = {
          license,
          vehicleNumber,
          vehicleModel,
          vehicleColor,
          vehicle: $('grVehicleType').value,
          qrImage
        };
      } catch (err) {
        note.textContent = err.message;
        return;
      }
    }

    try {
      const result = await GoRide.api('/api/auth/login', { method: 'POST', body: payload });
      GoRide.setSession({ token: result.token, user: result.user });
      await GoRide.refresh();
      note.textContent = '';
      showSession(result.user);
    } catch (err) {
      note.textContent =
        role === 'driver' && /driver|QR/i.test(err.message)
          ? `${err.message} New driver? Complete the registration details below and continue again.`
          : err.message;
      if (role === 'driver' && /driver|QR/i.test(err.message)) {
        needsDriverDetails = true;
        syncDriverFields();
      }
    }
  });

  function showSession(user) {
    cover.style.display = 'none';

    document.querySelectorAll('.role-tab').forEach(tab => {
      tab.hidden = tab.dataset.view !== user.role;
    });

    const right = document.querySelector('.topbar-right');
    if (right && !document.getElementById('gorideSessionBar')) {
      const bar = document.createElement('div');
      bar.id = 'gorideSessionBar';
      bar.innerHTML = `<span id="gorideWho"></span><button id="gorideLogout" type="button">Log out</button>`;
      right.insertBefore(bar, right.firstChild);

      $('gorideLogout').addEventListener('click', async () => {
        if (watchId !== null) navigator.geolocation.clearWatch(watchId);
        try {
          await GoRide.api('/api/locations/mine', { method: 'DELETE' });
          await GoRide.api('/api/auth/logout', { method: 'POST' });
        } catch {}
        GoRide.clearSession();
        location.reload();
      });
    }

    $('gorideWho').textContent = `${user.name} · ${user.role}`;
    const tab = document.querySelector(`.role-tab[data-view="${user.role}"]`);
    if (tab) tab.click();
  }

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

  // Driver map panel
  const requestPanel = document.querySelector('#driverView .request-panel');
  if (requestPanel) {
    const driverMapPanel = document.createElement('section');
    driverMapPanel.className = 'panel goride-map-panel';
    driverMapPanel.innerHTML = `
      <div class="map-top">
        <div><p class="eyebrow">LIVE MAP</p><h2>Nearby passengers</h2></div>
        <span class="live-badge"><i></i> Shared locations</span>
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
    const user = GoRide.getSession();
    const fresh = locations.filter(
      person =>
        Number.isFinite(person.lat) &&
        Number.isFinite(person.lng) &&
        now - Number(person.updatedAt) < 120000
    );

    maps.forEach(({ map, role }) => {
      if (sharedMarkers[role]) sharedMarkers[role].forEach(marker => map.removeLayer(marker));
      sharedMarkers[role] = [];

      fresh.forEach(person => {
        if (user && person.id === locationId(user)) return;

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

        marker.bindPopup(`<b>${escapeText(person.name)}</b><br>${isDriver ? 'Available driver' : 'Passenger'}`);
        sharedMarkers[role].push(marker);
      });

      if (lastCoords && user && user.role === role) {
        if (ownMarkers[role]) map.removeLayer(ownMarkers[role]);
        ownMarkers[role] = L.marker([lastCoords.lat, lastCoords.lng])
          .addTo(map)
          .bindPopup('Your current location');
      }
    });
  }

  async function refreshLocations() {
    if (!GoRide.getSession()) return;
    try {
      locations = await GoRide.api('/api/locations');
      renderAllMaps();
    } catch {}
  }

  async function saveMyLocation(lat, lng) {
    const user = GoRide.getSession();
    if (!user) return;
    if (user.role === 'driver' && !driverApprovedAndOnline()) {
      await removeMyLocation();
      return;
    }
    try {
      const result = await GoRide.api('/api/locations', { method: 'POST', body: { lat, lng } });
      if (result.shared === false) {
        setGpsStatus(result.reason || 'You are offline or awaiting admin approval.');
        return;
      }
      await refreshLocations();
    } catch {}
  }

  async function removeMyLocation() {
    if (!GoRide.getSession()) return;
    try {
      await GoRide.api('/api/locations/mine', { method: 'DELETE' });
      await refreshLocations();
    } catch {}
  }

  function locateMe() {
    if (!GoRide.getSession()) return;

    if (!navigator.geolocation) {
      setGpsStatus('GPS is not supported by this browser.');
      return;
    }

    if (!window.isSecureContext && location.hostname !== 'localhost' && location.hostname !== '127.0.0.1') {
      setGpsStatus('GPS requires HTTPS or localhost.');
      return;
    }

    setGpsStatus('Requesting location permission…');

    navigator.geolocation.getCurrentPosition(
      pos => {
        updateMyPosition(pos);
        if (watchId === null) {
          watchId = navigator.geolocation.watchPosition(
            updateMyPosition,
            err => setGpsStatus(gpsError(err)),
            { enableHighAccuracy: true, maximumAge: 5000, timeout: 15000 }
          );
        }
      },
      err => setGpsStatus(gpsError(err)),
      { enableHighAccuracy: true, maximumAge: 5000, timeout: 15000 }
    );
  }

  function updateMyPosition(pos) {
    const lat = pos.coords.latitude;
    const lng = pos.coords.longitude;
    const accuracy = pos.coords.accuracy;

    lastCoords = { lat, lng };
    saveMyLocation(lat, lng);

    maps.forEach(({ map, role }) => {
      const user = GoRide.getSession();
      if (user && user.role === role) map.setView([lat, lng], 16);
    });

    const user = GoRide.getSession();
    if (user && user.role === 'passenger') {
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

  // Keep the driver marker in sync with availability.
  setInterval(() => {
    const user = GoRide.getSession();
    if (!user || user.role !== 'driver' || !lastCoords) return;
    if (driverApprovedAndOnline()) saveMyLocation(lastCoords.lat, lastCoords.lng);
    else removeMyLocation();
  }, 15000);

  setInterval(refreshLocations, 10000);
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) refreshLocations();
  });

  // Load Leaflet and initialize both maps.
  const leafletCss = document.createElement('link');
  leafletCss.rel = 'stylesheet';
  leafletCss.href = 'https://unpkg.com/leaflet@1.9.4/dist/leaflet.css';
  document.head.appendChild(leafletCss);

  const leafletJs = document.createElement('script');
  leafletJs.src = 'https://unpkg.com/leaflet@1.9.4/dist/leaflet.js';
  leafletJs.onload = initMaps;
  document.head.appendChild(leafletJs);

  // Restore a session if the stored token is still valid.
  (async () => {
    const stored = GoRide.getSession();
    if (stored && stored.token) {
      try {
        await GoRide.refresh();
        locations = GoRide.state().locations || [];
        renderAllMaps();
        showSession(GoRide.getSession());
        return;
      } catch {
        GoRide.clearSession();
      }
    }
    cover.style.display = 'flex';
  })();
})();
