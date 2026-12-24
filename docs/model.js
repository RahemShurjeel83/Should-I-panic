// The model in JavaScript. It must give the same answers as src/model.py
// (tests/test_match.py checks this). No page code in here, only numbers.
//
// A trip is { km, temp_c, start_soc, avg_kmh }.

const NAMES = { km: "distance", temp_c: "temperature", start_soc: "starting charge", avg_kmh: "speed" };

// Battery % used per 100 km.
function usedPer100(model, trip) {
  const cold = Math.max(0, model.comfort_c - trip.temp_c);
  const speed = (trip.avg_kmh / 100) ** 2;
  return model.base + model.cold * cold + model.start * trip.start_soc + model.speed * speed;
}

// Battery % used on the whole trip, with the likely range.
function predictUsed(model, trip) {
  const used = usedPer100(model, trip) * trip.km / 100;
  return { used, low: used + model.range_low * trip.km, high: used + model.range_high * trip.km };
}

// Real trips like this one: similar temperature, speed and distance.
function similarTrips(trips, trip) {
  return trips.filter((t) =>
    Math.abs(t.temp_c - trip.temp_c) <= 5 &&
    Math.abs(t.avg_kmh - trip.avg_kmh) <= 15 &&
    t.km >= trip.km / 1.5 && t.km <= trip.km * 1.5);
}

// Can the data answer this? "problem" is set when it cannot, "few" when only just.
function checkCoverage(model, trips, trip) {
  for (const key of Object.keys(NAMES)) {
    const [min, max] = model.limits[key].map(Math.round);
    if (trip[key] < min || trip[key] > max) return { problem: "limit", key, min, max, count: 0 };
  }
  const count = similarTrips(trips, trip).length;
  return { problem: count === 0 ? "combination" : null, few: count > 0 && count < 5, count };
}

// Everything the page shows, in whole battery points. Text and drawings both use
// these numbers, so they can never disagree.
function result(model, trip, reserve) {
  const whole = (left) => Math.round(Math.max(0, left)) + 0;
  const p = predictUsed(model, trip);
  const arrival = whole(trip.start_soc - p.used);
  const low = whole(trip.start_soc - p.high);
  const high = whole(trip.start_soc - p.low);
  return {
    arrival, low, high,
    used: trip.start_soc - arrival,
    chargeFirst: low < reserve,
    // Where a straight drain reaches zero, or null when the car arrives.
    emptyAtKm: p.used > trip.start_soc ? trip.start_soc / usedPer100(model, trip) * 100 : null,
  };
}

// Split the used battery into distance, cold and speed. The linear model is a sum,
// so its parts can be read off directly. Speed is compared with the slowest trips in the data.
function split(model, trip) {
  const slowest = Math.round(model.limits.avg_kmh[0]);
  const cold = model.cold * Math.max(0, model.comfort_c - trip.temp_c) * trip.km / 100;
  const speed = model.speed * ((trip.avg_kmh / 100) ** 2 - (slowest / 100) ** 2) * trip.km / 100;
  return { distance: predictUsed(model, trip).used - cold - speed, cold, speed };
}

// Round parts to whole points that still add up to the total.
function roundParts(parts, total) {
  const out = {};
  for (const [name, value] of Object.entries(parts)) out[name] = Math.floor(value);
  const byRemainder = Object.keys(parts).sort((a, b) => (parts[b] % 1) - (parts[a] % 1));
  let missing = total - Object.values(out).reduce((a, b) => a + b, 0);
  for (const name of byRemainder) if (missing > 0) { out[name] += 1; missing -= 1; }
  return out;
}

// When there is no answer: the real trip closest to the one asked for.
// Each difference is divided by the same tolerance that similarTrips uses.
function closestTrip(trips, trip) {
  const distance = (t) => ((t.temp_c - trip.temp_c) / 5) ** 2 + ((t.avg_kmh - trip.avg_kmh) / 15) ** 2 +
    (Math.log(t.km / trip.km) / Math.log(1.5)) ** 2;
  const best = trips.reduce((a, b) => (distance(a) <= distance(b) ? a : b));
  return { ...trip, km: Math.round(best.km), temp_c: Math.round(best.temp_c), avg_kmh: Math.round(best.avg_kmh) };
}
