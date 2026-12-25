// Page code: reads the controls, asks model.js for the numbers, and shows them.

const EXAMPLES = {
  winter: { km: 30, temp_c: -3, start_soc: 70, avg_kmh: 50 },
  summer: { km: 200, temp_c: 26, start_soc: 90, avg_kmh: 105 },
  low: { km: 45, temp_c: 8, start_soc: 28, avg_kmh: 60 },
};
// The sliders go further than the data. The page says so when a trip is out there.
const CONTROLS = {
  km: { label: "Distance", min: 5, max: 400, unit: "km", ends: ["shortest real trip was", "longest real trip was"] },
  temp_c: { label: "Temperature", min: -20, max: 45, unit: "°C", ends: ["coldest real trip was at", "hottest real trip was at"] },
  start_soc: { label: "Battery at start", min: 5, max: 100, unit: "%", ends: ["lowest start in the data was", "highest start in the data was"] },
  avg_kmh: { label: "Average speed", min: 10, max: 150, unit: "km/h", ends: ["slowest real trip averaged", "fastest real trip averaged"] },
  reserve: { label: "Reserve to keep", min: 0, max: 40, unit: "%" },
  minutes: { label: "Time lost when a car runs short", min: 10, max: 240, unit: "min" },
  kw: { label: "Charger power", min: 11, max: 100, unit: "kW" },
};
const $ = (id) => document.getElementById(id);

let model, trips, game, results, fleet, heating, scene, carNames;
let trip = { km: 120, temp_c: -1, start_soc: 80, avg_kmh: 85 };
let reserve = 10;

// ---------- Small helpers ----------

// D-DIN has no minus sign, so negative numbers use an en dash. The invisible
// \u2060 keeps the dash and the number on the same line.
const number = (n) => String(n).replace("-", "–\u2060");
const withUnit = (key, n) => number(n) + (CONTROLS[key].unit === "%" ? "%" : "\u00a0" + CONTROLS[key].unit);
const points = (n) => (n === 1 ? "1 point" : `${n} points`);
const describe = (t) => `${withUnit("km", t.km)}, ${withUnit("temp_c", t.temp_c)}, ` +
  `starting at ${withUnit("start_soc", t.start_soc)}, ${withUnit("avg_kmh", t.avg_kmh)} on average`;

// Builds labelled sliders inside `box`. `read` returns the current values, `write` stores one.
function makeControls(box, keys, read, write) {
  const parts = {};
  for (const key of keys) {
    const { label, min, max } = CONTROLS[key];
    const id = `${box.id}-${key}`;
    const row = document.createElement("div");
    row.className = "control";
    row.innerHTML = `<label for="${id}">${label}</label><output for="${id}"></output>
      <input type="range" id="${id}" min="${min}" max="${max}" step="1">`;
    const input = row.querySelector("input"), output = row.querySelector("output");
    input.addEventListener("input", () => { write(key, Number(input.value)); show(); });
    if (model.limits[key]) {
      // The bright part of the track is what the real trips cover, measured at the middle of the 18px handle.
      const at = (v) => `calc(9px + (100% - 18px) * ${(v - min) / (max - min)})`;
      input.style.setProperty("--from", at(model.limits[key][0]));
      input.style.setProperty("--to", at(model.limits[key][1]));
    }
    parts[key] = { input, output };
    box.append(row);
  }
  function show() {
    for (const [key, { input, output }] of Object.entries(parts)) {
      const text = withUnit(key, read()[key]);
      input.value = read()[key];
      input.setAttribute("aria-valuetext", text);
      output.textContent = text;
    }
  }
  show();
  return show;
}

// ---------- The prediction ----------

function showTrip() {
  const r = result(model, trip, reserve), { outside, count } = trust(model, trips, trip);

  $("result").className = "result " + (r.chargeFirst ? "charge" : "go");
  $("arrival").textContent = r.arrival + "%";
  $("sign").textContent = r.advice;
  $("sign").classList.toggle("long", r.advice.length > 12);
  $("range").textContent = r.emptyAtKm ? `The battery would be empty after about ${Math.round(r.emptyAtKm)} km.`
    : outside.length ? `Roughly ${r.low}% to ${r.high}%, but not tested here`
    : `Likely between ${r.low}% and ${r.high}%`;
  $("trust").textContent = trustMessage(outside, count);
  $("answer").textContent = panic(r, outside.length > 0);

  const { min, max } = CONTROLS.km;
  scene.show({ km: trip.km, wide: (trip.km - min) / (max - min), temp: trip.temp_c,
    kmh: trip.avg_kmh, soc: trip.start_soc, arrival: r.arrival, charge: r.chargeFirst });
  drawSpeedometer($("speedometer"), trip.avg_kmh);
  showWhy(r);
}

// The answer to the question in the title.
function panic(r, untested) {
  if (untested) return `Probably${r.chargeFirst ? "" : " not"}. But this trip is untested.`;
  if (r.emptyAtKm) return "Yes. You would not get there.";
  if (r.low === 0) return "Yes. You might not get there.";
  if (trip.start_soc < reserve) return `A little. You already start below your ${reserve}% reserve.`;
  return r.chargeFirst ? `A little. Your ${reserve}% reserve is at risk.` : `No. You should arrive with ${r.arrival}%.`;
}

function trustMessage(outside, count) {
  if (outside.length) {
    const facts = outside.map((key) => {
      const [lowest, highest] = model.limits[key].map(Math.round), low = trip[key] < lowest;
      return `the ${CONTROLS[key].ends[low ? 0 : 1]} ${withUnit(key, low ? lowest : highest)}`;
    });
    return `Outside the data: ${facts.join(", ")}. The model continues its pattern from there, and nobody has checked it.`;
  }
  const total = trips.length;
  const similar = "(within 5 °C, 15 km/h and a similar distance)";
  if (trip.avg_kmh < results.slow.below_kmh) {
    return `Too optimistic: on the ${results.slow.trips} real trips below ${results.slow.below_kmh} km/h, the cars used about ` +
      `${Math.round(results.slow.extra_per_100km)} points per 100 km more than the model said.`;
  }
  if (count === 0) return `Less certain: none of the ${total} real trips is similar ${similar}. The model combines what it learned from other trips.`;
  if (count < 5) return `Less certain: only ${count} of the ${total} real trips ${count === 1 ? "is" : "are"} similar ${similar}.`;
  return `${count} of the ${total} real trips are similar ${similar}.`;
}

// Why this number: the used battery, split into distance, cold and speed.
function showWhy(r) {
  $("why-title").textContent = `Why ${r.arrival}%?`;
  $("why-text").textContent = r.emptyAtKm
    ? `This trip needs ${points(r.used)} of battery, but the car starts with only ${trip.start_soc}. So it would stop on the way.`
    : `The car starts with ${trip.start_soc}% and the trip uses ${points(r.used)}. That leaves ${r.arrival}%.`;
  const reason = r.low === 0 ? ", so the battery might not last"
    : `. That is ${r.chargeFirst ? "below" : "enough for"} your ${reserve}% reserve`;
  $("why-advice").textContent = (r.emptyAtKm ? "" : `The likely range goes down to ${r.low}%${reason}. The advice is “${r.advice}”. `) +
    (r.advice === "Charge on the way" ? "Even a full battery would be too little for this trip, so plan a charging stop." : "");
  const parts = roundParts(split(model, trip), r.used), slowest = Math.round(model.limits.avg_kmh[0]);
  const rows = [
    ["distance", "Distance", parts.distance, `for ${trip.km} km, before cold and speed are added`],
    ["cold", "Cold", parts.cold, trip.temp_c < model.comfort_c
      ? `for ${withUnit("temp_c", trip.temp_c)} instead of ${withUnit("temp_c", model.comfort_c)}`
      : "Heat and air conditioning are not in the model"],
    ["speed", "Speed", parts.speed, trip.avg_kmh > slowest
      ? `for ${trip.avg_kmh} km/h instead of ${slowest} km/h, the slowest trip in the data` : "as slow as the slowest trip in the data"],
  ];
  if (!r.emptyAtKm) rows.push(["left", "Left on arrival", r.arrival, ""]);
  const full = Math.max(100, r.used);  // a trip that needs more than a full battery makes the bar longer
  $("bar").innerHTML = rows.map(([name, , size]) => size ? `<span class="${name}" style="width:${size / full * 100}%"></span>` : "").join("");
  $("parts").innerHTML = rows.map(([name, label, size, why]) =>
    `<div><dt><i class="${name}"></i>${label}</dt><dd><b>${name === "left" ? size + "%" : points(size)}</b> ${why}</dd></div>`).join("");
}

// "What changed?" compares with the trip as it was before the visitor touched this slider.
let before = null, touched = null, touchedAt = 0;

function changeTrip(key, value) {
  const now = Date.now();
  // The same slider again within 1.5 seconds counts as one adjustment.
  if (key !== touched || now - touchedAt > 1500) before = { trip: { ...trip }, reserve };
  touched = key; touchedAt = now;
  if (key === "reserve") reserve = value; else trip[key] = value;
  showTrip();
  $("changed").textContent = whatChanged(key);
}

function whatChanged(key) {
  const old = before.trip;
  if (key === "reserve") {
    const was = result(model, old, before.reserve), is = result(model, trip, reserve);
    return is.advice === was.advice
      ? `With a ${reserve}% reserve the advice stays the same. The low end of the range is ${is.low}%.`
      : `With a ${reserve}% reserve the advice changes, because the low end of the range is ${is.low}%.`;
  }
  const step = trip[key] - old[key];
  if (step === 0) return "Back where you started.";
  const was = result(model, old, reserve), is = result(model, trip, reserve);
  const size = Math.abs(step);
  const what = {
    km: `${size} km ${step > 0 ? "further" : "less"}`,
    temp_c: `${size} °C ${step > 0 ? "warmer" : "colder"}`,
    start_soc: `Starting ${points(size)} ${step > 0 ? "higher" : "lower"}`,
    avg_kmh: `${size} km/h ${step > 0 ? "faster" : "slower"}`,
  }[key];
  if (key === "temp_c" && Math.min(trip.temp_c, old.temp_c) >= model.comfort_c) {
    return `${what} changes nothing: the model only counts cold below ${model.comfort_c} °C.`;
  }
  // An empty battery stops at 0%, so a difference in points would be misleading here.
  if (is.emptyAtKm) return `${what}: the battery would be empty before you arrive.`;
  if (was.emptyAtKm) return `${what}: now you arrive with ${is.arrival}%. Before, the battery would have run out on the way.`;
  const drop = was.arrival - is.arrival;
  if (key === "start_soc") return `${what}: you arrive with ${is.arrival}% instead of ${was.arrival}%.`;
  if (drop === 0) return `${what} changes the arrival by less than 1 point.`;
  return `${what} ${drop > 0 ? "costs" : "saves"} you ${points(Math.abs(drop))}: you arrive with ${is.arrival}% instead of ${was.arrival}%.`;
}

// ---------- The proof ----------

const proof = { method: "model", car: null };  // car: 1 to 7, or null for all

function showProof() {
  const { method, car } = proof;
  drawProof($("proof"), trips, method, car);
  $("tip").hidden = true;
  const id = Object.keys(carNames).find((name) => carNames[name] === car);
  const error = (key) => (car ? results.errors[key].per_car[id] : results.errors[key].car_average).toFixed(1);
  const ours = error("linear"), rule = error("same usage per km"), made = car ? results.trips_per_car[id] : trips.length;
  $("proof-text").textContent = (car
    ? `Car ${car} was hidden. The model learned from the other six and then predicted its ${made} trips. `
    : `All ${made} trips, each predicted by a model that never saw that car. `) +
    `The model was off by ${ours} battery points on average, the simple rule by ${rule}.`;
  for (const button of document.querySelectorAll("[data-method]")) button.setAttribute("aria-pressed", button.dataset.method === method);
  for (const button of document.querySelectorAll("[data-car]")) button.setAttribute("aria-pressed", Number(button.dataset.car) === (car || 0));
}
function showTip(event) {
  const svg = $("proof"), box = svg.getBoundingClientRect();
  const px = event.clientX - box.left, py = event.clientY - box.top;
  const dots = svg.dots.filter(({ t }) => !proof.car || t.car === proof.car);
  const near = dots.reduce((a, b) => Math.hypot(a.x - px, a.y - py) <= Math.hypot(b.x - px, b.y - py) ? a : b);
  const close = Math.hypot(near.x - px, near.y - py) < 24;
  $("tip").hidden = !close;
  svg.picked?.classList.remove("picked");
  if (!close) return;
  svg.picked = near.node;
  near.node.classList.add("picked");
  const t = near.t;
  $("tip").textContent = `Car ${t.car}, ${Math.round(t.km)} km at ${withUnit("temp_c", Math.round(t.temp_c))}: predicted ${Math.round(t[proof.method])} points, really used ${Math.round(t.used)}`;
  $("tip").style.left = Math.min(Math.max(near.x, 110), svg.clientWidth - 110) + "px";
  $("tip").style.top = near.y + "px";
}

// Writes numbers into the text: <span data-fill="name"> gets values.name.
function fillIn(values) {
  for (const [name, value] of Object.entries(values)) {
    for (const node of document.querySelectorAll(`[data-fill="${name}"]`)) node.textContent = value;
  }
}

function showTests() {
  const e = results.errors, one = (n) => n.toFixed(1), pct = (n) => Math.round(n * 100) + "%";
  const final = results.ranges.final, similar = results.similar_trips;
  const fill = {
    error: one(e.linear.car_average), better_low: Math.round(results.improvement.low * 100), better_high: Math.round(results.improvement.high * 100),
    better: Math.round((1 - e.linear.car_average / e["same usage per km"].car_average) * 100),
    n_long: results.n_long, error_long: one(results.errors_long.linear.car_average), in_range: one(final.all * 100),
    none_trips: similar.none.trips, none_cars: similar.none.cars, none_error: one(similar.none.error_per_100km),
    many_error: one(similar["5 or more"].error_per_100km), trips: trips.length,
    share: Math.round(Object.values(results.trips_per_car).sort((a, b) => b - a).slice(0, 2).reduce((a, b) => a + b) / results.trips * 100),
  };
  fillIn(fill);
  const versions = [["Linear model, real speed", "linear"], ["Linear, speed 10% too low", "linear, speed -10%"], ["Linear, speed 10% too high", "linear, speed +10%"],
    ["Linear, speed 20% too low", "linear, speed -20%"], ["Linear, speed 20% too high", "linear, speed +20%"], ["Linear, no speed", "linear, no speed"],
    ["Rule: same use per km", "same usage per km"], ["Rule: the car's last 5 trips", "recent usage"], ["Tree-based model", "forest"]];
  const widest = Math.max(...versions.map(([, key]) => e[key].car_average));
  $("versions").innerHTML = versions.map(([name, key]) => {
    const value = e[key].car_average;
    return `<span>${name}</span><i class="${key.startsWith("linear") ? "ours" : ""}" style="width:${value / widest * 100}%"></i><b>${value.toFixed(2)}</b>`;
  }).join("");
  $("cars").innerHTML = `<thead><tr><th scope="col">Hidden car</th><th scope="col">Trips</th><th scope="col">Error</th><th scope="col">Over 100 km</th><th scope="col">Inside range</th></tr></thead><tbody>` +
    Object.entries(carNames).map(([id, n]) => `<tr><th scope="row">Car ${n}</th><td>${results.trips_per_car[id]}</td><td>${e.linear.per_car[id].toFixed(1)}</td>` +
      `<td>${results.errors_long.linear.per_car[id]?.toFixed(1) ?? "no trips"}</td><td>${pct(final.per_car[id])}</td></tr>`).join("") + "</tbody>";
}

// ---------- How much of the cold is heating? ----------

function showHeating() {
  const pct = (n) => Math.round(n * 100), perCar = Object.values(heating.share_per_car);
  const bars = (rows, digits) => {
    const widest = Math.max(...rows.map(([, value]) => value));
    return rows.map(([name, value, ours]) =>
      `<span>${name}</span><i class="${ours ? "ours" : ""}" style="width:${value / widest * 100}%"></i><b>${value.toFixed(digits)}</b>`).join("");
  };
  $("heating-bands").innerHTML = bars(heating.bands.map((b) => [b.name, b.kw, true]), 1);
  $("heating-split").innerHTML = bars([["All battery use", heating.cold_all], ["Without the extra power", heating.cold_rest, true]], 2);
  fillIn({
    heat_share: pct(heating.share), heat_low: pct(heating.share_low), heat_high: pct(heating.share_high),
    heat_car_low: pct(Math.min(...perCar)), heat_car_high: pct(Math.max(...perCar)),
    heat_now: heating.now.short_cold.toFixed(1), heat_hours: heating.with_hours.short_cold.toFixed(1),
    heat_error_now: heating.now.error.toFixed(2), heat_error_hours: heating.with_hours.error.toFixed(2),
  });
}

// ---------- Charging for a fleet ----------

const costs = { minutes: 60, kw: 50 };  // the visitor's assumptions

function showFleet() {
  const perPoint = minutesPerPoint(fleet.kwh, costs.kw), n = trips.length;
  const [ours, rule] = ["model", "rule"].map((method) => bestPlan(fleet.counts[method], costs.minutes, perPoint));
  const each = (minutes) => (minutes / n).toFixed(1);
  drawCurves($("fleet-curve"), [
    { list: rule.curve.map((v) => v / n), best: rule.margin, name: "Simple rule", cls: "rule" },
    { list: ours.curve.map((v) => v / n), best: ours.margin, name: "Model", cls: "ours" }]);

  const saved = Math.round((1 - ours.minutes / rule.minutes) * 100);
  const wins = ours.perCar.filter((v, i) => v < rule.perCar[i]).length;
  $("fleet-text").textContent = `For a new car, charge what the model predicts, plus ${ours.margin}%: the best margin over all seven cars. ` +
    `In the test, each hidden car got a margin chosen on the other six, and ${ours.short} of ${n} trips still ran short. ` +
    (saved > 0 ? `The model loses ${saved}% less time than a simple rule tested the same way, and is better for ${wins} of 7 cars.`
      : `Here the model is no better than a simple rule tested the same way.`) +
    (ours.curve[0] - rule.minutes > rule.minutes - ours.minutes ? " So the margin matters more than the choice of model." : "");
  const bars = [["Model, no margin", ours.curve[0]], ["Always charge to 100%", fleet.full_extra * perPoint],
    ["Simple rule, best margin", rule.minutes], ["Model, best margin", ours.minutes]];
  const widest = Math.max(...bars.map(([, v]) => v));
  $("fleet-bars").innerHTML = bars.map(([name, v]) =>
    `<span>${name}</span><i class="${name === "Model, best margin" ? "ours" : ""}" style="width:${v / widest * 100}%"></i><b>${each(v)}</b>`).join("");
}

// ---------- Beat the model ----------

let round = 0, checked = false;
const score = { rounds: 0, you: 0, model: 0, wins: 0 };

function showGame() {
  const t = trips[game[round]];
  $("game-trip").textContent = `Car ${t.car} drove ${Math.round(t.km)} km at ${number(Math.round(t.temp_c))} °C, ` +
    `averaging ${Math.round(t.avg_kmh)} km/h. It started with ${Math.round(t.start_soc)}%.`;
  $("guess").value = Math.round(t.start_soc);
  $("guess").disabled = false;
  $("game-button").textContent = "Check my guess";
  $("game-result").textContent = "";
  checked = false;
  showGuess();
}
function showGuess() {
  $("guess-value").textContent = $("guess").value + "%";
  $("guess").setAttribute("aria-valuetext", $("guess").value + "%");
  drawScale($("game-scale"), [{ at: Number($("guess").value), text: "You", cls: "you" }]);
}
function playGame() {
  if (checked) { round = (round + 1) % game.length; showGame(); return; }
  const t = trips[game[round]];
  const truth = Math.round(t.start_soc - t.used), guess = Number($("guess").value);
  const machine = Math.round(Math.max(0, t.start_soc - t.model));
  const you = Math.abs(guess - truth), it = Math.abs(machine - truth);
  score.rounds += 1; score.you += you; score.model += it;
  if (you < it) score.wins += 1;
  checked = true;
  $("guess").disabled = true;
  $("game-button").textContent = "Next trip";
  $("game-result").textContent = `It arrived with ${truth}%. You said ${guess}% and the model said ${machine}%. ` +
    (you < it ? "You were closer." : you > it ? "The model was closer." : "That is a tie.");
  $("score").textContent = `After ${score.rounds} ${score.rounds === 1 ? "trip" : "trips"}: you were closer ${score.wins} ` +
    `${score.wins === 1 ? "time" : "times"}. Average miss: you ${(score.you / score.rounds).toFixed(1)} points, ` +
    `the model ${(score.model / score.rounds).toFixed(1)} points.`;
  drawScale($("game-scale"), [{ at: guess, text: "You", cls: "you" }, { at: machine, text: "Model", cls: "machine" },
    { at: truth, text: "Truth", cls: "truth" }]);
}
// ---------- Start ----------

async function start() {
  const [a, b, c, d] = await Promise.all(["model", "trips", "fleet", "heating"].map((name) =>
    fetch(`data/${name}.json`).then((r) => { if (!r.ok) throw new Error(name); return r.json(); })));
  ({ model, results, cars: carNames } = a);
  ({ trips, game } = b);
  fleet = c;
  heating = d;
  scene = makeScene($("scene"));
  document.body.classList.remove("loading");

  const showControls = makeControls($("controls"), ["km", "temp_c", "start_soc", "avg_kmh", "reserve"],
    () => ({ ...trip, reserve }), changeTrip);
  makeControls($("fleet-controls"), ["minutes", "kw"], () => costs, (key, value) => { costs[key] = value; showFleet(); });

  for (const button of document.querySelectorAll("[data-example]")) {
    button.addEventListener("click", () => {
      trip = { ...EXAMPLES[button.dataset.example] };
      touched = null;
      showControls(); showTrip();
      $("changed").textContent = `Example, not a real trip: ${describe(trip)}.`;
    });
  }
  const showPause = () => { $("pause").textContent = scene.paused ? "Play" : "Pause"; };
  $("pause").addEventListener("click", () => { scene.pause(!scene.paused); showPause(); });
  showPause();
  const root = document.documentElement;
  const showTheme = () => { $("theme").textContent = root.dataset.theme === "dark" ? "Light mode" : "Dark mode"; };
  $("theme").addEventListener("click", () => {
    root.dataset.theme = root.dataset.theme === "dark" ? "light" : "dark";
    try { localStorage.setItem("theme", root.dataset.theme); } catch {}
    showTheme(); scene.redraw();
  });
  showTheme();
  for (const button of document.querySelectorAll("[data-method]")) {
    button.addEventListener("click", () => { proof.method = button.dataset.method; showProof(); });
  }
  for (const button of document.querySelectorAll("[data-car]")) {
    button.addEventListener("click", () => { proof.car = Number(button.dataset.car) || null; showProof(); });
  }
  $("guess").addEventListener("input", showGuess);
  $("game-button").addEventListener("click", playGame);
  $("proof").addEventListener("pointermove", showTip);
  $("proof").addEventListener("pointerdown", showTip);
  $("proof").addEventListener("pointerleave", () => { $("tip").hidden = true; $("proof").picked?.classList.remove("picked"); });

  showTrip(); showProof(); showTests(); showHeating(); showFleet(); showGame();
  $("changed").textContent = "Move a slider to see what it changes.";
  let lastWidth = innerWidth;
  addEventListener("resize", () => {
    if (innerWidth === lastWidth) return;
    lastWidth = innerWidth;
    showProof(); showFleet();
    if (!checked) showGuess();
  });
}
start().catch((error) => {
  console.error(error);
  document.body.classList.remove("loading");
  $("changed").textContent = "The trip data could not be loaded. Please reload the page.";
});
