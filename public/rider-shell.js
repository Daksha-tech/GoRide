/*
 * GoRide rider shell: drives the bottom sheet (mobile) / side panel (desktop)
 * on the map-first passenger screen. Presentation only — search, booking,
 * GPS and ride logic stay in city-search.js, app.js and local-features.js.
 *
 * Sheet states: idle (closed) → place (destination details) → booking
 * (pickup and ride form). An active trip card shows in any state.
 */
(() => {
  const $ = id => document.getElementById(id);
  const map = document.querySelector('.city-map');
  const sheet = $('rideSheet');
  const place = $('cityPlace');
  const booking = $('bookingPanel');
  const trip = $('passengerActiveRide');
  if (!map || !sheet || !place || !booking) return;

  let state = 'idle';

  function syncVisibility() {
    const hasTrip = Boolean(trip && !trip.hidden && trip.textContent.trim());
    booking.hidden = state !== 'booking';
    if (state === 'booking') place.hidden = true;
    sheet.dataset.state = state;
    sheet.hidden = state === 'idle' && !hasTrip;
    document.body.classList.toggle('sheet-open', !sheet.hidden);
    measure();
  }

  function setState(next) {
    if (state === next) return;
    state = next;
    syncVisibility();
  }

  // The map controls, wordmark and credits sit just above the sheet on phones.
  function measure() {
    const desktop = window.matchMedia('(min-width: 900px)').matches;
    const height = sheet.hidden || desktop ? 0 : Math.round(sheet.getBoundingClientRect().height);
    map.style.setProperty('--sheet-h', height + 'px');
    document.documentElement.style.setProperty('--gr-sheet-h', height + 'px');
  }

  function openBooking() {
    setState('booking');
  }

  function closePlace() {
    place.hidden = true;
    const query = $('cityQuery');
    if (query) query.value = '';
    window.dispatchEvent(new Event('goride:place-cleared'));
    setState('idle');
    query?.focus({ preventScroll: true });
  }

  // Capture phase: open the form before city-search.js / the map script move focus into it.
  document.addEventListener('click', event => {
    if (event.target.closest('#cityRide, #mapDirections')) openBooking();
  }, true);
  $('cityRide')?.addEventListener('click', () => {
    requestAnimationFrame(() => $('pickup')?.focus({ preventScroll: true }));
  });
  $('mapDirections')?.addEventListener('click', () => {
    requestAnimationFrame(() => {
      const pickup = $('pickup');
      const destination = $('destination');
      (pickup && pickup.value.trim() && destination && !destination.value.trim() ? destination : pickup)?.focus({ preventScroll: true });
    });
  });
  $('placeClose')?.addEventListener('click', closePlace);
  $('bookingBack')?.addEventListener('click', () => {
    const hasPlace = Boolean($('cityName')?.textContent.trim()) && $('destination')?.value.trim() === $('cityName').textContent.trim();
    if (hasPlace) {
      place.hidden = false;
      setState('place');
      $('cityRide')?.focus({ preventScroll: true });
    } else {
      setState('idle');
      $('cityQuery')?.focus({ preventScroll: true });
    }
  });
  sheet.addEventListener('keydown', event => {
    if (event.key !== 'Escape') return;
    if (state === 'booking') $('bookingBack')?.click();
    else if (state === 'place') closePlace();
  });

  // city-search.js shows and hides the place card directly; follow it.
  new MutationObserver(() => {
    if (!place.hidden && state !== 'place') setState('place');
    else if (place.hidden && state === 'place') setState('idle');
  }).observe(place, { attributes: true, attributeFilter: ['hidden'] });

  // app.js fills and toggles the active trip card.
  if (trip) new MutationObserver(syncVisibility).observe(trip, { attributes: true, attributeFilter: ['hidden'], childList: true });

  // A voice or assistant draft that fills the form brings the booking form forward.
  window.addEventListener('goride:route-preview', () => { if (state === 'idle') openBooking(); });
  $('destination')?.addEventListener('input', () => { if (state === 'idle' && $('destination').value.trim()) openBooking(); });

  // Keep the menu button's expanded state in step with the shared menu.
  const menu = $('settingsMenu');
  const mapMenu = $('mapMenu');
  if (menu && mapMenu) {
    new MutationObserver(() => mapMenu.setAttribute('aria-expanded', String(!menu.hidden))).observe(menu, { attributes: true, attributeFilter: ['hidden'] });
  }

  if ('ResizeObserver' in window) new ResizeObserver(measure).observe(sheet);
  window.addEventListener('resize', measure);
  window.addEventListener('scroll', () => {
    document.body.classList.toggle('map-scrolled', window.scrollY > map.offsetHeight * 0.5);
  }, { passive: true });

  syncVisibility();
})();
