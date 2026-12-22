import { FLUX, GLOW, NOISE, rowsOf, see, type Program, type Sight } from './gl'
import { DESERT, GIANT, HAZE, ICE, LAVA, NEPTUNE, OCEAN, ROCK, systemOf } from './planets'
import type { Sun } from './stars'

const VERT = `#version 300 es
layout(location = 0) in vec4 orbit; layout(location = 1) in vec4 self; layout(location = 2) in vec4 how; layout(location = 3) in vec3 host;
${FLUX}
uniform float clock, front;
out vec2 uv; flat out vec4 body; flat out vec4 more; flat out vec3 sun; flat out int kind;
void main() {
  float a = orbit.w + self.x * clock, c = cos(a), s = sin(a), up = sqrt(1. - how.y * how.y); mat2 tip = mat2(cos(how.x), -sin(how.x), sin(how.x), cos(how.x));
  vec2 flat_ = tip * vec2(c, s * how.y); sun = normalize(vec3(-flat_, s * up + .25));                                   // which way its star is, so that it shows phases
  float there = smoothstep(13., 25., host.y * pxPerUnit / dpr), px = max(self.y * pxPerUnit, .9 * dpr);
  uv = (vec2(gl_VertexID & 1, gl_VertexID >> 1) * 2. - 1.) * (how.w > 0. ? 2.5 : 1.3);
  body = vec4(px, self.w, how.z, there * (.35 + .65 * flux(orbit.xy))); more = vec4(how.w, host.x, clock, 0); kind = int(self.z);
  gl_Position = there > 0. && (s > 0.) == (front < .5) ? vec4((orbit.xy + flat_ * orbit.z + uv * px / pxPerUnit - mid) * perUnit, 0, 1) : vec4(2, 2, 2, 1);
}`
const FRAG = `#version 300 es
precision highp float; precision highp int;
in vec2 uv; flat in vec4 body; flat in vec4 more; flat in vec3 sun; flat in int kind; out vec4 o;
${NOISE}
${GLOW}
void main() {
  float r = length(uv), soft = .8 / body.x, seed = body.y, light = body.z, disc = 1. - smoothstep(1. - soft, 1. + soft, r), mu = sqrt(max(0., 1. - r * r));
  vec3 n = vec3(uv, mu), m = n, c = vec3(0), glow_ = vec3(0); m.xy = turn(.8 * (fract(seed * 3.7) - .5)) * m.xy; float lat = m.y; m.xz = turn(seed + more.z * 2.2) * m.xz;
  vec3 warp = vec3(noise(m * 4. + seed), noise(m * 4. + seed + 31.), noise(m * 4. - seed)) - .5;
  float big = noise(m * 2.1 + seed + warp), mid_ = noise(m * 5.3 - seed + warp), fine = noise(m * 15. + seed), day = dot(n, sun), air = 0., rough = big * .5 + mid_ * .32 + fine * .18; vec3 sky = vec3(.4, .62, 1.);
  if (kind == ${ROCK}) { float pit = smoothstep(.62, .7, noise(m * 7. + seed)) - .7 * smoothstep(.7, .8, noise(m * 7. + seed)); c = mix(vec3(.2, .18, .17), vec3(.62, .57, .52), rough) * (1. - .5 * pit); }
  else if (kind == ${LAVA}) { c = mix(vec3(.07, .05, .05), vec3(.22, .15, .13), rough); glow_ = vec3(1., .3, .05) * (1.3 * strand(m * 3.2 + 1.5 * warp + seed) + .9 * smoothstep(.62, .75, big)) * (.5 + .5 * fine); }
  else if (kind == ${OCEAN}) {
    float land = smoothstep(.5, .54, rough), cap = smoothstep(.74, .84, abs(lat) + .25 * (mid_ - .5)), cloud = smoothstep(.5, .78, noise(m * vec3(2.6, 6., 2.6) + 2.4 * warp - seed) * .7 + fine * .3);
    c = mix(mix(vec3(.02, .1, .26), vec3(.04, .24, .36), mid_), mix(vec3(.12, .27, .1), vec3(.55, .45, .27), smoothstep(.35, .65, mid_ + .4 * (.5 - abs(lat)))), land);
    c += (1. - land) * vec3(1., .95, .85) * .9 * pow(max(0., dot(reflect(-sun, n), vec3(0, 0, 1))), 36.); c = mix(mix(c, vec3(.93, .96, 1.), cap), vec3(1.), .88 * cloud); air = 1.;
  } else if (kind == ${ICE}) { c = mix(vec3(.6, .72, .82), vec3(.95, .98, 1.), rough + .15); c = mix(c, vec3(.55, .36, .27), .6 * strand(m * 4. + warp + seed)); }
  else if (kind == ${DESERT}) { c = mix(vec3(.38, .16, .08), vec3(.86, .52, .3), rough); c = mix(c, vec3(.95), smoothstep(.86, .92, abs(lat) + .1 * mid_)); air = .25; sky = vec3(1., .7, .5); }
  else {                                                         // no surface: cloud in bands, colored by how warm it is
    bool giant = kind == ${GIANT}; float swirl = noise(m * vec3(3., 10., 3.) + seed + 1.5 * warp), band = .5 + .5 * sin(lat * (giant ? 15. : 8.) + 2.6 * swirl + seed), much = giant ? .95 : kind == ${HAZE} ? .3 : .42;
    vec3 a = vec3(.93, .84, .7), b = vec3(.6, .36, .2);          // cold: ammonia over brown
    if (light > 80.) { a = vec3(.3, .36, .55); b = vec3(.09, .1, .2); glow_ = vec3(.9, .16, .05) * .35 * pow(1. - max(0., day), 2.) * smoothstep(300., 2000., light); }
    else if (light > 1.3) { a = vec3(.96, .95, .9); b = vec3(.66, .72, .78); } else if (fract(seed * 5.3) > .6) { a = vec3(.96, .87, .62); b = vec3(.78, .62, .38); }
    if (kind == ${NEPTUNE}) { a = light > 2. ? vec3(.5, .72, .82) : vec3(.34, .6, .92); b = light > 2. ? vec3(.3, .5, .66) : vec3(.12, .27, .74); }
    if (kind == ${HAZE}) { a = light > 20. ? vec3(.86, .74, .58) : vec3(.62, .82, .84); b = light > 20. ? vec3(.62, .44, .34) : vec3(.36, .56, .7); }
    c = mix(a, b, mix(.4, band * .75 + .25 * swirl, much)); vec2 e = vec2(m.x, (lat + .34) * 2.3); if (giant && m.z > 0. && fract(seed * 7.1) > .4) c = mix(c, vec3(.8, .32, .18), .85 * smoothstep(.27, .19, length(e)));
    air = .6; sky = a;
  }
  float lit = kind == ${GIANT} || air > .5 ? smoothstep(-.12, .9, day) : max(0., day); vec3 lamp = mix(vec3(1), glow(more.y) / max(.2, max(glow(more.y).r, max(glow(more.y).g, glow(more.y).b))), .4);
  c = c * lamp * (1.35 * lit + .05) + glow_ * (1. - .4 * lit) + sky * lamp * air * .55 * pow(1. - mu, 3.) * smoothstep(-.2, .5, day);
  vec4 sum = vec4(c * disc, disc) + (1. - disc) * vec4(sky * lamp * air * .4 * exp(-max(0., r - 1.) * 16.) * smoothstep(-.3, .6, dot(normalize(uv + 1e-4), sun.xy)), 0);
  if (more.x > 0.) {
    vec2 g = turn(.5 * (fract(seed * 1.9) - .5)) * uv; g.y /= .3; float d = length(g), ring = smoothstep(1.3, 1.36, d) * (1. - smoothstep(2.25, 2.32, d)) * (.35 + .65 * noise(vec3(d * 22., seed, 1.))) * (1. - .85 * smoothstep(.05, .0, abs(d - 1.95)));
    if (g.y > 0.) ring *= 1. - disc; float shade = 1. - .85 * smoothstep(1.05, .95, length(uv - sun.xy * dot(uv, sun.xy))) * step(dot(uv, sun.xy), 0.);
    vec4 k = vec4(vec3(.86, .78, .66) * lamp * shade * (.35 + .5 * abs(sun.y) + .3 * max(0., sun.z)), 1.) * ring * .85; sum = k + sum * (1. - k.a);
  }
  o = sum * body.w;
}`

export const PLANETS: [string, string] = [VERT, FRAG]
export function createPlanets(gl: WebGL2RenderingContext, program: Program) {
  const rows = rowsOf(gl, [4, 4, 4, 3])
  return {
    set(stars: { x: number; y: number; sun: Sun }[]) {
      rows.fill(new Float32Array(stars.flatMap(({ x, y, sun }) => { const { step, planets, tilt, lean } = systemOf(sun); return planets.flatMap(p => [x, y, p.orbit, p.phase, 0.8 * (planets[0].orbit / p.orbit) ** 1.5, p.radius, p.kind, p.seed, tilt, lean, p.light, p.rings ? 1 : 0, sun.kelvin, step, 0]) })))
    },
    /** Those behind their star, then those in front of it. */
    draw(sight: Sight, front: boolean) { see(gl, program, sight); gl.uniform1f(program.at.clock, sight.clock ?? 0); gl.uniform1f(program.at.front, front ? 1 : 0); rows.draw() },
  }
}
