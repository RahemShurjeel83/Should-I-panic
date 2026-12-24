// The charts, drawn as SVG. They only draw the numbers they are given.

const SVG = "http://www.w3.org/2000/svg";

function add(parent, tag, attributes, text) {
  const node = document.createElementNS(SVG, tag);
  for (const [name, value] of Object.entries(attributes)) node.setAttribute(name, value);
  if (text !== undefined) node.textContent = text;
  parent.append(node);
  return node;
}

// The proof: every dot is one trip. Across = predicted battery use, up = real use.
// A perfect prediction sits on the diagonal line. `method` is "model" or "rule".
function drawProof(svg, trips, method, car) {
  const w = svg.clientWidth, h = svg.clientHeight, left = 40, right = 12, top = 30, bottom = 46, most = 120;
  const x = (v) => left + v / most * (w - left - right), y = (v) => h - bottom - v / most * (h - top - bottom);
  if (svg.width_ !== w) {  // first time, or a new window size: draw everything
    svg.width_ = w;
    svg.replaceChildren();
    svg.setAttribute("viewBox", `0 0 ${w} ${h}`);
    for (let v = 0; v <= most; v += 20) {
      add(svg, "line", { x1: left, x2: w - right, y1: y(v), y2: y(v), class: v ? "grid" : "ground" });
      add(svg, "text", { x: left - 8, y: y(v) + 4, class: "scale", "text-anchor": "end" }, v);
      if (v) add(svg, "text", { x: x(v), y: h - 26, class: "scale", "text-anchor": v === most ? "end" : "middle" }, v);
    }
    add(svg, "text", { x: 0, y: 14, class: "scale strong" }, "Battery points really used");
    add(svg, "text", { x: w - right, y: h - 5, class: "scale strong", "text-anchor": "end" }, "Battery points predicted");
    add(svg, "line", { x1: x(0), y1: y(0), x2: x(most), y2: y(most), class: "perfect" });
    svg.dots = trips.map((t) => ({ t, node: add(svg, "circle", { r: 4, cy: y(t.used) }) }));
    add(svg, "text", { x: x(100) - 10, y: y(100) - 8, class: "scale strong halo", "text-anchor": "end" }, "Perfect prediction");
  }
  for (const dot of svg.dots) {
    dot.x = x(dot.t[method]); dot.y = y(dot.t.used);
    dot.node.setAttribute("cx", dot.x);
    dot.node.setAttribute("class", !car || dot.t.car === car ? "dot shown" : "dot");
    dot.node.setAttribute("r", car && dot.t.car === car ? 6 : 4);
  }
  if (svg.car !== car) {  // bring the hidden car's dots to the front
    svg.car = car;
    for (const dot of svg.dots) if (dot.t.car === car) svg.append(dot.node);
  }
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

// A battery from 0 to 100%. It is filled up to your guess, or up to the truth once you know it.
// Each marker has its own row, so the labels never collide.
function drawScale(svg, marks) {
  const w = svg.clientWidth, x = (v) => 4 + v / 100 * (w - 22);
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
