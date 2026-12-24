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

// A slider may only go where there are real trips like this one. Returns every value
// of `key` that has an answer while the other settings stay as they are.
function valuesWithAnswer(model, trips, trip, key) {
  const [min, max] = model.limits[key].map(Math.round), values = [];
  for (let v = min; v <= max; v++) if (!checkCoverage(model, trips, { ...trip, [key]: v }).problem) values.push(v);
  return values;
}
// Where the slider ends up when the visitor asks for `wanted`: the closest value with an answer.
function moveSlider(values, now, wanted) {
  const closest = values.reduce((a, b) => (Math.abs(b - wanted) < Math.abs(a - wanted) ? b : a));
  if (closest !== now || Math.abs(wanted - now) !== 1) return closest;
  // One step with an arrow key into a gap in the data: jump to the other side, if there is one.
  const ahead = values.filter((v) => (v - now) * (wanted - now) > 0);
  return ahead.length ? ahead.reduce((a, b) => (Math.abs(b - now) < Math.abs(a - now) ? b : a)) : now;
}

// ---------- Charging for a fleet: the same sums as best_plan in src/decide.py ----------
// `counts` holds, for every safety margin (0%, 1%, ...), how many trips run short and
// how many battery points are charged for nothing.

const minutesPerPoint = (kwh, chargerKw) => kwh / 100 / chargerKw * 60;
const lost = (count, minutesShort, perPoint) => count.short.map((n, i) => n * minutesShort + count.extra[i] * perPoint);
const lowest = (list) => list.indexOf(Math.min(...list));

function bestPlan(cars, minutesShort, perPoint) {
  const all = Object.values(cars);
  const total = {};
  for (const key of ["short", "extra"]) total[key] = all[0].test[key].map((_, i) => all.reduce((sum, c) => sum + c.test[key][i], 0));
  const curve = lost(total, minutesShort, perPoint);
  // The fair test: choose the margin on six cars, then use it on the hidden seventh.
  const picked = all.map((c) => lowest(lost(c.choose, minutesShort, perPoint)));
  const perCar = all.map((c, i) => lost(c.test, minutesShort, perPoint)[picked[i]]);
  return {
    curve, margin: lowest(curve), perCar,
    minutes: perCar.reduce((a, b) => a + b),
    short: all.reduce((sum, c, i) => sum + c.test.short[picked[i]], 0),
  };
}
