// One figure on the home page. Lookups are scoped to the figure's root, so figures cannot clash.
export default async function init(fig) {
  const $ = (k) => fig.querySelector(`[data-el="${k}"]`);
  const css = (n) => getComputedStyle(document.documentElement).getPropertyValue(n).trim();
  const FONT = '"Source Serif 4", Georgia, serif';

  try {
    const data = await (await fetch(new URL("../data/cvit/cvit-data.json", import.meta.url))).json();
    const strip = new Image(); strip.src = new URL("../data/cvit/images.png", import.meta.url).href; await strip.decode();
    const root = $("attn"), G = data.grid, N = G * G, SEQ = N + 1, L = data.models.cvit.layers;
    const decode = (b64) => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
    const R = Object.fromEntries(Object.entries(data.models).map(([m, d]) => [m, d.rollout.map(decode)]));
    // A perceptually even dark-to-bright ramp (close to "inferno"), so equal steps in attention look equal.
    const STOPS = ["#000004", "#320a5e", "#781c6d", "#bb3754", "#ed6925", "#fbb61a", "#fcffa4"];
    const ramp = (() => {
      const c = document.createElement("canvas"); c.width = 256; c.height = 1; const x = c.getContext("2d");
      const g = x.createLinearGradient(0, 0, 256, 0); STOPS.forEach((s, i) => g.addColorStop(i / (STOPS.length - 1), s));
      x.fillStyle = g; x.fillRect(0, 0, 256, 1); return x.getImageData(0, 0, 256, 1).data;
    })();
    const names = { cvit: ["Complex ViT", "attention"], vit: ["Real ViT", "attention"] };
    let layer = L;
    const cols = data.labels.map((_, i) => (i >= 5 ? "more" : ""));
    root.innerHTML = `<div class="grid10">
        <div class="rl">Image</div>${data.labels.map((l, i) => `<div class="${cols[i]}"><canvas data-k="img" data-i="${i}" width="96" height="96" aria-label="${data.classes[l]}"></canvas></div>`).join("")}
        <div></div>${data.labels.map((l, i) => `<div class="cl ${cols[i]}" title="${data.classes[l]}">${data.classes[l]}</div>`).join("")}
        ${["cvit", "vit"].map((m) => `<div class="rl">${names[m][0]}<span>${names[m][1]}</span></div>${data.labels.map((_, i) => `<div class="${cols[i]}"><canvas data-k="${m}" data-i="${i}" width="96" height="96"></canvas></div>`).join("")}`).join("")}
      </div>
      <div class="ctl"><label for="cvit-layer">Rolled up through layer <b data-el="lv">${L}</b> of ${L}</label><input type="range" id="cvit-layer" data-el="layer" min="1" max="${L}" value="${L}">
        <span class="scale"><span>less</span><i style="background:linear-gradient(90deg,${STOPS.join(",")})"></i><span>more</span></span></div>`;
    const tmp = document.createElement("canvas"); tmp.width = tmp.height = G;
    const tctx = tmp.getContext("2d");
    function draw() {
      $("lv").textContent = layer;
      root.querySelectorAll("canvas").forEach((c) => {
        const i = +c.dataset.i, k = c.dataset.k, x = c.getContext("2d"), S = c.width;
        x.imageSmoothingEnabled = true; x.imageSmoothingQuality = "high";
        x.globalAlpha = 1; x.drawImage(strip, i * 32, 0, 32, 32, 0, 0, S, S);
        if (k === "img") return;
        // The class token's row of the rollout up to this layer, stretched to the full colour range.
        const base = (layer - 1) * SEQ * N, row = R[k][i].subarray(base, base + N);
        let lo = 255, hi = 0; for (const v of row) { lo = Math.min(lo, v); hi = Math.max(hi, v); }
        const im = tctx.createImageData(G, G);
        for (let p = 0; p < N; p++) { const v = Math.round(((row[p] - lo) / Math.max(1, hi - lo)) * 255); im.data.set([ramp[v * 4], ramp[v * 4 + 1], ramp[v * 4 + 2], 255], p * 4); }
        tctx.putImageData(im, 0, 0);
        // Darken the photo a little so the colours read, then lay the smoothed map over it.
        x.fillStyle = "rgba(0,0,0,0.35)"; x.fillRect(0, 0, S, S);
        x.globalAlpha = 0.62; x.drawImage(tmp, 0, 0, G, G, 0, 0, S, S); x.globalAlpha = 1;
      });
    }
    $("layer").addEventListener("input", (e) => { layer = +e.target.value; draw(); });
    draw();
  } catch (err) {
    console.error(err);
    $("attn").innerHTML = `<p class="viz-failed">The data for this figure is missing.</p>`;
  }
}
