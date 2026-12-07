/* GoRide live maps. Sign-in is handled by Neon Auth; app.js owns the session. */
(() => {
  // Remove data left behind by the old browser-only demo (it stored sign-in secrets in plain text).
  ['goride_demo_session_v1', 'goride_local_users_v1', 'goride_demo_locations_v2', 'goride_assigned_route_v1', 'goride_local_v1'].forEach(key => {
    try { localStorage.removeItem(key); sessionStorage.removeItem(key); } catch {}
  });
  const GoRide = window.GoRide;
  window.goridePickupCoordinates = null;
  const $ = id => document.getElementById(id);

  let watchId = null;
  let lastCoords = null;
  let maps = [];
  let ownMarkers = {};\n  let ownAccuracyCircles = {};
  let sharedMarkers = {};
  let locations = [];
  let locationRequestPending = false;
  let pickupManuallyEdited = false;
  let lastReverseGeocodeAt = 0;
  let route = null;
  let routeLayers = {};
  let routeFittedRideIds = {};
  let lastRouteFetchAt = 0;
  let routeFetchInFlight = false;

  const style = document.createElement('style');
  style.textContent = `
    #gorideLocationTools{display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin:12px 0}
    #gorideLocationTools button{border:0;border-radius:9px;padding:10px 13px;background:#1769e0;color:white;font-weight:700}
    #gorideGpsStatus{font-size:12px;color:#667085}
    .goride-current-location-icon{background:transparent!important;border:0!important}
    .goride-current-location-dot{position:absolute;left:9px;top:9px;width:12px;height:12px;border:3px solid #fff;border-radius:50%;background:#1677ff;box-shadow:0 1px 7px rgba(0,0,0,.5);z-index:2}
    .goride-current-location-pulse{position:absolute;left:4px;top:4px;width:22px;height:22px;border-radius:50%;background:rgba(22,119,255,.22);animation:goride-location-pulse 1.8s infinite}
    @keyframes goride-location-pulse{0%{transform:scale(.65);opacity:.9}100%{transform:scale(1.65);opacity:0}}
    #gorideLiveMap,#gorideDriverMap{height:330px;width:100%;border-radius:14px;overflow:hidden;background:#e9edf2;z-index:1}
    .goride-map-panel{margin-bottom:16px}
    .map-art{height:auto!important;min-height:0!important;background:transparent!important}
    .map-art>.map-grid,.map-art>.road,.map-art>.map-label,.map-art>.driver-marker,.map-art>.you-marker,.map-art>.map-legend{display:none!important}
    @media(max-width:520px){#gorideLiveMap,#gorideDriverMap{height:280px}}
  `;
  document.head.appendChild(style);

  function currentUser() {
    return GoRide.getSession();
  }

  function currentAssignedRide() {
    const user = currentUser();
    if (!user) return null;
    return GoRide.state().rides.find(r => ['accepted', 'arrived', 'in_progress'].includes(r.status) && (
      (user.role === 'driver' && r.driverPhone === user.phone) ||
      (user.role === 'passenger' && r.passengerPhone === user.phone)
    )) || null;
  }

  function driverCanShare() {
    const user = currentUser();
    const state = GoRide.state();
    return Boolean(user && user.role === 'driver' && state.application?.status === 'approved' &&
      (state.driver.online || currentAssignedRide()));
  }

  async function refreshLocations() {
    if (!currentUser()) return;
    try {
      locations = await GoRide.api('/api/locations');
    } catch {
      return;
    }
    renderAllMaps();
  }

  async function shareDriverLocation() {
    if (!lastCoords || !driverCanShare()) return;
    try {
      const result = await GoRide.api('/api/locations', { method: 'POST', body: lastCoords });
      setGpsStatus(result.shared ? 'Location shared with GoRide.' : result.reason);
    } catch (error) {
      setGpsStatus(error.message);
    }
  }

  // Passenger map
  const passengerMapArt = document.querySelector('#passengerView .map-art');
  if (passengerMapArt) {
    passengerMapArt.innerHTML = `
      <div id="gorideLiveMap"></div>
      <div id="gorideLocationTools">
        <button id="gorideLocate" type="button">Use my current location</button>
        <span id="gorideGpsStatus">Allow location access to detect your pickup automatically.</span>
      </div>
      <p id="gorideRouteStatus" class="fine-print" aria-live="polite">Your driver's road route will appear while they travel to your pickup.</p>`;
    const pickupInput = $('pickup');
    if (pickupInput) {
      pickupInput.value = 'Detecting your current location…';
      pickupInput.placeholder = 'Your current location (GPS)';
      pickupInput.addEventListener('input', () => {
        pickupManuallyEdited = true;
        window.goridePickupCoordinates = null;
      });
    }
  }

  // Add a separate live map to the driver dashboard.
  const requestPanel = document.querySelector('#driverView .request-panel');
  if (requestPanel) {
    const driverMapPanel = document.createElement('section');
    driverMapPanel.className = 'panel goride-map-panel';
    driverMapPanel.innerHTML = `
      <div class="map-top">
        <div><p class="eyebrow">LIVE MAP</p><h2>Driver map</h2></div>
        <span class="live-badge"><i></i> Live</span>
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
    renderAllMaps();
  }

  function renderAllMaps() {
    const user = currentUser();
    if (!user || !window.L || !maps.length) return;

    const now = Date.now();
    const fresh = locations.filter(p =>
      Number.isFinite(p.lat) && Number.isFinite(p.lng) && now - Number(p.updatedAt) < 120000
    );

    maps.forEach(({ map, role }) => {
      (sharedMarkers[role] || []).forEach(marker => map.removeLayer(marker));
      sharedMarkers[role] = [];
      if (role !== user.role) return;

      if (role === 'passenger') {
        sharedMarkers[role] = fresh.map(person => L.marker([person.lat, person.lng])
          .bindPopup(person.isAssigned ? 'Your driver' : 'Available driver')
          .addTo(map));
      }

      if (ownMarkers[role]) map.removeLayer(ownMarkers[role]);
      if (lastCoords) {
        ownMarkers[role] = L.marker([lastCoords.lat, lastCoords.lng])
          .bindPopup('Your current location')
          .addTo(map);
      }
    });
    renderAssignedRoute(fresh);
  }

  function routeStatus(message) {
    const p = $('gorideRouteStatus'), d = $('gorideDriverRouteStatus');
    if (p) p.textContent = message;
    if (d) d.textContent = message;
  }

  function clearRoute() {
    maps.forEach(({ map, role }) => {
      if (routeLayers[role]) { map.removeLayer(routeLayers[role]); routeLayers[role] = null; }
    });
  }

  function renderAssignedRoute(fresh) {
    const user = currentUser();
    const ride = currentAssignedRide();
    if (!ride) {
      route = null;
      clearRoute();
      routeStatus('A road route will appear after a driver accepts your ride.');
      return;
    }
    if (ride.status === 'arrived') {
      clearRoute();
      routeStatus('Your driver has arrived at the pickup location.');
      return;
    }
    if (ride.status === 'in_progress') {
      clearRoute();
      routeStatus('Your trip is in progress. Travel safely.');
      return;
    }
    const pickup = ride.pickupCoords;
    if (!pickup) {
      routeStatus('Pickup GPS coordinates are missing. Use the current-location button before booking to enable road routing.');
      return;
    }
    const driver = user.role === 'driver' ? lastCoords : fresh.find(p => p.isAssigned);
    if (!driver) { routeStatus('Ride accepted. Waiting for the driver to share GPS location...'); return; }
    requestRoadRoute(ride, driver, pickup);
    if (!route || route.rideId !== ride.id) {
      clearRoute();
      routeStatus('Calculating the road route...');
      return;
    }
    maps.forEach(({ map, role }) => {
      if (role !== user.role) return;
      if (routeLayers[role]) map.removeLayer(routeLayers[role]);
      routeLayers[role] = L.geoJSON(route.geometry, { style: { color: '#1769e0', weight: 6, opacity: 0.88 } }).addTo(map);
      if (routeFittedRideIds[role] !== ride.id && routeLayers[role].getBounds().isValid()) {
        routeFittedRideIds[role] = ride.id;
        map.fitBounds(routeLayers[role].getBounds().pad(0.18), { maxZoom: 16 });
      }
    });
    const km = (Number(route.distance) / 1000).toFixed(1);
    const mins = Math.max(1, Math.round(Number(route.duration) / 60));
    routeStatus('Road route to pickup: about ' + km + ' km · ' + mins + ' min. Blue line follows mapped roads; ETA is an estimate.');
  }

  function requestRoadRoute(ride, driver, pickup) {
    const now = Date.now();
    if (routeFetchInFlight || now - lastRouteFetchAt < 15000) return;
    const moved = !route || route.rideId !== ride.id || Math.abs(route.driverLat - driver.lat) > 0.00035 || Math.abs(route.driverLng - driver.lng) > 0.00035;
    if (!moved && now - route.updatedAt <= 30000) return;
    routeFetchInFlight = true;
    lastRouteFetchAt = now;
    const url = 'https://router.project-osrm.org/route/v1/driving/' + encodeURIComponent(driver.lng) + ',' + encodeURIComponent(driver.lat) + ';' + encodeURIComponent(pickup.lng) + ',' + encodeURIComponent(pickup.lat) + '?overview=full&geometries=geojson&steps=false';
    fetch(url, { headers: { 'Accept': 'application/json' } })
      .then(response => { if (!response.ok) throw new Error('Routing service unavailable'); return response.json(); })
      .then(data => {
        const best = data && data.code === 'Ok' && data.routes && data.routes[0];
        if (!best || !best.geometry || !Array.isArray(best.geometry.coordinates)) throw new Error('No road route found');
        route = { rideId: ride.id, geometry: best.geometry, distance: best.distance, duration: best.duration, driverLat: driver.lat, driverLng: driver.lng, updatedAt: Date.now() };
        renderAllMaps();
      })
      .catch(() => routeStatus('Road route is temporarily unavailable. Check the driver GPS and try again.'))
      .finally(() => { routeFetchInFlight = false; });
  }

  function locateMe(fromButton) {
    if (!currentUser()) return;
    if (fromButton) pickupManuallyEdited = false;
    if (!navigator.geolocation) {
      setGpsStatus('GPS is not supported by this browser. Enter your pickup manually.');
      return;
    }
    if (!window.isSecureContext && location.hostname !== 'localhost' && location.hostname !== '127.0.0.1') { setGpsStatus('GPS requires HTTPS or localhost.'); return; }
    if (locationRequestPending) return;
    locationRequestPending = true;
    setGpsStatus('Requesting GPS permission and finding your location...');
    navigator.geolocation.getCurrentPosition(pos => {
      locationRequestPending = false;
      updateMyPosition(pos, true);
      if (watchId === null) watchId = navigator.geolocation.watchPosition(nextPos => updateMyPosition(nextPos, false), err => setGpsStatus(gpsError(err)), { enableHighAccuracy: true, maximumAge: 10000, timeout: 20000 });
    }, err => {
      locationRequestPending = false;
      setGpsStatus(gpsError(err) + ' Enter your pickup manually if needed.');
      if (currentUser()?.role === 'passenger' && !pickupManuallyEdited) {
        const pickup = $('pickup');
        if (pickup) pickup.value = '';
        window.goridePickupCoordinates = null;
      }
    }, { enableHighAccuracy: true, maximumAge: 10000, timeout: 20000 });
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
    const user = currentUser();
    if (!user) return;
    const lat = pos.coords.latitude, lng = pos.coords.longitude, accuracy = pos.coords.accuracy;
    lastCoords = { lat, lng, accuracy };\n    window.gorideCurrentLocation = lastCoords;\n    window.dispatchEvent(new CustomEvent('goride:location-updated', { detail: lastCoords }));
    maps.forEach(({ map, role }) => { if (user.role === role) map.setView([lat, lng], 16); });
    setGpsStatus('GPS found. Accuracy about ' + Math.round(accuracy) + ' m.');
    if (user.role === 'passenger') {
      // A pickup typed by hand wins over GPS, so its coordinates are not attached.
      if (!pickupManuallyEdited) {
        window.goridePickupCoordinates = { lat, lng };
        const pickup = $('pickup');
        if (pickup && !pickup.value.trim()) pickup.value = 'Current location';
      }
      if (resolveAddress) reverseGeocode(lat, lng);
    } else if (user.role === 'driver') {
      if (driverCanShare()) shareDriverLocation();
      else setGpsStatus('Your location stays private until you are approved and online.');
    }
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

  // app.js announces the signed-in role: open that dashboard and start the maps.
  window.addEventListener('goride:authenticated', event => {
    const { role } = event.detail;
    document.querySelector(`.role-tab[data-view="${role}"]`)?.click();
    setTimeout(() => {
      maps.forEach(({ map }) => map.invalidateSize());
      refreshLocations();
      if (role === 'passenger') {
        pickupManuallyEdited = false;
        const pickup = $('pickup');
        if (pickup) pickup.value = 'Detecting your current location…';
        locateMe(false);
      }
    }, 450);
  });

  setInterval(() => {
    if (currentUser()?.role === 'driver') shareDriverLocation();
    refreshLocations();
  }, 10000);

  initMaps();
})();
