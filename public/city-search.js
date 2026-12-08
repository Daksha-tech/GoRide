(() => {
  // Campus and airport reference points, not entrances.
  const places = [
    // https://search.gurubaa.com/listing/arniko-awasiya-secondary-school/
    // https://nepal.worldplaces.me/review/98183016-arniko-2-science-college-biratnagar.html
    {name:'Arniko College', area:'Arniko Marg · Campus location', aliases:['arniko tole','arniko foundation','araniko college'],lat:26.4451847,lng:87.2800537},
    // https://en.wikipedia.org/wiki/Biratnagar_Airport
    {name:'Biratnagar Airport', area:'Biratnagar · Airport location', aliases:['BIR','VNVT','airport'],lat:26.48139,lng:87.26389}
  ];
  const get = id => document.getElementById(id);
  const query = get('cityQuery');
  get('cityProfile').onclick = () => get('profileBtn').click();
  get('cityDrive').onclick = () => {
    get('settingsTrigger').click();
    get('navDrive').click();
  };
  let selected;
  function search() {
    const term = query.value.trim().toLowerCase();
    const matches = places.filter(place => [place.name,...place.aliases].some(name => name.toLowerCase().includes(term)));
    get('cityResults').replaceChildren();
    get('cityStatus').textContent = matches.length ? '' : 'No matching landmark. Try Arniko College or Biratnagar Airport.';
    for (const place of matches) {
      const option = document.createElement('button');
      option.type = 'button';
      option.textContent = place.name;
      option.onclick = () => {
        selected = place;
        query.value = place.name;
        get('cityResults').replaceChildren();
        get('cityName').textContent = place.name;
        get('cityArea').textContent = place.area;
        get('cityPlace').hidden = false;
        window.dispatchEvent(new CustomEvent('goride:place-selected',{detail:place}));
        get('cityRide').focus({preventScroll:true});
      };
      get('cityResults').append(option);
    }
  }
  query.addEventListener('input', () => { get('cityPlace').hidden = true; search(); });
  query.addEventListener('focus', search);
  query.closest('.city-search').addEventListener('focusout', event => {
    if (!event.currentTarget.contains(event.relatedTarget)) {
      get('cityResults').replaceChildren();
      get('cityStatus').textContent = '';
    }
  });
  query.addEventListener('keydown', event => {
    if (event.key === 'ArrowDown' || event.key === 'Enter') {
      event.preventDefault();
      get('cityResults').firstElementChild?.focus();
    }
    if (event.key === 'Escape') get('cityResults').replaceChildren();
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
