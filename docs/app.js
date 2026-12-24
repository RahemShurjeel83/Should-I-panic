// Page code: reads the controls, asks model.js for the numbers, and shows them.

const EXAMPLES = {
  winter: { km: 30, temp_c: -3, start_soc: 70, avg_kmh: 50 },
  summer: { km: 200, temp_c: 26, start_soc: 90, avg_kmh: 105 },
  low: { km: 45, temp_c: 8, start_soc: 28, avg_kmh: 60 },
};
// The sliders only go as far as the data: start() fills in min and max from the model's limits.
const CONTROLS = {
  km: { label: "Distance", unit: "km" },
  temp_c: { label: "Temperature", unit: "°C" },
  start_soc: { label: "Battery at start", unit: "%" },
  avg_kmh: { label: "Average speed", unit: "km/h" },
  reserve: { label: "Reserve to keep", min: 0, max: 40, unit: "%" },
  minutes: { label: "Time lost when a car runs short", min: 10, max: 240, unit: "min" },
  kw: { label: "Charger power", min: 11, max: 100, unit: "kW" },
};
const ROAD = "var(--asphalt)", ROAD_A = "var(--trip-a)", ROAD_B = "var(--trip-b)";
const $ = (id) => document.getElementById(id);
const calm = matchMedia("(prefers-reduced-motion: reduce)");

let model, trips, game, results, fleet, scene;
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
// `stops` is true for sliders that describe a trip: they stop where the real trips stop.
function makeControls(box, keys, read, write, stops = true) {
  const parts = {};
  for (const key of keys) {
    const { label, min, max } = CONTROLS[key];
    const id = `${box.id}-${key}`;
    const row = document.createElement("div");
    row.className = "control";
    row.innerHTML = `<label for="${id}">${label}</label><output for="${id}"></output>
      <input type="range" id="${id}" min="${min}" max="${max}" step="1">`;
    const input = row.querySelector("input"), output = row.querySelector("output");
    parts[key] = { input, output, limited: stops && key in NAMES };
    input.addEventListener("input", () => {
      const wanted = Number(input.value);
      const value = parts[key].limited ? moveSlider(parts[key].values, read()[key], wanted) : wanted;
      write(key, value, value !== wanted);
      show();
    });
    box.append(row);
  }
  function show() {
    const now = read();
    for (const [key, part] of Object.entries(parts)) {
      const text = withUnit(key, now[key]);
      part.input.value = now[key];
      part.input.setAttribute("aria-valuetext", text);
      part.output.textContent = text;
      if (!part.limited) continue;
      part.values = valuesWithAnswer(model, trips, now, key);
      // Colour the part with answers, measured at the middle of the 18px handle.
      const { min, max } = CONTROLS[key];
      const at = (v) => v === min ? "0%" : v === max ? "100%" : `calc(9px + (100% - 18px) * ${(v - min) / (max - min)})`;
      part.input.style.setProperty("--from", at(part.values[0]));
      part.input.style.setProperty("--to", at(part.values.at(-1)));
    }
  }
  show();
  return show;
}

// What drawRoads needs for one trip.
function roadFor(t, color, label) {
  const r = result(model, t, reserve);
  const highUse = predictUsed(model, t).high;
  // Arrival on the same trip without the cold, shown when the cold costs 5 points or more.
  const mild = result(model, { ...t, temp_c: Math.max(t.temp_c, model.comfort_c) }, reserve);
  return { mild: !label && !mild.emptyAtKm && mild.arrival - r.arrival >= 5 ? mild.arrival : null,
    km: t.km, start: t.start_soc, end: r.arrival, low: r.low, high: r.high, color, label,
    emptyAtKm: r.emptyAtKm,
    lowEmptyAtKm: highUse > t.start_soc ? t.start_soc / highUse * t.km : null };
}

// Moves a drawing smoothly from its last shape to the next one.
function animate(svg, roads, floor) {
  const from = svg.lastRoads;
  svg.lastRoads = roads;
  cancelAnimationFrame(svg.frame);
  if (!from || calm.matches || from.length !== roads.length) return drawRoads(svg, roads, floor);
  const began = performance.now();
  const step = (now) => {
    const t = Math.min(1, (now - began) / 220);
    // The last frame always draws the exact numbers.
    drawRoads(svg, t === 1 ? roads : roads.map((road, i) => between(from[i], road, 1 - (1 - t) ** 3)), floor);
    if (t < 1) svg.frame = requestAnimationFrame(step);
  };
  svg.frame = requestAnimationFrame(step);
}
function between(a, b, t) {
  const road = { ...b };
  for (const key of ["km", "start", "end", "low", "high"]) road[key] = a[key] + (b[key] - a[key]) * t;
  if (a.mild && b.mild) road.mild = a.mild + (b.mild - a.mild) * t;
  // The labels show the final numbers from the first frame.
  road.shown = b;
  return road;
}

// ---------- Main screen ----------

function showTrip() {
  const coverage = checkCoverage(model, trips, trip);
  const r = result(model, trip, reserve);

  $("result").className = "result " + (r.chargeFirst ? "charge" : "go");
  $("arrival").textContent = r.arrival + "%";
  $("sign").textContent = r.chargeFirst ? "Charge first" : "Go";
  $("range").textContent = r.emptyAtKm
    ? `The battery would be empty after about ${Math.round(r.emptyAtKm)} km.`
    : `Likely between ${r.low}% and ${r.high}%`;
  $("notice").hidden = !coverage.few;
  $("notice").textContent = coverage.few
    ? `Be careful: only ${coverage.count === 1 ? "1 real trip is" : coverage.count + " real trips are"} similar to this one.` : "";

  const [shortest, longest] = [CONTROLS.km.min, CONTROLS.km.max];
  scene.show({ km: trip.km, wide: (trip.km - shortest) / (longest - shortest), temp: trip.temp_c,
    kmh: trip.avg_kmh, soc: trip.start_soc, arrival: r.arrival, charge: r.chargeFirst });
  drawSpeedometer($("speedometer"), trip.avg_kmh);

  animate($("road"), [roadFor(trip, ROAD)], reserve);
  $("way-text").textContent = r.emptyAtKm
    ? `The battery falls from ${trip.start_soc}% to empty after about ${Math.round(r.emptyAtKm)} km, before the end of the ${trip.km} km trip.`
    : `The battery falls from ${trip.start_soc}% at the start to ${r.arrival}% after ${trip.km} km, likely between ${r.low}% and ${r.high}%.`;
  showSplit();
  showPlot();
}

// "What changed?" compares with the trip as it was before the visitor touched this slider.
let before = null, touched = null, touchedAt = 0;

function changeTrip(key, value, stopped) {
  const now = Date.now();
  // The same slider again within 1.5 seconds counts as one adjustment.
  if (key !== touched || now - touchedAt > 1500) before = { trip: { ...trip }, reserve };
  touched = key; touchedAt = now;
  if (key === "reserve") reserve = value; else trip[key] = value;
  showTrip();
  $("changed").textContent = stopped
    ? `Stopped at ${withUnit(key, value)}: no real trips like yours beyond that. Move another slider to go on.`
    : whatChanged(key);
}

function whatChanged(key) {
  const old = before.trip;
  if (key === "reserve") {
    const was = result(model, old, before.reserve), is = result(model, trip, reserve);
    return is.chargeFirst === was.chargeFirst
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

// ---------- Compare ----------

let tripA = { km: 150, temp_c: 0, start_soc: 90, avg_kmh: 95 };
let tripB = { ...tripA, temp_c: 22 };

function showCompare() {
  $("pinned").textContent = describe(tripA);
  const a = result(model, tripA, reserve), b = result(model, tripB, reserve);
  animate($("compare-road"), [roadFor(tripA, ROAD_A, "A"), roadFor(tripB, ROAD_B, "B")], null);
  const gap = b.arrival - a.arrival;
  const says = (name, r) => r.emptyAtKm
    ? `Trip ${name} would run empty after about ${Math.round(r.emptyAtKm)} km.` : `Trip ${name} arrives with ${r.arrival}%.`;
  $("compare-text").textContent = `${says("A", a)} ${says("B", b)} ` + (a.emptyAtKm || b.emptyAtKm ? "" : gap === 0 ? "No difference." : `Trip B has ${points(Math.abs(gap))} ${gap > 0 ? "more" : "less"} left.`);
}

// ---------- Where the battery goes ----------

function showSplit() {
  const r = result(model, trip, reserve);
  $("bar").hidden = $("parts").hidden = Boolean(r.emptyAtKm);
  if (r.emptyAtKm) {
    $("split-text").textContent = `This trip needs more than the ${trip.start_soc}% in the battery, so it cannot be split up to the arrival.`;
    return;
  }
  const parts = roundParts(split(model, trip), r.used);
  const slowest = Math.round(model.limits.avg_kmh[0]);
  $("split-text").textContent =
    `The trip uses ${points(r.used)} of battery: from ${trip.start_soc}% down to ${r.arrival}%. The striped part was already empty at the start.`;
  const rows = [
    ["distance", "Distance", parts.distance, `for ${trip.km} km, before cold and speed are added`],
    ["cold", "Cold", parts.cold, trip.temp_c < model.comfort_c
      ? `for ${number(trip.temp_c)}\u00a0°C instead of ${model.comfort_c}\u00a0°C` : `because ${number(trip.temp_c)}\u00a0°C is not cold`],
    ["speed", "Speed", parts.speed, `for ${trip.avg_kmh} km/h instead of ${slowest} km/h, the slowest average in the data`],
    ["left", "Left on arrival", r.arrival, ""],
  ];
  $("bar").innerHTML = rows.map(([name, , size]) => size ? `<span class="${name}" style="width:${size}%"></span>` : "").join("");
  $("parts").innerHTML = rows.map(([name, label, size, why]) =>
    `<div><dt><i class="${name}"></i>${label}</dt><dd><b>${name === "left" ? size + "%" : points(size)}</b> ${why}</dd></div>`).join("");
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
  $("fleet-text").textContent = `Best plan: charge what the model predicts, plus ${ours.margin}%. ` +
    `On hidden cars, ${ours.short} of ${n} trips would still run short. ` +
    (saved > 0 ? `The model loses ${saved}% less time than a simple rule with its own best margin, and is better for ${wins} of 7 cars.`
      : `Here the model is no better than a simple rule with its own best margin.`) +
    (ours.curve[0] - rule.minutes > rule.minutes - ours.minutes ? " So the margin matters more than the choice of model." : "");
  const bars = [["Model, no margin", ours.curve[0]], ["Always charge to 100%", fleet.full_extra * perPoint],
    ["Simple rule, best margin", rule.minutes], ["Model, best margin", ours.minutes]];
  const widest = Math.max(...bars.map(([, v]) => v));
  $("fleet-bars").innerHTML = bars.map(([name, v]) =>
    `<span>${name}</span><i class="${name === "Model, best margin" ? "ours" : ""}" style="width:${v / widest * 100}%"></i><b>${each(v)}</b>`).join("");
}

// Minutes lost per trip (up) for every safety margin (across), with a dot at the lowest point.
function drawCurves(svg, curves) {
  const w = svg.clientWidth, h = svg.clientHeight, left = 34, right = 12, top = 30, bottom = 44;
  const highest = Math.max(...curves.flatMap((c) => c.list));
  const x = (margin) => left + margin / 100 * (w - left - right), y = (v) => h - bottom - v / highest * (h - top - bottom);
  svg.replaceChildren();
  svg.setAttribute("viewBox", `0 0 ${w} ${h}`);
  add(svg, "text", { x: 0, y: 14, class: "scale strong" }, "Minutes lost per trip");
  const step = [1, 2, 5, 10, 20, 50].find((s) => highest / s <= 6) || 100;
  for (let v = 0; v <= highest; v += step) {
    add(svg, "line", { x1: left, x2: w - right, y1: y(v), y2: y(v), class: v ? "grid" : "ground" });
    add(svg, "text", { x: left - 8, y: y(v) + 4, class: "scale", "text-anchor": "end" }, v);
  }
  for (const m of [0, 25, 50, 75, 100]) add(svg, "text", { x: x(m), y: h - 24, class: "scale", "text-anchor": m === 100 ? "end" : "middle" }, `+${m}%`);
  add(svg, "text", { x: w / 2, y: h - 4, class: "scale", "text-anchor": "middle" }, "Safety margin on top of the prediction");
  curves.forEach(({ list, best, name, cls }, i) => {
    add(svg, "polyline", { points: list.map((v, m) => `${x(m)},${y(v)}`).join(" "), class: "curve " + cls });
    add(svg, "circle", { cx: x(best), cy: y(list[best]), r: 7, class: "best " + cls });
    const row = top + 34 - i * 24;
    add(svg, "circle", { cx: w - 226, cy: row - 5, r: 6, class: "best " + cls });
    add(svg, "text", { x: w - 212, y: row, class: "scale strong halo" }, `${name}: lowest at +${best}%`);
  });
}

// ---------- Beat the model ----------

let round = 0, checked = false;
const score = { rounds: 0, you: 0, model: 0, wins: 0 };

function showGame() {
  const t = game[round];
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
  drawScale([{ at: Number($("guess").value), text: "You", cls: "you" }]);
}
function playGame() {
  if (checked) { round = (round + 1) % game.length; showGame(); return; }
  const t = game[round];
  const truth = Math.round(t.start_soc - t.used), guess = Number($("guess").value);
  const machine = Math.round(Math.max(0, t.start_soc - t.model_used));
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
  drawScale([{ at: guess, text: "You", cls: "you" }, { at: machine, text: "Model", cls: "machine" },
    { at: truth, text: "Truth", cls: "truth" }]);
}
// A battery from 0 to 100%. It is filled up to your guess, or up to the truth once you know it.
// Each marker has its own row, so the labels never collide.
function drawScale(marks) {
  const svg = $("game-scale"), w = svg.clientWidth, x = (v) => 4 + v / 100 * (w - 22);
  const row = (i) => 16 + i * 26, top = 90, tall = 64;
  svg.replaceChildren();
  svg.setAttribute("viewBox", `0 0 ${w} 184`);
  add(svg, "rect", { x: x(100) + 4, y: top + 18, width: 9, height: tall - 36, class: "cap" });
  add(svg, "rect", { x: x(0), y: top, width: x(100) - x(0), height: tall, class: "case" });
  const fill = (marks.find((m) => m.cls === "truth") || marks[0]).at;
  for (let v = 0; v < 100; v += 5) {
    add(svg, "rect", { x: x(v) + 3, y: top + 6, width: x(5) - x(0) - 5, height: tall - 12, class: v + 2.5 <= fill ? "cell full" : "cell" });
  }
  for (const v of [0, 25, 50, 75, 100]) {
    add(svg, "text", { x: x(v), y: 176, class: "scale", "text-anchor": v ? (v === 100 ? "end" : "middle") : "start" }, v + "%");
  }
  marks.forEach((m, i) => add(svg, "line", { x1: x(m.at), x2: x(m.at), y1: row(i), y2: top + tall, class: "mark " + m.cls }));
  marks.forEach((m, i) => {
    const right = m.at < 60;
    add(svg, "circle", { cx: x(m.at), cy: row(i), r: 6, class: "mark " + m.cls });
    add(svg, "text", { x: x(m.at) + (right ? 12 : -12), y: row(i) + 5, class: "arrival halo", "text-anchor": right ? "start" : "end" }, `${m.text} ${m.at}%`);
  });
}

// ---------- The real trips ----------

const per100 = (t) => t.used / t.km * 100;
const median = (list) => { const s = [...list].sort((a, b) => a - b), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };

function showPlot() {
  const svg = $("plot"), w = svg.clientWidth, h = svg.clientHeight;
  const x = (t) => 40 + (t + 10) / 50 * (w - 52), y = (v) => h - 44 - v / 70 * (h - 74);
  const like = new Set(similarTrips(trips, trip));
  svg.replaceChildren();
  svg.setAttribute("viewBox", `0 0 ${w} ${h}`);
  for (let v = 0; v <= 70; v += 10) {
    add(svg, "line", { x1: 40, x2: w - 12, y1: y(v), y2: y(v), class: v ? "grid" : "ground" });
    add(svg, "text", { x: 32, y: y(v) + 4, class: "scale", "text-anchor": "end" }, v);
  }
  for (let t = -10; t <= 40; t += 10) add(svg, "text", { x: x(t), y: h - 24, class: "scale", "text-anchor": "middle" }, number(t));
  add(svg, "text", { x: w / 2, y: h - 4, class: "scale", "text-anchor": "middle" }, "Outside temperature in °C");
  add(svg, "text", { x: 0, y: 14, class: "scale strong" }, "Battery % used per 100 km");
  // Similar trips are drawn last so they sit on top.
  svg.dots = [...trips].sort((a, b) => like.has(a) - like.has(b)).map((t) => {
    const dot = { t, x: x(t.temp_c), y: y(per100(t)) };
    dot.node = add(svg, "circle", { cx: dot.x, cy: dot.y, r: like.has(t) ? 5 : 3.5, class: like.has(t) ? "dot like" : "dot" });
    return dot;
  });
  const cx = x(trip.temp_c), cy = y(usedPer100(model, trip));
  add(svg, "path", { d: `M${cx - 13},${cy}H${cx + 13}M${cx},${cy - 13}V${cy + 13}`, class: "you-here-back" });
  add(svg, "path", { d: `M${cx - 12},${cy}H${cx + 12}M${cx},${cy - 12}V${cy + 12}`, class: "you-here" });
  const rates = [...like].map(per100);
  $("data-text").innerHTML = `Each dot is one of the ${trips.length} real trips. ` +
    `The <b class="blue">${like.size} blue ${like.size === 1 ? "dot is" : "dots are"}</b> similar to your trip above; half of them used more than ${Math.round(median(rates))}% per 100 km. ` +
    `The cross is the model's answer for your trip: ${Math.round(usedPer100(model, trip))}% per 100 km.`;
}
function showTip(event) {
  const svg = $("plot"), box = svg.getBoundingClientRect();
  const px = event.clientX - box.left, py = event.clientY - box.top;
  const near = svg.dots.reduce((a, b) => Math.hypot(a.x - px, a.y - py) <= Math.hypot(b.x - px, b.y - py) ? a : b);
  const close = Math.hypot(near.x - px, near.y - py) < 24;
  $("tip").hidden = !close;
  svg.picked?.classList.remove("picked");
  if (!close) return;
  svg.picked = near.node;
  near.node.classList.add("picked");
  $("tip").textContent = `Car ${near.t.car}: ${Math.round(near.t.km)} km at ${number(Math.round(near.t.temp_c))} °C, ${Math.round(near.t.avg_kmh)} km/h, used ${Math.round(per100(near.t))}% per 100 km`;
  $("tip").style.left = Math.min(Math.max(near.x, 110), svg.clientWidth - 110) + "px";
  $("tip").style.top = near.y + "px";
}
function showBands() {
  const edges = [-10, 0, 5, 10, 15, 20, 40];
  const rows = edges.slice(0, -1).map((from, i) => {
    const group = trips.filter((t) => t.temp_c >= from && t.temp_c < edges[i + 1]);
    const name = i === 0 ? "Below 0 °C" : from === 20 ? "20 °C or more" : `${from} to ${edges[i + 1]} °C`;
    return `<tr><th scope="row">${name}</th><td>${group.length}</td><td>${Math.round(median(group.map(per100)))}%</td></tr>`;
  });
  $("bands").innerHTML = `<thead><tr><th scope="col">Outside temperature</th><th scope="col">Trips</th><th scope="col">Typical use per 100 km (median)</th></tr></thead><tbody>${rows.join("")}</tbody>`;
}

// ---------- How it was tested ----------

function showTests() {
  const e = results.errors, one = (n) => n.toFixed(1), pct = (n) => Math.round(n * 100) + "%";
  const final = results.ranges.final;
  const best = Math.min(e["same usage per km"].car_average, e["recent usage"].car_average);
  $("test-main").innerHTML = `On a hidden car the prediction was off by <b>${one(e.linear.car_average)} battery points</b> on average. ` +
    `The better of two simple rules of thumb was off by ${one(best)}. A tree-based model did no better (${one(e.forest.car_average)}), so the simple linear model is used.`;
  $("test-range").innerHTML = `The likely range should hold 80% of trips. It held <b>${one(final.all * 100)}%</b>, just under our goal of at least 75%. ` +
    `In ${one(final.used_more_than_range * 100)}% of trips the car used more battery than the range allowed.`;
  $("test-weak").innerHTML = `Most trips are short. On the ${results.n_long} trips over 100 km the error was <b>${one(results.errors_long.linear.car_average)} points</b>. ` +
    `On the ${results.n_cold} trips below 5 °C it was ${one(results.errors_cold.linear.car_average)}. ` +
    `Planning 20% too fast raised the overall error from ${e.linear.car_average.toFixed(2)} to ${e["linear, speed +20%"].car_average.toFixed(2)}; planning too slow did not hurt.`;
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
  const top2 = Object.values(results.trips_per_car).sort((a, b) => b - a).slice(0, 2).reduce((a, b) => a + b);
  document.querySelector("[data-fill=share]").textContent = Math.round(top2 / results.trips * 100);
}

// ---------- Start ----------

let carNames;

async function start() {
  const [a, b, c] = await Promise.all(["data/model.json", "data/trips.json", "data/fleet.json"].map((f) => fetch(f).then((r) => { if (!r.ok) throw new Error(f); return r.json(); })));
  ({ model, results, cars: carNames } = a);
  ({ trips, game } = b);
  fleet = c;
  document.querySelector("[data-fill=trips]").textContent = trips.length;
  for (const key of Object.keys(model.limits)) {
    [CONTROLS[key].min, CONTROLS[key].max] = model.limits[key].map(Math.round);
  }
  scene = makeScene($("scene"));
  document.body.classList.remove("loading");

  const showControls = makeControls($("controls"), ["km", "temp_c", "start_soc", "avg_kmh", "reserve"],
    () => ({ ...trip, reserve }), changeTrip);
  const showCompareControls = makeControls($("compare-controls"), ["km", "temp_c", "start_soc", "avg_kmh"],
    () => tripB, (key, value) => { tripB[key] = value; showCompare(); });
  makeControls($("fleet-controls"), ["minutes", "kw"], () => costs, (key, value) => { costs[key] = value; showFleet(); }, false);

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
  $("pin").addEventListener("click", () => { tripA = { ...trip }; tripB = { ...trip }; showCompareControls(); showCompare(); });
  $("guess").addEventListener("input", showGuess);
  $("game-button").addEventListener("click", playGame);
  $("plot").addEventListener("pointermove", showTip);
  $("plot").addEventListener("pointerdown", showTip);
  $("plot").addEventListener("pointerleave", () => { $("tip").hidden = true; $("plot").picked?.classList.remove("picked"); });

  const drawAll = () => { $("road").lastRoads = $("compare-road").lastRoads = null; showTrip(); showCompare(); showFleet(); };
  drawAll(); showGame(); showBands(); showTests();
  $("changed").textContent = "Move a slider to see what it changes.";
  let lastWidth = innerWidth;
  addEventListener("resize", () => { if (innerWidth !== lastWidth) { lastWidth = innerWidth; drawAll(); if (!checked) showGuess(); } });
}
start().catch(() => {
  document.body.classList.remove("loading");
  $("changed").textContent = "The trip data could not be loaded. Please reload the page.";
});
