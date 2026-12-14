// One figure on the home page. Lookups are scoped to the figure's root, so figures cannot clash.
import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";

export default function init(root) {
  const $ = (k) => root.querySelector(`[data-el="${k}"]`);

  const css = (n) => getComputedStyle(document.documentElement).getPropertyValue(n).trim();
  const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const stage = $("stage"), hud = $("hud"), flag = $("flag");
  const snapInput = $("snap"), curve = $("curve"), playBtn = $("play");

  // --- scene ------------------------------------------------------------------------------------------
  const renderer = new THREE.WebGLRenderer({ antialias: true });
  renderer.setPixelRatio(Math.min(2, devicePixelRatio || 1));
  renderer.shadowMap.enabled = true;
  stage.prepend(renderer.domElement);
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(40, 1, 0.05, 200);
  camera.up.set(0, 0, 1);
  const controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true; controls.enablePan = false; controls.minDistance = 2; controls.maxDistance = 20;
  scene.add(new THREE.HemisphereLight(0xffffff, 0x8899aa, 1.4));
  const sun = new THREE.DirectionalLight(0xffffff, 1.6);
  sun.castShadow = true; sun.shadow.mapSize.set(1024, 1024);
  Object.assign(sun.shadow.camera, { left: -4, right: 4, top: 4, bottom: -4, near: 0.5, far: 30 });
  scene.add(sun, sun.target);

  // A checkered floor, so walking speed is visible.
  const tile = document.createElement("canvas"); tile.width = tile.height = 128;
  {
    const t = tile.getContext("2d");
    t.fillStyle = "#e9edf3"; t.fillRect(0, 0, 128, 128);
    t.fillStyle = "#dde3ec"; t.fillRect(0, 0, 64, 64); t.fillRect(64, 64, 64, 64);
  }
  const tex = new THREE.CanvasTexture(tile); tex.wrapS = tex.wrapT = THREE.RepeatWrapping; tex.repeat.set(100, 100); tex.colorSpace = THREE.SRGBColorSpace;
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(200, 200), new THREE.MeshStandardMaterial({ map: tex, roughness: 1 }));
  floor.receiveShadow = true; scene.add(floor);

  function setTheme() {
    const bg = new THREE.Color(css("--paper") || "#eef1f5");
    scene.background = bg; scene.fog = new THREE.Fog(bg, 12, 40);
  }
  setTheme();
  matchMedia("(prefers-color-scheme: dark)").addEventListener("change", setTheme);

  // --- robots -----------------------------------------------------------------------------------------
  const cache = {};
  let robot = null, bodies = [], data = null, snap = 0, frames = null, t0 = performance.now(), playing = !still, frameAt = 0;
  const quat = (q) => new THREE.Quaternion(q[1], q[2], q[3], q[0]);   // MuJoCo stores w first

  function build(d) {
    if (robot) scene.remove(robot);
    robot = new THREE.Group(); bodies = [];
    for (let b = 0; b < d.bodies; b++) { const g = new THREE.Group(); bodies.push(g); robot.add(g); }
    const body = new THREE.MeshStandardMaterial({ color: new THREE.Color(css("--g-rl") || "#7b4fb8"), roughness: 0.55, metalness: 0.05 });
    const head = new THREE.MeshStandardMaterial({ color: new THREE.Color(css("--ink") || "#1b2433"), roughness: 0.5 });
    for (const g of d.geoms) {
      const [r, h] = g.size;
      const geo = g.type === "sphere" ? new THREE.SphereGeometry(r, 24, 16) : new THREE.CapsuleGeometry(r, 2 * h, 8, 16).rotateX(Math.PI / 2);
      const mesh = new THREE.Mesh(geo, g.body === 0 ? head : body);
      mesh.position.set(...g.pos); mesh.quaternion.copy(quat(g.quat));
      mesh.castShadow = true;
      bodies[g.body].add(mesh);
    }
    scene.add(robot);
  }

  function pose(i) {
    const n = data.bodies, f = frames.subarray(i * n * 7, (i + 1) * n * 7);
    for (let b = 0; b < n; b++) {
      const o = b * 3, q = n * 3 + b * 4;
      // Frames are stored per body as (x, y, z) for all bodies, then (w, x, y, z) for all bodies.
      bodies[b].position.set(f[o], f[o + 1], f[o + 2]);
      bodies[b].quaternion.set(f[q + 1], f[q + 2], f[q + 3], f[q]);
    }
    const torso = bodies[0].position;
    const shift = torso.clone().sub(controls.target); shift.z = 0;
    controls.target.add(shift); camera.position.add(shift);
    controls.target.z = THREE.MathUtils.lerp(controls.target.z, Math.max(0.4, torso.z * 0.8), 0.1);
    sun.position.set(torso.x - 3, torso.y - 4, 8); sun.target.position.set(torso.x, torso.y, 0);
  }

  function decode(b64) { const s = atob(b64), u = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) u[i] = s.charCodeAt(i); return new Float32Array(u.buffer); }

  function chooseSnap(i) {
    snap = i; snapInput.value = i;
    const s = data.snapshots[i];
    // The export writes positions and quaternions together per body; reorder once into two blocks.
    const raw = decode(s.data), n = data.bodies, out = new Float32Array(raw.length);
    for (let f = 0; f < s.frames; f++) for (let b = 0; b < n; b++) {
      const src = (f * n + b) * 7, dst = f * n * 7;
      out[dst + b * 3] = raw[src]; out[dst + b * 3 + 1] = raw[src + 1]; out[dst + b * 3 + 2] = raw[src + 2];
      out[dst + n * 3 + b * 4] = raw[src + 3]; out[dst + n * 3 + b * 4 + 1] = raw[src + 4]; out[dst + n * 3 + b * 4 + 2] = raw[src + 5]; out[dst + n * 3 + b * 4 + 3] = raw[src + 6];
    }
    frames = out; t0 = performance.now(); frameAt = 0;
    hud.innerHTML = `<span style="color:var(--muted)">${NAME[algo]}, after</span><b>${s.step.toLocaleString("en-GB")} steps</b><span style="color:var(--muted)">Episode return ${Math.round(s.return).toLocaleString("en-GB")} · ${s.distance.toFixed(1)} m in the first ${Math.round(s.frames / data.fps)} s</span>`;
    flag.style.display = "none";
    pose(0); drawCurve();
  }

  const ALGOS = ["sac", "td3", "ppo"], NAME = { sac: "SAC", td3: "TD3", ppo: "PPO" };
  let robotName = "ant", algo = "sac", runs = {};

  async function fetchRun(key) {
    if (!(key in cache)) cache[key] = fetch(new URL(`../data/rl/${key}.json`, import.meta.url)).then((r) => (r.ok ? r.json() : null)).catch(() => null);
    return cache[key];
  }

  async function load(name, wantAlgo = algo) {
    robotName = name;
    root.querySelectorAll('[data-el="robots"] button').forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.r === name)));
    const got = await Promise.all(ALGOS.map((a) => fetchRun(`${name}-${a}`)));
    runs = Object.fromEntries(ALGOS.map((a, i) => [a, got[i]]).filter(([, d]) => d));
    root.querySelectorAll('[data-el="algos"] button').forEach((b) => { b.disabled = !runs[b.dataset.a]; b.title = runs[b.dataset.a] ? "" : "Still training"; });
    const wait = $("wait");
    if (!Object.keys(runs).length) { wait.textContent = "This robot is still training."; wait.style.display = "grid"; if (robot) robot.visible = false; data = null; drawCurve(); return; }
    wait.style.display = "none";
    const step = data ? data.snapshots[snap].step : 1_000_000;
    data = null;
    pick(runs[wantAlgo] ? wantAlgo : Object.keys(runs)[0], step, true);
  }

  function pick(a, step = 0, fresh = false) {
    const keepView = data && !fresh;
    algo = a; data = runs[a];
    root.querySelectorAll('[data-el="algos"] button').forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.a === a)));
    build(data);
    snapInput.max = data.snapshots.length - 1;
    if (!keepView) { camera.position.set(-4.5, -4.5, 2.6); controls.target.set(0, 0, 0.5); }
    let best = 0; data.snapshots.forEach((x, i) => { if (Math.abs(x.step - step) < Math.abs(data.snapshots[best].step - step)) best = i; });
    chooseSnap(best);
  }

  function drawCurve() {
    const dpr = Math.min(2, devicePixelRatio || 1), W = curve.clientWidth, H = curve.clientHeight;
    curve.width = W * dpr; curve.height = H * dpr;
    const ctx = curve.getContext("2d"); ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    if (!data) return;
    // Each algorithm in its own colour: the mean over seeds as a line, and a see-through band from
    // its worst seed to its best. The chosen algorithm is drawn on top.
    const mean = (a) => { const sd = runs[a].seeds; return sd ? sd.steps.map((s, i) => [s, sd.mean[i]]) : runs[a].curve; };
    const all = Object.values(runs).flatMap((d) => d.seeds ? [...d.seeds.hi, ...d.seeds.lo] : d.curve.map((p) => p[1]));
    const top0 = Math.max(...all, 1), mag = Math.pow(10, Math.floor(Math.log10(top0))), step = mag * (top0 / mag > 4 ? 2 : 1);
    const maxStep = 1_000_000, maxY = Math.ceil(top0 / step) * step, minY = Math.min(0, ...all);
    const padL = 46, padR = 44, padB = 20, top = 8;
    const X = (s) => padL + (s / maxStep) * (W - padL - padR), Y = (v) => H - padB - ((Math.max(v, minY) - minY) / (maxY - minY)) * (H - padB - top);
    ctx.font = `12px "Source Serif 4", Georgia, serif`; ctx.fillStyle = css("--muted"); ctx.strokeStyle = css("--rule"); ctx.lineWidth = 1;
    for (const s of [0, 250e3, 500e3, 750e3, 1e6]) { ctx.textAlign = "center"; ctx.fillText(s === 1e6 ? "1M steps" : s ? `${s / 1e3}k` : "0", X(s), H - 4); }
    for (let v = 0; v <= maxY; v += step) { ctx.beginPath(); ctx.moveTo(padL, Y(v)); ctx.lineTo(W - padR, Y(v)); ctx.stroke(); ctx.textAlign = "right"; ctx.fillText(Math.round(v).toLocaleString("en-GB"), padL - 6, Y(v) + 4); }
    const line = (pts) => { ctx.beginPath(); pts.forEach(([s, v], i) => ctx[i ? "lineTo" : "moveTo"](X(s), Y(v))); ctx.stroke(); };
    const order = [...Object.keys(runs).filter((k) => k !== algo), algo];
    for (const a of order) {
      const sd = runs[a].seeds; if (!sd) continue;
      ctx.beginPath();
      sd.steps.forEach((s, i) => ctx[i ? "lineTo" : "moveTo"](X(s), Y(sd.hi[i])));
      for (let i = sd.steps.length - 1; i >= 0; i--) ctx.lineTo(X(sd.steps[i]), Y(sd.lo[i]));
      ctx.closePath(); ctx.fillStyle = css(`--a-${a}`); const dark = matchMedia("(prefers-color-scheme: dark)").matches;
      ctx.globalAlpha = (a === algo ? 0.24 : 0.13) * (dark ? 1.6 : 1); ctx.fill(); ctx.globalAlpha = 1;
    }
    // End labels, pushed apart so they never overlap.
    const labelY = {};
    const ends = order.map((a) => [a, Y(mean(a).at(-1)[1])]).sort((p, q) => p[1] - q[1]);
    ends.forEach(([a, y], i) => { labelY[a] = i ? Math.max(y, labelY[ends[i - 1][0]] + 14) : y; });
    for (const a of order) {
      const on = a === algo, pts = mean(a);
      ctx.strokeStyle = css(`--a-${a}`); ctx.globalAlpha = on ? 1 : 0.75; ctx.lineWidth = on ? 2.25 : 1.5;
      line(pts);
      const [ls] = pts.at(-1);
      ctx.fillStyle = css(`--a-${a}`); ctx.textAlign = "left"; ctx.font = `${on ? 600 : 400} 12px "Source Serif 4", Georgia, serif`;
      ctx.fillText(NAME[a], X(ls) + 8, labelY[a] + 4); ctx.globalAlpha = 1;
    }
    // Snapshots of the replayed run, marked on the chosen algorithm's mean curve.
    const pts = mean(algo);
    for (const [i, s] of data.snapshots.entries()) {
      const v = (pts.find((p) => p[0] >= s.step) || pts.at(-1))[1];
      ctx.beginPath(); ctx.arc(X(s.step), Y(v), i === snap ? 6 : 3.5, 0, Math.PI * 2);
      ctx.fillStyle = i === snap ? css("--ink") : css("--paper"); ctx.fill(); ctx.strokeStyle = i === snap ? css("--ink") : css(`--a-${algo}`); ctx.lineWidth = 2; ctx.stroke();
    }
    const cx = X(data.snapshots[snap].step);
    ctx.strokeStyle = css("--ink"); ctx.globalAlpha = 0.25; ctx.beginPath(); ctx.moveTo(cx, top); ctx.lineTo(cx, H - padB); ctx.stroke(); ctx.globalAlpha = 1;
  }

  curve.addEventListener("click", (e) => {
    if (!data) return;
    const b = curve.getBoundingClientRect(), s = ((e.clientX - b.left - 46) / (b.width - 90)) * 1e6;
    let best = 0; data.snapshots.forEach((x, i) => { if (Math.abs(x.step - s) < Math.abs(data.snapshots[best].step - s)) best = i; });
    chooseSnap(best);
  });
  snapInput.addEventListener("input", () => data && chooseSnap(+snapInput.value));
  $("robots").addEventListener("click", (e) => { const b = e.target.closest("button"); if (b) load(b.dataset.r); });
  $("algos").addEventListener("click", (e) => { const b = e.target.closest("button"); if (b && !b.disabled && data) pick(b.dataset.a, data.snapshots[snap].step); });
  playBtn.addEventListener("click", () => { playing = !playing; playBtn.textContent = playing ? "Pause" : "Play"; t0 = performance.now() - (frameAt / data.fps) * 1000; });
  playBtn.textContent = playing ? "Pause" : "Play";

  function resize() {
    const w = stage.clientWidth, h = stage.clientHeight;
    renderer.setSize(w, h, false); camera.aspect = w / h; camera.updateProjectionMatrix(); drawCurve();
  }
  new ResizeObserver(resize).observe(stage);

  // On the home page the replay is one figure among many: only render while it is on screen.
  let onScreen = true;
  new IntersectionObserver(([e]) => { onScreen = e.isIntersecting; }).observe(stage);
  renderer.setAnimationLoop(() => {
    if (!onScreen) return;
    if (data && frames && robot && robot.visible !== false) {
      const s = data.snapshots[snap];
      if (playing) {
        // Play the episode, hold the last frame for a second (showing a fall if there was one), loop.
        const t = (performance.now() - t0) / 1000, len = s.frames / data.fps;
        if (t > len + 1.2) { t0 = performance.now(); frameAt = 0; flag.style.display = "none"; }
        else { const i = Math.min(s.frames - 1, Math.floor(t * data.fps)); if (i !== frameAt) { frameAt = i; pose(i); } if (t > len && s.fell) flag.style.display = "block"; }
      }
    }
    controls.update(); renderer.render(scene, camera);
  });
  load("ant");
}
