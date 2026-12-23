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

/** What an order acts on, for a list that names the action once. A star can be opened from it. */
export interface Act { verb: string; star?: string; text: string; full: string; hostile?: boolean }
export function act(o: Order): Act {
  const full = describe(o), some = (verb: string, star: string, more = '') => ({ verb, star, text: star + more, full })
  switch (o.do) {
    case 'grow': return some('Grow', o.world, (o.levels ?? 1) > 1 ? ` +${o.levels}` : '')
    case 'set_active': return some('Run', o.world, ` ${o.active}`)
    case 'fortify': return some('Fortify', o.world)
    case 'research': return { verb: 'Research', text: `${o.field} ${o.energy}`, full }
    case 'observe': return some('Observe', o.star)
    case 'ping': return some('Ping', o.star)
    case 'launch': return { ...some({ settlers: 'Settle', weapon: 'Strike', probe: 'Probe', relay: 'Relay' }[o.cargo], o.to), hostile: o.cargo === 'weapon' }
    case 'monument': return some('Monument', o.world, ` ${o.energy}`)
    case 'speak': return o.to ? some('Message', o.to) : { verb: 'Message', text: o.reply_to ? `reply to ${o.reply_to}` : 'everyone', full }
    case 'burn': return some('Burn', o.at, ` ${o.energy}`)
    case 'standing': return { verb: 'Standing', text: o.rule.name, full }
    case 'cancel_standing': return { verb: 'Cancel', text: o.name, full }
  }
}
/** Orders by what they do, in the order given. */
export function acts(orders: Order[]): [verb: string, acts: Act[]][] {
  const by = new Map<string, Act[]>()
  for (const a of orders.map(act)) by.set(a.verb, [...(by.get(a.verb) ?? []), a])
  return [...by]
}

/** Where a civilization stands by legacy on a turn, from 1. The dead come after the living. */
export const standing = (civs: TurnRecord['civs'], n: number) => 1 + civs.filter((c, i) => i !== n && (c.alive !== civs[n].alive ? c.alive : c.legacy > civs[n].legacy)).length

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
export const ENDING: Record<string, string> = { final_turn: 'Greatest legacy', last_alive: 'Last one alive', no_survivor: 'Lasted longest' }

const FLASH: Record<string, number> = { destroyed: 5, extinct: 11, strike: 2.6, starved: 1, speak: 1.1 }
/** Events seen from afar in the last few turns, whose light is still crossing the galaxy, in the color of whoever was hit. A call to everyone spreads the same way. */
export const lightOf = (turns: TurnRecord[], now: number) =>
  turns.slice(Math.max(1, now - 6), now + 1).flatMap(t => t.log.flatMap(l => {
    const home = (worlds: TurnRecord['worlds'] = {}) => Object.entries(worlds).find(([, w]) => w.owner === l.civ && w.capital)?.[0], call = l.kind === 'speak'
    const star = call ? (l.star ? undefined : home(t.worlds)) : l.star ?? home(turns[t.turn - 1]?.worlds)
    return star && FLASH[l.kind] ? [{ star, turn: t.turn, power: FLASH[l.kind], civ: l.target ?? l.civ ?? undefined, call }] : []
  }))

/** One line worth hearing: a message, a loss, or what an agent is thinking now that it has changed its mind. */
export interface Voice { turn: number; civ: number; kind: 'said' | 'fell' | 'thought'; text: string }
const HOLD = 4                                                  // turns a line stays up when nothing newer comes
export function voiceAt(turns: TurnRecord[], civs: Replay['civilizations'], upTo: number, eyes: number | null): Voice | undefined {
  const heard = (c?: number | null) => c != null && (eyes == null ? !civs[c].scripted : c === eyes), plain = (s?: string | null) => (s ?? '').replace(/[\d.,]+/g, '')
  for (let t = upTo; t > Math.max(0, upTo - HOLD); t--) {
    const { log, civs: now } = turns[t]
    const said = log.find(l => l.kind === 'speak' && l.message?.text && heard(l.civ))
    if (said) return { turn: t, civ: said.civ!, kind: 'said', text: said.message!.text }
    const gone = log.find(l => l.kind === 'extinct' && (eyes == null || heard(l.civ)))
    if (gone) return { turn: t, civ: gone.civ!, kind: 'fell', text: 'has gone silent.' }
    const hit = log.find(l => l.kind === 'destroyed' && heard(l.target))
    if (hit) return { turn: t, civ: hit.target!, kind: 'fell', text: `loses ${hit.star}.` }
    const minds = now.flatMap((c, i) => {
      if (!heard(i) || !c.intent) return []
      let before: string | null | undefined; for (let k = t - 1; k > 0 && !before; k--) before = turns[k].civs[i].intent
      return plain(before) === plain(c.intent) ? [] : [{ turn: t, civ: i, kind: 'thought' as const, text: c.intent }]
    })
    if (minds.length) return minds[t % minds.length]
  }
}
