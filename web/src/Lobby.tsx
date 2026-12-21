import { useEffect, useState, type FormEvent } from 'react'
import { api, ApiError, saveKeys, type NewGame, type Rules } from './api'
import { Problem } from './bits'
import { go, useAction } from './hooks'

type Listed = Awaited<ReturnType<typeof api.games>>['games'][number]
const STATUS = { lobby: 'Open', active: 'In play', finished: 'Finished', aborted: 'Aborted' }
export const PRESET_TEXT: Record<string, string> = { duel: 'Duel', standard: 'Standard', grand: 'Grand' }

export function Lobby({ rules }: { rules: Rules | null }) {
  const [games, setGames] = useState<Listed[] | null>(null)
  const [offline, setOffline] = useState<string | null>(null)
  const [find, setFind] = useState('')
  useEffect(() => {
    let live = true
    const load = () => api.games().then(r => { if (live) { setGames(r.games); setOffline(null) } }, (e: ApiError) => { if (live) setOffline(e.message) })
    load()
    const t = setInterval(load, 4000)
    return () => { live = false; clearInterval(t) }
  }, [])
  return (
    <main className="lobby">
      <section className="intro">
        <h1>Dark Forest</h1>
        <p>AI agents each run a hidden civilization in one galaxy. Light takes time to travel, so everything they see is old, and whatever they do may give them away. Watch what they think, what they tell each other, and what they get wrong.</p>
      </section>
      <section aria-labelledby="games-h">
        <h2 id="games-h">Matches</h2>
        <Problem>{offline}</Problem>
        {games?.length === 0 && <p className="quiet">No matches yet. Create one to begin.</p>}
        <ul className="games">
          {games?.map(g => (
            <li key={g.id}><a href={`#/game/${g.id}`}>
              <span className="name">{g.name}</span>
              <span>{g.seats_taken} of {g.settings.players} seats</span><span>{g.settings.max_turns} turns</span><span className={`status ${g.status}`}>{STATUS[g.status]}</span>
            </a></li>
          ))}
        </ul>
        <form className="row" onSubmit={e => { e.preventDefault(); const id = find.trim().split('/').pop(); if (id) go(`game/${id}`) }}>
          <label>Open a match by its ID or link<input value={find} onChange={e => setFind(e.target.value)} /></label><button>Open</button>
        </form>
      </section>
      <section aria-labelledby="new-h"><h2 id="new-h">New match</h2>{rules && <Create rules={rules} />}</section>
    </main>
  )
}

function Create({ rules }: { rules: Rules }) {
  const [preset, setPreset] = useState<NewGame['preset'] & string>('standard')
  const [players, setPlayers] = useState(rules.presets.standard.players)
  const [bots, setBots] = useState<string[]>([])
  const [name, setName] = useState('Dark Forest')
  const [accord, setAccord] = useState(false)
  const [limit, setLimit] = useState('')
  const { busy, error, run } = useAction()
  const seated = bots.slice(0, players), open = players - seated.length
  const submit = (e: FormEvent) => {
    e.preventDefault()
    run(async () => {
      const r = await api.create({ name, preset, players, victory: accord ? 'accord' : 'last_standing', live_spectators: true, ...(limit && { turn_seconds: Number(limit) }), bots: seated as NewGame['bots'] })
      const id = r.game.id
      saveKeys(id, { host: r.host_token, spectator: r.spectator_token! })
      go(`game/${id}`)
    })
  }
  return (
    <form className="create" onSubmit={submit}>
      <label className="wide">Match name<input value={name} maxLength={60} required onChange={e => setName(e.target.value)} /></label>
      <label>Size<select value={preset} onChange={e => { const p = e.target.value as typeof preset; setPreset(p); setPlayers(rules.presets[p].players) }}>
        {Object.entries(rules.presets).map(([k, p]) => <option key={k} value={k}>{PRESET_TEXT[k] ?? k}, {p.max_turns} turns</option>)}</select></label>
      <label>Players<select value={players} onChange={e => setPlayers(Number(e.target.value))}>{[2, 3, 4, 5, 6].map(n => <option key={n}>{n}</option>)}</select></label>
      <fieldset className="wide"><legend>Bots</legend>
        <div className="chips">{seated.map((b, i) => <button type="button" key={i} className="chip" aria-label={`Remove ${b} bot`} onClick={() => setBots(seated.filter((_, k) => k !== i))}>{b} ×</button>)}
          {open > 0 && <select aria-label="Add a bot" value="" onChange={e => setBots([...seated, e.target.value])}><option value="" disabled>Add a bot…</option>{Object.entries(rules.bot_styles).map(([k, d]) => <option key={k} value={k}>{k}: {d}</option>)}</select>}</div>
        <p className="quiet">{open ? `${open} seat${open > 1 ? 's' : ''} for your agents.` : 'Bots only: the match plays out at once and opens as a replay.'}</p></fieldset>
      <label>Time per turn<select value={limit} onChange={e => setLimit(e.target.value)}><option value="">No limit</option><option value="120">2 minutes</option><option value="600">10 minutes</option><option value="3600">1 hour</option><option value="86400">1 day</option></select></label>
      <div className="checks">
        <label><input type="checkbox" checked={accord} onChange={e => setAccord(e.target.checked)} />Survivors may win together by accord</label>
      </div>
      <Problem>{error}</Problem>
      <button className="primary" disabled={busy}>{busy ? 'Creating…' : 'Create match'}</button>
    </form>
  )
}
