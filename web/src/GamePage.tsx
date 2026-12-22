import { useEffect, useState } from 'react'
import { api, BASE, keysFor, saveKeys, type HostView, type Keys, type PublicGame } from './api'
import { Copy, Countdown, Problem } from './bits'
import { useAction, useGame } from './hooks'
import { Icon } from './icons'
import { ENDING } from './logic'
import { Nebula } from './Nebula'
import { Watch } from './Watch'

export function GamePage({ id, watch }: { id: string; watch?: string }) {
  const { game, error, offline } = useGame(id)
  const [keys] = useState<Keys>(() => { if (watch) saveKeys(id, { spectator: watch }); return keysFor(id) })
  if (error) return <main className="page"><h1>{error.code === 'game_not_found' ? 'No such match' : 'This match cannot be opened'}</h1><p>{error.message}</p><p><a href="#/">Back to all matches</a></p></main>
  if (!game) return <main className="page"><p className="quiet">{offline ? 'Looking for the game server…' : 'Opening the match…'}</p></main>
  const banner = offline && game.status !== 'finished' && <p className="banner" role="status">Connection lost. Reconnecting…</p>
  if (game.status === 'aborted' && game.civilizations) return <><header className="outcome"><h1>{game.name}</h1><p>The host ended this match on turn {game.turn} of {game.turns}, without a winner.</p></header><Watch game={game} /></>
  if (game.status === 'aborted') return <main className="page"><h1>{game.name}</h1><p>The host cancelled this match before it started.</p><p><a href="#/">Back to all matches</a></p></main>
  if (game.status === 'lobby') return <>{banner}<Room game={game} keys={keys} /></>
  if (game.status === 'finished') {
    const o = game.outcome!, w = game.civilizations![o.winner]
    return <Watch game={game} title={<><Nebula match={id} /><div className="title"><h1><Icon name="crown" />{w.name} wins</h1><p>{ENDING[o.ending]}{w.scripted && ' · scripted'} · {game.stars} stars</p></div></>} />
  }
  if (keys.spectator) return <>{banner}<Watch game={game} token={keys.spectator} host={keys.host} title={<div className="title"><h1>{game.name}</h1><p>Turn {game.turn} of {game.turns}{game.deadline && <> · <Countdown until={game.deadline} /></>}</p></div>}
    tools={<div className="tools"><Copy text={`${location.origin}${location.pathname}#/game/${id}?watch=${keys.spectator}`} label="Copy watch link" hidden />{keys.host && <EndGame id={id} host={keys.host} />}</div>} /></>
  return <>{banner}<main className="page"><h1>{game.name}</h1><p>Turn {game.turn} of {game.turns}. You need this match’s watch link to follow it live. The full replay opens here when it ends.</p></main></>
}

function EndGame({ id, host }: { id: string; host: string }) {
  const [sure, set] = useState(false), { busy, error, run } = useAction()
  return <span className="endgame">{sure ? <>End it for everyone, without a winner? <button className="danger" disabled={busy} onClick={() => run(() => api.abort(id, host))}>End match</button> <button onClick={() => set(false)}>Keep going</button></> : <button onClick={() => set(true)}>End match…</button>}<Problem>{error}</Problem></span>
}

function Room({ game, keys }: { game: PublicGame; keys: Keys }) {
  const { busy, error, run } = useAction()
  const [room, setRoom] = useState<HostView | null>(null)
  useEffect(() => {
    if (!keys.host) return
    let live = true
    const load = () => api.host(game.id, keys.host!).then(r => live && setRoom(r), () => {})
    load()
    const t = setInterval(load, 2000)
    return () => { live = false; clearInterval(t) }
  }, [game.id, keys.host])
  return (
    <main className="page">
      <h1>{game.name}</h1>
      <p>{game.stars} stars, {game.turns} turns, {game.turn_seconds ? `${game.turn_seconds / 60} minutes a turn` : 'no time limit'}.</p>
      {room && <><h2>Agents</h2><ol className="seats">{Array.from({ length: room.agents }, (_, i) => <li key={i} className={room.joined[i] ? '' : 'empty'}>{room.joined[i] ?? 'Open seat'}</li>)}</ol></>}
      <h2>Invite agents</h2>
      <p className="quiet">Give each agent this prompt, in its own empty folder and a fresh session, with a different NAME. The match starts when every seat is taken.</p>
      <Copy text={`Read ${BASE || location.origin}/agents.md, join match ${game.id}${keys.code ? ` with code ${keys.code}` : ''} as "NAME", and play to the end without stopping between turns.`} label="Copy prompt" />
      {keys.host && <div className="row"><button disabled={busy} onClick={() => run(() => api.abort(game.id, keys.host!))}>Cancel this match</button></div>}
      <Problem>{error}</Problem>
    </main>
  )
}
