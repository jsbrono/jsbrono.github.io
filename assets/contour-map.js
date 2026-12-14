// A contour map of my work: a kernel-density landscape over 2-D positions of embedded items,
// drawn on a canvas with pan, zoom, hover, selection and a search glow.
//
//   const map = createMap(canvas, { data: window.MAP_DATA, palette: "tints", marker: "ring" });
//   map.focusGroup("cvit"); map.select(item); map.setScores(scores); map.reset();
//
// Colours come from CSS custom properties on the canvas (--paper, --plate, --ink, --glow and
// --g-<group>), so the page's light and dark themes apply.

const LEVELS = [0.05, 0.12, 0.2, 0.3, 0.42, 0.56, 0.72, 0.88];
const NIGHT = { plate: "#0c1220", paper: "#151d2e", ink: "#e6ebf5", glow: "150, 165, 255",
  buchanan: "#6fb6ff", innovative: "#3fe0cf", cvit: "#ff7ccf", face: "#ffb45c", rl: "#a6ec6c", bath: "#d8ccb0" };
const FONT = '"Source Serif 4", Georgia, serif';
const hexRgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));

export function createMap(canvas, options = {}) {
  const o = {
    palette: "tints",          // lines | tints | night | survey
    marker: "ring",            // dot | ring | pill | pin
    labels: "all",             // all | places | none
    circle: false,             // clip the map to a disc, with place names on the rim
    grid: false,               // lettered/numbered atlas grid
    inset: { l: 0, r: 0, t: 0, b: 0 },   // parts of the canvas covered by page furniture
    stretch: 1.4,              // how much wider than tall the layout may become
    ...options,
  };
  const { items, groups } = o.data;
  const GROUPS = Object.keys(groups);
  const byId = Object.fromEntries(items.map((i) => [i.id, i]));
  const ctx = canvas.getContext("2d");
  const still = matchMedia("(prefers-reduced-motion: reduce)");
  const listeners = { select: [], hover: [], group: [], draw: [] };
  const emit = (name, v) => listeners[name].forEach((f) => f(v));

  let C = {}, W = 0, H = 0, DPR = 1, GW = 0, GH = 0, OX = 0, OY = 0, STEP = 5, sigma = 50;
  let density, owner, glowField, fills, contourPaths = [];
  let view = { s: 1, x: 0, y: 0 }, free = { l: 0, r: 0, t: 0, b: 0 }, disc = null;
  let selected = null, focus = null, scores = null, hovered = null, reveal = 1;
  let labelBoxes = [], rimBoxes = [];

  function readColours() {
    const css = getComputedStyle(canvas);
    const v = (n, d) => css.getPropertyValue(n).trim() || d;
    C = { paper: v("--paper", "#edf0f5"), plate: v("--plate", "#e4e9f0"), ink: v("--ink", "#1b2433"),
      muted: v("--muted", "#586274"), glow: v("--glow", "52, 67, 201"), survey: v("--survey", "#7d8a86"), g: {} };
    for (const g of GROUPS) C.g[g] = v(`--g-${g}`, "#888888");
    if (o.palette === "night") {
      Object.assign(C, { plate: NIGHT.plate, paper: NIGHT.paper, ink: NIGHT.ink, glow: NIGHT.glow, muted: "#93a0b8" });
      for (const g of GROUPS) C.g[g] = NIGHT[g] || C.g[g];
    }
  }

  // --- layout ------------------------------------------------------------------------------
  function layout() {
    const box = canvas.getBoundingClientRect();
    W = Math.max(1, box.width); H = Math.max(1, box.height);
    DPR = Math.min(2, devicePixelRatio || 1);
    canvas.width = Math.round(W * DPR); canvas.height = Math.round(H * DPR);
    const small = W < 600, m = small ? 34 : Math.max(70, Math.min(W, H) * 0.12);
    free = { l: o.inset.l + m, r: W - o.inset.r - m, t: o.inset.t + m * 0.8, b: H - o.inset.b - (small ? 60 : m) };
    if (o.circle) {
      const R = Math.min((free.r - free.l) / 2 - (small ? 10 : 120), (free.b - free.t) / 2 + (small ? 0 : 20));
      disc = { x: (free.l + free.r) / 2, y: (free.t + free.b) / 2, r: Math.max(60, R) };
      const s = disc.r * 0.78;
      for (const it of items) { it.bx = disc.x + it.x * s; it.by = disc.y + it.y * s; }
    } else {
      disc = null;
      const w = free.r - free.l, h = free.b - free.t, cx = (free.l + free.r) / 2, cy = (free.t + free.b) / 2;
      const sx = Math.min(w, h * o.stretch) / 2, sy = h / 2;
      for (const it of items) { it.bx = cx + it.x * sx; it.by = cy + it.y * sy; }
    }
    const span = Math.min(free.r - free.l, free.b - free.t);
    sigma = span * 0.085;
    STEP = Math.max(3, Math.round(Math.max(W, H) / 300));
    OX = -W * 0.4; OY = -H * 0.4;
    GW = Math.ceil((W * 1.8) / STEP) + 1; GH = Math.ceil((H * 1.8) / STEP) + 1;
    computeDensity();
    buildContours();
    glowField = scores ? queryField(scores) : new Float32Array(GW * GH);
    view = { s: 1, x: 0, y: 0 };
  }

  const kernel = (dx, dy) => { const d2 = dx * dx + dy * dy, s2 = 2 * sigma * sigma; return d2 > 9 * s2 ? 0 : Math.exp(-d2 / s2); };
  function computeDensity() {
    density = new Float32Array(GW * GH);
    owner = new Uint8Array(GW * GH);
    let max = 0;
    const by = new Float32Array(GROUPS.length), gi = items.map((it) => GROUPS.indexOf(it.group));
    for (let j = 0; j < GH; j++) for (let i = 0; i < GW; i++) {
      const x = OX + i * STEP, y = OY + j * STEP;
      by.fill(0);
      let d = 0;
      for (let n = 0; n < items.length; n++) { const k = kernel(x - items[n].bx, y - items[n].by); if (k) { d += k; by[gi[n]] += k; } }
      const c = j * GW + i;
      density[c] = d;
      let b = 0; for (let g = 1; g < GROUPS.length; g++) if (by[g] > by[b]) b = g;
      owner[c] = b;
      if (d > max) max = d;
    }
    for (let c = 0; c < density.length; c++) density[c] /= max || 1;

    // Fills: a faint territory tint, or stepped height bands.
    fills = document.createElement("canvas");
    fills.width = GW; fills.height = GH;
    const f = fills.getContext("2d"), img = f.createImageData(GW, GH);
    const rgb = GROUPS.map((g) => hexRgb(C.g[g]));
    for (let c = 0; c < density.length; c++) {
      const v = density[c];
      let lvl = 0; while (lvl < LEVELS.length && v > LEVELS[lvl]) lvl++;
      let a;
      if (o.palette === "tints") a = lvl ? 0.05 + lvl * 0.055 : 0;
      else if (o.palette === "night") a = lvl ? 0.035 + lvl * 0.03 : 0;
      else if (o.palette === "survey") a = 0;
      else a = Math.min(1, v / 0.3) * 0.08;
      const [r, g, b] = rgb[owner[c]];
      img.data[c * 4] = r; img.data[c * 4 + 1] = g; img.data[c * 4 + 2] = b; img.data[c * 4 + 3] = a * 255;
    }
    f.putImageData(img, 0, 0);
  }
  function queryField(s) {
    const lo = Math.min(...s), hi = Math.max(...s);
    const rel = s.map((v) => ((v - lo) / (hi - lo || 1)) ** 3);
    const field = new Float32Array(GW * GH);
    let max = 0;
    for (let j = 0; j < GH; j++) for (let i = 0; i < GW; i++) {
      let v = 0;
      for (let n = 0; n < items.length; n++) if (rel[n] > 0.01) v += kernel(OX + i * STEP - items[n].bx, OY + j * STEP - items[n].by) * rel[n];
      field[j * GW + i] = v; if (v > max) max = v;
    }
    for (let c = 0; c < field.length; c++) field[c] /= max || 1;
    return field;
  }

  // Marching squares in base coordinates.
  function contour(field, level, segment) {
    const t = (a, b) => (level - a) / (b - a);
    for (let j = 0; j < GH - 1; j++) for (let i = 0; i < GW - 1; i++) {
      const a = field[j * GW + i], b = field[j * GW + i + 1], c = field[(j + 1) * GW + i + 1], d = field[(j + 1) * GW + i];
      const code = (a > level) | ((b > level) << 1) | ((c > level) << 2) | ((d > level) << 3);
      if (code === 0 || code === 15) continue;
      const x = OX + i * STEP, y = OY + j * STEP, cell = j * GW + i;
      const T = [x + t(a, b) * STEP, y], R = [x + STEP, y + t(b, c) * STEP];
      const B = [x + t(d, c) * STEP, y + STEP], L = [x, y + t(a, d) * STEP];
      const s = (p, q) => segment(p[0], p[1], q[0], q[1], cell);
      switch (code) {
        case 1: case 14: s(L, T); break; case 2: case 13: s(T, R); break;
        case 3: case 12: s(L, R); break; case 4: case 11: s(R, B); break;
        case 6: case 9: s(T, B); break; case 7: case 8: s(L, B); break;
        case 5: s(L, T); s(R, B); break; case 10: s(T, R); s(L, B); break;
      }
    }
  }
  function buildContours() {
    contourPaths = LEVELS.map((level) => {
      const paths = {};
      contour(density, level, (ax, ay, bx, by, cell) => {
        const p = (paths[GROUPS[owner[cell]]] ||= new Path2D());
        p.moveTo(ax, ay); p.lineTo(bx, by);
      });
      return paths;
    });
  }

  // --- drawing --------------------------------------------------------------------------------
  const toScreen = (bx, by) => [bx * view.s + view.x, by * view.s + view.y];
  const glowCanvas = document.createElement("canvas");
  const R = { mark: 6.5, hot: 8.5, selected: 10 };
  const ranked = () => (scores ? items.map((it, n) => [it, scores[n]]).sort((a, b) => b[1] - a[1]) : []);

  function draw() {
    ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
    ctx.clearRect(0, 0, W, H);
    if (disc) {
      ctx.save();
      ctx.beginPath(); ctx.arc(disc.x, disc.y, disc.r, 0, Math.PI * 2); ctx.clip();
    }
    ctx.fillStyle = C.plate; ctx.fillRect(0, 0, W, H);
    const fg = focus || (selected && selected.group);
    const searching = !!scores;

    ctx.setTransform(DPR * view.s, 0, 0, DPR * view.s, DPR * view.x, DPR * view.y);
    ctx.imageSmoothingEnabled = true;
    ctx.globalAlpha = reveal * (fg && !searching ? 0.75 : 1);
    ctx.drawImage(fills, OX, OY, GW * STEP, GH * STEP);
    if (glowField.some((v) => v > 0.01)) {
      glowCanvas.width = GW; glowCanvas.height = GH;
      const g = glowCanvas.getContext("2d"), img = g.createImageData(GW, GH);
      const [r, gg, b] = C.glow.split(",").map(Number);
      for (let n = 0; n < glowField.length; n++) {
        img.data[n * 4] = r; img.data[n * 4 + 1] = gg; img.data[n * 4 + 2] = b;
        img.data[n * 4 + 3] = 255 * 0.42 * glowField[n] ** 1.3;
      }
      g.putImageData(img, 0, 0);
      ctx.globalAlpha = reveal;
      ctx.drawImage(glowCanvas, OX, OY, GW * STEP, GH * STEP);
    }
    ctx.lineCap = "round";
    if (o.palette === "night") { ctx.globalCompositeOperation = "lighter"; }
    for (const [k, paths] of contourPaths.entries()) {
      for (const [g, path] of Object.entries(paths)) {
        let a, width = 1;
        if (o.palette === "survey") { const index = k % 3 === 2; a = index ? 0.8 : 0.42; width = index ? 1.6 : 0.85; ctx.strokeStyle = C.survey; }
        else if (o.palette === "tints") { a = 0.35 + 0.45 * k / LEVELS.length; width = 0.95; ctx.strokeStyle = C.g[g]; }
        else if (o.palette === "night") { a = 0.25 + 0.6 * k / LEVELS.length; width = 1.1; ctx.strokeStyle = C.g[g]; }
        else { a = 0.25 + 0.5 * k / LEVELS.length; width = k === 0 ? 1.3 : 1; ctx.strokeStyle = C.g[g]; }
        if (searching) a *= 0.45;
        else if (fg && g !== fg) a *= 0.35;
        ctx.globalAlpha = a * reveal;
        ctx.lineWidth = width / view.s;
        ctx.stroke(path);
      }
    }
    ctx.globalCompositeOperation = "source-over";
    if (searching) {
      ctx.strokeStyle = `rgb(${C.glow})`;
      ctx.lineWidth = 1.4 / view.s;
      for (const level of [0.3, 0.55, 0.8]) {
        const path = new Path2D();
        contour(glowField, level, (ax, ay, bx, by) => { path.moveTo(ax, ay); path.lineTo(bx, by); });
        ctx.globalAlpha = 0.8 * reveal;
        ctx.stroke(path);
      }
    }

    ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
    if (o.grid) drawGrid();

    // Links from the selection to its most similar work.
    ctx.globalAlpha = reveal;
    if (selected) {
      const [sx, sy] = toScreen(selected.bx, selected.by);
      ctx.lineWidth = 1.5; ctx.setLineDash([2, 5]); ctx.strokeStyle = C.ink;
      for (const id of selected.near) {
        const n = byId[id], [nx, ny] = toScreen(n.bx, n.by);
        const mx = (sx + nx) / 2 - (ny - sy) * 0.18, my = (sy + ny) / 2 + (nx - sx) * 0.18;
        ctx.beginPath(); ctx.moveTo(sx, sy); ctx.quadraticCurveTo(mx, my, nx, ny); ctx.stroke();
      }
      ctx.setLineDash([]);
    }

    const rk = ranked(), top = new Map(rk.slice(0, 4).map(([it], r) => [it.id, r + 1]));
    const near = new Set(selected ? selected.near : []);
    const isDim = (it) => (searching && !top.has(it.id)) || (!searching && fg && it.group !== fg && !near.has(it.id) && it !== hovered);
    drawMarkers(top, near, isDim);
    drawLabels(rk, top, fg, isDim);
    if (disc) {
      ctx.restore();
      ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
      ctx.strokeStyle = C.muted; ctx.globalAlpha = 0.5; ctx.lineWidth = 1;
      ctx.beginPath(); ctx.arc(disc.x, disc.y, disc.r, 0, Math.PI * 2); ctx.stroke();
      ctx.globalAlpha = 1;
      drawRim(fg);
    }
    ctx.globalAlpha = 1;
    // Let pages draw annotations on top, in screen coordinates.
    if (listeners.draw.length) { ctx.save(); ctx.setTransform(DPR, 0, 0, DPR, 0, 0); emit("draw", { ctx, W, H, toScreen, C, reveal }); ctx.restore(); }
  }

  function drawGrid() {
    ctx.save();
    ctx.strokeStyle = C.muted; ctx.globalAlpha = 0.16; ctx.lineWidth = 1;
    const cols = 8, rows = 6;
    for (let i = 1; i < cols; i++) { ctx.beginPath(); ctx.moveTo((W * i) / cols, 0); ctx.lineTo((W * i) / cols, H); ctx.stroke(); }
    for (let j = 1; j < rows; j++) { ctx.beginPath(); ctx.moveTo(0, (H * j) / rows); ctx.lineTo(W, (H * j) / rows); ctx.stroke(); }
    ctx.globalAlpha = 0.85; ctx.fillStyle = C.muted; ctx.font = `600 12px ${FONT}`; ctx.textAlign = "center"; ctx.textBaseline = "middle";
    for (let i = 0; i < cols; i++) ctx.fillText("ABCDEFGH"[i], (W * (i + 0.5)) / cols, 12);
    for (let j = 0; j < rows; j++) ctx.fillText(String(j + 1), 12, (H * (j + 0.5)) / rows);
    ctx.restore();
  }
  // Grid square of an item at the current view, e.g. "C5".
  const gridRef = (it) => {
    const [x, y] = toScreen(it.bx, it.by);
    return `${"ABCDEFGH"[Math.max(0, Math.min(7, Math.floor((x / W) * 8)))]}${Math.max(1, Math.min(6, Math.floor((y / H) * 6) + 1))}`;
  };

  function drawMarkers(top, near, isDim) {
    items.forEach((it, n) => {
      const [x, y] = toScreen(it.bx, it.by);
      const col = C.g[it.group], hot = it === hovered || top.has(it.id) || near.has(it.id);
      ctx.globalAlpha = (isDim(it) ? 0.35 : 1) * reveal;
      if (it === hovered) {
        ctx.fillStyle = col; ctx.globalAlpha = 0.2 * reveal;
        ctx.beginPath(); ctx.arc(x, y, (o.marker === "pin" ? 13 : 9) + 9, 0, Math.PI * 2); ctx.fill();
        ctx.globalAlpha = reveal;
      }
      if (o.marker === "pin") {
        const r = it === selected ? 14 : 12;
        ctx.fillStyle = col; ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill();
        ctx.lineWidth = 2; ctx.strokeStyle = C.paper; ctx.stroke();
        ctx.fillStyle = o.palette === "night" ? NIGHT.plate : C.paper;
        ctx.font = `700 12.5px ${FONT}`; ctx.textAlign = "center"; ctx.textBaseline = "middle";
        ctx.fillText(String(n + 1), x, y + 0.5);
        if (it === selected) { ctx.strokeStyle = col; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.arc(x, y, r + 5, 0, Math.PI * 2); ctx.stroke(); }
        return;
      }
      const r = it === selected ? R.selected : hot ? R.hot : o.marker === "dot" ? 4.5 : R.mark;
      if (o.marker === "ring") {
        ctx.strokeStyle = col; ctx.lineWidth = 1.3;
        const a = ctx.globalAlpha; ctx.globalAlpha = a * 0.55;
        ctx.beginPath(); ctx.arc(x, y, r + 4.5, 0, Math.PI * 2); ctx.stroke();
        ctx.globalAlpha = a;
      }
      ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fillStyle = col; ctx.fill();
      ctx.lineWidth = 2.5; ctx.strokeStyle = o.palette === "night" ? NIGHT.plate : C.paper; ctx.stroke();
      if (it === selected) { ctx.lineWidth = 1.5; ctx.strokeStyle = col; ctx.beginPath(); ctx.arc(x, y, r + 7, 0, Math.PI * 2); ctx.stroke(); }
    });
    ctx.globalAlpha = 1;
  }

  function drawLabels(rk, top, fg, isDim) {
    const placed = [], boxOf = {};
    const overlaps = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
    const L = o.inset.l, inView = (x, y) => x > L && x < W - o.inset.r && y > o.inset.t && y < H - o.inset.b;
    const pin = o.marker === "pin", markR = pin ? 14 : 10;
    for (const it of items) { const [x, y] = toScreen(it.bx, it.by); placed.push({ x: x - markR, y: y - markR, w: markR * 2, h: markR * 2, mark: true }); }
    labelBoxes = [];
    ctx.textBaseline = "middle"; ctx.textAlign = "left"; ctx.lineJoin = "round";
    const small = W < 600, size = small ? 12 : 13;

    // Place names (not on the round plate, which names places on its rim).
    if (!disc && o.labels !== "none") {
      for (const g of GROUPS) {
        const pts = items.filter((i) => i.group === g).map((i) => toScreen(i.bx, i.by));
        const cx = pts.reduce((s, p) => s + p[0], 0) / pts.length, topY = Math.min(...pts.map((p) => p[1]));
        ctx.font = `700 ${small ? 13 : 15}px ${FONT}`;
        const w = ctx.measureText(groups[g].label).width, h = 20;
        const x = Math.min(Math.max(cx - w / 2, L + 8), W - o.inset.r - w - 8), y = topY - (pin ? 36 : 30) - h / 2;
        if (!inView(x + w / 2, y + h / 2)) continue;
        ctx.globalAlpha = (scores ? 0.55 : fg && fg !== g ? 0.45 : 1) * reveal;
        ctx.lineWidth = 5; ctx.strokeStyle = C.plate; ctx.strokeText(groups[g].label, x, y + h / 2);
        ctx.fillStyle = C.g[g]; ctx.fillText(groups[g].label, x, y + h / 2);
        const box = { x: x - 4, y, w: w + 8, h, group: g };
        labelBoxes.push(box); placed.push(box);
      }
    }

    const place = (w, h, px, py, gap) => {
      const opts = [[px + gap, py - h / 2], [px - gap - w, py - h / 2], [px - w / 2, py - gap - h + 2], [px - w / 2, py + gap - 2]];
      let best = null, bestCost = Infinity;
      for (const [x, y] of opts) {
        const box = { x, y, w, h };
        let c = x < L + 4 || x + w > W - o.inset.r - 4 || y < o.inset.t + 4 || y + h > H - o.inset.b - 4 ? 100 : 0;
        for (const p of placed) if (overlaps(box, p)) c += p.mark ? 3 : 10;
        if (c < bestCost) { bestCost = c; best = box; }
      }
      return [best, bestCost];
    };
    const tag = (it, box, rank, strong) => {
      ctx.globalAlpha = reveal;
      ctx.fillStyle = C.paper; ctx.strokeStyle = strong ? C.g[it.group] : o.marker === "pill" ? C.g[it.group] : C.paper; ctx.lineWidth = strong ? 1.5 : 1;
      ctx.beginPath(); ctx.roundRect(box.x, box.y, box.w, box.h, box.h / 2 > 8 ? 6 : box.h / 2); ctx.fill(); ctx.stroke();
      let x = box.x + 7;
      if (rank) { ctx.fillStyle = `rgb(${C.glow})`; ctx.font = `700 ${size}px ${FONT}`; ctx.fillText(String(rank), x, box.y + box.h / 2 + 0.5); x += ctx.measureText(String(rank)).width + 7; }
      ctx.fillStyle = C.ink; ctx.font = `${strong || it === selected ? 700 : 500} ${size}px ${FONT}`;
      ctx.fillText(it.title, x, box.y + box.h / 2 + 0.5);
    };

    // Tags that must show: search results, the selection and its neighbours.
    const important = [];
    if (scores) for (const [it] of rk.slice(0, 4)) important.push(it);
    if (selected) { important.push(selected); for (const id of selected.near) important.push(byId[id]); }
    const seen = new Set();
    for (const it of important) {
      if (seen.has(it.id)) continue;
      seen.add(it.id);
      const [px, py] = toScreen(it.bx, it.by);
      if (!inView(px, py)) continue;
      const rank = top.get(it.id);
      ctx.font = `700 ${size}px ${FONT}`;
      const nw = rank ? ctx.measureText(String(rank)).width + 7 : 0;
      ctx.font = `${it === selected ? 700 : 500} ${size}px ${FONT}`;
      const w = nw + ctx.measureText(it.title).width + 14, h = 24;
      const [best, cost] = place(w, h, px, py, markR + 5);
      if (cost >= 100) continue;
      best.item = it; placed.push(best); labelBoxes.push(best); boxOf[it.id] = best;
      tag(it, best, rank, false);
    }

    // Everything else, where there is room. Pills are tags; the other styles plain names.
    const plain = o.labels === "all" || o.marker === "pill";
    if (plain && !(small && view.s < 1.5)) {
      ctx.font = `500 ${size}px ${FONT}`;
      for (const it of items) {
        if (seen.has(it.id)) continue;
        const [px, py] = toScreen(it.bx, it.by);
        if (!inView(px, py)) continue;
        const pill = o.marker === "pill";
        const w = ctx.measureText(it.title).width + (pill ? 14 : 6), h = pill ? 22 : 18;
        const [best, cost] = place(w, h, px, py, pill ? markR : markR + 1);
        if (cost > 0) continue;
        best.item = it; placed.push(best); labelBoxes.push(best); boxOf[it.id] = best;
        const dim = isDim(it) ? 0.35 : 0.92;
        if (pill) { ctx.save(); ctx.globalAlpha = dim * reveal; tag(it, best, null, false); ctx.restore(); continue; }
        ctx.globalAlpha = dim * reveal;
        ctx.lineWidth = 4; ctx.strokeStyle = C.plate; ctx.strokeText(it.title, best.x + 3, best.y + h / 2 + 0.5);
        ctx.fillStyle = C.ink; ctx.fillText(it.title, best.x + 3, best.y + h / 2 + 0.5);
      }
    }

    // Hover never moves a name; it draws a highlighted tag over the existing one.
    if (hovered) {
      const [px, py] = toScreen(hovered.bx, hovered.by);
      ctx.font = `700 ${size}px ${FONT}`;
      const w = ctx.measureText(hovered.title).width + 14, h = 24, b = boxOf[hovered.id];
      let x, y;
      if (b) { x = b.x + b.w / 2 < px ? b.x + b.w - w : b.x; y = b.y + b.h / 2 - h / 2; }
      else { x = px + markR + 5; y = py - h / 2; if (x + w > W - 4) x = px - markR - 5 - w; }
      x = Math.min(Math.max(x, 4), W - w - 4);
      tag(hovered, { x, y, w, h }, top.get(hovered.id), true);
    }
    ctx.globalAlpha = 1;
  }

  // Round plate: each place named outside the rim, with its headline and a leader line.
  function drawRim(fg) {
    rimBoxes = [];
    const small = W < 600;
    for (const g of GROUPS) {
      const pts = items.filter((i) => i.group === g).map((i) => toScreen(i.bx, i.by));
      let gx = pts.reduce((s, p) => s + p[0], 0) / pts.length, gy = pts.reduce((s, p) => s + p[1], 0) / pts.length;
      const a = Math.atan2(gy - disc.y, gx - disc.x);
      const inside = Math.hypot(gx - disc.x, gy - disc.y) < disc.r;
      const ex = disc.x + Math.cos(a) * (disc.r + 6), ey = disc.y + Math.sin(a) * (disc.r + 6);
      const lx = disc.x + Math.cos(a) * (disc.r + (small ? 16 : 30)), ly = disc.y + Math.sin(a) * (disc.r + (small ? 16 : 30));
      ctx.globalAlpha = (fg && fg !== g ? 0.45 : 1) * reveal;
      ctx.strokeStyle = C.g[g]; ctx.lineWidth = 1;
      ctx.beginPath(); if (inside) ctx.moveTo(gx, gy); else ctx.moveTo(ex, ey); ctx.lineTo(ex, ey); ctx.lineTo(lx, ly); ctx.stroke();
      const align = Math.cos(a) < -0.25 ? "right" : Math.cos(a) > 0.25 ? "left" : "center";
      const tx = lx + Math.cos(a) * 6, ty = ly + Math.sin(a) * 10;
      ctx.textAlign = align; ctx.textBaseline = "middle";
      ctx.font = `700 ${small ? 12 : 15}px ${FONT}`; ctx.fillStyle = C.g[g];
      ctx.fillText(groups[g].label, tx, ty);
      const w = ctx.measureText(groups[g].label).width;
      if (!small && groups[g].headline) { ctx.font = `400 13px ${FONT}`; ctx.fillStyle = C.muted; ctx.fillText(groups[g].headline, tx, ty + 18); }
      const x = align === "right" ? tx - w : align === "center" ? tx - w / 2 : tx;
      rimBoxes.push({ x: x - 4, y: ty - 12, w: w + 8, h: small ? 24 : 40, group: g });
    }
    ctx.textAlign = "left";
  }

  // --- camera ----------------------------------------------------------------------------------
  let camAnim = 0;
  function moveTo(target, duration = 650) {
    const from = { ...view }, id = ++camAnim;
    if (still.matches) { view = target; draw(); return; }
    const start = performance.now();
    const tick = (now) => {
      if (id !== camAnim) return;
      const t = Math.min(1, (now - start) / duration), e = 1 - (1 - t) ** 3;
      view = { s: from.s + (target.s - from.s) * e, x: from.x + (target.x - from.x) * e, y: from.y + (target.y - from.y) * e };
      draw();
      if (t < 1) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  }
  function fitView(its, maxScale = 2, avoidLeft = 0) {
    const l = Math.min(...its.map((i) => i.bx)), r = Math.max(...its.map((i) => i.bx));
    const t = Math.min(...its.map((i) => i.by)), b = Math.max(...its.map((i) => i.by));
    const pad = W < 600 ? 70 : 140;
    const fl = Math.max(free.l, avoidLeft);
    const s = Math.max(1, Math.min(maxScale, (free.r - fl - pad) / Math.max(r - l, 1), (free.b - free.t - pad) / Math.max(b - t, 1)));
    return { s, x: (fl + free.r) / 2 - ((l + r) / 2) * s, y: (free.t + free.b) / 2 - ((t + b) / 2) * s };
  }
  function zoomBy(f, cx = (free.l + free.r) / 2, cy = (free.t + free.b) / 2) {
    const s = Math.min(5, Math.max(0.7, view.s * f)), k = s / view.s;
    moveTo({ s, x: cx - (cx - view.x) * k, y: cy - (cy - view.y) * k }, 350);
  }

  let glowAnim = 0;
  function glowTo(target) {
    const from = glowField.slice(), id = ++glowAnim;
    if (still.matches) { glowField = target; draw(); return; }
    const start = performance.now();
    const tick = (now) => {
      if (id !== glowAnim) return;
      const t = Math.min(1, (now - start) / 550), e = 1 - (1 - t) ** 3;
      for (let n = 0; n < from.length; n++) glowField[n] = from[n] + (target[n] - from[n]) * e;
      draw();
      if (t < 1) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  }

  // --- pointer -----------------------------------------------------------------------------------
  function hit(x, y) {
    let best = null, bd = o.marker === "pin" ? 24 : 22;
    for (const it of items) {
      const [sx, sy] = toScreen(it.bx, it.by), d = Math.hypot(sx - x, sy - y);
      if (d < bd) { bd = d; best = it; }
    }
    if (best) return { item: best };
    for (const b of [...labelBoxes, ...rimBoxes]) if (x >= b.x && x <= b.x + b.w && y >= b.y && y <= b.y + b.h) return b.item ? { item: b.item } : { group: b.group };
    return null;
  }
  const local = (e) => { const b = canvas.getBoundingClientRect(); return [e.clientX - b.left, e.clientY - b.top]; };
  let drag = null;
  canvas.style.touchAction = "pan-y";
  canvas.addEventListener("pointerdown", (e) => {
    const [x, y] = local(e);
    drag = { x, y, vx: view.x, vy: view.y, moved: false };
    if (e.pointerType === "mouse") canvas.setPointerCapture(e.pointerId);
  });
  canvas.addEventListener("pointermove", (e) => {
    const [x, y] = local(e);
    if (drag && e.pointerType === "mouse" && e.buttons) {
      if (Math.hypot(x - drag.x, y - drag.y) > 4) drag.moved = true;
      if (drag.moved) {
        camAnim++;
        view = { ...view, x: drag.vx + x - drag.x, y: drag.vy + y - drag.y };
        canvas.style.cursor = "grabbing";
        draw();
        return;
      }
    }
    const h = hit(x, y);
    canvas.style.cursor = h ? "pointer" : "grab";
    const it = h && h.item ? h.item : null;
    if (it !== hovered) { hovered = it; draw(); emit("hover", it); }
  });
  canvas.addEventListener("pointerup", (e) => {
    const d = drag; drag = null;
    canvas.style.cursor = "grab";
    if (!d || d.moved) return;
    const h = hit(...local(e));
    if (h && h.item) emit("select", h.item);
    else if (h && h.group) emit("group", h.group);
  });
  canvas.addEventListener("pointerleave", () => { if (hovered) { hovered = null; draw(); emit("hover", null); } });
  canvas.addEventListener("dblclick", (e) => { const [x, y] = local(e); zoomBy(1.8, x, y); });
  canvas.addEventListener("wheel", (e) => {
    if (!e.ctrlKey && !e.metaKey) return;   // plain scrolling still scrolls the page
    e.preventDefault();
    const [x, y] = local(e);
    zoomBy(e.deltaY < 0 ? 1.25 : 0.8, x, y);
  }, { passive: false });

  // --- lifecycle ------------------------------------------------------------------------------------
  function rebuild() { readColours(); layout(); draw(); }
  readColours();
  layout();
  let lastSize = `${W}x${H}`;
  const ro = new ResizeObserver(() => {
    const b = canvas.getBoundingClientRect();
    if (`${b.width}x${b.height}` !== lastSize) { lastSize = `${b.width}x${b.height}`; const v = { focus, selected }; rebuild(); restore(v); }
  });
  ro.observe(canvas);
  const restore = (v) => { if (v.selected) api.select(v.selected, false); else if (v.focus) api.focusGroup(v.focus, false); };
  const dark = matchMedia("(prefers-color-scheme: dark)");
  dark.addEventListener("change", rebuild);
  (document.fonts ? document.fonts.ready : Promise.resolve()).then(() => {
    if (still.matches) { draw(); return; }
    const start = performance.now();
    reveal = 0;
    const tick = (now) => { const t = Math.min(1, (now - start) / 900); reveal = 1 - (1 - t) ** 3; draw(); if (t < 1) requestAnimationFrame(tick); };
    requestAnimationFrame(tick);
  });

  const api = {
    items, groups, byId,
    on(name, f) { listeners[name].push(f); return api; },
    focusGroup(g, animate = true) {
      focus = g; selected = null;
      const target = g ? fitView(items.filter((i) => i.group === g), 1.8) : { s: 1, x: 0, y: 0 };
      if (animate) moveTo(target); else { view = target; draw(); }
    },
    // avoidLeft: keep the selection clear of a card covering the map's left edge.
    select(it, animate = true, avoidLeft = 0) {
      selected = it; focus = null;
      const target = it ? fitView([it, ...it.near.map((id) => byId[id])], 1.9, avoidLeft) : { s: 1, x: 0, y: 0 };
      if (animate) moveTo(target); else { view = target; draw(); }
    },
    setScores(s) {
      scores = s; selected = null; focus = null;
      glowTo(s ? queryField(s) : new Float32Array(GW * GH));
      if (s) moveTo(fitView(ranked().slice(0, 4).map(([it]) => it), 1.6));
    },
    hover(it) { hovered = it; draw(); },
    reset() { selected = null; focus = null; if (scores) { scores = null; glowTo(new Float32Array(GW * GH)); } moveTo({ s: 1, x: 0, y: 0 }); },
    zoomBy,
    gridRef,
    screenOf(it) { return toScreen(it.bx, it.by); },
    set(opts) { Object.assign(o, opts); rebuild(); },
    get state() { return { selected, focus, scores, view }; },
    redraw: draw,
  };
  return api;
}

// Search: cosine similarity of embeddings plus a bonus for matching words.
const STOP = new Set(["the", "and", "for", "with", "how", "what", "you", "your", "are", "was", "who", "did", "have", "has", "any", "about"]);
const words = (s) => (s.toLowerCase().match(/[a-z0-9+#]+/g) || []).filter((w) => w.length > 2 && !STOP.has(w));
export function createSearch(data) {
  const { items, groups, queries, model } = data;
  const full = items.map((it) => `${it.title} ${it.text} ${groups[it.group].label}`.toLowerCase());
  const hay = full.map((t) => words(t));
  // Word matches are weighted by rarity (inverse document frequency), so a word that appears in
  // most items, like "learning", counts for little and a distinctive one counts for a lot.
  const has = (n, w) => hay[n].some((x) => x === w || (w.length > 3 && x.startsWith(w)));
  const idf = (w) => Math.log((items.length + 1) / (1 + items.filter((_, n) => has(n, w)).length));
  let embedder = null;
  const dot = (a, b) => a.reduce((s, x, i) => s + x * b[i], 0);
  async function embed(text) {
    const preset = queries.find((q) => q.text.toLowerCase() === text.toLowerCase());
    if (preset) return preset.v;
    embedder ||= (async () => {
      const { pipeline } = await import("https://cdn.jsdelivr.net/npm/@huggingface/transformers@3.7.6");
      return pipeline("feature-extraction", model, { dtype: "q8" });
    })();
    try {
      const out = await (await embedder)(text, { pooling: "mean", normalize: true });
      return Array.from(out.data);
    } catch { embedder = null; return null; }
  }
  return {
    suggestions: queries,
    async score(text) {
      const q = words(text), v = await embed(text), phrase = text.toLowerCase().trim();
      const weights = q.map(idf), total = weights.reduce((t, x) => t + x, 0) || 1;
      return items.map((it, n) => {
        const lexical = q.length ? weights.reduce((t, x, k) => t + (has(n, q[k]) ? x : 0), 0) / total : 0;
        // The whole query appearing as a phrase ("computer vision") is strong evidence.
        const exact = q.length > 1 && full[n].includes(phrase) ? 0.15 : 0;
        return (v ? dot(it.v, v) : 0) + 0.3 * lexical + exact;
      });
    },
  };
}
