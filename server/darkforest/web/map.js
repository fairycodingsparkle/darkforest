// The galaxy map. Everything a player needs is drawn here in 2D; the WebGPU field behind it is optional.
import { createField } from "./field.js";

const LIGHT = 25, FOV = 0.7, TAN = Math.tan(FOV / 2);
const SD = { hail: 12, beam: 4, struck: 5, scanned: 8, probe_found: 10 };        // bearing errors, from the rules
const INK = {
  sky: { yours: "#a9d6c9", rival: "#d3a2df", unknown: "#cfcbb9", destroyed: "#6d6a66", doubt: "#e0ab4c", risk: "#e2654a", line: "#7f8b8d", text: "#e6e3d8", halo: "#0b0d0e" },
  plate: { yours: "#1d5f52", rival: "#7a2f8c", unknown: "#33342f", destroyed: "#8d897c", doubt: "#8f5d00", risk: "#a92c12", line: "#5d625f", text: "#1c1e1c", halo: "#d8d6cc" },
};
const rgb = hex => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255);
const sub = (a, b) => a.map((v, i) => v - b[i]), dot = (a, b) => a.reduce((t, v, i) => t + v * b[i], 0);
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = a => { const l = Math.hypot(...a); return a.map(v => v / l); };
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

export const kindOf = s => s.status === "yours" ? "yours" : s.status === "destroyed" ? "destroyed" : s.dossier?.owner ? "rival" : "unknown";

export function createMap(root, { onSelect, onStats }) {
  const gpu = root.querySelector("#field"), ink = root.querySelector("#ink"), pins = root.querySelector("#pins"), g = ink.getContext("2d");
  const still = matchMedia("(prefers-reduced-motion: reduce)");
  let field = null, view = null, side = 100, stars = [], cloud = [], pinFor = {}, selected = null, queued = [], dirty = true, theme = "sky", vp = [], eye, axes;
  let touched = false;                                              // until the player moves the camera, keep the whole galaxy in view
  const home = () => ({ x: side / 2, y: side / 2, dist: side * Math.max(1.6, 1.85 * ink.height / ink.width), yaw: 0, pitch: 1.02 });
  let cam = home();

  // ---------- camera ----------
  function look() {
    const { x, y, dist, yaw, pitch } = cam, flat = Math.cos(pitch) * dist, aspect = ink.width / ink.height;
    eye = [x + flat * Math.sin(yaw), y - flat * Math.cos(yaw), Math.sin(pitch) * dist];
    const f = unit(sub([x, y, 0], eye)), r = unit(cross(f, [0, 0, 1])), u = cross(r, f), near = 0.5, far = 4000;
    axes = { f, r, u };
    const V = [r[0], u[0], -f[0], 0, r[1], u[1], -f[1], 0, r[2], u[2], -f[2], 0, -dot(r, eye), -dot(u, eye), dot(f, eye), 1];
    const a = 1 / TAN / aspect, b = 1 / TAN, c = far / (near - far), d = near * far / (near - far);
    vp = [];
    for (let i = 0; i < 16; i += 4) vp.push(a * V[i], b * V[i + 1], c * V[i + 2] + d * V[i + 3], -V[i + 2]);
  }
  const project = (x, y) => {
    const w = vp[3] * x + vp[7] * y + vp[15];
    return w < 0.1 ? null : [((vp[0] * x + vp[4] * y + vp[12]) / w * 0.5 + 0.5) * ink.width, (0.5 - (vp[1] * x + vp[5] * y + vp[13]) / w * 0.5) * ink.height];
  };
  const ground = (cx, cy) => {                                      // the point of the galactic plane under a pixel
    const b = ink.getBoundingClientRect(), nx = ((cx - b.left) / b.width * 2 - 1) * TAN * b.width / b.height, ny = (1 - (cy - b.top) / b.height * 2) * TAN;
    const d = axes.f.map((v, i) => v + axes.r[i] * nx + axes.u[i] * ny);
    return d[2] > -0.05 ? null : [eye[0] - d[0] * eye[2] / d[2], eye[1] - d[1] * eye[2] / d[2]];
  };
  const moved = () => { cam.x = clamp(cam.x, -20, side + 20); cam.y = clamp(cam.y, -20, side + 20); look(); touched = dirty = true; };
  const slide = (from, to) => { if (from && to) { cam.x += from[0] - to[0]; cam.y += from[1] - to[1]; moved(); } };
  const turn = (dx, dy) => { cam.yaw -= dx * 0.006; cam.pitch = clamp(cam.pitch + dy * 0.005, 0.35, 1.5); moved(); };
  const zoom = (k, cx, cy) => { const from = ground(cx, cy); cam.dist = clamp(cam.dist * k, 18, side * 3); look(); slide(from, ground(cx, cy)); moved(); };

  const held = new Map();
  root.addEventListener("pointerdown", e => {
    if (e.target.closest("button")) return;
    held.set(e.pointerId, e); root.setPointerCapture(e.pointerId);
  });
  root.addEventListener("pointermove", e => {
    const was = held.get(e.pointerId);
    if (!was) return;
    const other = [...held.values()].find(p => p.pointerId !== e.pointerId);
    if (other) {
      const span = p => Math.hypot(p.clientX - other.clientX, p.clientY - other.clientY);
      zoom(span(was) / Math.max(1, span(e)), (e.clientX + other.clientX) / 2, (e.clientY + other.clientY) / 2);
    } else if (was.buttons === 2 || e.shiftKey) turn(e.clientX - was.clientX, e.clientY - was.clientY);
    else slide(ground(was.clientX, was.clientY), ground(e.clientX, e.clientY));
    held.set(e.pointerId, e);
  });
  for (const end of ["pointerup", "pointercancel"]) root.addEventListener(end, e => held.delete(e.pointerId));
  root.addEventListener("contextmenu", e => e.preventDefault());
  root.addEventListener("wheel", e => { e.preventDefault(); zoom(Math.exp(e.deltaY * 0.0012), e.clientX, e.clientY); }, { passive: false });

  // ---------- drawing ----------
  const line = (points, color, width = 1, dash = []) => {
    const at = points.map(p => project(...p));
    if (at.includes(null)) return;
    g.beginPath(); at.forEach((p, i) => g[i ? "lineTo" : "moveTo"](...p));
    g.strokeStyle = color; g.lineWidth = width * devicePixelRatio; g.setLineDash(dash.map(d => d * devicePixelRatio)); g.stroke();
  };
  const ring = (p, r, color, width = 1, dash = []) => {
    g.beginPath(); g.arc(p[0], p[1], r * devicePixelRatio, 0, 7);
    g.strokeStyle = color; g.lineWidth = width * devicePixelRatio; g.setLineDash(dash.map(d => d * devicePixelRatio)); g.stroke();
  };
  const spot = (p, r, color) => { g.beginPath(); g.arc(p[0], p[1], r * devicePixelRatio, 0, 7); g.fillStyle = color; g.fill(); };
  const say = (text, p, color) => {
    g.font = `${11 * devicePixelRatio}px Bahnschrift, "DIN Alternate", system-ui, sans-serif`; g.setLineDash([]);
    g.strokeStyle = INK[theme].halo; g.lineWidth = 3 * devicePixelRatio; g.strokeText(text, ...p); g.fillStyle = color; g.fillText(text, ...p);
  };
  const star = id => stars.find(s => s.id === id);
  const lerp = (a, b, q) => [a.x + (b.x - a.x) * q, a.y + (b.y - a.y) * q];

  function paint() {
    const c = INK[theme];
    g.clearRect(0, 0, ink.width, ink.height);
    line([[0, 0], [side, 0], [side, side], [0, side], [0, 0]], c.line + "66");
    for (const e of view?.events ?? []) {
      const from = star(e.heard_at ?? e.star), sd = SD[e.channel ?? e.kind];
      if (e.bearing != null && from && sd) {                        // where a signal may have come from: one standard error each way
        const ray = deg => { const a = deg * Math.PI / 180; return [from.x + Math.cos(a) * side * 1.3, from.y + Math.sin(a) * side * 1.3]; };
        const [o, l, r] = [[from.x, from.y], ray(e.bearing - sd), ray(e.bearing + sd)].map(p => project(...p));
        const color = e.kind === "struck" ? c.risk : c.doubt;
        if (o && l && r) { g.beginPath(); g.moveTo(...o); g.lineTo(...l); g.lineTo(...r); g.closePath(); g.fillStyle = color + "24"; g.fill(); }
        line([[from.x, from.y], ray(e.bearing)], color, 1, [6, 5]);
      }
      if (e.kind === "track") {
        const a = e.heading * Math.PI / 180, p = project(e.x, e.y);
        line([[e.x, e.y], [e.x + Math.cos(a) * e.speed, e.y + Math.sin(a) * e.speed]], c.risk, 1.5);
        if (p) { spot(p, 3, c.risk); say(`${e.size} craft`, [p[0] + 8 * devicePixelRatio, p[1]], c.risk); }
      }
    }
    for (const f of view?.in_flight ?? []) {
      const a = star(f.origin), b = star(f.star);
      if (!a || !b) continue;
      line([[a.x, a.y], [b.x, b.y]], c.yours + "88", 1, [2, 4]);
      const p = project(...lerp(a, b, clamp((view.turn - f.launched) / (f.arrives - f.launched || 1), 0.06, 0.94)));
      if (p) { spot(p, 3, c.yours); say(`${f.kind}, turn ${f.arrives}`, [p[0] + 7 * devicePixelRatio, p[1] - 5 * devicePixelRatio], c.yours); }
    }
    for (const o of queued) {
      const b = star(o.star), a = star(o.origin) ?? star(b?.nearest_own);
      if (a && b) line([[a.x, a.y], [b.x, b.y]], ["strike", "missile", "broadcast"].includes(o.type) ? c.risk : c.text, 1.5, [8, 5]);
    }
    const s = star(selected), near = star(s?.nearest_own);
    if (near) {                                                     // a ruler in light turns
      line([[near.x, near.y], [s.x, s.y]], c.line);
      for (let d = LIGHT; d < s.distance; d += LIGHT) {
        const p = project(...lerp(near, s, d / s.distance));
        if (p) { spot(p, 2, c.text); say(`${d / LIGHT}`, [p[0] + 5 * devicePixelRatio, p[1] - 4 * devicePixelRatio], c.line); }
      }
    }
    for (const s of stars) {
      const p = project(s.x, s.y), pin = pinFor[s.id];
      pin.hidden = !p;
      if (!p) continue;
      const color = c[kindOf(s)];
      pin.style.transform = `translate(${p[0] / devicePixelRatio}px, ${p[1] / devicePixelRatio}px)`;
      if (s.status === "destroyed") ring(p, 4, color, 1, [2, 2]); else spot(p, s.capital ? 4 : 1.5 + s.richness * 0.4, color);
      if (s.status === "yours") ring(p, s.capital ? 9 : 7, color, 1.5);
      if (s.crippled_until || s.decoy_until) ring(p, 12, c.risk, 1, [3, 3]);
      if (kindOf(s) === "rival") ring(p, 8, color, 1.5);
      if (s.odds > 1 && kindOf(s) === "unknown") ring(p, 6 + 2 * Math.min(s.odds, 5), c.doubt, 1.25);
      if (s.id === selected) ring(p, 17, c.text, 1.5);
    }
  }

  // ---------- frames ----------
  let last = 0, clock = 0, told = 0, slow = 0, settling = true;
  function frame(now) {
    requestAnimationFrame(frame);
    const dt = Math.min(0.1, (now - last) / 1000); last = now;
    if (dirty) paint();
    if (field && !field.lost && (!still.matches || dirty || settling)) {
      if (!still.matches) clock += dt;
      const k = still.matches ? 1 : 1 - Math.exp(-dt * 2.5);
      settling = false;
      for (const s of cloud) {
        for (const key of ["spread", "glow", "dead"]) { const d = s.to[key] - s[key]; s[key] += d * k; settling ||= Math.abs(d) > 0.01; }
        s.color = s.color.map((v, i) => v + (s.to.color[i] - v) * k);
      }
      field.draw({ vp, time: clock, side, stars: cloud, owned: cloud.filter(s => s.owned).length, negative: +(theme === "plate"), wave: 0.12, scale: 1 / (2 * TAN * cam.dist) });
      if (!field.timed && field.auto) {                             // without GPU clocks, only ever step down
        slow = dt > 0.022 ? slow + 1 : 0;
        if (slow > 40 && field.rows > 1) { field.rows >>= 1; slow = 0; }
      }
    }
    dirty = false;
    if (now - told > 500) { told = now; onStats(field && !field.lost ? field : null); }
  }
  function resize() {
    const b = root.getBoundingClientRect(), d = Math.min(devicePixelRatio, 2);
    if (!b.width || !b.height) return;
    ink.width = Math.round(b.width * devicePixelRatio); ink.height = Math.round(b.height * devicePixelRatio);
    gpu.width = Math.round(b.width * d); gpu.height = Math.round(b.height * d);
    if (!touched) cam = home();
    field?.resize(); look(); dirty = true;
  }
  new ResizeObserver(resize).observe(root);
  resize();
  createField(gpu, () => { gpu.hidden = true; dirty = true; }).then(f => { field = f; gpu.hidden = !f; dirty = true; if (f) resize(); })
    .catch(e => { console.error(e); gpu.hidden = true; });
  requestAnimationFrame(frame);

  const map = {
    get field() { return field; },
    reset() { touched = false; cam = home(); look(); dirty = true; },
    turn(dx, dy) { turn(dx, dy); },
    zoom(k) { const b = root.getBoundingClientRect(); zoom(k, b.left + b.width / 2, b.top + b.height / 2); },
    theme(name) { theme = name; map.show(view, stars); },
    select(id) { selected = id; for (const [k, p] of Object.entries(pinFor)) p.setAttribute("aria-pressed", k === id); dirty = true; },
    queue(orders) { queued = orders; dirty = true; },
    /** Show a briefing. Each star carries `odds`: how far its average reading stands above an empty star's. */
    show(v, list) {
      const fresh = v?.galaxy_size !== view?.galaxy_size || v?.game !== view?.game;
      view = v; stars = list;
      if (v && fresh) { side = v.galaxy_size; map.reset(); }
      if (fresh || Object.keys(pinFor).length !== stars.length) {
        pinFor = {}; cloud = [];
        pins.replaceChildren(...stars.map(s => {
          const b = document.createElement("button"), t = document.createElement("span");
          t.textContent = s.id; b.append(t); b.type = "button"; b.onclick = () => onSelect(s.id);
          return pinFor[s.id] = b;
        }));
      }
      const was = Object.fromEntries(cloud.map(s => [s.id, s]));
      cloud = stars.map(s => {
        const kind = kindOf(s), dead = +(kind === "destroyed"), owned = kind === "yours";
        const to = { dead, color: rgb(INK.sky[kind]), spread: dead ? 3 : owned ? 1.6 : 1 + 0.5 * (s.signal_sd ?? 4), glow: dead ? 0.12 : owned ? (s.capital ? 1.6 : 0.9) : 0.12 + clamp((s.signal ?? 0) / 8, 0, 3) };
        pinFor[s.id].className = kind; pinFor[s.id].setAttribute("aria-label", `${s.id}, ${s.type}, ${kind}`);
        return { ...(was[s.id] ?? { spread: 0.5, glow: 0, dead, color: to.color }), id: s.id, x: s.x, y: s.y, owned, to };
      }).sort((a, b) => b.owned - a.owned);
      settling = dirty = true;
      map.select(selected);
    },
  };
  return map;
}
