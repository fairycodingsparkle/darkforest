// A deep-sky exposure, simulated. A cluster of hot stars ionises the gas around it: every voxel asks how many
// recombinations lie between it and the cluster, so glowing rims, shadows and pillars follow from the light itself.
// Lengths are light-turns. The map is 17 across.
struct U {
  eye: vec3f, tanv: f32,
  right: vec3f, aspect: f32,
  up: vec3f, frame: f32,
  fwd: vec3f, seed: f32,
  size: vec2f, mode: f32, gain: f32,
  src: vec3f, Q: f32,
  blue: vec3f, blueL: f32,
  stretch: f32, grain: f32, kappa: f32, slab: f32,
  stars: f32, detail: f32, starGain: f32, black: f32,
  sun: array<vec4f, 5>,                           // the five hottest stars: position, and share of the ionising light
  tilt: vec3f, turn: f32,
  rough: f32, erode: f32, floor: f32, squeeze: f32,
  web: f32, rim: f32, oxygen: f32, ambient: f32,
  lift: f32, knots: f32, calm: f32, boil: f32,
  rows: vec2f, hard: vec2f,
  punch: f32, sharp: f32, chroma: f32, dusty: f32,
  hydrogen: vec3f, spare1: f32, oxy: vec3f, spare2: f32, sulphur: vec3f, spare3: f32,
}
const H = vec3f(24.0, 15.0, 9.0);                 // half-size of the gas volume
const TAU = 6.2831853;
// Interstellar extinction against V, from Cardelli, Clayton & Mathis (1989) with R_V = 3.1
const EXT_RVB = vec3f(0.75, 1.0, 1.32);
const EXT_LINE = vec4f(0.818, 1.164, 1.12, 0.79); // H-alpha, H-beta, [O III], [S II]

@group(0) @binding(0) var<uniform> S: U;
@group(0) @binding(1) var samp: sampler;

// ---------- noise ----------
fn hash3(p: vec3i) -> vec3f {
  var v = vec3u(p + 1048576) * vec3u(1664525u, 1664525u, 1664525u) + 1013904223u;
  v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y;
  v ^= v >> vec3u(16u);
  v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y;
  return vec3f(v & vec3u(0xffffffu)) / 8388607.5 - 1.0;
}
fn noise(p: vec3f) -> f32 {                       // gradient noise, about -1 to 1
  let i = vec3i(floor(p)); let f = fract(p);
  let u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  let a = mix(dot(hash3(i), f), dot(hash3(i + vec3i(1, 0, 0)), f - vec3f(1, 0, 0)), u.x);
  let b = mix(dot(hash3(i + vec3i(0, 1, 0)), f - vec3f(0, 1, 0)), dot(hash3(i + vec3i(1, 1, 0)), f - vec3f(1, 1, 0)), u.x);
  let c = mix(dot(hash3(i + vec3i(0, 0, 1)), f - vec3f(0, 0, 1)), dot(hash3(i + vec3i(1, 0, 1)), f - vec3f(1, 0, 1)), u.x);
  let d = mix(dot(hash3(i + vec3i(0, 1, 1)), f - vec3f(0, 1, 1)), dot(hash3(i + vec3i(1, 1, 1)), f - vec3f(1, 1, 1)), u.x);
  return mix(mix(a, b, u.y), mix(c, d, u.y), u.z);
}
const ROT = mat3x3f(0.00, 0.80, 0.60, -0.80, 0.36, -0.48, -0.60, -0.48, 0.64);
fn fbm(p0: vec3f, octaves: i32) -> f32 {
  var p = p0; var s = 0.0; var a = 0.5;
  for (var i = 0; i < octaves; i++) { s += a * noise(p); p = ROT * p * 2.03 + 7.1; a *= 0.5; }
  return s;
}
fn turbulence(p0: vec3f, octaves: i32, keep: f32) -> f32 {   // keep nearer 1 means more small structure, as shocks make
  var p = p0; var s = 0.0; var a = 0.5;
  for (var i = 0; i < octaves; i++) { s += a * noise(p); p = ROT * p * 2.03 + 7.1; a *= keep; }
  return s;
}
fn ridges(p0: vec3f, octaves: i32) -> f32 {       // filaments: each octave gathers on the last
  var p = p0; var s = 0.0; var a = 0.5; var w = 1.0;
  for (var i = 0; i < octaves; i++) {
    var r = 1.0 - abs(noise(p)) * 1.7; r = r * r * w; w = saturate(r * 1.6);
    s += a * r; p = ROT * p * 2.07 + 3.7; a *= 0.52;
  }
  return s;
}

// ---------- the gas ----------
@group(0) @binding(2) var before: texture_3d<f32>;
@group(0) @binding(3) var after: texture_storage_3d<rgba16float, write>;
fn at(id: vec3u) -> vec3f { return ((vec3f(id) + 0.5) / vec3f(textureDimensions(after)) * 2.0 - 1.0) * H; }
fn uvw(p: vec3f) -> vec3f { return p / H * 0.5 + 0.5; }

@compute @workgroup_size(8, 8, 4) fn gather(@builtin(global_invocation_id) g: vec3u) {
  let id = g + vec3u(0, 0, u32(S.slab));
  let p = at(id);
  let o = vec3f(S.seed * 17.3, S.seed * 5.1, S.seed * 9.7);
  let w = vec3f(fbm(p * 0.085 + o, 4), fbm(p * 0.085 + o + 31.0, 4), fbm(p * 0.085 + o + 67.0, 4));
  let w2 = vec3f(fbm(p * 0.3 + o + 11.0, 3), fbm(p * 0.3 + o + 47.0, 3), fbm(p * 0.3 + o + 83.0, 3));
  let q = p + 6.5 * w + 1.3 * w2;
  let body = turbulence(q * 0.11 + o, 8, S.knots);
  let web = ridges(q * 0.20 + o, 7);
  let fine = ridges(q * 0.62 + o + 5.0, 5);
  let d = p - S.src;
  let r = length(d) + 3.0 * fbm(p * 0.2 + o + 19.0, 3);
  let e = abs(p) / H;
  let edge = 1.0 - smoothstep(0.70, 1.0, max(max(e.x, e.y), e.z) + 0.3 * body);
  let logn = S.rough * (4.4 * body + S.web * (1.6 * (web - 0.62) + 0.9 * (fine - 0.6))) + dot(d, S.tilt) + S.lift;
  let n = exp(clamp(logn, -5.0, 4.2)) * smoothstep(0.6, 2.6, r) * edge;
  textureStore(after, id, vec4f(n, 0, 0, 1));
}

// The cloud is eaten away from the inside. Lit gas boils off, thin gas fastest, and the push packs what is behind it.
// Dense knots last, and so does everything in their shadow: those are the pillars.
@compute @workgroup_size(8, 8, 4) fn erode(@builtin(global_invocation_id) g: vec3u) {
  let id = g + vec3u(0, 0, u32(S.slab));
  let p = at(id); let k = u32(S.turn) % 5u; let from_ = S.sun[k].xyz;
  let d = p - from_; let R = max(length(d), 1e-3); let dir = d / R;
  let n = textureLoad(before, id, 0).r;
  var used = 0.0; let steps = 128; let ds = R / f32(steps);
  let j = fract(S.turn * 0.618 + 0.5 * hash3(vec3i(id)).x + 0.5);
  for (var i = 0; i < steps; i++) {
    let r = (f32(i) + j) * ds;
    let m = textureSampleLevel(before, samp, uvw(from_ + dir * r), 0.0).r;
    used += m * m * r * r * ds;
  }
  let left = S.Q - used;
  let flux = max(left, 0.0) / (R * R + 1.0);
  let gone = exp(-S.erode * flux / (n * n + 0.02));
  var m = mix(min(n, S.floor), n, gone);
  let behind = log2(S.Q / max(used, 1e-4));
  m *= 1.0 + S.squeeze * smoothstep(-0.9, -0.05, behind) * (1.0 - smoothstep(-0.05, 0.1, behind)) * smoothstep(0.1, 0.6, n);
  textureStore(after, id, vec4f(min(m, 60.0), 0, 0, 1));
}

// Gas boiling off a wall thins out as it leaves, so near a wall the hot gas is densest. Three one-axis blurs stand in for that flow.
@compute @workgroup_size(8, 8, 4) fn flow(@builtin(global_invocation_id) g: vec3u) {
  let id = vec3i(g + vec3u(0, 0, u32(S.slab))); let axis = i32(S.turn); let top = vec3i(textureDimensions(before)) - 1;
  var step = vec3i(0); step[axis] = 1;
  let c = textureLoad(before, id, 0);
  var near = 0.0; var far = 0.0; var wn = 0.0; var wf = 0.0;
  for (var i = -18; i <= 18; i++) {
    let v = textureLoad(before, clamp(id + step * i, vec3i(0), top), 0);
    let x = f32(i); let a = exp(-x * x / 2.0); let b = exp(-abs(x) / 5.0);
    near += a * v.r; wn += a;
    far += b * select(v.g, min(v.r, 9.0), axis == 0); wf += b;
  }
  textureStore(after, vec3u(id), vec4f(near / wn, far / wf, c.b, 1));
}

@compute @workgroup_size(8, 8, 4) fn ionise(@builtin(global_invocation_id) g: vec3u) {
  let id = g + vec3u(0, 0, u32(S.slab));
  let p = at(id); var left = 0.0; var uv = 0.0;
  for (var k = 0; k < 5; k++) {
    let o = S.sun[k].xyz; let d = p - o; let R = max(length(d), 1e-3); let dir = d / R;
    var used = 0.0; var column = 0.0; let steps = 256; let ds = R / f32(steps);
    for (var i = 0; i < steps; i++) {
      let r = (f32(i) + 0.5) * ds;
      let n = textureSampleLevel(before, samp, uvw(o + dir * r), 0.0).r;
      used += n * n * r * r * ds;                 // photons spent keeping the gas on this line ionised
      column += n * ds;
    }
    left += clamp(log2(S.Q / max(used, 1e-4)), -5.0, 10.0) * S.sun[k].w;
    uv += exp(-0.35 * S.kappa * column) / (R * R + 0.4) * S.sun[k].w;
  }
  let b = p - S.blue; let Rb = length(b); var veil = 0.0;
  for (var i = 0; i < 48; i++) { veil += textureSampleLevel(before, samp, uvw(S.blue + b * (f32(i) + 0.5) / 48.0), 0.0).r * Rb / 48.0; }
  textureStore(after, id, vec4f(left, uv, S.blueL * exp(-0.9 * S.kappa * veil) / (Rb * Rb + 0.12), 1));
}

// ---------- the exposure ----------
@group(0) @binding(4) var gas: texture_3d<f32>;
@group(0) @binding(5) var lit: texture_3d<f32>;
@group(0) @binding(6) var<storage, read_write> lines: array<vec4f>;      // H-alpha, H-beta, [O III], [S II]
@group(0) @binding(7) var<storage, read_write> glow: array<vec4f>;       // starlight scattered by dust, and optical depth

fn pcg(v: u32) -> u32 { let s = v * 747796405u + 2891336453u; let w = ((s >> ((s >> 28u) + 4u)) ^ s) * 277803737u; return (w >> 22u) ^ w; }
var<private> rng: u32;
fn rnd() -> f32 { rng = pcg(rng); return f32(rng) / 4294967296.0; }

struct Cell { n: f32, ne: f32, x: f32, uv: f32, blue: f32, left: f32 }
fn cell(p: vec3f) -> Cell {
  let k = uvw(p);
  let v = textureSampleLevel(gas, samp, k, 0.0); let a = v.r;
  if (a < 0.004) { return Cell(0.0, 0.0, 1.0, 0.0, 0.0, 9.0); }
  let b = textureSampleLevel(lit, samp, k, 0.0);
  // Detail finer than the volume holds: ridged, and drawn out along the light
  let out = normalize(p - S.src); let q = p - out * dot(p, out) * 0.45;
  let j = q + 0.16 * vec3f(noise(q * 2.1), noise(q * 2.1 + 9.0), noise(q * 2.1 + 21.0));
  let n1 = noise(j * 3.7); let n2 = noise(j * 8.3 + 3.0); let n3 = noise(j * 18.9 + 8.0);
  let f = S.detail * (0.55 * n1 + 0.40 * n2 + 0.28 * n3 + 0.30 * (0.35 - abs(n1 + 0.5 * n2)));
  let left = b.x - S.sharp * f; let x = smoothstep(-0.16, 0.16, left);
  let ne = S.floor * 0.6 + S.boil * v.g * exp(0.9 * S.calm * f);   // hot gas smooths itself out, cold gas stays clumpy
  return Cell(a * exp(1.35 * f), ne * x, x, b.y, b.z, left);
}
fn span(o: vec3f, d: vec3f) -> vec2f {
  let a = (-H - o) / d; let b = (H - o) / d; let lo = min(a, b); let hi = max(a, b);
  return vec2f(max(max(lo.x, lo.y), max(lo.z, 0.0)), min(hi.x, min(hi.y, hi.z)));
}
fn dust(c: Cell) -> f32 { return S.kappa * mix(c.n, 0.12 * c.ne, c.x); }  // grains don't last in ionised gas

@compute @workgroup_size(8, 8) fn expose(@builtin(global_invocation_id) g: vec3u) {
  let id = g + vec3u(0, u32(S.rows.x) * 8u, 0);
  let size = vec2u(S.size);
  if (any(id.xy >= size)) { return; }
  let i = id.y * size.x + id.x;
  let shot = glow[i].w; rng = pcg(i + pcg(u32(shot) * 7919u + 13u));
  let px = (vec2f(id.xy) + vec2f(rnd(), rnd())) / S.size * 2.0 - 1.0;
  let dir = normalize(S.fwd + S.right * px.x * S.tanv * S.aspect - S.up * px.y * S.tanv);
  let t = span(S.eye, dir);
  var L = vec4f(0); var C = vec3f(0); var tau = 0.0;
  if (t.y > t.x) {
    let steps = 144; let ds = (t.y - t.x) / f32(steps); let j = fract(rnd() * 0.02 + f32(pcg(i) & 1023u) / 1024.0 + shot * 0.61803399);
    for (var k = 0; k < steps; k++) {
      let p = S.eye + dir * (t.x + (f32(k) + j) * ds);
      let c = cell(p);
      if (c.n <= 0.0) { continue; }
      let em = c.ne * c.ne * (1.0 + S.rim * exp(-1.6 * max(c.left, 0.0)));
      let hard = smoothstep(S.hard.x, S.hard.y, log2(c.uv * 8.0 / (c.ne + 0.03)));   // [O III] wants many hard photons for each atom: thin gas near the cluster
      let front = c.x * exp(-1.6 * max(c.left, 0.0));                                                // [S II] marks the edge
      let s = dust(c); let half = tau + s * ds * 0.5;
      let see = exp(-EXT_LINE * half);
      L += see * em * vec4f(1.0, 0.35, S.oxygen * hard, 0.12 + 0.75 * front) * ds;
      let hot = vec3f(0.72, 1.0, 1.42) * c.uv * 9.0 + vec3f(0.55, 0.92, 1.62) * c.blue + S.ambient * vec3f(1.30, 0.90, 0.78) * exp(-0.42 * c.n) * (1.0 - c.x) * (0.35 + 2.2 * sqrt(c.uv));  // the last is the whole galaxy's starlight
      C += exp(-EXT_RVB * half) * s * hot * ds;
      tau += s * ds;
      if (tau > 14.0) { break; }
    }
  }
  lines[i] += L; glow[i] += vec4f(C, 1.0);
}

// ---------- the stars ----------
struct Star { pos: vec3f, flux: f32, color: vec3f, tau: f32 }
@group(0) @binding(8) var<storage, read_write> list: array<Star>;
@compute @workgroup_size(64) fn redden(@builtin(global_invocation_id) id: vec3u) {
  if (id.x >= u32(S.stars)) { return; }
  let v = list[id.x].pos - S.eye; let far = length(v); let dir = v / far;
  let t = span(S.eye, dir); let end = min(t.y, far);
  var tau = 0.0;
  if (end > t.x) {
    let steps = 120; let ds = (end - t.x) / f32(steps);
    for (var k = 0; k < steps; k++) { tau += dust(cell(S.eye + dir * (t.x + (f32(k) + 0.5) * ds))) * ds; }
  }
  list[id.x].tau = tau;
}
@group(0) @binding(9) var<storage, read> sky: array<Star>;
@group(0) @binding(10) var<storage, read> psf: array<vec4f>;            // one point of light through the telescope
struct Spot { @builtin(position) at: vec4f, @location(0) off: vec2f, @location(1) light: vec3f, @location(2) half: f32 }
@vertex fn point(@builtin(vertex_index) v: u32, @builtin(instance_index) k: u32) -> Spot {
  let s = sky[k]; let d = s.pos - S.eye; let z = dot(d, S.fwd);
  let light = s.flux * s.color * exp(-EXT_RVB * s.tau) * S.starGain;
  let peak = max(light.r, max(light.g, light.b));
  if (z < 0.1 || peak < 0.004) { return Spot(vec4f(9, 9, 9, 1), vec2f(0), vec3f(0), 1.0); }
  let half = clamp(3.0 + 4.2 * pow(peak, 0.46), 4.0, 510.0);
  let ndc = vec2f(dot(d, S.right) / (S.tanv * S.aspect), dot(d, S.up) / S.tanv) / z;
  let c = vec2f(f32(v & 1u), f32(v >> 1u)) * 2.0 - 1.0;
  return Spot(vec4f(ndc + c * half * 2.0 / S.size, 0, 1), c * half, light, half);
}
fn tap(p: vec2i) -> vec3f { return psf[u32(p.y * 1024 + p.x)].rgb; }
@fragment fn shine(s: Spot) -> @location(0) vec4f {
  let q = s.off * vec2f(1, -1) + 512.0; let i = vec2i(floor(q)); let f = fract(q);
  let v = mix(mix(tap(i), tap(i + vec2i(1, 0)), f.x), mix(tap(i + vec2i(0, 1)), tap(i + vec2i(1, 1)), f.x), f.y);
  let r = length(s.off) / s.half;
  return vec4f(v * s.light * (1.0 - smoothstep(0.7, 1.0, r)), 1);
}

// ---------- the plate ----------
@group(0) @binding(11) var<storage, read> linesIn: array<vec4f>;
@group(0) @binding(12) var<storage, read> glowIn: array<vec4f>;
@group(0) @binding(13) var starlight: texture_2d<f32>;
@vertex fn screen(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f { return vec4f(f32(i & 1u) * 4.0 - 1.0, f32(i >> 1u) * 4.0 - 1.0, 0, 1); }
fn gaussian(p: vec2u, k: u32) -> vec3f {
  var r = pcg(p.x + pcg(p.y + pcg(k))); var o = vec3f(0);
  for (var c = 0; c < 3; c++) { r = pcg(r); let a = max(f32(r) / 4294967296.0, 1e-6); r = pcg(r); o[c] = sqrt(-2.0 * log(a)) * cos(TAU * f32(r) / 4294967296.0); }
  return o;
}
@fragment fn develop(@builtin(position) at: vec4f) -> @location(0) vec4f {
  let p = vec2u(at.xy); let i = p.y * u32(S.size.x) + p.x; let n = max(glowIn[i].w, 1.0);
  let L = linesIn[i] / n * S.gain; let G = glowIn[i] / n; let stars = textureLoad(starlight, p, 0).rgb;
  var c: vec3f;
  if (S.mode < 0.5) {                             // broadband R, V, B: the colours a camera records
    c = L.x * vec3f(1.0, 0.11, 0.10) + L.y * vec3f(0.0, 0.20, 0.55) + L.z * vec3f(0.03, 0.66, 0.62) + L.w * vec3f(0.9, 0.06, 0.02) + G.rgb * S.gain * 0.55 + stars;
  } else {                                        // narrowband: sulphur red, hydrogen green, oxygen blue
    c = L.x * S.hydrogen + L.z * S.oxy + L.w * S.sulphur;
    c += G.rgb * S.gain * S.dusty + stars * 0.5;
  }
  c += sqrt(max(c, vec3f(0)) + 0.004) * gaussian(p, 7u) * S.grain;         // photons arrive one at a time
  c = max(c - S.black, vec3f(0));
  let I = (c.r + c.g + c.b) / 3.0;
  var o = c * asinh(S.stretch * I) / (max(I, 1e-6) * asinh(S.stretch * 3.0));   // Lupton et al. (2004)
  let lum = dot(o, vec3f(0.3, 0.5, 0.2)); let curve = lum * lum * (3.0 - 2.0 * min(lum, 1.0));
  o *= mix(1.0, min(curve, 1.0) / max(lum, 1e-4), S.punch * (1.0 - smoothstep(0.8, 1.2, lum)));
  o = max(mix(vec3f(dot(o, vec3f(0.3, 0.5, 0.2))), o, S.chroma), vec3f(0));
  let m = max(o.r, max(o.g, o.b));
  if (m > 1.0) { o = mix(vec3f(1), o / m, pow(1.0 / m, 1.5)); }           // a full pixel spills to white
  o = select(1.055 * pow(o, vec3f(1.0 / 2.4)) - 0.055, 12.92 * o, o <= vec3f(0.0031308));
  return vec4f(o + gaussian(p, 3u) * 0.0015, 1);
}
