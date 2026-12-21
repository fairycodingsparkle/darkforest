import type { Briefing, GameEvent, Order, TurnRecord } from './api'

export interface Reading { seen: number; emitted: number; signal: number; sd: number }
export interface Estimate { mean: number; se: number; n: number }

/** Every reading of a star across briefings, oldest first. */
export function readings(history: Briefing[], star: string): Reading[] {
  return history.flatMap(b => {
    const s = b.stars.find(x => x.id === star)
    return s?.signal != null && s.signal_sd != null && s.signal_from_turn != null ? [{ seen: b.turn, emitted: s.signal_from_turn, signal: s.signal, sd: s.signal_sd }] : []
  })
}

/** Noise-weighted average of light emitted since the game began. */
export function estimate(rs: Reading[]): Estimate | null {
  const live = rs.filter(r => r.emitted >= 1)
  if (!live.length) return null
  const w = live.reduce((a, r) => a + r.sd ** -2, 0)
  return { mean: live.reduce((a, r) => a + r.signal * r.sd ** -2, 0) / w, se: w ** -0.5, n: live.length }
}

const BEARING_SD: Record<string, number> = { scanned: 8, struck: 5, probe_found: 10 }
/** Bearings reported this turn, as wedges on the map. */
export function wedges(events: GameEvent[]) {
  return events.flatMap(e => {
    const at = e.heard_at ?? e.star
    const sd = e.kind === 'message' ? (e.channel === 'beam' ? 4 : 12) : BEARING_SD[e.kind]
    return e.bearing != null && at && sd ? [{ star: at, bearing: e.bearing, sd }] : []
  })
}

export const REASON: Record<string, string> = {
  last_standing: 'the last civilization standing', score: 'the highest score at the time limit', accord: 'a lasting accord', mutual_annihilation: 'the best position before mutual annihilation',
}
export const STAR_TYPE: Record<string, string> = { dwarf: 'Dwarf', yellow: 'Yellow star', bright: 'Bright star', giant: 'Giant' }

export function describe(o: Order): string {
  const from = 'origin' in o && o.origin ? ` from ${o.origin}` : ''
  switch (o.type) {
    case 'research': return `Research ${o.field}`
    case 'colonize': return `Colony ship to ${o.star}${from}`
    case 'redirect': return `Redirect ${o.flight} to ${o.star}`
    case 'scrub': return `Remove the decoy at ${o.star}`
    case 'fortify': return `Fortify ${o.star}`
    case 'relocate': return `Make ${o.star} the capital`
    case 'listen': return `Listen to ${o.star}`
    case 'scan': return `Scan ${o.star}${from}`
    case 'probe': return `Probe ${o.star}${from}`
    case 'decoy': return `Decoy at ${o.star}${from}`
    case 'strike': return `Strike ${o.star}${from}`
    case 'missile': return `Missile at ${o.star}${from}`
    case 'broadcast': return `Broadcast ${o.star}${from}`
    case 'deadman': return `Dead man's switch on ${o.targets.join(', ')}`
    case 'beam': return `Message to ${o.star}${from}${o.relay ? ` by relay at ${o.relay}` : ''}`
    case 'hail': return `Hail everyone${from}`
    case 'accord': return `${o.active === false ? 'Withdraw accord with' : 'Offer accord to'} ${o.partner}`
  }
}

export interface Talk { turn: number; from: string; to: string; text: string; signed?: string; extras: string[]; open: boolean }
/** Everything the agents have said to each other up to a turn, newest first, with who really received it. */
export function conversation(history: TurnRecord[], upTo: number): Talk[] {
  return history.slice(0, upTo + 1).flatMap(h => h.events.flatMap((e): Talk[] => {
    const from = e.civ ?? ''
    if (e.kind === 'accord') return [{ turn: h.turn, from, to: String(e.partner), text: e.active ? 'Offers an accord.' : 'Withdraws from the accord.', extras: ['declaration'], open: false }]
    if ((e.kind !== 'beam' && e.kind !== 'hail') || typeof e.message !== 'string') return []
    const signed = String(e.signed ?? 'unsigned'), extras: string[] = []
    let to = 'everyone'
    if (e.kind === 'beam') {
      const at = Number(e.arrives), then = history[at]
      const owner = then?.stars[e.star!]?.owner
      to = at > upTo || !then ? `${e.star}, arriving turn ${at}` : owner && owner !== from ? owner : `${e.star}, where nobody heard it`
      if (e.energy) extras.push(`sent ${e.energy} energy`)
      if (Array.isArray(e.intel) && e.intel.length) extras.push(`certified facts about ${e.intel.join(', ')}`)
    }
    return [{ turn: h.turn, from, to, text: e.message, signed: signed.toUpperCase().includes(from) ? undefined : signed, extras, open: e.kind === 'hail' }]
  })).reverse()
}

const KEY_KINDS = new Set(['strike', 'missile', 'hit', 'destroyed', 'extinct', 'broadcast', 'deadman_fired', 'evaded', 'relocate', 'contact', 'collision', 'resign', 'game_over'])
export const keyMoments = (history: TurnRecord[], upTo: number) =>
  history.slice(0, upTo + 1).flatMap(h => h.events.filter(e => KEY_KINDS.has(e.kind)).map(e => ({ turn: h.turn, event: e }))).reverse()
