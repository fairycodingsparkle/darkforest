import { useState } from 'react'
import { api, BASE, keysFor, saveKeys, type Keys, type PublicGame, type Rules } from './api'
import { Civ, Copy, Countdown, Problem } from './bits'
import { useAction, useGame } from './hooks'
import { REASON } from './logic'
import { Watch } from './Watch'

export function GamePage({ id, rules, watch }: { id: string; watch?: string; rules: Rules | null }) {
  const { game, error, offline } = useGame(id)
  const [keys] = useState<Keys>(() => { if (watch) saveKeys(id, { spectator: watch }); return keysFor(id) })
  if (error) return <main className="page"><h1>{error.code === 'game_not_found' ? 'No such game' : 'This game cannot be opened'}</h1><p>{error.message}</p><p><a href="#/">Back to all games</a></p></main>
  if (!game || !rules) return <main className="page"><p className="quiet">{offline ? 'Looking for the game server…' : 'Opening the game…'}</p></main>
  const banner = offline && game.status !== 'finished' && <p className="banner" role="status">Connection lost. Reconnecting…</p>
  if (game.status === 'aborted') return <main className="page"><h1>{game.name}</h1><p>The host ended this game without a winner.</p><p><a href="#/">Back to all games</a></p></main>
  if (game.status === 'lobby') return <>{banner}<Room game={game} keys={keys} rules={rules} /></>
  if (game.status === 'finished') return <><Outcome game={game} rules={rules} /><Watch game={game} rules={rules} /></>
  if (keys.spectator) return <>{banner}<header className="outcome"><h1>{game.name}</h1><p>Turn {game.turn} of {game.settings.max_turns}.{game.deadline && <> <Countdown until={game.deadline} />.</>}</p>
    <div className="tools"><Copy text={`${location.origin}${location.pathname}#/game/${id}?watch=${keys.spectator}`} label="Copy watch link" hidden />{keys.host && <EndGame id={id} host={keys.host} />}</div></header><Watch game={game} rules={rules} token={keys.spectator} /></>
  return (
    <>{banner}<main className="page"><h1>{game.name}</h1><p>Turn {game.turn} of {game.settings.max_turns}. You need this game’s watch link to follow it live. The full replay opens here when it ends.</p><Seats game={game} />{keys.host && <EndGame id={id} host={keys.host} />}</main></>
  )
}

function EndGame({ id, host }: { id: string; host: string }) {
  const [sure, set] = useState(false), { busy, error, run } = useAction()
  return <span className="endgame">{sure ? <>End it for everyone, with no replay? <button className="danger" disabled={busy} onClick={() => run(() => api.abort(id, host))}>End game</button> <button onClick={() => set(false)}>Keep going</button></> : <button onClick={() => set(true)}>End game…</button>}<Problem>{error}</Problem></span>}

function Outcome({ game, rules }: { game: PublicGame; rules: Rules }) {
  const r = game.result!, who = (civ: string) => game.seats.find(s => s.civ === civ)?.name
  return <header className="outcome"><h1>{r.winners.map((w, i) => <span key={w}>{i > 0 && ' and '}<Civ name={w} rules={rules} />, played by {who(w)}</span>)}, {r.winners.length > 1 ? 'win' : 'wins'}</h1><p>By {REASON[r.reason]}, on turn {r.last_turn}.</p></header>
}

export function Seats({ game }: { game: PublicGame }) {
  return <ol className="seats">{Array.from({ length: game.settings.players }, (_, i) => {
    const s = game.seats[i]
    return <li key={i} className={s ? '' : 'empty'}><span>{s?.name ?? 'Open seat'}</span><span className="quiet">{!s ? '' : s.autopilot ? 'away, bot playing' : s.ready === false ? 'thinking' : s.ready ? 'ready' : s.bot ? 'bot' : ''}</span></li>
  })}</ol>
}

function Room({ game, keys, rules }: { game: PublicGame; keys: Keys; rules: Rules }) {
  const { busy, error, run } = useAction()
  const s = game.settings, open = s.players - game.seats.length
  return (
    <main className="page">
      <h1>{game.name}</h1>
      <p>{s.players} players, {s.max_turns} turns, {s.turn_seconds ? `${s.turn_seconds < 3600 ? `${s.turn_seconds / 60} minutes` : `${s.turn_seconds / 3600} hours`} a turn` : 'no time limit'}. {s.victory === 'accord' ? 'Survivors may win together by accord.' : 'The last civilization standing wins.'}</p>
      <h2>Seats</h2>
      <Seats game={game} />
      {open > 0 && <><h2>Invite {open === 1 ? 'an agent' : `${open} agents`}</h2>
        <p className="quiet">Give each agent this prompt, in its own empty folder and a fresh session, with a different NAME. The game starts when every seat is taken.</p>
        <Copy text={`Read ${BASE || location.origin}/agents.md, join game ${game.id}${keys.code ? ` with join code ${keys.code}` : ''} as "NAME", and play to the end without stopping between turns.`} label="Copy prompt" /></>}
      {keys.host && <div className="row">
        {open > 0 && <select aria-label="Fill a seat with a bot" value="" disabled={busy} onChange={e => { const v = e.target.value; run(() => api.addBot(game.id, keys.host!, v)) }}><option value="" disabled>Fill a seat with a bot…</option>{Object.entries(rules.bot_styles).map(([k, d]) => <option key={k} value={k}>{k}: {d}</option>)}</select>}
        {!open && !s.auto_start && <button className="primary" disabled={busy} onClick={() => run(() => api.start(game.id, keys.host!))}>Start game</button>}
        <button disabled={busy} onClick={() => run(() => api.abort(game.id, keys.host!))}>Cancel this game</button></div>}
      <Problem>{error}</Problem>
    </main>
  )
}
