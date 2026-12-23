import type { Replay, View } from './api'

/** A static exhibition has no API, cookies, host or seat credentials. */
export const exhibition = import.meta.env.VITE_EXHIBITION === '1'

export interface Entrant {
  name: string; model: string; games: number; wins: number; qualified: number
  mean_rank: number; mean_legacy: number; fallbacks: number
}
interface Result {
  name: string; rank: number; legacy: number; peak_worlds: number
  orders: Record<string, number>; launches: Record<string, number>
}
export interface Season {
  additional?: Season[]
  name: string; leaderboard: Entrant[]
  modes?: Record<string, string>; disclosure?: string
  matches: { id: string; name: string; seed?: string; winner: string; turns: number; players: Result[] }[]
}

async function asset<T>(file: string): Promise<T> {
  const response = await fetch(`./season/${file}.json`, { credentials: 'omit', mode: 'same-origin' })
  if (!response.ok) throw new Error('This replay is not in the archive.')
  return response.json()
}

export const season = () => asset<Season>('index')
let last: { id: string; replay: Promise<Replay> } | undefined
export async function archived(id: string) {
  if (!/^[a-f0-9]{12}$/.test(id)) throw new Error('Unknown replay.')
  if (last?.id !== id) {
    last = { id, replay: asset<Replay>(id).then(data => {
      if (data.game.id !== id || data.game.status !== 'finished') throw new Error('Incomplete replay.')
      return data
    }) }
  }
  return last.replay
}
export async function perspective(id: string, civ: number, since: number) {
  const replay = await archived(id)
  if (!replay.civilizations[civ] || replay.civilizations[civ].scripted) return { views: [] }
  const { views } = await asset<{ views: View[] }>(`${id}.${civ}`)
  return { views: views.filter(v => v.briefing.turn >= since) }
}
