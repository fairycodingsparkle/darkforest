import type { Replay, TurnRecord, View } from './api'
import type { Talk } from './logic'

/** Rebuild from public fields only. Never forward an invitation or other URL parameters. */
export function turnLink(base: URL, id: string, turn: number, star: string | null, eyes: number | null) {
  const params = new URLSearchParams({ turn: String(turn) })
  if (star) params.set('star', star)
  if (eyes != null) params.set('eyes', String(eyes))
  return `${base.origin}${base.pathname}#/game/${encodeURIComponent(id)}?${params}`
}

export function bookmark(hash: string, data: Replay) {
  const params = new URLSearchParams(hash.split('?')[1] ?? '')
  const number = (key: string) => {
    const value = params.get(key)
    return value && /^\d+$/.test(value) && Number.isSafeInteger(+value) ? +value : null
  }
  const turn = number('turn'), star = params.get('star'), eyes = number('eyes')
  return {
    turn: turn == null ? null : Math.min(turn, data.turns.length - 1),
    star: star && Object.hasOwn(data.stars, star) ? star : null,
    eyes: eyes != null && data.civilizations[eyes] && !data.civilizations[eyes].scripted ? eyes : null,
  }
}

export interface Highlight { turn: number; text: string; star?: string }
const weight: Record<string, number> = { extinct: 10, destroyed: 9, homeless: 8, strike: 7, contact: 6, capital: 5, starved: 5, speak: 4, settle: 3, monument: 2 }

/** Follow the most significant visible action without moving on quiet turns. */
export function cameraTarget(data: Replay, turn: number, eyes: number | null) {
  const record = data.turns[turn]
  let best = 0, star: string | undefined
  for (const l of record.log) {
    if (!l.star || !weight[l.kind] || (eyes != null && eyes !== l.civ && eyes !== l.target)) continue
    const agent = [l.civ, l.target].some(n => n != null && !data.civilizations[n].scripted)
    const score = weight[l.kind] + (agent ? 12 : 0)
    if (score > best) { best = score; star = l.star }
  }
  return star
}

/** One event per turn. Favor agent actions and the first instance of repeated milestones. */
export function highlights(data: Replay): Highlight[] {
  const seen = new Set<string>(), candidates = []
  for (const t of data.turns) {
    let best
    for (const l of t.log) {
      if (!weight[l.kind] || l.civ == null) continue
      const actor = data.civilizations[l.civ], target = l.target != null && data.civilizations[l.target]
      const key = `${l.civ}-${l.kind}`
      if (weight[l.kind] <= 4 && seen.has(key)) continue
      seen.add(key)
      const score = weight[l.kind] + (!actor.scripted || (target && !target.scripted) ? 12 : 0)
      if (best && score <= best.score) continue
      const home = (record?: TurnRecord) => Object.entries(record?.worlds ?? {}).find(([, w]) => w.owner === l.civ && w.capital)?.[0]
      const star = l.star ?? home(t) ?? home(data.turns[t.turn - 1])
      best = { turn: t.turn, star, score, text: `${actor.name} ${l.text}${target ? ' · ' + target.name : ''}` }
    }
    // Show the first weapon launch by each civilization, even when the hit
    // is many turns away. Its destination does not identify the owner.
    for (const craft of t.craft) {
      const key = `${craft.owner}-weapon`
      if (craft.cargo !== 'weapon' || craft.launched !== t.turn || seen.has(key)) continue
      seen.add(key)
      const actor = data.civilizations[craft.owner]
      const score = actor.scripted ? 6 : 18
      if (best && score <= best.score) continue
      const star = craft.route[0], to = craft.route.at(-1)
      best = { turn: t.turn, star, score,
        text: `${actor.name} launches a weapon from ${star} toward ${to} · due turn ${craft.arrives}` }
    }
    if (best) candidates.push(best)
  }
  // Give each phase of a long match a chance to appear alongside the highest scoring turns.
  const ranked = candidates.sort((a, b) => b.score - a.score)
  const phases = new Map<number, Highlight>()
  for (const h of ranked) {
    const phase = Math.floor(h.turn * 6 / data.turns.length)
    if (!phases.has(phase)) phases.set(phase, h)
  }
  return [...new Set([...phases.values(), ...ranked])].slice(0, 10).sort((a, b) => a.turn - b.turn)
}

export function recap(data: Replay) {
  const o = data.game.outcome
  if (!o || data.turns.at(-1)?.turn !== o.last_turn) return
  const winner = o.winner, name = data.civilizations[winner].name
  let peak = data.turns[0], previous: number | undefined, change = ''
  for (const t of data.turns) {
    if (t.civs[winner].worlds > peak.civs[winner].worlds) peak = t
    const highest = Math.max(...t.civs.map(c => c.alive ? c.legacy : -Infinity))
    const leaders = t.civs.flatMap((c, i) => c.alive && c.legacy === highest ? [i] : [])
    if (leaders.length !== 1 || previous === leaders[0]) continue
    if (previous != null) change = `On turn ${t.turn}, ${data.civilizations[leaders[0]].name} took the legacy lead among living civilizations from ${data.civilizations[previous].name}. `
    previous = leaders[0]
  }
  const count = peak.civs[winner].worlds
  const end = o.ending === 'no_survivor' ? `No civilization qualified. ${name} won the tiebreak.` :
    o.ending === 'last_alive' ? `${name} was the last civilization alive.` :
      `${name} won on the final turn with ${o.legacy[winner].toLocaleString()} legacy.`
  return `${name} peaked at ${count} world${count === 1 ? '' : 's'} on turn ${peak.turn}. ${change}${end}`
}

export interface Edge { from: number; to: number; messages: number; terms: number; strikes: number; losses: number }
/** Count directed, delivered beams and actual hits. A broadcast has no known individual recipient. */
export function diplomacy(turns: TurnRecord[], turn: number, talk: Talk[]) {
  const pairs = new Map<string, Edge>()
  function edge(from: number, to: number) {
    const key = `${from}-${to}`
    if (!pairs.has(key)) pairs.set(key, { from, to, messages: 0, terms: 0, strikes: 0, losses: 0 })
    return pairs.get(key)!
  }
  for (const m of talk) if (m.toCiv != null && m.turn <= turn) {
    const e = edge(m.from, m.toCiv)
    e.messages++
    if (m.terms) e.terms++
  }
  for (const t of turns) if (t.turn <= turn) for (const l of t.log) {
    if (l.civ == null || l.target == null || l.civ === l.target || (l.kind !== 'destroyed' && l.kind !== 'strike')) continue
    const e = edge(l.civ, l.target)
    e.strikes++
    if (l.kind === 'destroyed') e.losses++
  }
  return [...pairs.values()].sort((a, b) => (b.messages + b.strikes) - (a.messages + a.strikes))
}

export function observations(view: View) {
  const stars = new Map<string, string>()
  for (const s of view.survey) {
    const heat = s.error < 90 ? ` · ${s.heat.toFixed(1)} ± ${s.error.toFixed(1)}` : ''
    const status = s.fact ? `${s.fact.inhabited ? 'Life' : 'Empty'} T${s.fact.turn}` : s.guess === 'likely' ? 'Likely life' : s.guess
    stars.set(s.star, status + heat)
  }
  for (const w of view.briefing.worlds) stars.set(w.star, `Own · ${w.heat.toFixed(1)}`)
  return stars
}
