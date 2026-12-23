import { compile, FLUX, GLOW, NOISE, rowsOf, see, weave, type Sight } from './gl'
import { systemOf } from './planets'
import { createPlanets, PLANETS } from './planetview'
import { BANDS, BELT_BACK, BELT_FRONT, FLARE, PATCHES, PLAIN, PULSAR, RING, SHELL, SOOT, SPOTTED, sunOf, WIND, type Sun } from './stars'

const REACH = 3.1                                               // how far past its radius a star may draw, belt included
const HEAD = `#version 300 es
layout(location = 0) in vec4 star; layout(location = 1) in vec4 look; layout(location = 2) in vec2 how;
uniform float reach;
${FLUX}
float small(int way) { return way == ${SHELL} ? .13 : way == ${PULSAR} ? .1 : way == ${WIND} ? .4 : 1.; }`
const VERT = `${HEAD}
out vec2 uv; flat out vec4 kind; flat out vec4 body; flat out int way;
void main() {
  uv = (vec2(gl_VertexID & 1, gl_VertexID >> 1) * 2. - 1.) * reach; kind = vec4(star.w, look.xyz); way = int(how.x);
  float px = star.z * pxPerUnit, there = small(way) < 1. ? smoothstep(16., 34., px / dpr) : smoothstep(11., 24., px / dpr);     // a disc only once it is wide enough to be one
  body = vec4(look.w, px, flux(star.xy), there);
  gl_Position = there > 0. ? vec4((star.xy + uv * star.z - mid) * perUnit, 0, 1) : vec4(2, 2, 2, 1);
}`
const FRAG = `#version 300 es
precision highp float; precision highp int;
in vec2 uv; flat in int way; flat in vec4 kind; flat in vec4 body; uniform float time, belt; out vec4 o;
${NOISE}
${GLOW}
float granules(vec3 p) {                                        // bright cells of rising gas, with dark lanes where it sinks
  vec3 i = floor(p), f = fract(p); float a = 9., b = 9.;
  for (int x = -1; x < 2; x++) for (int y = -1; y < 2; y++) for (int z = -1; z < 2; z++) {
    vec3 g = vec3(x, y, z); float d = length(g + .15 + .7 * hash3(i + g) - f);
    if (d < a) { b = a; a = d; } else if (d < b) b = d;
  }
  return smoothstep(.02, .42, b - a) - .55 * a;
}
vec4 beltOf(float T, float seed) {                              // the rock and ice a civilization can still use
  vec2 b = turn(body.x) * uv; b.y /= kind.z; if ((b.y > 0.) == (way == ${BELT_FRONT})) return vec4(0);
  float d = length(b), g = smoothstep(kind.y, mix(kind.y, 2.95, .25), d) * (1. - smoothstep(mix(kind.y, 2.95, .7), 2.95, d)), w = atan(b.y, b.x) + time * .03 / max(d, .1);
  vec3 k = vec3(d * 34., cos(w) * 34. * d, sin(w) * 34. * d); float dust = g * (.35 + .65 * noise(vec3(d * 13., seed, 3.))) * (.25 + 1.5 * smoothstep(1. - .55 * belt, 1., noise(k) * .6 + noise(k * 2.3) * .4 + .22)) * belt;
  float cover = min(.85, dust); return vec4(mix(glow(T), vec3(.75, .68, .6), .5) * (.34 + .3 / max(d, .3)) * cover, cover);
}
void main() {
  float T = kind.x, cells = kind.y, spots = kind.z, seed = kind.w, flat_ = body.x;
  if (way >= ${BELT_BACK}) { o = beltOf(T, seed); return; }
  float small = way == ${SHELL} ? .13 : way == ${PULSAR} ? .1 : way == ${WIND} ? .4 : 1., px = body.y * small;       // some stars are tiny inside what surrounds them
  vec2 axis = turn(seed * 2.4) * uv, q = axis / small, e = vec2(q.x, q.y / (1. - flat_)); float big = 1. - smoothstep(3., 9., cells), soft = .75 / px, a = atan(e.y, e.x);
  float puffy = (way == ${PLAIN} || way == ${SOOT}) && T < 5000. ? big : 0.; e *= 1. + puffy * .16 * (noise(vec3(cos(a) * 1.7, sin(a) * 1.7, seed)) - .5);
  float r = length(e), disc = 1. - smoothstep(1. - soft, 1. + soft, r), mu = sqrt(max(0., 1. - r * r));
  vec3 n = normalize(vec3(e, mu)), c = vec3(0); float tip = .9 * (fract(seed * 1.7) - .5);
  n.yz = turn(tip) * n.yz; float lat = n.y; n.xz = turn(seed + time * .035) * n.xz;
  float cool = 1. - smoothstep(6900., 8200., T); vec3 warp = vec3(noise(n * 5. + seed), noise(n * 5. + 31.), noise(n * 5. - seed)), drift = vec3(0, 0, time * .05);
  if (disc > 0. && way == ${BANDS}) {                                // clouds of hot dust and iron, in bands
    float swirl = noise(n * vec3(3., 9., 3.) + seed + 1.6 * warp) + .5 * noise(n * vec3(7., 20., 7.) - seed + 2. * warp), band = .5 + .5 * sin(lat * (9. + cells) + 3.4 * swirl + seed);
    vec2 eye = vec2(n.x * 1.1, (lat + .28) * 2.6); float storm = n.z > 0. ? smoothstep(.34, .2, length(eye)) : 0., rim = n.z > 0. ? smoothstep(.12, 0., abs(length(eye) - .33)) : 0.;
    vec3 deep = mix(vec3(.2, .025, .05), vec3(.32, .07, .025), smoothstep(1000., 2000., T)), light_ = mix(vec3(.72, .2, .3), vec3(.98, .47, .18), smoothstep(1000., 2000., T));
    c = mix(deep, light_, band * (.55 + .45 * swirl)); c = mix(c, light_ * 1.25, storm * .8) + light_ * rim * .25; c *= .22 + .95 * pow(mu, .7);
  } else if (disc > 0.) {
    float fine = min(cells, px * .2), near = smoothstep(6., 18., px);
    float wide = noise(n * 2.3 + seed) * .5 + noise(n * 5.1 - seed + warp) * .32 + noise(n * 11. + seed + 2. * warp) * .18 - .5;
    float grain = granules(n * fine + seed + (.55 + .5 * big) * warp + drift) - .22;
    grain *= .3 + .7 * smoothstep(12., 48., px);                // from afar, only the largest shades show
    if (px > 40.) grain = grain * .6 + .55 * (granules(n * fine * 2.3 + 9. + 1.4 * warp + drift) - .22);
    float lanes = smoothstep(.03, .2, abs(lat)) * (1. - smoothstep(.5, .8, abs(lat))), where = noise(n * vec3(2.2, 3.4, 2.2) + seed * 3.), web = strand(n * 7. + 2.2 * warp + seed * 2.);
    if (way == ${SPOTTED}) lanes = 1.;
    float s = where * .62 + noise(n * 9. - seed + warp) * .26 + noise(n * 21. + seed) * .12, cut = .72 - .17 * spots;
    float shade = spots > 0. ? near * lanes * smoothstep(cut, cut + .03, s) : 0., core = near * lanes * smoothstep(cut + .045, cut + .07, s) * step(.001, spots);
    if (way == ${SPOTTED}) { float cap = lat + .22 * (warp.x + warp.y - 1.); shade = max(shade, smoothstep(.55, .6, cap)); core = max(core, smoothstep(.66, .72, cap)); }
    float heat = cool * ((.055 + .1 * big) * grain + (.15 + .22 * big) * wide + .07 * web * (1. - big) * smoothstep(.35, .7, where));
    heat += (1. - cool) * .05 * wide + .1 * spots * lanes * smoothstep(cut - .1, cut, s) * (1.2 - mu) - .14 * shade - .2 * core + flat_ * (2.6 * lat * lat - .9);
    float hot = way == ${FLARE} ? smoothstep(.5, .66, where) * (strand(n * 4. + 1.5 * warp + seed) + .6 * web) : 0.; heat += .16 * hot;
    float t = T * (1. + heat) * mix(mix(.84, .72, cool), 1.05, mu), dark = mix(.86, .55, smoothstep(3000., 9000., T));
    float gold = smoothstep(4600., 5400., T) * (1. - smoothstep(6400., 7600., T));               // the yellow that solar pictures are shown in
    c = glow(t * (1. - .2 * gold)) * pow(max(.05, 1. + heat), 4.) * (1. - dark * (1. - pow(mu, .7))) * 1.5 + vec3(1., .82, .72) * 1.6 * hot * hot * mu;
    if (T > 7000. && way != ${PATCHES}) {                              // too hot to boil: a blazing middle, and slow waves around it
      float wave = sin(atan(n.x, n.z) * 6. + seed + 3. * warp.x) * (1. - lat * lat), veils = .5 * (noise(n * vec3(1.2, 9., 1.2) + seed + .4 * warp) - .5) + .3 * (noise(n * 19. + seed + 2. * warp) - .5);
      c *= 1. + .09 * wave + .4 * veils; c += vec3(.95, .97, 1.) * (1.05 * pow(mu, 2.2) * (.85 + .45 * veils + .1 * wave));
    }
    if (way == ${PATCHES}) {                                           // metals gathered in rings around the magnetic poles
      float g = acos(clamp(dot(n, normalize(vec3(.5, .62, .6))), -1., 1.)) + .2 * (warp.x + warp.y - 1.) + .1 * (noise(n * 17. + seed) - .5), ring = .5 + .5 * cos(g * 7.);
      c = mix(vec3(.42, .36, .9), vec3(1.02, .97, 1.1), smoothstep(.05, .95, ring)) * (.16 + 1.2 * pow(mu, .75)); c = mix(c, vec3(.98, .46, .66) * (.2 + pow(mu, .8)), smoothstep(.3, 0., abs(g - .35)) * .75);
    }
    if (way == ${SOOT}) { float soot = smoothstep(.28, .7, noise(n * 2.2 + seed + 1.3 * warp) * .7 + noise(n * 6. - seed + warp) * .3); c *= mix(vec3(.34, .15, .13), vec3(1., .74, .5), soot); }
    c = c * (1. + .1 * c) / (1. + .42 * c);
  }
  float off = max(r - 1., 0.), lively = way == ${FLARE} ? 1. : smoothstep(.1, .7, spots), loops = way == ${BANDS} ? 0. : smoothstep(way == ${FLARE} ? .52 : .6, way == ${FLARE} ? .74 : .82, noise(vec3(cos(a) * 2.6, sin(a) * 2.6, seed + r * 2. + time * .02))) * exp(-off * (way == ${FLARE} ? 6.5 : 13.)) * lively;
  vec3 tone = way == ${BANDS} ? vec3(.7, .16, .2) : way == ${SOOT} ? vec3(.8, .27, .1) : way == ${PATCHES} ? vec3(.6, .56, 1.) : glow(T) * (T > 7000. && way < ${SHELL} ? 1.5 : 1.);
  vec3 air = tone * ((way == ${BANDS} ? .12 : .3) * exp(-off * 7.) + .05 * exp(-off * 2.6)) + (way == ${BANDS} || T > 7000. ? vec3(0) : vec3(1, .24, .2) * (.5 * exp(-off * 34.) * (.3 + lively) + .75 * loops));
  float R = length(uv), fade = smoothstep(${REACH.toFixed(1)}, 1.6, r);
  if (way == ${SOOT}) air += vec3(.6, .2, .1) * .6 * exp(-off * 2.4) * smoothstep(.3, .75, noise(vec3(uv * 3.2, seed)) * .65 + noise(vec3(uv * 8., seed)) * .35);       // smoke that the star has blown off
  if (way == ${RING}) {                                             // gas flung from the equator of a star that spins too fast
    vec2 g = vec2(axis.x, axis.y / .22); float d = length(g), lit = smoothstep(1.02, 1.36, d) * exp(-1.7 * max(0., d - 1.3)) * (.35 + .65 * noise(vec3(d * 11., a * .8, seed))) * smoothstep(2., 1.45, d);
    if (axis.y > 0. && r < 1.) lit = 0.; air += mix(vec3(1., .55, .6), vec3(.85, .2, .42), smoothstep(1.2, 1.8, d)) * 1.2 * lit * (1. - disc); c = mix(c, vec3(1., .5, .6), min(.6, lit * .8) * disc); fade = 1.;
  }
  if (way == ${SHELL}) {                                             // the outer layers of a dying star, lit by what is left
    float wob = noise(vec3(cos(a) * 2., sin(a) * 2., seed)) - .5, two = fract(seed * 3.1), w = R * (1. + .3 * wob + (two > .5 ? .75 * (.5 - abs(sin(a))) : .12 * abs(axis.y))), f = .3 + 1.1 * strand(vec3(uv * 3.2, seed) + .4 * noise(vec3(uv * 5., seed))) + .7 * noise(vec3(uv * 10., seed)) * noise(vec3(uv * 4., -seed));
    air += f * (vec3(.1, .62, .6) * exp(-pow((w - .5) / .2, 2.)) + vec3(.95, .24, .17) * (exp(-pow((w - .8) / .085, 2.)) * .85 + .3 * exp(-pow((w - .95) / .12, 2.))) + vec3(.12, .2, .5) * .35 * smoothstep(.55, .1, w)); fade = smoothstep(1.35, 1., R);
  }
  if (way == ${PULSAR}) {                                             // two beams and a small bright ring of wind
    vec2 g = vec2(axis.x, axis.y); float up = abs(g.y), beam = exp(-pow(g.x / (.035 + .16 * up), 2.)) * exp(-1.5 * up) * smoothstep(1.25, .8, up) * (.7 + .3 * noise(vec3(g * 9., seed)));
    float d = length(vec2(g.x, g.y / .3)); air += vec3(.5, .66, 1.) * 1.35 * beam + vec3(.42, .3, .9) * (.8 * exp(-pow((d - .42) / .07, 2.)) + .4 * exp(-pow((d - .66) / .09, 2.))); fade = 1.;
  }
  if (way == ${WIND}) {                                             // a star blowing itself away
    vec2 u = uv * (1. + .35 * (noise(vec3(uv * 2.6, seed)) - .5)); float ray = noise(vec3(cos(a) * 3., sin(a) * 3., seed + R * 2.2)) * .5 + noise(vec3(u * 5., seed)) * .32 + noise(vec3(u * 12., seed)) * .18, web = strand(vec3(u * 3.4, seed)) + .6 * strand(vec3(u * 7., -seed));
    air += mix(vec3(.62, .5, 1.), vec3(.16, .55, .78), smoothstep(.35, .95, R)) * 1.5 * smoothstep(.3, .75, ray) * exp(-2.1 * max(0., R - .3)) + vec3(.95, .3, .42) * web * .75 * exp(-pow((R * (.9 + .25 * ray) - .78) / .15, 2.)); fade = smoothstep(1.3, .95, R);
  }
  air *= fade; float veil = max(air.r, max(air.g, air.b)) * .55 * (1. - disc);
  o = vec4((c * disc + air * (1. - disc)) * body.z, max(disc, veil)) * body.w;
}`
// Too far away to show a disc, a star is a point of light. How big it looks is glare, as in a photograph, and goes by how much light it gives.
const POINT_V = `${HEAD}
out vec2 at; flat out vec4 lamp; flat out float edge;
void main() {
  float px = star.z * small(int(how.x)) * pxPerUnit / dpr, light = how.y * flux(star.xy) * clamp(sqrt(pxPerUnit / dpr / 7.), .8, 2.6) * (1. - smoothstep(12., 25., px));
  edge = min(70., 5. + 5. * sqrt(light)); lamp = vec4(star.w, light, 0, 0); at = (vec2(gl_VertexID & 1, gl_VertexID >> 1) * 2. - 1.) * edge;
  gl_Position = light > .01 ? vec4((star.xy + at * dpr / pxPerUnit - mid) * perUnit, 0, 1) : vec4(2, 2, 2, 1);
}`
const POINT_F = `#version 300 es
precision highp float; in vec2 at; flat in vec4 lamp; flat in float edge; out vec4 o;
${GLOW}
void main() {
  float d = dot(at, at), long_ = 1.6 + 1.3 * sqrt(lamp.y); vec2 s = exp(-abs(at) / long_) * exp(-at.yx * at.yx / .45);
  float seen = lamp.y * (1.25 * exp(-d / 1.15) + .1 / pow(1. + d / 5., 1.55) + .05 * smoothstep(2.5, 9., lamp.y) * (s.x + s.y));
  vec3 c = glow(lamp.x); c = mix(c / max(c.r, max(c.g, c.b)), vec3(1), .12);
  o = vec4((1. - exp(-1.7 * seen * c)) * smoothstep(1., .6, sqrt(d) / edge), 0);
}`


export async function createSuns(gl: WebGL2RenderingContext) {
  const programs = await compile(gl, [[VERT, FRAG], [POINT_V, POINT_F], PLANETS])
  if (!programs) return null
  weave(gl)
  const [discs, points] = programs, planets = createPlanets(gl, programs[2])
  const rows = rowsOf(gl, [4, 4, 2])
  return {
    /** Small stars go last, so that a giant never hides its neighbor. One star alone can have a belt around it. */
    set(stars: { id: string; x: number; y: number }[], belt = false) {
      const all = stars.map(s => ({ ...s, sun: sunOf(s.id) })).sort((a, b) => b.sun.span - a.sun.span)
      const row = (x: number, y: number, s: Sun) => [x, y, s.radius, s.kelvin, s.cells, s.spots, s.seed, s.flat, s.way, Math.min(40, Math.max(.8, 1.25 * (s.suns ** 2 * (s.kelvin / 5772) ** 4) ** .27))]
      const out = all.flatMap(({ x, y, sun: s }) => {
        if (!s.pair) return [row(x, y, s)]
        const { sun: o, gap, angle } = s.pair, c = Math.cos(angle), d = Math.sin(angle), a = o.radius + gap / 2, b = s.radius + gap / 2
        return [row(x - c * a, y - d * a, s), row(x + c * b, y + d * b, o)]
      })
      if (belt) for (const { x, y, sun: s } of all) {
        const { inner, outer, tilt, lean } = systemOf(s), size = outer / 2.95, ring = (way: number) => [x, y, size, s.kelvin, inner / size, lean, s.seed, tilt, way, 0]
        out.unshift(ring(BELT_BACK)); out.push(ring(BELT_FRONT))
      }
      rows.fill(new Float32Array(out.flat())); planets.set(all)
    },
    draw(sight: Sight) {
      gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA)
      planets.draw(sight, false)
      see(gl, discs, sight); gl.uniform1f(discs.at.reach, sight.belt ? REACH : 2); gl.uniform1f(discs.at.time, sight.time ?? 0); gl.uniform1f(discs.at.belt, sight.belt ?? 0); rows.draw()
      planets.draw(sight, true)
      see(gl, points, sight); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_COLOR); rows.draw(); gl.disable(gl.BLEND)
    },
  }
}
