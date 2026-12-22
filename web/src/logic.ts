import type { GameEvent, Order, Replay, TurnRecord, View } from './api'

export interface Reading { turn: number; heat: number; error: number }
/** One agent's running estimate of a star, skipping turns without real evidence. */
export const readings = (views: View[], star: string): Reading[] =>
  views.flatMap(v => { const s = v.survey.find(x => x.star === star); return s && s.error < 90 ? [{ turn: v.briefing.turn, heat: s.heat, error: s.error }] : [] })

/** One star's light in a civilization's view. Positions and spread are in map units. */
export interface Glow { id: string; x: number; y: number; light: number; spread: number; own: boolean; owner?: number; likely?: boolean }
const USUAL = 8                                                 // heat of an ordinary world, to judge doubtful readings by
/** A doubtful reading counts for less and spreads wider. A star nobody has read yet gives no light. */
export const glows = (view: View, unit: number): Glow[] => [
  ...view.briefing.worlds.map(w => ({ id: w.star, x: w.x * unit, y: w.y * unit, light: Math.max(1.5, w.heat), spread: 1.7, own: true })),
  ...view.survey.filter(s => s.error < 90).map(s => ({ id: s.star, x: s.x * unit, y: s.y * unit, light: (Math.max(0, s.heat) * USUAL ** 2) / (USUAL ** 2 + s.error ** 2), spread: Math.min(6.5, 1.5 + 0.35 * s.error), own: false, likely: s.guess === 'likely' })),
]
/** The heat every star really gives off. */
export const trueGlows = (now: TurnRecord, stars: Replay['stars'], unit: number): Glow[] =>
  Object.entries(stars).map(([id, [x, y]]) => ({ id, x: x * unit, y: y * unit, light: now.heat[id] ?? 0, spread: 1.35, own: false, owner: now.worlds[id]?.owner }))

export const wedges = (events: GameEvent[]) => events.flatMap(e => (e.bearing != null && e.star && e.bearing_error ? [{ star: e.star, bearing: e.bearing, sd: e.bearing_error }] : []))

export function describe(o: Order): string {
  switch (o.do) {
    case 'grow': return `Grow ${o.world}${(o.levels ?? 1) > 1 ? ` by ${o.levels}` : ''}`
    case 'set_active': return `Run ${o.active} development at ${o.world}`
    case 'fortify': return `Fortify ${o.world}`
    case 'research': return `Research ${o.field} (${o.energy})`
    case 'observe': return `Observe ${o.star}`
    case 'ping': return `Ping ${o.star}`
    case 'launch': return `Launch ${o.cargo === 'settlers' ? 'settlers' : `a ${o.cargo}`} to ${o.to}, ${o.speed ?? 'half'} speed${o.via ? ` via ${o.via}` : ''}`
    case 'monument': return `Monument at ${o.world} (${o.energy})`
    case 'speak': return o.reply_to ? `Reply to ${o.reply_to}` : o.to ? `Beam ${o.to}${o.relay ? ` by relay at ${o.relay}` : ''}` : 'Call to everyone'
    case 'burn': return `Burn ${o.energy} at ${o.at}`
    case 'standing': return `Standing order “${o.rule.name}” at ${o.rule.at}`
    case 'cancel_standing': return `Cancel standing order “${o.name}”`
  }
}

/** Colors go to outside agents only, in a fixed order. Scripted civilizations stay gray. */
export function palette(civs: Replay['civilizations']): (civ: number) => string {
  const agents = civs.flatMap((c, i) => (c.scripted ? [] : [i]))
  return civ => { const k = agents.indexOf(civ); return k >= 0 && k < 6 ? `var(--civ-${k + 1})` : 'var(--gray)' }
}

export interface Talk { turn: number; from: number; to: string; toCiv?: number; name: string; text: string; terms: boolean; extras: string[] }
/** Everything said up to a turn, newest first, with who really received it. */
export function conversation(turns: TurnRecord[], upTo: number): Talk[] {
  const at = new Map(turns.map(t => [t.turn, t]))
  return turns.filter(t => t.turn <= upTo).flatMap(t => t.log.flatMap((l): Talk[] => {
    const m = l.message
    if (l.kind !== 'speak' || !m || l.civ == null) return []
    let to = 'everyone', toCiv: number | undefined
    if (l.star && l.arrives) {
      const there = l.arrives <= upTo ? at.get(l.arrives) : undefined
      toCiv = there?.worlds[l.star]?.owner
      if (toCiv === l.civ) toCiv = undefined
      to = !there ? `${l.star}, arriving turn ${l.arrives}` : toCiv != null ? l.star : `${l.star}, where nobody heard it`
    }
    const extras = [...(m.blueprints ?? []).map(b => `blueprint for ${b.field} ${b.level}`), ...(m.readings?.length ? [`certified readings of ${m.readings.map(r => r.star).join(', ')}`] : [])]
    return [{ turn: t.turn, from: l.civ, to, toCiv, name: m.identity, text: m.text, terms: m.terms, extras }]
  })).reverse()
}

const KEY = new Set(['strike', 'destroyed', 'contact', 'extinct', 'homeless', 'capital', 'end', 'standing', 'monument'])
export const isKey = (kind: string) => KEY.has(kind)
export const ENDING: Record<string, string> = { final_turn: 'the greatest legacy after the final turn', last_alive: 'being the last civilization alive', no_survivor: 'lasting longest, since nobody held a living world at the end' }
