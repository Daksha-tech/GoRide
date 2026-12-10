(() => {
  // Campus and airport reference points, not entrances.
  const places = [
    // https://search.gurubaa.com/listing/arniko-awasiya-secondary-school/
    // https://nepal.worldplaces.me/review/98183016-arniko-2-science-college-biratnagar.html
    {name:'Arniko College', area:'Arniko Marg · Campus location', aliases:['arniko tole','arniko foundation','araniko college'],lat:26.4451847,lng:87.2800537},
    // https://en.wikipedia.org/wiki/Biratnagar_Airport
    {name:'Biratnagar Airport', area:'Biratnagar · Airport location', aliases:['BIR','VNVT','airport'],lat:26.48139,lng:87.26389}
  ];
  const bounds = {south:26.405, north:26.505, west:87.225, east:87.33};
  const categoryTypes = {
    Hotels:['hotel','guest_house','hostel','motel','apartment','resort'],
    Restaurants:['restaurant','fast_food','food_court','bar','pub'],
    'Cafés':['cafe','restaurant'],
    ATMs:['atm','bank'],
    Hospitals:['hospital','clinic','doctors'],
    Pharmacies:['pharmacy','chemist'],
    'Bus stops':['bus_station','bus_stop','station'],
    Attractions:['attraction','viewpoint','museum','park','zoo','theme_park','artwork']
  };
  const get = id => document.getElementById(id);
  const query = get('cityQuery');
  const chips = [...document.querySelectorAll('#mapChips button')];
  const profile = get('cityProfile');
  if (profile) profile.onclick = () => get('profileBtn')?.click();
  const drive = get('cityDrive');
  if (drive) drive.onclick = () => {
    get('settingsTrigger')?.click();
    get('navDrive')?.click();
  };
  let selected;
  let searchRequest = 0;

  function inBiratnagar(place) {
    return Number.isFinite(place.lat) && Number.isFinite(place.lng) &&
      place.lat >= bounds.south && place.lat <= bounds.north &&
      place.lng >= bounds.west && place.lng <= bounds.east;
  }

  function clearResults() {
    get('cityResults').replaceChildren();
    get('cityStatus').textContent = '';
  }

  function setActiveChip(label = '') {
    for (const chip of chips) chip.classList.toggle('active', chip.dataset.cat === label);
  }

  function selectPlace(place) {
    selected = place;
    query.value = place.name;
    get('cityResults').replaceChildren();
    get('cityStatus').textContent = '';
    get('cityName').textContent = place.name;
    get('cityArea').textContent = place.area;
    get('cityPlace').hidden = false;
    window.dispatchEvent(new CustomEvent('goride:place-selected',{detail:place}));
    get('cityRide').focus({preventScroll:true});
  }

  function renderResults(items, emptyMessage) {
    const results = get('cityResults');
    results.replaceChildren();
    get('cityStatus').textContent = items.length ? '' : emptyMessage;
    for (const place of items) {
      const option = document.createElement('button');
      option.type = 'button';
      option.textContent = place.name;
      option.onclick = () => selectPlace(place);
      results.append(option);
    }
  }

  function search() {
    setActiveChip();
    const term = query.value.trim().toLowerCase();
    const matches = places.filter(place => [place.name,...place.aliases].some(name => name.toLowerCase().includes(term)));
    renderResults(matches, 'No matching landmark. Try a category above, Arniko College or Biratnagar Airport.');
  }

  async function searchCategory(category) {
    const request = ++searchRequest;
    get('cityPlace').hidden = true;
    query.value = category;
    setActiveChip(category);
    get('cityResults').replaceChildren();
    get('cityStatus').textContent = `Searching ${category.toLowerCase()} in Biratnagar…`;
    try {
      const response = await fetch(
        `https://nominatim.openstreetmap.org/search?format=jsonv2&limit=8&countrycodes=np&q=${encodeURIComponent(category + ' in Biratnagar')}`,
        {headers:{Accept:'application/json'}}
      );
      if (!response.ok) throw new Error('Place search unavailable');
      const rows = await response.json();
      if (request !== searchRequest) return;
      const types = categoryTypes[category];
      const roadName = /\b(Marg|Road|Street|Chowk|Chok|Path|Highway|Lane)\b/i;
      const items = rows.filter(row => {
        if (types && !types.includes(row.type)) return false;
        const label = row.name || row.display_name.split(',')[0];
        return category === 'Bus stops' || !roadName.test(label);
      }).map(row => ({
        name: row.name || row.display_name.split(',')[0],
        area: row.display_name.split(',').slice(0, 3).join(', '),
        aliases: [],
        lat: Number(row.lat),
        lng: Number(row.lon),
        category
      })).filter(inBiratnagar);
      renderResults(items, `No ${category.toLowerCase()} found inside Biratnagar.`);
    } catch {
      if (request !== searchRequest) return;
      renderResults([], 'Could not load places right now. Try Arniko College or Biratnagar Airport.');
    }
  }

  for (const chip of chips) {
    chip.onclick = () => searchCategory(chip.dataset.cat);
  }

  query.addEventListener('input', () => {
    searchRequest += 1;
    get('cityPlace').hidden = true;
    setActiveChip();
    search();
  });
  query.addEventListener('focus', search);
  query.closest('.city-search').addEventListener('focusout', event => {
    if (!event.currentTarget.contains(event.relatedTarget)) clearResults();
  });
  query.addEventListener('keydown', event => {
    if (event.key === 'ArrowDown' || event.key === 'Enter') {
      event.preventDefault();
      get('cityResults').firstElementChild?.focus();
    }
    if (event.key === 'Escape') clearResults();
  });
  get('cityRide').onclick = () => {
    const destination = get('destination');
    destination.value = selected.name;
    destination.dispatchEvent(new Event('input',{bubbles:true}));
    window.gorideDestinationCoordinates = {lat:selected.lat,lng:selected.lng};
    updateFare();
    window.dispatchEvent(new Event('goride:route-preview'));
    get('pickup').focus();
  };
})();
