/* Driver matching: rank available drivers for one ride request. */

const WEIGHTS = { distance: 0.45, rating: 0.2, availability: 0.2, vehicle: 0.1, freshness: 0.05 };
const MAX_CANDIDATE_KM = 12;

/**
 * @param ride   { vehicle, pickupLat, pickupLng, requestedFemaleDriver }
 * @param drivers [{ phone, name, lat, lng, online, approved, rating, activeRides,
 *                   vehicle, female, lastSeenMin }]
 */
function rankCandidates(ride, drivers, { maxDistanceKm = MAX_CANDIDATE_KM } = {}) {
  const requestedVehicle = String(ride?.vehicle || "").toLowerCase();
  const ranked = [];

  for (const driver of drivers || []) {
    const reasons = [];
    if (!driver.approved) { reasons.push("application not approved"); }
    if (!driver.online) { reasons.push("offline"); }
    if (Number(driver.activeRides || 0) > 0) { reasons.push("already on an active ride"); }
    if (!Number.isFinite(Number(driver.lat)) || !Number.isFinite(Number(driver.lng))) {
      reasons.push("no recent location");
    }
    if (ride?.requestedFemaleDriver && !driver.female) reasons.push("female driver requested");
    if (reasons.length) continue;

    const km = haversine(ride.pickupLat, ride.pickupLng, driver.lat, driver.lng);
    if (km == null || km > maxDistanceKm) continue;

    const distanceScore = 1 - km / maxDistanceKm;
    const ratingScore = Math.max(0, Math.min(1, (Number(driver.rating || 4) - 1) / 4));
    const availabilityScore = driver.online && !Number(driver.activeRides || 0) ? 1 : 0.3;
    const vehicleScore = !requestedVehicle || String(driver.vehicle || "").toLowerCase().includes(requestedVehicle.split(" ")[0]) ? 1 : 0.4;
    const freshnessScore = 1 - Math.min(1, Number(driver.lastSeenMin ?? 1) / 10);
    const score =
      WEIGHTS.distance * distanceScore +
      WEIGHTS.rating * ratingScore +
      WEIGHTS.availability * availabilityScore +
      WEIGHTS.vehicle * vehicleScore +
      WEIGHTS.freshness * freshnessScore;

    ranked.push({
      phone: driver.phone,
      name: driver.name,
      distanceKm: km,
      score: Math.round(score * 1000) / 1000,
      breakdown: {
        distance: round(distanceScore),
        rating: round(ratingScore),
        availability: round(availabilityScore),
        vehicle: round(vehicleScore),
        freshness: round(freshnessScore)
      }
    });
  }

  return ranked.sort((a, b) => b.score - a.score || a.distanceKm - b.distanceKm);
}

function round(value) {
  return Math.round(value * 100) / 100;
}

function haversine(lat1, lng1, lat2, lng2) {
  if ([lat1, lng1, lat2, lng2].some(value => !Number.isFinite(Number(value)))) return null;
  const toRad = deg => (Number(deg) * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return Math.round(2 * 6371 * Math.asin(Math.min(1, Math.sqrt(h))) * 100) / 100;
}

module.exports = { WEIGHTS, MAX_CANDIDATE_KM, rankCandidates, haversine };
