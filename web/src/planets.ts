import { BANDS, FLARE, PATCHES, PLAIN, PULSAR, RING, SHELL, SOOT, SPOTTED, WIND, type Sun } from './stars'

/** A planet is scenery, like the star it circles: no rule knows about it. */
export interface Planet { kind: number; name: string; /** In Earths. */ earths: number; /** Distance from the star, in Earth's distances. */ au: number; /** Light it gets, in Earth's sunlight. */ light: number; phase: number; seed: number; rings: boolean }

export const ROCK = 0, LAVA = 1, OCEAN = 2, ICE = 3, HAZE = 4, GIANT = 5, NEPTUNE = 6, DESERT = 7
const NAMES = ['bare rock', 'lava world', 'temperate world', 'ice world', 'small Neptune', 'gas giant', 'ice giant', 'desert world']

/**
 * How many planets a star gets on average: small ones close in, Neptunes further out, and giants. From surveys, where there are any:
 * red dwarfs have 2.5 planets of 1 to 4 Earths' width within 200 days (Dressing and Charbonneau 2015), and Sun-like stars have
 * 14 giants per 100 stars at 2 to 8 au and 9 more out to 32 au (Fulton and others 2021), and 0.4 to 0.6 rocky planets each at a
 * mild distance (Bryson and others 2021). The rest are guesses: hot stars, brown dwarfs and dead stars are poorly known.
 */
function rates(s: Sun): [small: number, neptunes: number, giants: number, hot: number] {
  if (s.way === RING || s.way === WIND || s.way === SHELL) return [0, 0, 0, 0]
  if (s.way === PULSAR) return [0.05, 0, 0, 0]
  if (s.way === BANDS) return [1, 0, 0, 0]
  if (s.way === SOOT) return [0, 0.1, 0.15, 0]
  if (s.suns < 0.02) return [0.15, 0, 0.05, 0]                   // white dwarfs
  if (s.suns > 10) return [0.2, 0.3, 0.2, 0]                     // a red giant has swallowed the nearest ones
  if (s.way === FLARE || s.kelvin < 3700) return [5.6, 0.3, 0.05, 0.001]
  if (s.kelvin < 5200 && s.way === PLAIN) return [5.4, 0.6, 0.24, 0.004]
  if (s.way === SPOTTED) return [1, 0.4, 0.15, 0]
  if (s.kelvin < 6100) return [5.6, 0.7, 0.34, 0.006]
  if (s.kelvin < 7400) return [3, 0.6, 0.36, 0.006]
  if (s.way === PATCHES || s.kelvin < 12000) return [0.5, 0.3, 0.25, 0.003]
  return [0, 0.05, 0.05, 0]
}

/** Every planet of a star, nearest first, always the same for the same star. */
export function planetsOf(s: Sun): Planet[] {
  const known = memo.get(s)
  if (known) return known
  let h = Math.floor(s.seed * 1e7)
  const r = () => { h = (h + 0x6d2b79f5) | 0; let t = Math.imul(h ^ (h >>> 15), 1 | h); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296 }
  const some = (mean: number) => { let n = 0, p = r(); const stop = Math.exp(-mean); while (p > stop) { n++; p *= r() } return n }
  const between = (a: number, b: number) => a * (b / a) ** r()                                        // even in the logarithm, as orbits roughly are
  const lum = s.suns ** 2 * (s.kelvin / 5772) ** 4, mass = s.suns < 0.02 ? 0.6 : s.suns > 10 ? 1.3 : s.kelvin < 5000 ? Math.max(0.05, s.suns) : s.suns ** 0.9
  const near = Math.max(0.012, (s.suns / 215) * 2.6), axis = (days: number) => Math.cbrt(mass * (days / 365.25) ** 2)
  const share = s.pair ? 0.45 : 1                                                                     // a close companion clears away planets
  const [small, neptunes, giants, hot] = rates(s).map(v => v * share), dim = s.kelvin < 3700
  const orbits: [au: number, earths: number][] = []
  for (let n = some(small); n--;) orbits.push([axis(between(1.2, dim ? 260 : 700)), r() < (dim ? 0.72 : 0.58) ? between(0.5, 1.7) : between(2, 3.6)])
  for (let n = some(neptunes); n--;) orbits.push([between(2, 25) * Math.sqrt(Math.max(0.05, mass)), between(3.6, 5.5)])
  for (let n = some(giants); n--;) orbits.push([r() < 0.61 ? between(1.4, 8) : between(8, 30), between(8, 12.5)])
  if (r() < hot) orbits.push([between(0.03, 0.07), between(11, 16)])
  orbits.sort((a, b) => a[0] - b[0])
  const out: Planet[] = []
  for (const [au, earths] of orbits) {
    if (au < near || (out.length && au < out.at(-1)!.au * 1.25) || out.length === 7) continue           // too close to last, and neighbors would throw each other out
    const light = lum / (au * au)
    const kind = earths > 7 ? GIANT : earths > 3.7 ? NEPTUNE : earths > 1.8 ? HAZE : light > 250 ? LAVA : light > 1.15 ? (r() < 0.5 ? ROCK : DESERT) : light > 0.3 ? (r() < 0.75 ? OCEAN : DESERT) : r() < 0.3 ? ROCK : ICE
    out.push({ kind, name: NAMES[kind], earths, au, light, phase: r() * 6.283, seed: r() * 97, rings: earths > 3.7 && light < 3 && r() < 0.4 })
  }
  memo.set(s, out)
  return out
}
const memo = new WeakMap<Sun, Planet[]>()

/** Where a star's planets go on the map. Distances keep their order and are squeezed to fit, as the stars' sizes are. */
export function systemOf(s: Sun) {
  const step = Math.min(s.span, 0.4), planets = planetsOf(s).map((p, i) => ({ ...p, orbit: s.span + step * (0.6 + 0.52 * i), radius: step * 0.13 * p.earths ** 0.4 }))
  const inner = (planets.at(-1)?.orbit ?? s.span + step * 0.2) + step * 0.42
  return { step, planets, inner, outer: inner + step * 0.75, tilt: 0.6 * ((s.seed * 0.37) % 1) - 0.3, lean: 0.4 + 0.22 * ((s.seed * 0.91) % 1) }
}

/** The planets in a few words, such as "2 bare rocks, gas giant". */
export function planetNames(planets: Planet[]): string {
  const counts = new Map<string, number>()
  for (const p of planets) counts.set(p.name, (counts.get(p.name) ?? 0) + 1)
  return [...counts].map(([name, n]) => (n > 1 ? `${n} ${name}s` : name)).join(', ').replace(/^./, c => c.toUpperCase())
}
