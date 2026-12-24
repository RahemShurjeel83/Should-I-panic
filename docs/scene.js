// The driving scene. It shows the sliders as a picture:
//   temperature -> sky, landscape, snow or heat     speed -> how fast everything moves
//   distance -> how wide the road is                battery -> the pack under the car's door
//   no answer -> fog
// It is an illustration. All numbers come from app.js, nothing is calculated here.

// Colours at four temperatures. Values in between are mixed.
const SCENERY = {
  dark: [
    { at: -8, sky: "#123256", haze: "#1f4a78", far: "#2c5c8a", near: "#1b3f63", ground: "#b9cbdb", tree: "#16334f", disc: "#e6eef5" },
    { at: 8, sky: "#143540", haze: "#1d4a55", far: "#2a5c62", near: "#1c444a", ground: "#2f5a50", tree: "#123036", disc: "#dfe6dc" },
    { at: 21, sky: "#263a4c", haze: "#4a5360", far: "#5f6a63", near: "#40544a", ground: "#5d7146", tree: "#25392f", disc: "#ffd98a" },
    { at: 37, sky: "#6b2a20", haze: "#96432a", far: "#a85a33", near: "#743a28", ground: "#a5763f", tree: "#43231c", disc: "#ffab4a" },
  ],
  light: [
    { at: -8, sky: "#c3d9ec", haze: "#dbe8f3", far: "#a9c3da", near: "#8caac5", ground: "#f4f8fb", tree: "#4f7391", disc: "#ffffff" },
    { at: 8, sky: "#c6dde0", haze: "#dcebe9", far: "#a3c3bd", near: "#7fa89e", ground: "#9dbd98", tree: "#40695f", disc: "#fdf6dc" },
    { at: 21, sky: "#c9e2ee", haze: "#e6eedd", far: "#a8c49b", near: "#86aa75", ground: "#a9c27b", tree: "#4a7049", disc: "#ffe9a3" },
    { at: 37, sky: "#f7cfa0", haze: "#fbdfb8", far: "#dfa36c", near: "#c98850", ground: "#dfba7a", tree: "#8a5a35", disc: "#ff9d3c" },
  ],
};

// The car, 460 units long, front to the right, wheels standing on y = 0.
const CAR = {
  body: new Path2D("M30,-30C16,-34 13,-58 17,-80C20,-100 30,-114 46,-128C64,-144 88,-154 122,-158C168,-163 216,-161 250,-149C280,-138 304,-121 326,-105C364,-101 404,-94 428,-82C444,-73 451,-59 449,-44C448,-34 442,-29 430,-28L410,-28A45,45 0 0 0 320,-28L140,-28A45,45 0 0 0 50,-28Z"),
  windows: new Path2D("M62,-110C78,-132 98,-143 126,-147L174,-149.5L174,-108ZM184,-150C216,-151 238,-145 257,-135C274,-126 288,-116 300,-105L184,-108Z"),
  lines: new Path2D("M179,-106V-62M179,-62H298C306,-74 308,-90 303,-104M60,-104C54,-92 54,-76 58,-66M196,-92H218M326,-104C352,-98 392,-92 424,-82"),
  lamp: new Path2D("M418,-84C434,-78 444,-70 447,-60L424,-64C418,-70 416,-78 418,-84Z"),
  tail: new Path2D("M18,-92L36,-94L33,-78L16,-76Z"),
  wheels: [95, 365],
};

const mixNumber = (a, b, t) => a + (b - a) * t;
function mixColor(a, b, t) {
  const parts = [1, 3, 5].map((i) => Math.round(mixNumber(parseInt(a.slice(i, i + 2), 16), parseInt(b.slice(i, i + 2), 16), t)));
  return "#" + parts.map((n) => n.toString(16).padStart(2, "0")).join("");
}
function colorsAt(theme, temp) {
  const stops = SCENERY[theme];
  let i = 0;
  while (i < stops.length - 2 && temp > stops[i + 1].at) i++;
  const a = stops[i], b = stops[i + 1];
  const t = Math.min(1, Math.max(0, (temp - a.at) / (b.at - a.at)));
  return Object.fromEntries(Object.keys(a).filter((k) => k !== "at").map((k) => [k, mixColor(a[k], b[k], t)]));
}
// Always the same "random" number between 0 and 1 for the same input.
const chance = (n) => { const x = Math.sin(n * 127.1) * 43758.5453; return x - Math.floor(x); };

function makeScene(canvas) {
  const c = canvas.getContext("2d");
  const calm = matchMedia("(prefers-reduced-motion: reduce)");
  // `now` follows `goal` smoothly, so a slider move never jumps.
  let goal = null, now = null, way = 0, clock = 0, last = 0, paused = calm.matches, visible = true, running = false;

  function draw() {
    const ratio = Math.min(devicePixelRatio || 1, 2);
    const w = canvas.clientWidth, h = canvas.clientHeight;
    if (canvas.width !== Math.round(w * ratio) || canvas.height !== Math.round(h * ratio)) {
      canvas.width = Math.round(w * ratio); canvas.height = Math.round(h * ratio);
    }
    c.setTransform(ratio, 0, 0, ratio, 0, 0);
    const theme = document.documentElement.dataset.theme === "light" ? "light" : "dark";
    const col = colorsAt(theme, now.temp);
    const small = w < 760, size = small ? 0.72 : 1;
    const middle = h - (small ? 84 : 112);            // middle of the road
    const horizon = middle - 104 * size;
    const half = mixNumber(24, 88, now.wide) * size;  // half the road's width on screen

    // Sky with a lighter band above the horizon, and a low sun or moon
    c.fillStyle = col.sky; c.fillRect(0, 0, w, h);
    c.fillStyle = col.haze; c.fillRect(0, horizon - 74 * size, w, h);
    const heat = Math.min(1, Math.max(0, (now.temp - 10) / 27));
    c.fillStyle = col.disc;
    c.beginPath(); c.arc(w * (small ? 0.84 : 0.7), horizon - (30 + heat * 14) * size, (28 + heat * 34) * size, 0, 7); c.fill();

    hills(col.far, horizon, 62 * size, 0.0042, way * 0.04);
    turbines(horizon - 26 * size, way * 0.07, size, theme === "dark" ? "#c4d0da" : "#ffffff");
    hills(col.near, horizon, 30 * size, 0.009, way * 0.13);
    trees(col, horizon + 5, way * 0.32, size);
    c.fillStyle = col.ground; c.fillRect(0, horizon, w, h);
    road(theme, middle, half, size);
    if (now.temp > 27) shimmer(horizon, size);

    const length = small ? Math.min(w * 0.6, 270) : Math.min(w * 0.33, 430);
    const carX = small ? w * 0.05 : Math.max(w * 0.14, (w - 1176) / 2 + 60);
    car(theme, carX, middle + 12 * size, length / 460);
    if (now.temp < 3) snow(w, h, Math.min(1, (3 - now.temp) / 9), theme);
    if (now.fog > 0.01) fog(w, h, horizon, theme);

    function hills(color, base, height, wave, shift) {
      c.fillStyle = color; c.beginPath(); c.moveTo(0, base + 4);
      for (let x = 0; x <= w + 10; x += 10) {
        const p = (x + shift) * wave;
        c.lineTo(x, base - height * (0.55 + 0.3 * Math.sin(p) + 0.15 * Math.sin(p * 2.7 + 1)));
      }
      c.lineTo(w + 10, base + 4); c.fill();
    }
    // Calls `place(x, number)` for objects that stand every `gap` pixels along the way.
    function along(gap, shift, margin, place) {
      for (let i = Math.floor((shift - margin) / gap); i * gap < shift + w + margin; i++) place(i * gap - shift, i);
    }
    function turbines(base, shift, s, color) {
      c.strokeStyle = c.fillStyle = color;
      along(560, shift, 90, (x, i) => {
        const px = x + chance(i) * 220, tall = (70 + chance(i + 9) * 26) * s;
        c.lineWidth = 2.5 * s; c.beginPath(); c.moveTo(px, base + 26 * s); c.lineTo(px, base - tall); c.stroke();
        for (let blade = 0; blade < 3; blade++) {
          const a = clock * 0.9 + i + blade * 2.094;
          c.lineWidth = 2.5 * s; c.beginPath(); c.moveTo(px, base - tall);
          c.lineTo(px + Math.cos(a) * 34 * s, base - tall + Math.sin(a) * 34 * s); c.stroke();
        }
      });
    }
    function trees(colors, base, shift, s) {
      along(74, shift, 60, (x, i) => {
        if (chance(i) < 0.3) return;
        const px = x + chance(i + 3) * 40, tall = (36 + chance(i + 5) * 42) * s, wide = tall * 0.24;
        c.fillStyle = colors.tree;
        for (const [from, spread] of [[0, 1], [0.3, 0.78], [0.58, 0.52]]) {
          c.beginPath(); c.moveTo(px - wide * spread, base - tall * from); c.lineTo(px, base - tall * (from + 0.46)); c.lineTo(px + wide * spread, base - tall * from); c.fill();
        }
      });
    }
    function road(mode, mid, halfWide, s) {
      const top = mid - halfWide, bottom = mid + halfWide;
      // A blue motorway sign with the trip's distance passes by.
      along(2100, way, 220, (x) => {
        const sw = 168 * s, sh = 62 * s, sy = top - 8 - 112 * s;
        c.fillStyle = mode === "dark" ? "#8b98a4" : "#6d7a86";
        for (const leg of [0.2, 0.8]) c.fillRect(x + sw * leg - 2, sy + sh, 4, top - 4 - sy - sh);
        c.fillStyle = "#0b4a8f"; c.fillRect(x, sy, sw, sh);
        c.strokeStyle = "#fff"; c.lineWidth = 2; c.strokeRect(x + 4, sy + 4, sw - 8, sh - 8);
        c.fillStyle = "#fff"; c.textAlign = "center";
        c.font = `700 ${25 * s}px "D-DIN", sans-serif`; c.fillText(`Arrival ${goal.km} km`, x + sw / 2, sy + sh / 2 + 9 * s);
      });
      c.fillStyle = mode === "dark" ? "#2b323a" : "#4a535c"; c.fillRect(0, top, w, bottom - top);
      c.fillStyle = "#eef2f5"; c.fillRect(0, top + 4, w, 2.5); c.fillRect(0, bottom - 7, w, 3);
      // A longer trip gets a wider road with more lanes.
      const lanes = halfWide < 38 * s ? 2 : halfWide < 64 * s ? 3 : 4;
      for (let lane = 1; lane < lanes; lane++) {
        const y = top + (bottom - top) * lane / lanes;
        along(120, way, 70, (x) => c.fillRect(x, y - 1.5, 52, 3));
      }
      // White posts with a black band stand along German roads.
      along(330, way, 20, (x) => {
        c.fillStyle = "#f4f7f9"; c.fillRect(x, top - 27 * s, 6 * s, 25 * s);
        c.fillStyle = "#14181b"; c.fillRect(x, top - 21 * s, 6 * s, 6 * s);
      });
    }
    function shimmer(base, s) {
      c.strokeStyle = "#ffe0b0"; c.lineWidth = 1.5; c.globalAlpha = Math.min(0.5, (now.temp - 27) / 14);
      for (let row = 0; row < 3; row++) {
        c.beginPath();
        for (let x = 0; x <= w; x += 8) c.lineTo(x, base - (6 + row * 13) * s + Math.sin(x * 0.045 + clock * 3 + row * 2) * 3);
        c.stroke();
      }
      c.globalAlpha = 1;
    }
    function snow(width, height, amount, mode) {
      c.fillStyle = mode === "dark" ? "#eef4f9" : "#ffffff";
      const lean = 30 + now.kmh * 3;
      const textEnds = small ? 250 : 215;  // flakes are faint where the words are
      for (let i = 0; i < amount * (small ? 70 : 170); i++) {
        const fall = 60 + chance(i) * 70;
        const y = (chance(i + 50) * height + clock * fall) % height;
        const x = (((chance(i + 99) * width * 1.5 - clock * lean) % width) + width) % width;
        c.globalAlpha = y < textEnds ? 0.22 : 0.95;
        c.beginPath(); c.arc(x, y, 1.3 + chance(i + 7) * 2, 0, 7); c.fill();
      }
      c.globalAlpha = 1;
    }
    // Layers of fog that drift at different speeds, each with a wavy top
    function fog(width, height, base, mode) {
      c.fillStyle = mode === "dark" ? "#7f8d99" : "#f3f6f8";
      c.globalAlpha = now.fog * 0.38;
      for (let layer = 0; layer < 3; layer++) {
        const top = base - 46 + layer * (height - base) * 0.3;
        c.beginPath(); c.moveTo(0, height);
        for (let x = 0; x <= width + 12; x += 12) {
          const p = x * 0.006 + layer * 2 + clock * (0.25 + layer * 0.12);
          c.lineTo(x, top + 13 * Math.sin(p) + 6 * Math.sin(p * 2.3));
        }
        c.lineTo(width + 12, height); c.fill();
      }
      c.globalAlpha = 1;
    }
  }

  function car(theme, x, y, s) {
    const shake = paused ? 0 : Math.sin(clock * 17) * Math.min(1, now.kmh / 90) * 0.9;
    c.save(); c.translate(x, y); c.scale(s, s);
    c.fillStyle = "#0b0e11"; c.globalAlpha = 0.45;
    c.beginPath(); c.ellipse(230, 3, 226, 9, 0, 0, 7); c.fill(); c.globalAlpha = 1;
    if (theme === "dark") {  // headlights
      c.fillStyle = "#fff6d6"; c.globalAlpha = 0.16;
      c.beginPath(); c.moveTo(444, -74); c.lineTo(700, -36); c.quadraticCurveTo(772, -16, 690, 4); c.quadraticCurveTo(600, 16, 530, 6); c.lineTo(444, -60); c.fill(); c.globalAlpha = 1;
    }
    if (now.kmh > 80) {  // streaks behind a fast car
      c.fillStyle = "#ffffff"; c.globalAlpha = Math.min(0.5, (now.kmh - 80) / 90);
      for (let i = 0; i < 4; i++) c.fillRect(-60 - ((clock * 420 + i * 57) % 130), -128 + i * 30, 70, 2.5);
      c.globalAlpha = 1;
    }
    c.translate(0, shake);
    c.fillStyle = "#12161a"; c.fillRect(48, -62, 366, 40);
    c.fillStyle = theme === "dark" ? "#e8edf1" : "#0b4a8f"; c.fill(CAR.body);
    c.fillStyle = "#1a2833"; c.fill(CAR.windows);
    c.fillStyle = "#3a4d5c";  // driver
    c.beginPath(); c.arc(222, -128, 11, 0, 7); c.fill(); c.beginPath(); c.ellipse(218, -106, 19, 12, 0, Math.PI, 0); c.fill();
    c.strokeStyle = theme === "dark" ? "#96a3ae" : "#7fa6cf"; c.lineWidth = 2; c.stroke(CAR.lines);
    c.fillStyle = "#fff3c4"; c.fill(CAR.lamp); c.fillStyle = "#c8322b"; c.fill(CAR.tail);
    battery();
    c.translate(0, -shake);
    for (const wx of CAR.wheels) wheel(wx);
    c.restore();
  }

  // The pack under the door. Bright cells are left on arrival, dim cells are used on the way.
  function battery() {
    const x = 146, y = -63, w = 170, h = 35, cells = 16;
    c.fillStyle = "#0d1216"; c.beginPath(); c.roundRect(x, y, w, h, 4); c.fill();
    c.fillStyle = "#fff"; c.textAlign = "left"; c.font = '700 28px "D-DIN", sans-serif';
    c.fillText(`${goal.soc}%`, x + 6, y + 27);
    const left = x + 64, step = (w - 69) / cells;
    const wave = (clock * 26) % 28;  // a light that runs through the cells while charging
    for (let i = 0; i < cells; i++) {
      const pct = (i + 0.5) / cells * 100;
      let color = "#2c363f";
      if (pct <= now.soc) color = !goal.known || pct <= now.arrival ? (goal.charge ? "#ffcc00" : "#5fb0ff") : (goal.charge ? "#7a6518" : "#2f5e8c");
      if (now.charging > 0.05 && pct <= now.soc && Math.abs(i - wave) < 2) color = "#ffffff";
      c.fillStyle = color; c.fillRect(left + i * step, y + 6, step - 1.6, h - 12);
    }
  }
  function wheel(x) {
    c.save(); c.translate(x, -36);
    c.fillStyle = "#15191d"; c.beginPath(); c.arc(0, 0, 36, 0, 7); c.fill();
    c.fillStyle = "#b9c4cd"; c.beginPath(); c.arc(0, 0, 24, 0, 7); c.fill();
    c.rotate(way / 36);
    c.fillStyle = "#39434c";
    for (let i = 0; i < 5; i++) { c.rotate(Math.PI * 2 / 5); c.beginPath(); c.moveTo(-3, -6); c.lineTo(-7.5, -21); c.lineTo(7.5, -21); c.lineTo(3, -6); c.fill(); }
    c.fillStyle = "#15191d"; c.beginPath(); c.arc(0, 0, 4.5, 0, 7); c.fill();
    c.restore();
  }

  function frame(time) {
    if (paused || !visible) { running = false; return; }
    const dt = Math.min(0.05, (time - last) / 1000); last = time;
    const ease = 1 - Math.exp(-dt * 5);
    for (const key of ["temp", "wide", "kmh", "soc", "arrival", "fog"]) now[key] += (goal[key] - now[key]) * ease;
    now.charging = Math.max(0, now.charging - dt);
    clock += dt; way += now.kmh * 6.5 * dt;  // the world moves in step with the speed
    draw();
    requestAnimationFrame(frame);
  }
  function wake() {
    if (!goal) return;
    if (paused) { now = { ...goal, charging: 0 }; draw(); return; }
    if (!running && visible) { running = true; last = performance.now(); requestAnimationFrame(frame); }
  }
  new IntersectionObserver(([e]) => { visible = e.isIntersecting; wake(); }).observe(canvas);
  new ResizeObserver(wake).observe(canvas);
  document.fonts?.load('700 21px "D-DIN"').then(wake);

  return {
    // next: { km, wide (0 to 1), temp, kmh, soc, arrival, charge, known }
    show(next) {
      const more = goal && next.soc > goal.soc;
      goal = { ...next, fog: next.known ? 0 : 1 };
      now ??= { ...goal, charging: 0 };
      if (more) now.charging = 1.3;
      wake();
    },
    pause(value) { paused = value; wake(); },
    get paused() { return paused; },
    redraw: wake,
  };
}

// The speedometer: a dial from 0 to 140 km/h.
function drawSpeedometer(svg, kmh) {
  const angle = (v) => -120 + v / 140 * 240;
  const at = (v, r) => { const a = (angle(v) - 90) * Math.PI / 180; return [100 + Math.cos(a) * r, 100 + Math.sin(a) * r]; };
  if (!svg.needle) {
    add(svg, "circle", { cx: 100, cy: 100, r: 97, class: "dial" });
    for (let v = 0; v <= 140; v += 10) {
      const big = v % 20 === 0, [x1, y1] = at(v, 88), [x2, y2] = at(v, big ? 74 : 81);
      add(svg, "line", { x1, y1, x2, y2, class: big ? "tick big" : "tick" });
      if (v % 40 === 0) { const [tx, ty] = at(v, 58); add(svg, "text", { x: tx, y: ty + 6, class: "dial-text", "text-anchor": "middle" }, v); }
    }
    svg.needle = add(svg, "path", { d: "M97,112L99,28H101L103,112Z", class: "needle" });
    add(svg, "circle", { cx: 100, cy: 100, r: 8, class: "hub" });
    svg.value = add(svg, "text", { x: 100, y: 154, class: "dial-value", "text-anchor": "middle" });
    add(svg, "text", { x: 100, y: 173, class: "dial-text", "text-anchor": "middle" }, "km/h");
  }
  svg.needle.style.transform = `rotate(${angle(kmh)}deg)`;
  svg.value.textContent = kmh;
}
