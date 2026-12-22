// A compute rasterizer. Particles have no buffer: each position is a pure function of its index and the time,
// so the count is limited by arithmetic and not by memory. Light only adds up, so 32-bit atomics are enough.
struct Star { pos: vec2f, spread: f32, glow: f32, color: vec3f, dead: f32 }
struct Scene {
  vp: mat4x4f,
  size: vec2f, time: f32, side: f32,
  stars: u32, owned: u32, rows: u32, negative: f32,
  gain: f32, wave: f32, pad: vec2f,
  list: array<Star, 512>,                       // stars you hold come first
}
const ROW = 262144u;                            // particles per dispatch row: 1024 workgroups of 256
const FIXED = 4096.0;
const LIGHT = 25.0;                             // one light-turn in map units: multiply v3 positions by 25
const TAU = 6.2831853;

@group(0) @binding(0) var<uniform> S: Scene;
@group(0) @binding(1) var<storage, read_write> sum: array<atomic<u32>>;

var<private> state: u32;
fn rnd() -> f32 {                               // pcg
  state = state * 747796405u + 2891336453u;
  let w = ((state >> ((state >> 28u) + 4u)) ^ state) * 277803737u;
  return f32((w >> 22u) ^ w) / 4294967296.0;
}
fn hash(p: vec2f) -> f32 {
  let q = vec2u(vec2i(p) + 32768);
  var h = q.x * 374761393u + q.y * 668265263u;
  h = (h ^ (h >> 13u)) * 1274126177u;
  return f32((h ^ (h >> 16u)) & 0xffffu) / 65535.0;
}
fn noise(p: vec2f) -> f32 {
  let i = floor(p); let f = fract(p); let u = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2f(1, 0)), u.x), mix(hash(i + vec2f(0, 1)), hash(i + vec2f(1, 1)), u.x), u.y);
}
fn cloud(p: vec2f) -> vec2f {                   // bodies of dust, and the thin filaments within them
  let w = p + 26.0 * vec2f(noise(p * 0.021), noise(p * 0.021 + 17.0));
  var body = 0.0; var thread = 0.0; var a = 0.5; var f = 0.034;
  for (var i = 0; i < 5; i++) {
    let v = noise(w * f + f32(i) * 11.0);
    body += a * v; thread += a * (1.0 - abs(2.0 * v - 1.0));
    a *= 0.5; f *= 2.13;
  }
  return vec2f(smoothstep(0.36, 0.74, body), pow(thread, 7.0));
}
fn gauss2() -> vec2f { let a = TAU * rnd(); return sqrt(-2.0 * log(max(rnd(), 1e-7))) * vec2f(cos(a), sin(a)); }
fn gauss() -> f32 { return gauss2().x; }

@compute @workgroup_size(256)
fn splat(@builtin(global_invocation_id) id: vec3u) {
  // Each workgroup draws one small patch of sky. Its writes then land close together, where the GPU's cache can absorb them:
  // scattering them over the whole picture costs several times as much at high resolutions.
  let i = id.y * ROW + id.x;
  let group = i >> 8u; let part = group & 7u;
  state = i * 2654435769u + 12345u;
  _ = rnd();
  var p: vec3f;
  var c: vec3f;
  if (S.stars > 0u && part < 3u) {
    // A star's cloud: as bright as its last reading, as wide as that reading is uncertain.
    let k = ((group >> 3u) * 3u + part) % S.stars;
    let s = S.list[k];
    let r = s.spread * mix(0.75 * sqrt(-2.0 * log(max(rnd(), 1e-7))), 1.0 + 0.08 * gauss(), s.dead);
    let a = TAU * rnd() + S.time * 0.9 / (0.5 + pow(r, 1.5)) * (1.0 - 0.8 * s.dead);
    let tilt = 0.9 * (hash(vec2f(f32(k), 7.0)) - 0.5); let turn = TAU * hash(vec2f(f32(k), 3.0));
    let d = r * vec2f(cos(a), sin(a));
    p = vec3f(s.pos + d, dot(d, vec2f(cos(turn), sin(turn))) * tilt + gauss() * 0.12 * s.spread);
    c = s.color * s.glow * 0.075 * s.spread;       // wide clouds get a little more light, or they would vanish
  } else {
    // Dust between the stars, seen as late as light allows from the nearest star you hold.
    let n0 = select(group, (group >> 3u) * 5u + part - 3u, S.stars > 0u);
    let patches = f32(S.rows * 1024u) * select(1.0, 0.625, S.stars > 0u);
    let mid = S.side * (vec2f(vec2u(n0 * 3242174889u, n0 * 2447445414u)) / 4294967296.0 * 1.6 - 0.3);      // evenly spread, never clumped
    let wide = S.side * 1.6 / sqrt(patches) * 0.75;
    let m = S.vp * vec4f(mid, 0, 1);
    if (m.w > 0.1 && any(abs(m.xy) > vec2f(m.w + 3.0 * (3.0 * wide + 9.0)))) { return; }                    // the whole patch is out of view
    var q = mid + wide * gauss2();
    let n = cloud(q);
    q += 1.4 * vec2f(sin(q.y * 0.06 + S.time * 0.05), cos(q.x * 0.06 - S.time * 0.04));
    let out = max(max(-q.x, q.x - S.side), max(-q.y, q.y - S.side));
    var age = 1.5; var front = 0.0;
    if (S.owned > 0u) {
      var near = 1e9;
      for (var k = 0u; k < S.owned; k++) { near = min(near, distance(q, S.list[k].pos)); }
      age = near / LIGHT;
      front = smoothstep(0.86, 1.0, fract(age + S.time * S.wave));      // light on its way to you, one crest per turn of delay
    }
    p = vec3f(q, gauss() * (0.6 + 2.6 * n.x));
    c = mix(vec3f(0.62, 0.74, 0.76), vec3f(0.40, 0.29, 0.42), saturate(age / 4.0))
      * (0.05 + 1.5 * n.x + 9.0 * n.x * n.y) * exp(-0.3 * age - max(out, 0.0) * 0.09) * (0.6 + 1.3 * front);
  }
  let h = S.vp * vec4f(p, 1);
  if (h.w < 0.1) { return; }
  let ndc = h.xy / h.w;
  if (any(abs(ndc) >= vec2f(1))) { return; }
  let px = vec2u((ndc * vec2f(0.5, -0.5) + 0.5) * S.size);
  let at = (px.y * u32(S.size.x) + px.x) * 3u;
  let v = vec3u(c * (S.gain / f32(S.rows * ROW)) * FIXED + rnd());      // the random part rounds fairly
  atomicAdd(&sum[at], v.x); atomicAdd(&sum[at + 1u], v.y); atomicAdd(&sum[at + 2u], v.z);
}

// ---------- to the screen ----------
@group(0) @binding(2) var<storage, read> light: array<u32>;

fn load(x: i32, y: i32) -> vec3f {
  let m = vec2i(S.size) - 1;
  let at = u32(clamp(y, 0, m.y) * (m.x + 1) + clamp(x, 0, m.x)) * 3u;
  return vec3f(f32(light[at]), f32(light[at + 1u]), f32(light[at + 2u])) / FIXED;
}
@vertex fn screen(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f {
  return vec4f(f32(i & 1u) * 4.0 - 1.0, f32(i >> 1u) * 4.0 - 1.0, 0, 1);
}
@fragment fn develop(@builtin(position) at: vec4f) -> @location(0) vec4f {
  let x = i32(at.x); let y = i32(at.y);
  var c = load(x, y) * 0.36;
  c += (load(x - 1, y) + load(x + 1, y) + load(x, y - 1) + load(x, y + 1)) * 0.11;
  c += (load(x - 1, y - 1) + load(x + 1, y - 1) + load(x - 1, y + 1) + load(x + 1, y + 1)) * 0.05;
  c = 1.0 - exp(-c);
  let sky = vec3f(0.043, 0.051, 0.055) + c * 0.95;
  let grey = dot(c, vec3f(0.333));              // the plate is a negative: light darkens it
  let plate = vec3f(0.845, 0.838, 0.80) * exp(-1.9 * grey - 1.3 * (max(c.r, max(c.g, c.b)) - c));
  return vec4f(mix(sky, plate, S.negative), 1);
}

struct Disc { @builtin(position) at: vec4f, @location(0) uv: vec2f, @location(1) color: vec3f, @location(2) glow: f32 }
@vertex fn core(@builtin(vertex_index) v: u32, @builtin(instance_index) k: u32) -> Disc {
  let s = S.list[k];
  let uv = vec2f(f32(v & 1u), f32(v >> 1u)) * 2.0 - 1.0;
  var h = S.vp * vec4f(s.pos, 0, 1);
  let px = 9.0 + 16.0 * sqrt(min(s.glow, 4.0));
  h = vec4f(h.xy + uv * px * 2.0 / S.size * h.w, h.zw);
  return Disc(h, uv, mix(s.color, vec3f(0.10, 0.11, 0.12), S.negative), min(s.glow, 1.6) * (1.0 - s.dead));
}
@fragment fn shine(d: Disc) -> @location(0) vec4f {
  let r = length(d.uv);
  let a = saturate((exp(-r * r * 60.0) + 0.22 * exp(-r * r * 6.0)) * (0.35 + d.glow)) * smoothstep(1.0, 0.8, r);
  return vec4f(d.color * a, a);
}
