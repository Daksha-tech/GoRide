/* GoRide Intelligent Priority Matching (GIPM). Haversine filters distance;
 * ETA, confidence-adjusted rating, reliability and opted-in preference rank drivers.
 * H3 is a future scaling option and is not claimed as installed here.
 */
const WEIGHTS = Object.freeze({ eta: 0.35, rating: 0.30, reliability: 0.20, preference: 0.15 });
const MAX_CANDIDATE_KM = 12;
const RATING_PRIOR = 4.2;
const RATING_PRIOR_COUNT = 5;
const MAX_ETA_MINUTES = 30;

function clamp(value, min = 0, max = 1) {
  return Math.max(min, Math.min(max, Number.isFinite(Number(value)) ? Number(value) : min));
}
function round(value, places = 3) { const scale = 10 ** places; return Math.round(value * scale) / scale; }

function haversine(lat1, lng1, lat2, lng2) {
  const v = [lat1, lng1, lat2, lng2].map(Number);
  if (v.some(x => !Number.isFinite(x)) || Math.abs(v[0]) > 90 || Math.abs(v[2]) > 90 || Math.abs(v[1]) > 180 || Math.abs(v[3]) > 180) return null;
  const rad = d => d * Math.PI / 180;
  const dLat = rad(v[2] - v[0]), dLng = rad(v[3] - v[1]);
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(rad(v[0])) * Math.cos(rad(v[2])) * Math.sin(dLng / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.min(1, Math.sqrt(a)));
}

function bayesianRatingScore(average, count, prior = RATING_PRIOR, priorCount = RATING_PRIOR_COUNT) {
  const n = Math.max(0, Number(count) || 0);
  const r = clamp(Number(average) || prior, 1, 5);
  const adjusted = (priorCount * prior + n * r) / (priorCount + n);
  return { adjustedRating: round(adjusted, 2), score: clamp((adjusted - 1) / 4) };
}

function estimateEtaMinutes(distanceKm, vehicle) {
  const type = String(vehicle || "").toLowerCase();
  const speedKmh = type.includes("car") ? 24 : type.includes("bike") ? 22 : 18;
  return Math.max(2, Math.round(distanceKm / speedKmh * 60 + 2));
}

function rankCandidates(ride, drivers, { maxDistanceKm = MAX_CANDIDATE_KM } = {}) {
  const pickupLat = Number(ride?.pickupLat), pickupLng = Number(ride?.pickupLng);
  if (!Number.isFinite(pickupLat) || !Number.isFinite(pickupLng)) return [];
  const requestedVehicle = String(ride?.vehicle || "").toLowerCase();
  const ranked = [];
  for (const driver of drivers || []) {
    if (!driver.approved || !driver.online || Number(driver.activeRides || 0) > 0) continue;
    if (!Number.isFinite(Number(driver.lat)) || !Number.isFinite(Number(driver.lng))) continue;
    const lastSeenMin = Math.max(0, Number(driver.lastSeenMin) || 0);
    if (lastSeenMin > 2) continue;
    const km = haversine(pickupLat, pickupLng, driver.lat, driver.lng);
    if (km == null || km > maxDistanceKm) continue;
    const vehicle = String(driver.vehicle || "").toLowerCase();
    if (requestedVehicle && vehicle && !vehicle.includes(requestedVehicle.split(" ")[0])) continue;
    const etaMinutes = estimateEtaMinutes(km, ride.vehicle);
    const etaScore = Math.exp(-etaMinutes / MAX_ETA_MINUTES);
    const rating = bayesianRatingScore(driver.rating, driver.ratingCount);
    const completed = Math.max(0, Number(driver.completedTrips) || 0);
    const assigned = Math.max(completed, Number(driver.assignedTrips) || completed);
    const reliabilityScore = assigned > 0 ? clamp(completed / assigned) : 0.75;
    if (ride.requestedFemaleDriver && driver.female !== true) continue;
    const preferenceMatch = ride.requestedFemaleDriver ? 1 : 1;
    const score = WEIGHTS.eta * etaScore + WEIGHTS.rating * rating.score + WEIGHTS.reliability * reliabilityScore + WEIGHTS.preference * preferenceMatch;
    ranked.push({ phone: driver.phone, name: driver.name, distanceKm: round(km, 2), etaMinutes, score: round(score), adjustedRating: rating.adjustedRating, breakdown: { eta: round(etaScore), rating: round(rating.score), reliability: round(reliabilityScore), preference: round(preferenceMatch) } });
  }
  return ranked.sort((a, b) => b.score - a.score || a.etaMinutes - b.etaMinutes || a.distanceKm - b.distanceKm);
}

module.exports = { WEIGHTS, MAX_CANDIDATE_KM, RATING_PRIOR, RATING_PRIOR_COUNT, haversine, bayesianRatingScore, estimateEtaMinutes, rankCandidates };
