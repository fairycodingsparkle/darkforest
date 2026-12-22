/** What a star looks like. The rules treat every star alike, so this comes from its ID alone and is never a clue. */
export interface Sun { name: string; kelvin: number; /** In Suns, and really. */ suns: number; /** On the map. */ radius: number; cells: number; spots: number; flat: number; seed: number; way: number; pair?: { sun: Sun; gap: number; angle: number }; span: number }

// How each kind is drawn.
export const PLAIN = 0, SPOTTED = 1, FLARE = 2, BANDS = 3, PATCHES = 4, RING = 5, SOOT = 6, SHELL = 7, PULSAR = 8, WIND = 9, BELT_BACK = 10, BELT_FRONT = 11
type Range = [number, number]
// Share, name, way of drawing, temperature, radius in Suns, convection cells across a radius, spots, flattening by spin.
// Temperatures and radii are real. The mix is not: three quarters of real stars are red dwarfs, and the last few kinds are far rarer.
const KINDS: [number, string, number, Range, Range, number, number, number][] = [
  [.16, 'Red dwarf', PLAIN, [2700, 3500], [.13, .45], 17, .5, 0],
  [.08, 'Flare star', FLARE, [2900, 3500], [.15, .4], 15, .7, 0],
  [.07, 'Brown dwarf', BANDS, [900, 2100], [.09, .12], 6, 0, .06],
  [.14, 'Orange dwarf', PLAIN, [3900, 5000], [.6, .84], 22, .4, 0],
  [.05, 'Spotted star', SPOTTED, [4200, 5200], [1.8, 4], 16, .95, .03],
  [.12, 'Sun-like star', PLAIN, [5300, 6000], [.88, 1.12], 27, .22, 0],
  [.08, 'Yellow-white star', PLAIN, [6200, 7300], [1.2, 1.6], 30, .05, .04],
  [.06, 'White star', PLAIN, [7800, 9800], [1.6, 2.5], 4, 0, .12],
  [.035, 'Magnetic star', PATCHES, [8200, 11000], [1.8, 2.8], 4, 0, .02],
  [.03, 'Blue star', PLAIN, [13000, 24000], [2.8, 7], 3, 0, .1],
  [.02, 'Blue star with a ring of gas', RING, [14000, 22000], [3.5, 6], 3, 0, .2],
  [.05, 'Red giant', PLAIN, [3300, 4300], [15, 90], 2.6, .1, 0],
  [.02, 'Carbon star', SOOT, [2300, 2900], [180, 400], 2.4, 0, 0],
  [.04, 'White dwarf', PLAIN, [9000, 20000], [.009, .014], 2, 0, 0],
  [.02, 'White dwarf in a nebula', SHELL, [60000, 120000], [.015, .03], 2, 0, 0],
  [.012, 'Pulsar', PULSAR, [600000, 900000], [1.6e-5, 1.9e-5], 2, 0, 0],
  [.013, 'Wolf-Rayet star', WIND, [50000, 120000], [1, 4], 3, 0, 0],
]
// To scale, a red giant would be hundreds of times as wide as a red dwarf, and every star would be too small to see.
// So the map keeps the order and squeezes the range. Clouds around a star have a size of their own.
const CLOUDS: Record<number, number> = { [SHELL]: 1.25, [PULSAR]: .95, [WIND]: 1.05 }
const drawn = (way: number, suns: number) => CLOUDS[way] ?? .28 * suns ** .33
const LONE = new Set([RING, SHELL, PULSAR, WIND])
const memo = new Map<string, Sun>()
export function sunOf(id: string): Sun {
  const known = memo.get(id)
  if (known) return known
  let h = [...id].reduce((a, c) => Math.imul(a ^ c.charCodeAt(0), 16777619), 2166136261)
  const r = () => { h = (h + 0x6d2b79f5) | 0; let t = Math.imul(h ^ (h >>> 15), 1 | h); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296 }
  const total = KINDS.reduce((n, k) => n + k[0], 0), mix = ([a, b]: Range) => a + (b - a) * r()
  const make = (most = Infinity): Sun => {
    let pick = r() * total, k = 0
    while (k < KINDS.length - 1 && pick >= KINDS[k][0]) pick -= KINDS[k++][0]
    const [, name, way, t, size, cells, spots, flat] = KINDS[k]
    if (size[1] > most || (most < Infinity && LONE.has(way))) return make(most)
    const kelvin = mix(t), suns = mix(size), radius = drawn(way, suns)
    return { name, kelvin: Math.round(kelvin / 100) * 100, suns, radius, cells: cells * (.75 + .5 * r()), spots: spots * (.3 + r()), flat: flat * (.3 + r()), seed: r() * 97, way, span: radius }
  }
  const sun = make()
  if (!LONE.has(sun.way) && r() < .2) {                          // many stars have a close companion
    const other = make(Math.max(.85, sun.suns)), gap = Math.min(sun.radius, other.radius) * (r() < .3 ? -.12 : .6 + 2 * r())
    sun.pair = { sun: other, gap, angle: r() * 6.283 }; sun.span = sun.radius + other.radius + gap / 2
  }
  memo.set(id, sun)
  return sun
}
const wide = (suns: number) => (suns < .001 ? `${Math.round(suns * 1391400)} km wide` : Math.abs(suns - 1) < .15 ? 'as wide as the Sun' : `${Number(suns.toPrecision(suns < 1 ? 1 : 2)).toLocaleString()} × the Sun's width`)
export const nameOf = (s: Sun) => (s.pair ? `${s.name} and ${s.pair.sun.name.toLowerCase()}` : `${s.name} · ${s.kelvin.toLocaleString()} K · ${wide(s.suns)}`)
