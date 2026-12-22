import type { TurnRecord, View } from './api'

export interface Point { x: number; y: number }
export interface Flight { key: string; path: Point[]; from: Point; to: Point; heading: number; kind: string; owner: number; landing: boolean; label: string }
export interface Effect { key: string; star: string; kind: 'settled' | 'lost' | 'found' | 'launched' | 'struck'; owner?: number }
type Craft = TurnRecord['craft'][number]

/** The point a share of the way along a route, by distance. */
export function along(path: Point[], share: number): Point & { heading: number } {
  const legs = path.slice(1).map((b, i) => ({ a: path[i], b, d: Math.hypot(b.x - path[i].x, b.y - path[i].y) }))
  let left = Math.max(0, Math.min(1, share)) * legs.reduce((n, l) => n + l.d, 0)
  for (const [i, { a, b, d }] of legs.entries()) {
    if (left <= d || i === legs.length - 1) { const k = d ? Math.min(1, left / d) : 0; return { x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k, heading: (Math.atan2(b.y - a.y, b.x - a.x) * 180) / Math.PI } }
    left -= d
  }
  return { ...path[0], heading: 0 }
}
const share = (c: Craft, turn: number) => (turn < c.launched ? 0 : (turn - c.launched + 0.5) / Math.max(1, c.arrives - c.launched + 0.5))

/** Every craft's movement during a turn, with those that came down in it. */
export function flights(now: TurnRecord, before: TurnRecord | undefined, place: (star: string) => Point, name: (civ: number) => string): Flight[] {
  const flying = new Set(now.craft.map(c => c.id))
  const landed = (before?.craft ?? []).filter(c => !flying.has(c.id) && c.arrives <= now.turn)
  return [...now.craft, ...landed].map(c => {
    const landing = !flying.has(c.id), path = c.route.map(place), to = along(path, landing ? 1 : share(c, now.turn))
    return { key: `${c.id}:${now.turn}`, path, from: along(path, share(c, now.turn - 1)), to, heading: to.heading, kind: c.cargo, owner: c.owner, landing, label: `${name(c.owner)}: ${c.cargo} to ${c.route.at(-1)}, ${landing ? 'landing' : 'lands'} on turn ${c.arrives}` }
  })
}

/** What changed during a turn: for everyone, or as one civilization could know it. */
export function effects(now: TurnRecord, before: TurnRecord | undefined, eyes: number | null, seen: View[]): Effect[] {
  if (!before) return []
  const out: Effect[] = [], add = (kind: Effect['kind'], star: string, owner?: number) => { if (!out.some(e => e.kind === kind && e.star === star) && (eyes == null || owner === eyes || kind === 'found')) out.push({ key: `${now.turn}:${kind}:${star}`, star, kind, owner }) }
  for (const [star, w] of Object.entries(now.worlds)) if (before.worlds[star]?.owner !== w.owner) add('settled', star, w.owner)
  for (const [star, w] of Object.entries(before.worlds)) if (!now.worlds[star]) add('lost', star, w.owner)
  for (const c of now.craft) if (c.launched === now.turn) add('launched', c.route[0], c.owner)
  const flying = new Set(now.craft.map(c => c.id))
  for (const c of before.craft) if (c.cargo === 'weapon' && !flying.has(c.id) && c.arrives <= now.turn) add('struck', c.route.at(-1)!, c.owner)
  const view = seen.at(-1), last = seen.at(-2)
  if (eyes != null && view && last && view.briefing.turn === now.turn) {
    const known = new Set(last.survey.filter(s => s.guess === 'likely').map(s => s.star))
    for (const s of view.survey) if (s.guess === 'likely' && !known.has(s.star)) add('found', s.star)
  }
  return out
}
