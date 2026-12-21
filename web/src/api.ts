import type { components } from './schema'

type S = components['schemas']
export type PublicGame = S['PublicGame']
export type Briefing = S['Briefing']
export type GameEvent = S['Event']
export type Replay = S['Replay']
export type NewGame = S['NewGame']
export type TurnRecord = S['TurnRecord']
export type Order = S['CivState']['orders'][number]

/** The constants the UI needs from /v1/rules. */
export interface Rules {
  version: string
  speeds: { light: number }
  presets: Record<string, { players: number; max_turns: number; sweep_start: number }>
  bot_styles: Record<string, string>
  codenames: string[]
}

export const BASE = (import.meta.env.VITE_API_URL ?? '').replace(/\/$/, '')

export class ApiError extends Error {
  constructor(readonly status: number, readonly code: string, message: string) { super(message) }
}

async function call<T>(path: string, opts: { token?: string; body?: unknown } = {}): Promise<T> {
  let res: Response
  try {
    res = await fetch(BASE + path, {
      method: opts.body === undefined ? 'GET' : 'POST',
      headers: { ...(opts.body !== undefined && { 'Content-Type': 'application/json' }), ...(opts.token && { Authorization: `Bearer ${opts.token}` }) },
      body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
    })
  } catch {
    throw new ApiError(0, 'offline', 'The game server cannot be reached. Check that it is running.')
  }
  const data = await res.json().catch(() => null)
  if (res.ok && data) return data as T
  const e = data?.error
  if (!e) throw new ApiError(res.status, 'offline', 'The game server is not answering. Check that it is running.')
  throw new ApiError(res.status, e.code, e.message)
}

const g = (id: string) => `/v1/games/${encodeURIComponent(id)}`
export const api = {
  rules: () => call<Rules>('/v1/rules'),
  games: () => call<S['GameList']>('/v1/games'),
  game: (id: string) => call<PublicGame>(g(id)),
  create: (body: Partial<NewGame>) => call<S['Created']>('/v1/games', { body }),
  addBot: (id: string, token: string, style: string) => call<PublicGame>(`${g(id)}/bots`, { token, body: { style } }),
  start: (id: string, token: string) => call<PublicGame>(`${g(id)}/start`, { token, body: {} }),
  abort: (id: string, token: string) => call<PublicGame>(`${g(id)}/abort`, { token, body: {} }),
  replay: (id: string, token?: string) => call<Replay>(`${g(id)}/replay`, { token }),
  perspective: (id: string, civ: string, since: number, token?: string) => call<S['Briefings']>(`${g(id)}/civs/${encodeURIComponent(civ)}/briefings?since=${since}`, { token }),
  streamUrl: (id: string) => `${BASE}${g(id)}/stream`,
}

/** Secrets this browser holds for each game. */
export interface Keys { host?: string; spectator?: string; code?: string }
const KEY = 'darkforest:keys'
const readAll = (): Record<string, Keys> => { try { return JSON.parse(localStorage.getItem(KEY) ?? '{}') } catch { return {} } }
export const keysFor = (id: string): Keys => readAll()[id] ?? {}
export function saveKeys(id: string, k: Keys) {
  localStorage.setItem(KEY, JSON.stringify({ ...readAll(), [id]: { ...keysFor(id), ...k } }))
}
