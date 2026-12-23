import { archived, exhibition, perspective } from './archive'
import type { components } from './schema'

type S = components['schemas']
export type PublicGame = S['PublicGame']
export type HostView = S['HostView']
export type Replay = S['Replay']
export type TurnRecord = S['TurnRecord']
export type View = S['View']
export type Order = S['Order']
export type GameEvent = S['Event']
export type NewGame = Partial<S['NewGame']>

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
  throw e ? new ApiError(res.status, e.code, e.message) : new ApiError(res.status, 'offline', 'The game server is not answering. Check that it is running.')
}

const g = (id: string) => `/v1/games/${encodeURIComponent(id)}`
export const api = {
  games: () => call<S['GameList']>('/v1/games'),
  game: (id: string) => exhibition ? archived(id).then(r => r.game) : call<PublicGame>(g(id)),
  create: (body: NewGame) => call<S['Created']>('/v1/games', { body }),
  host: (id: string, token: string) => call<HostView>(`${g(id)}/host`, { token }),
  abort: (id: string, token: string) => call<PublicGame>(`${g(id)}/abort`, { token, body: {} }),
  replay: (id: string, since: number, token?: string) => exhibition ? archived(id) : call<Replay>(`${g(id)}/replay?since=${since}`, { token }),
  views: (id: string, civ: number, since: number, token?: string) => exhibition ? perspective(id, civ, since) : call<S['Views']>(`${g(id)}/civilizations/${civ}/views?since=${since}`, { token }),
  streamUrl: (id: string) => `${BASE}${g(id)}/stream`,
}

/** Secrets this browser holds for each match. */
export interface Keys { host?: string; spectator?: string; code?: string }
const KEY = 'darkforest:keys'
const readAll = (): Record<string, Keys> => { try { return JSON.parse(localStorage.getItem(KEY) ?? '{}') } catch { return {} } }
// A successfully created host must still be able to manage the match if storage
// is blocked or fills up between the creation request and its response.
const temporaryKeys = new Map<string, Keys>()
export const temporaryAccess = (id: string) => temporaryKeys.has(id)
export const keysFor = (id: string): Keys => temporaryKeys.get(id) ?? readAll()?.[id] ?? {}
export function saveKeys(id: string, k: Keys) {
  const next = { ...keysFor(id), ...k }
  try {
    localStorage.setItem(KEY, JSON.stringify({ ...readAll(), [id]: next }))
    temporaryKeys.delete(id)
  } catch {
    temporaryKeys.set(id, next)
  }
}
