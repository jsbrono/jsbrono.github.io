// One figure on the home page. Lookups are scoped to the figure's root, so figures cannot clash.
export default async function init(root) {
  const $ = (k) => root.querySelector(`[data-el="${k}"]`);
  const data = await (await fetch(new URL("../data/face/face-data.json", import.meta.url))).json();
  const sprite = new Image(); sprite.src = new URL("../data/face/faces.jpg", import.meta.url).href;
  await sprite.decode();
  const css = (n) => getComputedStyle(document.documentElement).getPropertyValue(n).trim();
  const still = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
  const pct = (x) => `${(x * 100).toFixed(1)}%`;

  function setup(canvas) {
    // The height attribute gives the figure's height in CSS pixels; remember it before the canvas's
    // pixel size overwrites it. Heights are in rem-scaled units so the page scales on wide screens.
    const h = +(canvas.dataset.h ||= canvas.getAttribute("height")) * (parseFloat(getComputedStyle(document.documentElement).fontSize) / 16);
    const dpr = Math.min(2, devicePixelRatio || 1), w = canvas.clientWidth;
    canvas.style.height = `${h}px`;
    canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr);
    const ctx = canvas.getContext("2d"); ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    return [ctx, w, h];
  }

  {
    const canvas = $("explorer"), tip = $("ftip");
    const tipCtx = $("ftipimg").getContext("2d");
    const T = data.thumb, cols = data.cols, n = data.photos.length;
    const hue = (p) => `hsl(${(p * 360 / data.people.length) % 360} 60% 50%)`;
    let model = "resnet18-triplet", from = null, t = 1, hover = -1, P = [];
    let xy = data.layouts[model].xy.map((p) => p.slice());
    function stats() {
      const L = data.layouts[model];
      $("explorer-stats").innerHTML = `<div><b>${L.within.toFixed(2)}</b><span>average similarity, same person</span></div><div><b>${L.between.toFixed(2)}</b><span>average similarity, different people</span></div><div><b>${(L.within - L.between).toFixed(2)}</b><span>gap between them</span></div>`;
    }
    function draw() {
      const [ctx, W, H] = setup(canvas);
      const pad = 34, r = Math.max(11, Math.min(18, W / 52));
      P = xy.map(([x, y]) => [pad + x * (W - 2 * pad), pad + y * (H - 2 * pad)]);
      const who = hover >= 0 ? data.photos[hover] : -1;
      const order = [...Array(n).keys()].sort((a, b) => (data.photos[a] === who) - (data.photos[b] === who));
      for (const i of order) {
        const [x, y] = P[i], mine = data.photos[i] === who, dim = who >= 0 && !mine;
        const rr = i === hover ? r * 1.6 : mine ? r * 1.2 : r;
        ctx.save(); ctx.globalAlpha = dim ? 0.18 : 1;
        ctx.beginPath(); ctx.arc(x, y, rr, 0, Math.PI * 2); ctx.closePath(); ctx.save(); ctx.clip();
        ctx.drawImage(sprite, (i % cols) * T, Math.floor(i / cols) * T, T, T, x - rr, y - rr, rr * 2, rr * 2);
        ctx.restore();
        ctx.lineWidth = mine ? 3 : 2; ctx.strokeStyle = hue(data.photos[i]); ctx.stroke();
        ctx.restore();
      }
    }
    function animate(to) {
      const start = xy.map((p) => p.slice()), t0 = performance.now();
      const step = (now) => {
        const k = still() ? 1 : Math.min(1, (now - t0) / 700), e = k < 0.5 ? 4 * k ** 3 : 1 - (-2 * k + 2) ** 3 / 2;
        xy = start.map(([x, y], i) => [x + (to[i][0] - x) * e, y + (to[i][1] - y) * e]);
        draw();
        if (k < 1) requestAnimationFrame(step);
      };
      requestAnimationFrame(step);
    }
    root.querySelectorAll("[data-model]").forEach((b) => b.addEventListener("click", () => {
      model = b.dataset.model;
      root.querySelectorAll("[data-model]").forEach((x) => x.setAttribute("aria-pressed", String(x === b)));
      stats(); animate(data.layouts[model].xy);
    }));
    canvas.addEventListener("pointermove", (e) => {
      const b = canvas.getBoundingClientRect(), x = e.clientX - b.left, y = e.clientY - b.top;
      let best = -1, bd = 22;
      P.forEach(([u, v], i) => { const d = Math.hypot(u - x, v - y); if (d < bd) { bd = d; best = i; } });
      if (best !== hover) {
        hover = best; draw();
        if (best >= 0) {
          tipCtx.clearRect(0, 0, 144, 144);
          tipCtx.drawImage(sprite, (best % cols) * T, Math.floor(best / cols) * T, T, T, 0, 0, 144, 144);
          $("ftipname").textContent = data.people[data.photos[best]].name;
          tip.style.display = "block";
        } else tip.style.display = "none";
      }
      if (best >= 0) {
        const [px, py] = P[best], tw = tip.offsetWidth;
        tip.style.left = `${Math.min(Math.max(px + 24, 0), b.width - tw)}px`;
        tip.style.top = `${Math.max(py - tip.offsetHeight / 2, 0)}px`;
        if (px + 24 + tw > b.width) tip.style.left = `${px - 24 - tw}px`;
      }
    });
    canvas.addEventListener("pointerleave", () => { hover = -1; tip.style.display = "none"; draw(); });
    new ResizeObserver(draw).observe(canvas);
    stats(); draw();
  }

}
