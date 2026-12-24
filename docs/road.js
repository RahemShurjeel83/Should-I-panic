// Draws the road: battery % going down from start to arrival, with the likely range as a cone.
// Heights are battery %, so the drawing is also a chart.

const SVG = "http://www.w3.org/2000/svg";

function add(parent, tag, attributes, text) {
  const node = document.createElementNS(SVG, tag);
  for (const [name, value] of Object.entries(attributes)) node.setAttribute(name, value);
  if (text !== undefined) node.textContent = text;
  parent.append(node);
  return node;
}

// Round distances for the kilometre marks: at most `most` of them.
function kmMarks(km, most) {
  const step = [1, 2, 5, 10, 20, 50, 100].find((s) => km / s <= most) || 100;
  const marks = [];
  for (let k = step; k < km - step * 0.4; k += step) marks.push(k);
  return marks;
}

// roads: [{ km, start, end, low, high, emptyAtKm, mild, color, label }]   reserve: number or null
function drawRoads(svg, roads, reserve) {
  const width = svg.clientWidth, height = svg.clientHeight;
  const small = width < 560;
  const left = small ? 42 : 46, right = small ? 74 : 84, top = 14, bottom = 34;
  const longest = Math.max(...roads.map((r) => r.km));
  const x = (km) => left + km / longest * (width - left - right);
  const y = (soc) => top + (100 - soc) / 100 * (height - top - bottom);
  svg.replaceChildren();
  svg.setAttribute("viewBox", `0 0 ${width} ${height}`);

  // Height scale: battery %
  for (const soc of [0, 25, 50, 75, 100]) {
    add(svg, "line", { x1: left, x2: width - right, y1: y(soc), y2: y(soc), class: soc ? "grid" : "ground" });
    add(svg, "text", { x: left - 8, y: y(soc) + 4, class: "scale", "text-anchor": "end" }, soc + (soc === 100 ? "%" : ""));
  }
  // Kilometre marks along the ground
  add(svg, "text", { x: left, y: height - 10, class: "scale" }, "Start");
  for (const km of kmMarks(longest, small ? 4 : 8)) {
    add(svg, "line", { x1: x(km), x2: x(km), y1: y(0), y2: y(0) + 7, class: "ground" });
    if (x(km) - left > 50) add(svg, "text", { x: x(km), y: height - 10, class: "scale", "text-anchor": "middle" }, km);
  }
  add(svg, "line", { x1: x(longest), x2: x(longest), y1: y(0), y2: y(0) + 7, class: "ground" });
  add(svg, "text", { x: x(longest), y: height - 10, class: "scale strong", "text-anchor": "middle" }, `${Math.max(...roads.map((r) => (r.shown || r).km))} km`);

  const main = roads.length === 1 && !roads[0].label;
  const half = main ? (small ? 7 : 9) : 5;  // half the thickness of the road
  for (const road of roads) {
    // Everything drains in a straight line; a line that would go below zero stops at zero.
    const line = (end, zeroKm) => zeroKm && zeroKm < road.km
      ? [[x(0), y(road.start)], [x(zeroKm), y(0)], [x(road.km), y(0)]]
      : [[x(0), y(road.start)], [x(road.km), y(end)]];
    const path = (points) => points.map((p) => p.join(",")).join(" ");
    // The road itself ends where the battery is empty.
    const center = line(road.end, road.emptyAtKm).slice(0, 2);
    if (main) {
      // The battery that is still left, under the road
      add(svg, "polygon", { points: path([...center, [x(road.km), y(0)], [x(0), y(0)]]), class: "left-over" });
    }
    const upper = line(road.high), lower = line(road.low, road.lowEmptyAtKm);
    add(svg, "polygon", { points: path([...upper, ...lower.reverse()]), class: main ? "cone" : "cone faint", style: `--road:${road.color}` });
    if (road.mild) {
      // The same trip without the cold. The label sits above both lines at its own left end.
      const text = `Same trip at 20 °C: ${(road.shown || road).mild}%`;
      const at = Math.max(0, 1 - text.length * 7 / (x(road.km) - left));
      const above = Math.max(road.start + (road.mild - road.start) * at, road.start + (road.end - road.start) * at);
      add(svg, "polyline", { points: path([[x(0), y(road.start)], [x(road.km), y(road.mild)]]), class: "mild" });
      add(svg, "text", { x: x(road.km), y: y(above) - half - 7, class: "scale strong halo", "text-anchor": "end" }, text);
    }
    // The road is a band around the prediction, with straight ends at start and arrival.
    const band = (h) => path([...center.map(([px, py]) => [px, py - h]), ...center.map(([px, py]) => [px, py + h]).reverse()]);
    add(svg, "polygon", { points: band(half), class: "asphalt", style: `--road:${road.color}` });
    if (main) {
      for (const side of [-1, 1]) add(svg, "polyline", { points: path(center.map(([px, py]) => [px, py + side * (half - 2)])), class: "edge" });
    }
    add(svg, "polyline", { points: path(center), class: "lane" });
  }

  if (reserve !== null) {
    add(svg, "line", { x1: left, x2: x(longest), y1: y(reserve), y2: y(reserve), class: "reserve" });
    // The label goes above the line, or below it when the road is in the way.
    const crowded = y(reserve) - y(roads[0].start) < half + 40 && y(0) - y(reserve) >= 15;
    add(svg, "text", { x: left + 8, y: y(reserve) + (crowded ? 13 : -6), class: "scale strong halo" }, `Your reserve ${reserve}%`);
  }

  // Labels at the arrival end. Push them apart if they would overlap.
  // While the road is still moving, the text already shows the final numbers (r.shown).
  const text = (r, key) => `${(r.shown || r)[key]}%`;
  const labels = main
    ? [{ at: roads[0].high, text: text(roads[0], "high") }, { at: roads[0].low, text: text(roads[0], "low") }]
    : roads.map((r) => ({ at: r.end, text: `${r.label} ${text(r, "end")}`, km: r.km, color: r.color }));
  labels.sort((a, b) => b.at - a.at);
  labels.forEach((l) => { l.y = y(l.at) + 5; });
  const lastLabel = labels[labels.length - 1];
  const gap = labels.length === 2 ? 19 - (lastLabel.y - labels[0].y) : 0;
  if (gap > 0) { labels[0].y -= gap / 2; lastLabel.y += gap / 2; }
  const over = lastLabel.y - (y(0) + 5);
  if (over > 0) labels.forEach((l) => { l.y -= over; });
  for (const l of labels) {
    add(svg, "text", { x: x(l.km ?? longest) + 14, y: l.y, class: "arrival halo", style: l.color ? `fill:${l.color}` : "" }, l.text);
  }
  if (main) {
    const { low, high } = roads[0], bx = x(longest) + 8;
    add(svg, "path", { d: `M${bx - 5},${y(high)}H${bx}V${y(low)}H${bx - 5}`, class: "bracket" });
  }
}
