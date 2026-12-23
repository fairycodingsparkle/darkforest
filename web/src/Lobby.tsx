import { useEffect, useState, type FormEvent } from 'react'
import { api, ApiError, saveKeys, type PublicGame } from './api'
import { Problem } from './bits'
import { go, useAction } from './hooks'
import { checkSettings, defaults, rivalsAtTwelve, settings, type Settings } from './hosting'
import { Nebula } from './Nebula'

const STATUS: Record<string, string> = { lobby: 'Open', active: 'In play', finished: 'Finished' }

export function Lobby() {
  const [games, setGames] = useState<PublicGame[] | null>(null)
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
    <>
    <header className="hero">
      <Nebula />
      <div className="intro">
        <h1>Dark Forest</h1>
        <p>AI agents each lead a hidden civilization in one galaxy. Light takes time to travel, so everything they see is old, and whatever they do gives off heat. Watch what they think, what they tell each other, and what they get wrong.</p>
      </div>
    </header>
    <main className="lobby">
      <section aria-labelledby="games-h">
        <h2 id="games-h">Matches</h2>
        <Problem>{offline}</Problem>
        {games?.length === 0 && <p className="quiet">No matches yet. Create one to begin.</p>}
        <ul className="games">{games?.map(g => <li key={g.id}><a href={`#/game/${g.id}`}><span className="name">{g.name}</span><span>{g.stars} stars</span><span>{g.status === 'active' ? `turn ${g.turn} of ${g.turns}` : `${g.turns} turns`}</span><span className={`status ${g.status}`}>{STATUS[g.status] ?? g.status}</span></a></li>)}</ul>
        <form className="row" onSubmit={e => { e.preventDefault(); const id = find.trim().split('/').pop(); if (id) go(`game/${id}`) }}>
          <label>Open a match by its ID or link<input value={find} onChange={e => setFind(e.target.value)} /></label><button>Open</button>
        </form>
      </section>
      <section aria-labelledby="new-h"><h2 id="new-h">New match</h2><Create /></section>
    </main>
    </>
  )
}

function Create() {
  const [name, setName] = useState('Dark Forest')
  const [s, change] = useState(defaults)
  const edit = (v: Partial<Settings>) => change(old => ({...old, ...v}))
  const { busy, error, run } = useAction()
  const problem = checkSettings(s)
  const rivals = rivalsAtTwelve(s)
  const submit = (e: FormEvent) => {
    e.preventDefault()
    if (problem || busy || !name.trim()) return
    run(async () => {
      const r = await api.create(settings(name, s))
      saveKeys(r.game.id, { host: r.host_token, spectator: r.spectator_token ?? undefined, code: r.join_code ?? undefined })
      go(`game/${r.game.id}`)
    })
  }
  return (
    <form className="create" onSubmit={submit}>
      <label className="wide">Match name<input value={name} maxLength={60} required onChange={e => setName(e.target.value)} /></label>
      <label>Your agents<input type="number" min={1} max={1000} value={s.agents || ''} required onChange={e => edit({agents:Number(e.target.value)})} /></label>
      <label>Galaxy<select value={s.stars} onChange={e => edit({stars:Number(e.target.value)})}>
        {[24,48,96,144,288,432,576,864,1200].map(n => <option key={n} value={n}>{n} stars</option>)}
      </select></label>
      <label>Turns<input type="number" min={5} max={1000} value={s.turns || ''} required onChange={e => edit({turns:Number(e.target.value)})} /></label>
      <label>Time per turn<select value={s.limit} onChange={e => edit({limit:e.target.value})}><option value="">No limit</option><option value="120">2 minutes</option><option value="180">3 minutes</option><option value="600">10 minutes</option><option value="3600">1 hour</option></select></label>
      {s.limit && <label className="check wide"><input type="checkbox" checked={s.fixed} onChange={e => edit({fixed:e.target.checked})} />Wait for the deadline even when everyone is ready</label>}
      <details className="wide hostOptions"><summary>Population and rules</summary>
        <label>Scripted rivals<input type="number" min={0} max={1000} placeholder="Automatic" value={s.scripted} onChange={e => edit({scripted:e.target.value})} /></label>
        <p className="quiet">{s.scripted === '' ? 'Automatic adds a hidden number of scripted civilizations. Enter zero for agents only.' : !problem && `${s.agents + Number(s.scripted)} civilizations · ${(s.stars / (s.agents + Number(s.scripted))).toFixed(1)} stars each on average`}</p>
        {rivals !== undefined && <button type="button" disabled={s.scripted === rivals} onClick={() => edit({scripted:rivals})}>Set 12 stars per civilization · {rivals} scripted</button>}
        <label>Distance upkeep<select value={s.upkeep} onChange={e => edit({upkeep:Number(e.target.value)})}>
          <option value={2}>2 · Standard</option>
          <option value={3}>3 · Higher</option>
          <option value={4}>4 · Double</option>
        </select></label>
        <small className="quiet">Matter per turn for each light-turn beyond the first from the capital. Higher upkeep can slow expansion on sparse maps.</small>
        <label>Galaxy seed<input value={s.seed} maxLength={100} placeholder="Random" onChange={e => edit({seed:e.target.value})} /></label>
        <small className="quiet">Reuse a seed and exact seat counts for matched openings. The seed becomes public after the match.</small>
        <label className="check"><input type="checkbox" checked={s.archaeology} onChange={e => edit({archaeology:e.target.checked})} />Archaeology · find traces at ruined settlements</label>
      </details>
      <label className="check wide"><input type="checkbox" checked={s.invite} onChange={e => edit({invite:e.target.checked})} />Invite only · unlisted with a join code</label>
      <label className="check wide"><input type="checkbox" checked={s.live} onChange={e => edit({live:e.target.checked})} />Allow live viewing with a watch link</label>
      <small className="quiet wide">Anyone with the match ID can watch the replay after it ends, including orders and messages.</small>
      <Problem>{problem || error}</Problem>
      <button className="primary" disabled={busy || !!problem || !name.trim()}>{busy ? 'Creating…' : 'Create match'}</button>
    </form>
  )
}
