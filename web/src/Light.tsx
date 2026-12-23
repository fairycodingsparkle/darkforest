import { useEffect, useMemo, useRef } from 'react'
import type { Replay, TurnRecord, View } from './api'
import { CLOTH, compile, LIVE, NOISE, rowsOf, type Program } from './gl'
import { glows, trueGlows, type Glow } from './logic'
import { createSuns } from './suns'

export const PAD = 7                                            // the map's margin, shared with Galaxy
export const STEP = 900                                         // ms from one turn to the next
const EASE = STEP * 0.92

const QUAD = `vec2 corner() { return vec2(gl_VertexID & 1, gl_VertexID >> 1) * 2. - 1.; }`
// Each light is x, y and spread, then its color, then how much of the dust there is gone. Each echo is x, y, radius and width, then its color.
const SPLAT_V = `#version 300 es
layout(location = 0) in vec3 star; layout(location = 1) in vec4 color;
uniform vec2 perUnit, mid; out vec2 at; out vec4 light;
${QUAD}
void main() {
  at = corner() * (color.r + color.g + color.b > 0. ? 4.4 : 2.7); light = vec4(color.rgb / (6.2832 * star.z * star.z), color.a);                       // the same light, spread as wide as the doubt
  gl_Position = vec4((star.xy + at * star.z - mid) * perUnit, 0, 1);
}`
const SPLAT_F = `#version 300 es
precision highp float; in vec2 at; in vec4 light; out vec4 o;
void main() {                                                   // a bright middle, and a long tail as light really has
  float r = dot(at, at), core = exp(-.5 * r); o = vec4(light.rgb * (.62 * core + .34 * pow(1. + r, -1.4)) * smoothstep(4.4, 1.6, sqrt(r)), light.a * core);
}`
const ECHO_V = `#version 300 es
layout(location = 0) in vec4 shell; layout(location = 1) in vec3 color;
uniform vec2 perUnit, mid; out vec2 at; out vec3 light; flat out vec2 size;
${QUAD}
void main() { size = shell.zw; at = corner() * (shell.z * 1.3 + 3. * shell.w); light = color; gl_Position = vec4((shell.xy + at - mid) * perUnit, 0, 1); }`
const ECHO_F = `#version 300 es
precision highp float; uniform highp sampler2D dust; in vec2 at; in vec3 light; flat in vec2 size; out vec4 o;
void main() {                                                   // a thin front, and gas still glowing behind it. Dust at other depths catches the light sooner or later, so the front is ragged
  float deep = texelFetch(dust, ivec2(gl_FragCoord.xy), 0).r, d = (length(at) - size.x - (deep - .62) * min(5., size.x * .32)) / size.y; o = vec4(light * (d > 0. ? exp(-d * d * 2.5) : max(exp(-d * d * 2.5), .3 * exp(d * .45))), 0);
}`
const FULL = `#version 300 es
void main() { gl_Position = vec4(vec2(gl_VertexID & 1, gl_VertexID >> 1) * 4. - 1., 0, 1); }`
// The dust between the stars, and the far stars that show through its gaps. Drawn again only when the view moves.
const DUST_F = `#version 300 es
precision highp float; precision highp int;
uniform vec2 perUnit, screen, mid; uniform float seed, dpr, pxPerUnit, side; out vec4 o;
${NOISE}
const mat2 R = mat2(.8, .6, -.6, .8);
// Blended by hand: a texture's own blending is too coarse, and light falling across it would show the steps.
float silk(vec2 p, int k) {
  ivec2 i = ivec2(floor(p)); vec2 f = fract(p); f = f * f * f * (f * (f * 6. - 15.) + 10.); k += int(seed);
  return mix(mix(texelFetch(cloth, ivec3(i, k) & 63, 0).r, texelFetch(cloth, ivec3(i + ivec2(1, 0), k) & 63, 0).r, f.x), mix(texelFetch(cloth, ivec3(i + ivec2(0, 1), k) & 63, 0).r, texelFetch(cloth, ivec3(i + 1, k) & 63, 0).r, f.x), f.y);
}
float cloud(vec2 p, int n) { float s = 0., a = .5; for (int i = 0; i < n; i++) { s += a * silk(p, i * 3); p = R * p * 2.03; a *= .5; } return s; }
void main() {
  vec2 p = (gl_FragCoord.xy / screen * 2. - 1.) / perUnit + mid, s = p * .034 + seed;
  vec2 warp = vec2(cloud(s, 5), cloud(s + 37., 5)) - .5; float broad = cloud(s * 1.25 + 1.9 * warp, 5), thread = 0., a = .5, wide = .052;
  vec2 q = p * wide + seed + 1.5 * warp;
  for (int i = 0; i < 11; i++) {                                // finer threads come in as the view gets closer
    float seen = smoothstep(2.5, 6., pxPerUnit / dpr / wide); if (seen <= 0.) break;
    float n = 1. - abs(2. * silk(q, i * 5 + 20) - 1.); thread += a * seen * n * n; q = R * q * 2.07; wide *= 2.07; a *= .53;
  }
  float dust = clamp(broad * .95 + (thread - .36) * .85 * smoothstep(.2, .6, broad), 0., 1.4);
  vec3 far = vec3(0);
  for (int k = 0; k < 3; k++) {
    float cell = 7. + 9. * float(k); vec2 g = (gl_FragCoord.xy / dpr + mid * (1. + float(k)) * 1.1) / cell; ivec2 c = ivec2(floor(g)) + 512 * k;
    vec3 h = texelFetch(cloth, ivec3(c, c.x / 64 + c.y / 64 * 7 + k * 11) & 63, 0).rgb, t = texelFetch(cloth, ivec3(c.yx + 9, k * 5 + 3) & 63, 0).rgb;
    float d = length((fract(g) - .2 - .6 * h.xy) * cell); far += mix(vec3(1., .72, .5), vec3(.7, .84, 1.), t.x) * pow(h.z, 7. - float(k)) * exp(-d * d * (1.9 - .3 * float(k)));
  }
  o = vec4(dust, far * exp(-5.5 * max(0., dust - .28)));
}`
const PRINT_F = `#version 300 es
precision highp float; precision highp int;
uniform sampler2D sum, dust; uniform vec2 perUnit, screen, mid; uniform float unit, side, dpr, near, blind; uniform int count; uniform vec3 worlds[${LIVE}]; uniform vec3 paper;
out vec4 o;
vec4 lamp(ivec2 p) { return texelFetch(sum, clamp(p, ivec2(0), ivec2(screen) - 1), 0); }
float hill(ivec2 p) { return texelFetch(dust, clamp(p, ivec2(0), ivec2(screen) - 1), 0).r; }
float rnd(ivec2 p) { uint h = uint(p.x) * 1973u + uint(p.y) * 9277u * 65537u + 26699u; h = (h ^ (h >> 15u)) * 2654435769u; return float((h ^ (h >> 13u)) & 0xffffu) / 65535.; }
float noise2(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3. - 2. * f); ivec2 c = ivec2(i); return mix(mix(rnd(c), rnd(c + ivec2(1, 0)), f.x), mix(rnd(c + ivec2(0, 1)), rnd(c + 1), f.x), f.y); }
void main() {
  ivec2 px = ivec2(gl_FragCoord.xy); vec2 p = (gl_FragCoord.xy / screen * 2. - 1.) / perUnit + mid; vec4 here = lamp(px), sky = texelFetch(dust, px, 0);
  vec3 light = here.rgb * near; float gone = 1. - exp(-1.3 * here.a * here.a), thick = sky.r * (1. - .5 * gone), power = dot(light, vec3(.3333));
  int e = int(1.5 * dpr), f = int(9. * dpr);                    // light falls across the dust from wherever it is brightest
  vec2 slope = vec2(hill(px + ivec2(e, 0)) - hill(px - ivec2(e, 0)), hill(px + ivec2(0, e)) - hill(px - ivec2(0, e)));
  vec3 one = vec3(.3333); vec2 way = vec2(dot(lamp(px + ivec2(f, 0)).rgb - lamp(px - ivec2(f, 0)).rgb, one), dot(lamp(px + ivec2(0, f)).rgb - lamp(px - ivec2(0, f)).rgb, one)) * near / (power + .004);
  vec3 n = normalize(vec3(-slope * 7.5, 1.)), l = normalize(vec3(way * 2.4, .55)); float face = max(0., dot(n, l));
  float body = smoothstep(.3, .72, thick), scatter = (.03 + 1.6 * body) * exp(-1.9 * max(0., thick - .74)) * (.28 + 1.05 * face);
  vec3 lit = light * (scatter * 1.65 + .05);
  float age = 1e9; for (int i = 0; i < count; i++) age = min(age, (distance(p, worlds[i].xy) + worlds[i].z) / unit);
  float edge = fwidth(age), step0 = floor(age + .5), line = count > 0 && step0 >= 1. ? 1. - smoothstep(0., 1.3 * edge, abs(age - step0)) : 0.;
  float known = blind > .5 ? (count > 0 ? .12 + .88 * exp(-.42 * age) : .12) : 1.;                          // news from far away is old, so an agent sees less of what is there
  vec3 cold = mix(vec3(.012, .021, .026), mix(vec3(.105, .072, .052), vec3(.034, .078, .09), smoothstep(.3, .8, noise2(p * .021))), body * (.45 + .75 * face)) * exp(-1.2 * max(0., thick - .7));
  vec3 base = paper * .42 + cold * known + sky.gba * .62 * known * near + vec3(.05, .1, .1) * line * exp(-.3 * age);
  float top = max(lit.r, max(lit.g, lit.b)); lit *= (1. - exp(-1.5 * pow(top, .85))) / max(top, 1e-5); lit = mix(lit, vec3(dot(lit, vec3(.33))), .35 * smoothstep(.45, 1., top));
  float r = rnd(px / max(1, int(dpr))); o = vec4((base + (1. - base) * lit) * (.965 + .07 * r) + (r - .5) / 200., 1);
}`

/** What part of the map is in view: its middle, and how many times it is enlarged. */
export interface Camera { x: number; y: number; zoom: number }
/** A world light is timed from, and how much later it counts while it is new. */
type World = [x: number, y: number, late: number]
interface Field { place(stars: { id: string; x: number; y: number }[]): void; draw(lights: Float32Array, echoes: Float32Array, worlds: World[] | undefined, size: number, unit: number, camera: Camera, clock: number): void }

/** Light adds up in a float texture. A second pass lets it fall on the dust. */
async function createField(canvas: HTMLCanvasElement, seed: number): Promise<Field | null> {
  const gl = canvas.getContext('webgl2', { antialias: false, depth: false })
  if (!gl || !gl.getExtension('EXT_color_buffer_float')) return null
  const [programs, suns] = await Promise.all([compile(gl, [[SPLAT_V, SPLAT_F], [ECHO_V, ECHO_F], [FULL, DUST_F], [FULL, PRINT_F]]), createSuns(gl)])
  if (!programs || !suns) return null
  const [splat, echo, dust, print] = programs, empty = gl.createVertexArray(), lights = rowsOf(gl, [3, 4]), shells = rowsOf(gl, [4, 3])
  const layer = (slot: number) => { const texture = gl.createTexture(), frame = gl.createFramebuffer(); return { frame, size(w: number, h: number) {
    gl.activeTexture(gl.TEXTURE0 + slot); gl.bindTexture(gl.TEXTURE_2D, texture); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, w, h, 0, gl.RGBA, gl.HALF_FLOAT, null)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST)
    gl.bindFramebuffer(gl.FRAMEBUFFER, frame); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0) } } }
  const sum = layer(0), sky = layer(2), paper = rgb(getComputedStyle(canvas).getPropertyValue('--bg'))
  let w = 0, h = 0, drawn = ''
  return {
    place: suns.set,
    draw(data, echoes, worlds, size, unit, camera, clock) {
      if (w !== canvas.width || h !== canvas.height) { w = canvas.width; h = canvas.height; sum.size(w, h); sky.size(w, h); drawn = '' }
      const scale = (2 * Math.min(w, h) * camera.zoom) / (size + 2 * PAD), mid: [number, number] = [camera.x, camera.y]      // the same fit the map's drawing uses
      const dpr = Math.max(1, w / Math.max(1, canvas.clientWidth)), view = `${scale} ${mid}`
      const aim = ({ p, at }: Program) => { gl.useProgram(p); gl.uniform2f(at.perUnit, scale / w, scale / h); gl.uniform2fv(at.mid, mid); gl.uniform2f(at.screen, w, h); gl.uniform1f(at.dpr, dpr); gl.uniform1f(at.side, size) }
      gl.viewport(0, 0, w, h); gl.disable(gl.BLEND)
      if (view !== drawn) {
        drawn = view; gl.bindFramebuffer(gl.FRAMEBUFFER, sky.frame); aim(dust); gl.uniform1f(dust.at.seed, seed); gl.uniform1f(dust.at.pxPerUnit, scale / 2); gl.uniform1i(dust.at.cloth, CLOTH)
        gl.bindVertexArray(empty); gl.drawArrays(gl.TRIANGLES, 0, 3)
      }
      gl.bindFramebuffer(gl.FRAMEBUFFER, sum.frame); gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT); gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE)
      aim(splat); lights.fill(data); lights.draw(); aim(echo); gl.uniform1i(echo.at.dust, 2); shells.fill(echoes); shells.draw(); gl.disable(gl.BLEND)
      gl.bindFramebuffer(gl.FRAMEBUFFER, null); aim(print); gl.uniform1i(print.at.dust, 2); gl.uniform1f(print.at.unit, unit); gl.uniform1f(print.at.near, Math.max(0.2, Math.min(1, (3 / camera.zoom) ** 0.7)))      // up close, the stars matter more than the glow
      gl.uniform3fv(print.at.paper, paper); gl.uniform1f(print.at.blind, worlds ? 1 : 0)
      const from = worlds?.slice(0, LIVE) ?? []; gl.uniform1i(print.at.count, from.length)
      if (from.length) gl.uniform3fv(print.at.worlds, from.flat())
      gl.bindVertexArray(empty); gl.drawArrays(gl.TRIANGLES, 0, 3)
      suns.draw({ perUnit: [scale / w, scale / h], mid, pxPerUnit: scale / 2, unit, worlds, dpr, clock })
    },
  }
}

interface Spent { id: string; x: number; y: number; share: number }
/** Light sent out by something that happened on a turn, still on its way. */
export interface Echo { x: number; y: number; turn: number; power: number; civ?: number }
const rgb = (hex: string) => [1, 3, 5].map(i => parseInt(hex.trim().slice(i, i + 2), 16) / 255 || 0)
/** Heat as the color of a hot thing: ember, then amber, then nearly white. */
const EMBER = [[1, .3, .1], [1, .58, .24], [1, .86, .66]]
function ember(heat: number) { const t = Math.min(1.999, Math.max(0, heat) / 28), i = Math.floor(t); return EMBER[i].map((a, k) => a + (EMBER[i + 1][k] - a) * (t - i)) }

/**
 * The sky behind the map. Stars are scenery, and heat is light around them. In a civilization's view each star glows with the
 * heat it seems to give off, spread as wide as that reading is uncertain. It draws only while something changes, and reports whether it can.
 */
export function Light({ view, record, places, camera, size, unit, eyes, color, match, matter, echoes, onReady }: ({ view?: View; record: TurnRecord } | { view: View; record?: undefined }) & { /** Picks the dust. */ match: string; /** What a star starts with. */ matter: number; echoes: Echo[]; places: Replay['stars']; camera: Camera; size: number; unit: number; eyes: number | null; color: (civ: number) => string; onReady: (ok: boolean) => void }) {
  const light = useMemo(() => (view ? glows(view, unit) : trueGlows(record!, places, unit)), [view, record, places, unit])
  const seed = useMemo(() => [...match].reduce((h, x) => (h * 31 + x.charCodeAt(0)) >>> 0, 7) % 41, [match])
  // Civilizations eat the matter around their stars, so the dust thins where they have been. An agent knows this only of its own worlds.
  const spent = useMemo(() => (view ? view.briefing.worlds.map(w => [w.star, w.matter] as const) : Object.entries(record!.matter)).map(([id, left]): Spent => ({ id, x: places[id][0] * unit, y: places[id][1] * unit, share: Math.max(0, 1 - left / matter) })), [view, record, places, unit, matter])
  const rings = useRef(echoes); rings.current = echoes
  const box = useRef<HTMLDivElement>(null), show = useRef<(g: Glow[], color: (civ: number) => string, eyes: number | null, turn: number, spent: Spent[]) => void>(() => {}), look = useRef<(c: Camera) => void>(() => {}), aim = useRef(camera), place = useRef<(s: Replay['stars']) => void>(() => {})
  useEffect(() => {
    const canvas = document.createElement('canvas'), el = box.current!
    el.append(canvas)
    let field: Field | null = null, placed: Parameters<Field['place']>[0] = []
    onReady(false)                                              // the plain map shows until the sky has compiled
    const calm = matchMedia('(prefers-reduced-motion: reduce)'), css = getComputedStyle(el)
    let now = new Map<string, number[]>(), from = now, to = now, start = 0, frame = 0
    let hue = (_: number) => ''
    let worlds = new Map<string, World>(), was = worlds, next = worlds, blind = false, clock = 0, left = 0, due = 0        // planets move on as turns pass
    /** Light from what happened, as far out as it has got by now, and fainter the farther it goes. */
    const shells = () => rings.current.flatMap(({ x, y, turn, power, civ }) => {
      const age = clock - turn + 0.45, name = civ == null ? undefined : /--civ-\d/.exec(hue(civ))?.[0], c = name ? rgb(css.getPropertyValue(name)) : [1, .74, .5]
      return age <= 0 || age > 7 ? [] : [x, y, age * unit, 0.42 + 0.1 * age * unit ** 0.5, ...c.map(v => ((0.55 * v + 0.45) * power * Math.min(1, (7 - age) / 3)) / (0.6 + age ** 1.5))]
    })
    const paint = () => { if (field && canvas.width && canvas.height) field.draw(new Float32Array([...now.values()].flat()), new Float32Array(shells()), blind || worlds.size ? [...worlds.values()] : undefined, size, unit, aim.current, clock) }
    const settle = () => { now = to; clock = due; worlds = new Map([...next].filter(([, w]) => w[2] === 0)); paint() }
    const tick = (t: number) => {
      const k = Math.min(1, (t - start) / EASE), e = k * k * (3 - 2 * k), late = Math.max(0, (k - 0.55) / 0.45)
      if (k === 1) { frame = 0; settle(); return }
      now = new Map([...to].map(([id, b]) => { const a = from.get(id); return [id, a ? b.map((v, i) => a[i] + (v - a[i]) * e) : [...b.slice(0, 3), ...b.slice(3).map(v => v * e)]] }))
      worlds = new Map([...next].map(([id, w]) => { const a = was.get(id)?.[2] ?? 0; return [id, [w[0], w[1], a + (w[2] - a) * late * (2 - late)]] }))
      clock = left + (due - left) * e; paint(); frame = requestAnimationFrame(tick)
    }
    look.current = c => { aim.current = c; if (!frame) paint() }
    show.current = (glows, color, eyes, turn, spent) => {
      hue = color
      due = turn; left = Math.abs(turn - clock) > 2 ? turn - Math.sign(turn - clock) : clock
      blind = eyes != null
      const had = worlds, own = glows.filter(g => g.own)
      from = now
      // Agents' worlds shine in their own color, over a faint wash that joins up into territory. Everyone else's heat is an ember.
      const tint = (g: Glow) => { const civ = g.own ? eyes : g.owner, name = civ == null ? undefined : /--civ-\d/.exec(color(civ))?.[0]; return name && rgb(css.getPropertyValue(name)) }
      to = new Map([...spent.map(({ id, x, y, share }): [string, number[]] => [`${id} spent`, [x, y, 2.9, 0, 0, 0, share]]), ...glows.flatMap((g): [string, number[]][] => {
        const c = tint(g), row = (spread: number, light: number, c: number[]) => [g.x, g.y, spread, ...c.map(v => v * light), 0]
        if (c) return [[g.id, row(1.9, 5 + 0.45 * g.light, c)], [`${g.id} land`, row(4.6, 13, c)]]
        if (eyes == null) return [[g.id, row(g.spread, 0.24 * g.light, ember(g.light).map(v => 0.45 * v + 0.3))]]             // gray, as scripted civilizations are
        return [[g.id, row(g.spread, g.light * (g.likely ? 0.62 : 0.5), g.likely ? [1, 0.88, 0.7] : ember(g.light))]]
      })])
      // A new colony's sight grows outward from it, and a lost one's shrinks back.
      const gap = (x: number, y: number, others: World[]) => Math.min(size, ...others.map(w => Math.hypot(w[0] - x, w[1] - y) + w[2]))
      next = new Map(own.map(g => [g.id, [g.x, g.y, 0] as World]))
      was = new Map(own.map(g => [g.id, had.get(g.id) ?? [g.x, g.y, gap(g.x, g.y, [...had.values()])]]))
      for (const [id, w] of had) if (!next.has(id)) { was.set(id, w); next.set(id, [w[0], w[1], Math.max(0.01, gap(w[0], w[1], own.map(g => [g.x, g.y, 0])))]) }
      if (calm.matches || !from.size) { cancelAnimationFrame(frame); frame = 0; settle(); return }
      start = performance.now(); if (!frame) frame = requestAnimationFrame(tick)
    }
    place.current = places => { placed = Object.entries(places).map(([id, [x, y]]) => ({ id, x: x * unit, y: y * unit })); field?.place(placed); if (!frame) paint() }
    const resize = new ResizeObserver(() => { const d = Math.min(2, devicePixelRatio || 1); canvas.width = Math.round(el.clientWidth * d); canvas.height = Math.round(el.clientHeight * d); paint() })
    resize.observe(el)
    const lost = () => onReady(false)
    canvas.addEventListener('webglcontextlost', lost)
    let gone = false
    void createField(canvas, seed).then(made => { if (gone || !made) return; field = made; made.place(placed); paint(); onReady(true) })
    return () => { gone = true; canvas.removeEventListener('webglcontextlost', lost); resize.disconnect(); cancelAnimationFrame(frame); show.current = () => {}; place.current = () => {}; canvas.getContext('webgl2')?.getExtension('WEBGL_lose_context')?.loseContext(); canvas.remove() }
  }, [size, unit, seed, onReady])
  useEffect(() => place.current(places), [places, size, unit, seed, onReady])
  const turn = record?.turn ?? view!.briefing.turn
  useEffect(() => show.current(light, color, eyes, turn, spent), [light, color, eyes, turn, spent, size, unit, seed, onReady])
  useEffect(() => look.current(camera), [camera, size, unit, seed, onReady])
  return <div className="light" ref={box} aria-hidden="true" />
}
