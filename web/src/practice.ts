import type { Order, Replay, View } from './api'
import type { components } from './schema'

export type Save = { seed: string; turns: number; history: Order[][] }
export const advisers = {
  builder: 'Builder · Develop a few nearby worlds',
  sprawler: 'Sprawler · Settle as widely as possible',
  hermit: 'Hermit · Stay small and dim',
  trader: 'Trader · Grow and share blueprints',
  raider: 'Raider · Strike first',
  refuge: 'Refuge · Prepare a quiet escape',
}
export type Adviser = keyof typeof advisers
export type Track = { id: string; via: string | null; x: number; y: number; heading: number }
export type Position = { flights: Track[]; view: View; size: number; suggestions: Record<Adviser, Order[]>; rules: Replay['game']['rules'] }
export type Snapshot = Position | { replay: Replay; views: View[] }
export type Quote = components['schemas']['Quote']
type Exports = {
  memory: WebAssembly.Memory
  practice_input(): number
  practice_run(len: number): number
  practice_output(): number
}

export async function load(url: string) {
  const res = await fetch(url, { mode: 'same-origin', credentials: 'omit' })
  if (!res.ok) throw new Error('The practice engine is unavailable.')
  const { instance } = await WebAssembly.instantiate(await res.arrayBuffer(), {})
  const wasm = instance.exports as unknown as Exports
  const input = wasm.practice_input()
  const encoder = new TextEncoder(), decoder = new TextDecoder()
  function send<T>(request: object): T {
    const bytes = encoder.encode(JSON.stringify(request))
    if (bytes.length > 1024 * 1024) throw new Error('The saved game is too large.')
    // Rust can grow memory during a turn. Never retain a view across calls.
    new Uint8Array(wasm.memory.buffer, input, bytes.length).set(bytes)
    const len = wasm.practice_run(bytes.length)
    const output = wasm.practice_output()
    const result = JSON.parse(decoder.decode(new Uint8Array(wasm.memory.buffer, output, len)))
    if (result.error) throw new Error(result.error)
    return result
  }
  return {
    start: ({ seed, turns, history }: Save) => send<Snapshot>({ action: 'start', seed, turns, history }),
    play: (turn: number, orders: Order[]) => send<Snapshot>({ action: 'play', turn, orders }),
    past: () => send<{ views: View[] }>({ action: 'past' }).views,
    quote: (turn: number, orders: Order[]) => send<{ quotes: Quote[] }>({ action: 'quote', turn, orders }).quotes,
  }
}
export type Engine = Awaited<ReturnType<typeof load>>
export const slot = 'darkforest:practice:v1'
export function saved(): Save | undefined {
  try {
    const save = JSON.parse(localStorage.getItem(slot) ?? 'null')
    if (typeof save?.seed === 'string' && [24, 60, 100].includes(save.turns) &&
        Array.isArray(save.history) && save.history.length <= save.turns && save.history.every(Array.isArray)) return save
  } catch { /* Practice also works without persistent storage. */ }
}

export function freshSeed() {
  return 'drift-' + crypto.getRandomValues(new Uint32Array(1))[0].toString(36)
}

// A challenge link contains only the initial map and length. It never starts or overwrites a game.
export function challenge(hash: string) {
  const args = new URLSearchParams(hash.split('?')[1] ?? '')
  const seed = args.get('seed')?.trim(), turns = Number(args.get('turns'))
  if (seed && !/[\p{Cc}]/u.test(seed) && new TextEncoder().encode(seed).length <= 64 && [24,60,100].includes(turns)) {
    return { seed, turns }
  }
}

export function challengeLink(url: URL, { seed, turns }: Save) {
  return url.origin + url.pathname + '#/practice?' + new URLSearchParams({ seed, turns: String(turns) })
}

export function daily(date = new Date()) {
  return 'night-' + date.toISOString().slice(0, 10)
}
