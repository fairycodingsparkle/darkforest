import { createContext, useContext, useEffect, useRef, useState } from 'react'
import { api, ApiError, type PublicGame, type View } from './api'

export function useRoute(): string {
  const [hash, set] = useState(location.hash)
  useEffect(() => { const f = () => set(location.hash); addEventListener('hashchange', f); return () => removeEventListener('hashchange', f) }, [])
  return hash.replace(/^#\/?/, '')
}
export const go = (path: string) => { location.hash = '/' + path }

/** Follows a game's public state. The browser reconnects the stream by itself after a drop. */
export function useGame(id: string) {
  const [game, setGame] = useState<PublicGame | null>(null)
  const [error, setError] = useState<ApiError | null>(null)
  const [offline, setOffline] = useState(false)
  useEffect(() => {
    let es: EventSource | undefined, live = true, retry = 0
    setGame(null); setError(null); setOffline(false)
    const open = () => {
      es = new EventSource(api.streamUrl(id))
      es.addEventListener('game', e => {
        const next: PublicGame = JSON.parse((e as MessageEvent).data)
        setGame(next); setOffline(false)
        if (next.status === 'finished' || next.status === 'aborted') es!.close()
      })
      es.onerror = () => {
        setOffline(true)
        if (es!.readyState === EventSource.CLOSED) retry = window.setTimeout(open, 2000)
      }
    }
    const first = () => api.game(id).then(x => { if (live) { setGame(x); if (x.status === 'lobby' || x.status === 'active') open() } },
      (e: ApiError) => { if (!live) return; if (e.status === 0 || e.status >= 500) { setOffline(true); retry = window.setTimeout(first, 2000) } else setError(e) })
    first()
    return () => { live = false; es?.close(); clearTimeout(retry) }
  }, [id])
  return { game, error, offline }
}

/** Runs an action, tracking whether it is busy and what went wrong. */
export function useAction() {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const run = async (f: () => Promise<unknown>) => {
    setBusy(true); setError(null)
    try { await f() } catch (e) { setError(e instanceof ApiError ? e.message : 'Something went wrong. Try again.'); if (!(e instanceof ApiError)) console.error(e) } finally { setBusy(false) }
  }
  return { busy, error, run }
}

export const LocalViews = createContext<View[] | undefined>(undefined)

export function useViews(game: PublicGame, civ: number | null, token?: string): View[] {
  const local = useContext(LocalViews)
  const [all, setAll] = useState<Record<number, View[]>>({})
  const store = useRef(all); store.current = all
  useEffect(() => {
    if (local || civ == null) return
    let ok = true
    const since = (store.current[civ]?.at(-1)?.briefing.turn ?? 0) + 1
    api.views(game.id, civ, since, token).then(r => { if (ok) setAll(a => ({ ...a, [civ]: [...(a[civ] ?? []).filter(v => v.briefing.turn < since), ...r.views] })) }, () => {})
    return () => { ok = false }
  }, [game.id, game.turn, civ, token, local])
  return civ == null ? [] : local ?? all[civ] ?? []
}
