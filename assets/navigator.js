// A small graph of the work for navigating the page: each place is a soft region, each piece of
// work a node, and lines join similar work (see tools/build-map.mjs for the rule). It highlights
// the place being read, shows a node's lines on hover, and reports clicks. Colours come from the
// page's CSS variables, so it follows the theme.
//
//   const nav = createNavigator(canvas, { data, mini: false });
//   nav.on("select", (item) => …); nav.on("group", (g) => …); nav.on("hover", (h) => …);
//   nav.setFocus("face"); nav.setScores(scores | null); nav.select(item | null); nav.linked(id);

const FONT = '"Source Serif 4", Georgia, serif';

export function createNavigator(canvas, { data, mini = false, ...initial } = {}) {
  const items = data.items, groups = data.groups, KEYS = Object.keys(groups);
  const byId = Object.fromEntries(items.map((i) => [i.id, i]));
  const ctx = canvas.getContext("2d");
  const listeners = { select: [], group: [], hover: [] };
  const emit = (k, v) => listeners[k].forEach((f) => f(v));
  const opts = { placeNames: !mini, itemNames: !mini, keyNames: !mini, fs: mini ? 10 : 12.5, ...initial };
  let focus = null, scores = null, hover = -1, selected = -1, W = 0, H = 0, P = [], labelBoxes = [];

  const colours = () => {
    const cs = getComputedStyle(canvas), v = (n) => cs.getPropertyValue(n).trim();
    const c = { plate: v("--plate"), paper: v("--paper"), ink: v("--ink"), muted: v("--muted"), dim: v("--dim") || v("--rule") };
    for (const g of KEYS) c[g] = v(`--g-${g}`);
    return c;
  };
  // The lines, from the map build. Each is faded by how similar its two points are, ranked among lines
  // of its own kind (inside a place / between places): the weakest keeps 60% of the normal opacity
  // and the strongest is drawn 1.8 times as thick, so every line stays visible.
  const LINKS = (data.links || []).map(([i, j, s]) => ({ i, j, s, same: items[i].group === items[j].group }));
  for (const same of [true, false]) {
    const e = LINKS.filter((l) => l.same === same).sort((a, b) => a.s - b.s);
    e.forEach((l, k) => { const r = e.length > 1 ? k / (e.length - 1) : 1; l.f = 0.6 + 0.4 * r; l.w = 1 + 0.8 * r; });
  }
  const linkedTo = items.map((_, n) => LINKS.flatMap((l) => (l.i === n ? [l.j] : l.j === n ? [l.i] : [])));
  const isOn = (g) => !focus || g === focus;
  const colourFor = (C, g) => (isOn(g) ? C[g] : C.dim);

  // The whole map is always in view.
  const xs = items.map((i) => i.x), ys = items.map((i) => i.y);
  const box = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  function layout() {
    const pad = mini ? 14 : Math.max(26, Math.min(W, H) * 0.08);
    const top = opts.placeNames ? pad + opts.fs : pad;
    const [x0, x1, y0, y1] = box;
    const sx = (W - pad * 2) / (x1 - x0 || 1), sy = (H - pad - top) / (y1 - y0 || 1);
    const s = Math.min(sx, sy * 1.3), t = Math.min(sy, sx * 1.3);
    const cx = W / 2 - ((x0 + x1) / 2) * s, cy = (top + H - pad) / 2 - ((y0 + y1) / 2) * t;
    P = items.map((it) => [cx + it.x * s, cy + it.y * t]);
  }

  function hull(pts) {
    const p = [...pts].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    if (p.length < 3) return p;
    const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
    const lo = [], up = [];
    for (const q of p) { while (lo.length >= 2 && cross(lo.at(-2), lo.at(-1), q) <= 0) lo.pop(); lo.push(q); }
    for (const q of p.reverse()) { while (up.length >= 2 && cross(up.at(-2), up.at(-1), q) <= 0) up.pop(); up.push(q); }
    return lo.slice(0, -1).concat(up.slice(0, -1));
  }
  const centre = (g) => { const ps = P.filter((_, n) => items[n].group === g); return [ps.reduce((s, p) => s + p[0], 0) / ps.length, ps.reduce((s, p) => s + p[1], 0) / ps.length, Math.min(...ps.map((p) => p[1]))]; };
  // With a search, rank decides emphasis: the top five are full size and numbered.
  const rankOf = () => { if (!scores) return null; const r = new Array(items.length); items.map((_, n) => n).sort((a, b) => scores[b] - scores[a]).forEach((n, k) => (r[n] = k)); return r; };

  function draw() {
    if (!W || !H) return;
    layout();
    const C = colours(), rank = rankOf(), fs = opts.fs, r = mini ? 3.2 : fs * 0.42;
    // The node whose similar work is shown: the hovered one, else the one last clicked.
    const active = hover >= 0 ? hover : selected;
    const near = active >= 0 ? new Set(linkedTo[active]) : null;   // the hovered point's own lines
    const lit = (n) => !near || n === active || near.has(n);
    ctx.clearRect(0, 0, W, H);
    labelBoxes = [];

    // Regions.
    const pad = mini ? 8 : fs * 1.6;
    for (const g of KEYS) {
      const hp = hull(P.filter((_, n) => items[n].group === g));
      ctx.beginPath();
      if (hp.length === 1) ctx.arc(hp[0][0], hp[0][1], pad * 0.5, 0, Math.PI * 2);
      else hp.forEach(([x, y], k) => (k ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
      ctx.closePath();
      ctx.fillStyle = ctx.strokeStyle = colourFor(C, g); ctx.lineJoin = "round";
      ctx.globalAlpha = (focus === g ? 0.2 : 0.1) * (near ? 0.6 : 1); ctx.lineWidth = pad * 2; ctx.stroke(); ctx.fill();
    }
    ctx.globalAlpha = 1;

    // The lines: solid inside a place, dashed between places.
    for (const { i, j, same, f, w } of LINKS) {
      const a = items[i], b = items[j];
      if (near && (i === active || j === active)) continue;   // drawn below, on top
      const inFocus = focus && (a.group === focus || b.group === focus);
      // While reading, only lines that touch the current place cross between places, so the map
      // stays readable as work is added. With nothing being read, all of them show.
      if (!same && focus && !inFocus) continue;
      const [ax, ay] = P[i], [bx, by] = P[j];
      ctx.beginPath();
      if (same) {
        ctx.moveTo(ax, ay); ctx.lineTo(bx, by); ctx.setLineDash([]);
        ctx.strokeStyle = colourFor(C, a.group); ctx.globalAlpha = (focus && !inFocus ? 0.45 : 0.9) * f; ctx.lineWidth = (mini ? 1.2 : 1.8) * w;
      } else {
        const mx = (ax + bx) / 2 - (by - ay) * 0.15, my = (ay + by) / 2 + (bx - ax) * 0.15;
        ctx.moveTo(ax, ay); ctx.quadraticCurveTo(mx, my, bx, by); ctx.setLineDash(mini ? [2, 3] : [3, 5]);
        ctx.strokeStyle = inFocus ? C.ink : C.muted; ctx.globalAlpha = (inFocus ? 0.5 : focus ? 0.18 : 0.55) * f; ctx.lineWidth = (mini ? 1 : 1.2) * w;
      }
      if (near) ctx.globalAlpha *= 0.3;
      else if (rank) ctx.globalAlpha *= 0.8;
      ctx.stroke();
    }
    ctx.setLineDash([]); ctx.globalAlpha = 1;
    // The active node's links to its most similar work, solid and on top.
    if (near) {
      const [ax, ay] = P[active];
      for (const j of near) {
        const [bx, by] = P[j], mx = (ax + bx) / 2 - (by - ay) * 0.12, my = (ay + by) / 2 + (bx - ax) * 0.12;
        ctx.beginPath(); ctx.moveTo(ax, ay); ctx.quadraticCurveTo(mx, my, bx, by);
        ctx.strokeStyle = C.ink; ctx.globalAlpha = 0.85; ctx.lineWidth = mini ? 1.4 : 2; ctx.stroke();
      }
      ctx.globalAlpha = 1;
    }

    // Nodes.
    items.forEach((it, n) => {
      const [x, y] = P[n];
      if (x < -20 || x > W + 20 || y < -20 || y > H + 20) return;
      let rr = focus === it.group ? r * 1.3 : r, col = colourFor(C, it.group);
      if (rank) { rr = rank[n] < 5 ? r * 1.5 : r * 0.8; col = rank[n] < 5 ? C[it.group] : C.dim; }
      if (near) { col = lit(n) ? C[it.group] : C.dim; if (n === active) rr = r * 1.6; else if (near.has(n)) rr = r * 1.3; }
      ctx.fillStyle = col; ctx.beginPath(); ctx.arc(x, y, rr, 0, Math.PI * 2); ctx.fill();
      ctx.lineWidth = mini ? 1 : 2; ctx.strokeStyle = C.paper; ctx.stroke();
      if (rank && rank[n] < 5 && !mini && !near) {
        ctx.fillStyle = C.paper; ctx.font = `700 ${fs * 0.8}px ${FONT}`; ctx.textAlign = "center"; ctx.textBaseline = "middle";
        ctx.fillText(String(rank[n] + 1), x, y + 0.5); ctx.textAlign = "left";
      }
    });

    ctx.textBaseline = "middle"; ctx.lineJoin = "round";
    const placed = [];
    const free = (b) => b.x > 1 && b.x + b.w < W - 1 && b.y > 1 && b.y + b.h < H - 1 && !placed.some((q) => b.x < q.x + q.w && q.x < b.x + b.w && b.y < q.y + q.h && q.y < b.y + b.h);
    // A label may not cover another point either, so names never sit on top of the dots they name.
    const onNode = (b, own) => P.some(([x, y], m) => m !== own && x > b.x - r && x < b.x + b.w + r && y > b.y - r && y < b.y + b.h + r);
    const label = (t, px, py, weight, size, colour, own = -1) => {
      ctx.font = `${weight} ${size}px ${FONT}`;
      const w = ctx.measureText(t).width, h = size * 1.4, d = r * 2.2;
      const spots = [[px + d, py - h / 2], [px - d - w, py - h / 2], [px - w / 2, py + d], [px - w / 2, py - d - h],
        [px + d, py - h - d * 0.3], [px + d, py + d * 0.3], [px - d - w, py - h - d * 0.3], [px - d - w, py + d * 0.3]];
      for (const [x, y] of spots) {
        const b = { x, y, w, h };
        if (!free(b) || onNode(b, own)) continue;
        placed.push(b);
        ctx.lineWidth = 3.5; ctx.strokeStyle = C.paper; ctx.strokeText(t, x, y + h / 2);
        ctx.fillStyle = colour; ctx.fillText(t, x, y + h / 2);
        return true;
      }
      return false;
    };
    // The active node and its neighbours are named first, so they always get room.
    if (near) {
      label(items[active].title, ...P[active], 700, mini ? 11 : 13, C.ink, active);
      for (const j of near) label(items[j].title, ...P[j], 500, mini ? 10 : 12, C.ink, j);
    }
    // Place names.
    if (opts.placeNames) for (const g of KEYS) {
      const [cx, , top] = centre(g);
      if (cx < -40 || cx > W + 40 || top < -40 || top > H + 40) continue;
      ctx.font = `700 ${fs * 1.08}px ${FONT}`;
      const w = ctx.measureText(groups[g].label).width, x = Math.min(Math.max(cx - w / 2, 4), W - w - 4), y = Math.max(fs, top - pad - fs * 0.6);
      const b = { x, y: y - fs * 0.8, w, h: fs * 1.6 };
      if (near && !free(b)) continue;
      placed.push(b); labelBoxes.push({ ...b, g });
      ctx.lineWidth = 4; ctx.strokeStyle = C.paper; ctx.strokeText(groups[g].label, x, y);
      ctx.fillStyle = isOn(g) ? C[g] : C.muted; ctx.globalAlpha = near ? 0.6 : 1; ctx.fillText(groups[g].label, x, y); ctx.globalAlpha = 1;
    }
    // With nothing singled out, the main piece of work in each place is named.
    if (opts.keyNames && !focus && !rank && !near) items.forEach((it, n) => {
      if (it.key) label(it.title, ...P[n], 600, fs * 0.92, C.ink, n);
    });
    // Names of the place being read.
    if (opts.itemNames && focus && !rank && !near) items.forEach((it, n) => {
      if (it.group === focus) label(it.title, ...P[n], 500, mini ? 10.5 : fs * 0.95, C.ink, n);
    });
  }

  function resize() {
    const b = canvas.getBoundingClientRect(), dpr = Math.min(2, devicePixelRatio || 1);
    if (!b.width || !b.height) return;
    // Drawn in units of the page at its normal text size, so the map scales with the page.
    const k = parseFloat(getComputedStyle(document.documentElement).fontSize) / 16 || 1;
    W = b.width / k; H = b.height / k;
    canvas.width = Math.round(b.width * dpr); canvas.height = Math.round(b.height * dpr);
    ctx.setTransform(dpr * k, 0, 0, dpr * k, 0, 0);
    draw();
  }
  new ResizeObserver(resize).observe(canvas);
  matchMedia("(prefers-color-scheme: dark)").addEventListener("change", () => draw());

  const local = (e) => { const b = canvas.getBoundingClientRect(); return [(e.clientX - b.left) * (W / b.width), (e.clientY - b.top) * (H / b.height)]; };
  function nearest(x, y) {
    let best = -1, bd = mini ? 14 : 16;
    P.forEach(([u, v], n) => { const d = Math.hypot(u - x, v - y); if (d < bd) { bd = d; best = n; } });
    return best;
  }
  canvas.addEventListener("pointermove", (e) => {
    const [x, y] = local(e), n = nearest(x, y), onLabel = labelBoxes.some((b) => x >= b.x && x <= b.x + b.w && y >= b.y && y <= b.y + b.h);
    canvas.style.cursor = n >= 0 || onLabel ? "pointer" : "default";
    if (n !== hover) { hover = n; draw(); }
    emit("hover", n >= 0 ? { item: items[n], clientX: e.clientX, clientY: e.clientY } : null);
  });
  canvas.addEventListener("pointerleave", () => { if (hover >= 0) { hover = -1; draw(); } emit("hover", null); });
  canvas.addEventListener("click", (e) => {
    const [x, y] = local(e), n = nearest(x, y);
    if (n >= 0) { selected = n; draw(); return emit("select", items[n]); }
    const lb = labelBoxes.find((b) => x >= b.x && x <= b.x + b.w && y >= b.y && y <= b.y + b.h);
    if (lb) return emit("group", lb.g);
    let best = null, bd = mini ? 40 : 60;
    P.forEach(([u, v], k) => { const d = Math.hypot(u - x, v - y); if (d < bd) { bd = d; best = items[k].group; } });
    if (best) emit("group", best);
  });

  resize();
  return {
    on(k, f) { listeners[k].push(f); return this; },
    setFocus(g) {
      if (g === focus) return;
      focus = g;
      if (selected >= 0 && items[selected].group !== g) selected = -1;
      draw();
    },
    select(it) { selected = it ? items.indexOf(it) : -1; draw(); },
    linked(id) { const n = items.findIndex((i) => i.id === id); return n < 0 ? [] : linkedTo[n].map((k) => items[k].id); },
    setScores(s) { scores = s; if (s) selected = -1; draw(); },
  };
}
