import { useEffect, useMemo, useRef } from 'react'
import type { Replay, TurnRecord, View } from './api'
import { compile, LIVE } from './gl'
import { glows, trueGlows, type Glow } from './logic'
import { createSuns } from './suns'

export const PAD = 5                                            // the map's margin, shared with Galaxy
export const STEP = 900                                         // ms from one turn to the next
const EASE = STEP * 0.92
const BAND = 6                                                  // floats per star: x, y, spread, red, green, blue

const SPLAT_V = `#version 300 es
layout(location = 0) in vec3 star; layout(location = 1) in vec3 color;
uniform vec2 perUnit, mid; out vec2 at; out vec3 light;
void main() {
  at = (vec2(gl_VertexID & 1, gl_VertexID >> 1) * 2. - 1.) * 3.6;
  light = color / (6.2832 * star.z * star.z);                    // the same light, spread as wide as the doubt
  gl_Position = vec4((star.xy + at * star.z - mid) * perUnit, 0, 1);
}`
const SPLAT_F = `#version 300 es
precision highp float; in vec2 at; in vec3 light; out vec4 o;
void main() { o = vec4(light * max(0., exp(-.5 * dot(at, at)) - .0015), 1); }`
const PRINT_V = `#version 300 es
void main() { gl_Position = vec4(vec2(gl_VertexID & 1, gl_VertexID >> 1) * 4. - 1., 0, 1); }`
const PRINT_F = `#version 300 es
precision highp float; precision highp int;
uniform sampler2D sum; uniform vec2 perUnit, screen, mid; uniform float unit, side, dpr, near; uniform int count; uniform vec3 worlds[${LIVE}]; uniform vec3 paper;
out vec4 o;
uint h;
float rnd() { h = h * 747796405u + 2891336453u; uint w = ((h >> ((h >> 28u) + 4u)) ^ h) * 277803737u; return float((w >> 22u) ^ w) / 4294967296.; }
float photons(float mean) {                                     // how many arrive when this many are expected
  if (mean > 12.) return max(0., mean + sqrt(mean) * sqrt(-2. * log(max(rnd(), 1e-6))) * cos(6.2832 * rnd()));
  float p = exp(-mean), s = p, u = rnd(), n = 0.;
  for (int i = 0; i < 40 && u > s; i++) { n++; p *= mean / n; s += p; }
  return n;
}
void main() {
  ivec2 px = ivec2(gl_FragCoord.xy); vec2 p = (gl_FragCoord.xy / screen * 2. - 1.) / perUnit + mid;
  vec3 light = texelFetch(sum, px, 0).rgb * near;
  ivec2 g = ivec2(gl_FragCoord.xy / dpr); h = uint(g.x) * 1973u + uint(g.y) * 9277u * 65537u + 26699u; rnd();
  float total = dot(light, vec3(.3333)), seen = photons(total * 26.) / 26.;
  light *= mix(1., seen / max(total, 1e-5), .75 * sqrt(near));
  float age = 1e9;
  for (int i = 0; i < count; i++) age = min(age, (distance(p, worlds[i].xy) + worlds[i].z) / unit);
  float turns = max(1., ceil(age - 1e-4)), edge = fwidth(age), step0 = floor(age + .5), line = step0 >= 1. ? 1. - smoothstep(0., 1.6 * edge, abs(age - step0)) : 0.;
  vec2 out2 = max(max(-p, p - side), 0.); float inside = exp(-.5 * dot(out2, out2) / 9.);
  vec3 base = paper + inside * (count > 0 ? vec3(.085, .15, .165) * exp(-.5 * (turns - 1.)) + vec3(.07, .115, .12) * line * exp(-.28 * age) : vec3(0));
  float top = max(light.r, max(light.g, light.b)); light *= (1. - exp(-1.15 * pow(top, .8))) / max(top, 1e-5);      // lifts faint light, and keeps its color
  o = vec4(base + (1. - base) * light, 1);
}`

/** What part of the map is in view: its middle, and how many times it is enlarged. */
export interface Camera { x: number; y: number; zoom: number }
/** A world light is timed from, and how much later it counts while it is new. */
type World = [x: number, y: number, late: number]
interface Field { place(stars: { id: string; x: number; y: number }[]): void; draw(data: Float32Array, stars: number, worlds: World[] | undefined, size: number, unit: number, camera: Camera, clock: number): void }

/** Light adds up in a float texture, and a second pass prints it with the noise that counting photons really has. */
async function createField(canvas: HTMLCanvasElement): Promise<Field | null> {
  const gl = canvas.getContext('webgl2', { antialias: false, depth: false })
  if (!gl || !gl.getExtension('EXT_color_buffer_float')) return null
  const [programs, suns] = await Promise.all([compile(gl, [[SPLAT_V, SPLAT_F], [PRINT_V, PRINT_F]]), createSuns(gl)])
  if (!programs || !suns) return null
  const [splat, print] = programs
  const quads = gl.createVertexArray(), empty = gl.createVertexArray(), buffer = gl.createBuffer(), sum = gl.createTexture(), target = gl.createFramebuffer()
  gl.bindVertexArray(quads); gl.bindBuffer(gl.ARRAY_BUFFER, buffer)
  for (const i of [0, 1]) { gl.enableVertexAttribArray(i); gl.vertexAttribPointer(i, 3, gl.FLOAT, false, BAND * 4, i * 12); gl.vertexAttribDivisor(i, 1) }
  gl.bindTexture(gl.TEXTURE_2D, sum)
  const style = getComputedStyle(canvas), paper = rgb(style.getPropertyValue('--bg'))
  let w = 0, h = 0
  return {
    place: suns.set,
    draw(data, stars, worlds, size, unit, camera, clock) {
      if (w !== canvas.width || h !== canvas.height) {
        w = canvas.width; h = canvas.height
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, w, h, 0, gl.RGBA, gl.HALF_FLOAT, null)
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST)
        gl.bindFramebuffer(gl.FRAMEBUFFER, target); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, sum, 0)
      }
      const scale = (2 * Math.min(w, h) * camera.zoom) / (size + 2 * PAD), mid: [number, number] = [camera.x, camera.y]      // the same fit the map's drawing uses
      const dpr = Math.max(1, w / Math.max(1, canvas.clientWidth))
      gl.viewport(0, 0, w, h)
      gl.bindFramebuffer(gl.FRAMEBUFFER, target); gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT)
      gl.useProgram(splat.p); gl.uniform2f(splat.at.perUnit, scale / w, scale / h); gl.uniform2fv(splat.at.mid, mid)
      gl.bindVertexArray(quads); gl.bindBuffer(gl.ARRAY_BUFFER, buffer); gl.bufferData(gl.ARRAY_BUFFER, data, gl.DYNAMIC_DRAW)
      gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE); gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, stars); gl.disable(gl.BLEND)
      gl.bindFramebuffer(gl.FRAMEBUFFER, null)
      gl.useProgram(print.p); gl.uniform2f(print.at.perUnit, scale / w, scale / h); gl.uniform2fv(print.at.mid, mid); gl.uniform2f(print.at.screen, w, h)
      gl.uniform1f(print.at.unit, unit); gl.uniform1f(print.at.side, size); gl.uniform1f(print.at.dpr, dpr); gl.uniform1f(print.at.near, Math.max(0.14, Math.min(1, (3 / camera.zoom) ** 0.9)));      // up close, the stars matter more than the glow
      gl.uniform3fv(print.at.paper, paper)
      const from = worlds?.slice(0, LIVE) ?? []; gl.uniform1i(print.at.count, from.length)
      if (from.length) gl.uniform3fv(print.at.worlds, from.flat())
      gl.bindVertexArray(empty); gl.drawArrays(gl.TRIANGLES, 0, 3)
      suns.draw({ perUnit: [scale / w, scale / h], mid, pxPerUnit: scale / 2, unit, worlds, dpr, clock })
    },
  }
}

const rgb = (hex: string) => [1, 3, 5].map(i => parseInt(hex.trim().slice(i, i + 2), 16) / 255 || 0)
/** Heat as the color of a hot thing: ember, then amber, then nearly white. */
const EMBER = [[1, .3, .1], [1, .58, .24], [1, .86, .66]]
function ember(heat: number) { const t = Math.min(1.999, Math.max(0, heat) / 28), i = Math.floor(t); return EMBER[i].map((a, k) => a + (EMBER[i + 1][k] - a) * (t - i)) }

/**
 * The sky behind the map. Stars are scenery, and heat is light around them. In a civilization's view each star glows with the
 * heat it seems to give off, spread as wide as that reading is uncertain. It draws only while something changes, and reports whether it can.
 */
export function Light({ view, record, places, camera, size, unit, eyes, color, onReady }: { view?: View; record: TurnRecord; places: Replay['stars']; camera: Camera; size: number; unit: number; eyes: number | null; color: (civ: number) => string; onReady: (ok: boolean) => void }) {
  const light = useMemo(() => (view ? glows(view, unit) : trueGlows(record, places, unit)), [view, record, places, unit])
  const box = useRef<HTMLDivElement>(null), show = useRef<(g: Glow[], color: (civ: number) => string, eyes: number | null, turn: number) => void>(() => {}), look = useRef<(c: Camera) => void>(() => {}), aim = useRef(camera), place = useRef<(s: Replay['stars']) => void>(() => {})
  useEffect(() => {
    const canvas = document.createElement('canvas'), el = box.current!
    el.append(canvas)
    let field: Field | null = null, placed: Parameters<Field['place']>[0] = []
    onReady(false)                                              // the plain map shows until the sky has compiled
    const calm = matchMedia('(prefers-reduced-motion: reduce)'), css = getComputedStyle(el)
    let now = new Map<string, number[]>(), from = now, to = now, start = 0, frame = 0
    let worlds = new Map<string, World>(), was = worlds, next = worlds, blind = false, clock = 0, left = 0, due = 0        // planets move on as turns pass
    const paint = () => { if (field && canvas.width && canvas.height) field.draw(new Float32Array([...now.values()].flat()), now.size, blind || worlds.size ? [...worlds.values()] : undefined, size, unit, aim.current, clock) }
    const settle = () => { now = to; clock = due; worlds = new Map([...next].filter(([, w]) => w[2] === 0)); paint() }
    const tick = (t: number) => {
      const k = Math.min(1, (t - start) / EASE), e = k * k * (3 - 2 * k), late = Math.max(0, (k - 0.55) / 0.45)
      if (k === 1) { frame = 0; settle(); return }
      now = new Map([...to].map(([id, b]) => { const a = from.get(id); return [id, a ? b.map((v, i) => a[i] + (v - a[i]) * e) : [b[0], b[1], b[2], b[3] * e, b[4] * e, b[5] * e]] }))
      worlds = new Map([...next].map(([id, w]) => { const a = was.get(id)?.[2] ?? 0; return [id, [w[0], w[1], a + (w[2] - a) * late * (2 - late)]] }))
      clock = left + (due - left) * e; paint(); frame = requestAnimationFrame(tick)
    }
    look.current = c => { aim.current = c; if (!frame) paint() }
    show.current = (glows, color, eyes, turn) => {
      due = turn; left = Math.abs(turn - clock) > 2 ? turn - Math.sign(turn - clock) : clock
      blind = eyes != null
      const had = worlds, own = glows.filter(g => g.own)
      from = now
      // Agents' worlds shine in their own color, over a faint wash that joins up into territory. Everyone else's heat is an ember.
      const tint = (g: Glow) => { const civ = g.own ? eyes : g.owner, name = civ == null ? undefined : /--civ-\d/.exec(color(civ))?.[0]; return name && rgb(css.getPropertyValue(name)) }
      to = new Map(glows.flatMap((g): [string, number[]][] => {
        const c = tint(g), row = (spread: number, light: number, c: number[]) => [g.x, g.y, spread, ...c.map(v => v * light)]
        if (c) return [[g.id, row(1.9, 5 + 0.45 * g.light, c)], [`${g.id} land`, row(4.6, 13, c)]]
        if (eyes == null) return [[g.id, row(g.spread, 0.24 * g.light, ember(g.light).map(v => 0.45 * v + 0.3))]]             // gray, as scripted civilizations are
        return [[g.id, row(g.spread, g.light * (g.likely ? 0.95 : 0.55), g.likely ? [1, 0.88, 0.7] : ember(g.light))]]
      }))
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
    void createField(canvas).then(made => { if (gone || !made) return; field = made; made.place(placed); paint(); onReady(true) })
    return () => { gone = true; canvas.removeEventListener('webglcontextlost', lost); resize.disconnect(); cancelAnimationFrame(frame); show.current = () => {}; place.current = () => {}; canvas.getContext('webgl2')?.getExtension('WEBGL_lose_context')?.loseContext(); canvas.remove() }
  }, [size, unit, onReady])
  useEffect(() => place.current(places), [places, size, unit, onReady])
  useEffect(() => show.current(light, color, eyes, record.turn), [light, color, eyes, record.turn, size, unit, onReady])
  useEffect(() => look.current(camera), [camera, size, unit, onReady])
  return <div className="light" ref={box} aria-hidden="true" />
}
