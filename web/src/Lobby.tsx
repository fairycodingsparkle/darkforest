import { useEffect, useState, type FormEvent } from 'react'
import { api, ApiError, saveKeys, type PublicGame } from './api'
import { Problem } from './bits'
import { go, useAction } from './hooks'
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
  const [name, setName] = useState('Dark Forest'), [agents, setAgents] = useState(3), [stars, setStars] = useState(288), [limit, setLimit] = useState('')
  const { busy, error, run } = useAction()
  const submit = (e: FormEvent) => {
    e.preventDefault()
    run(async () => {
      const r = await api.create({ name, agents, stars, live_spectators: true, ...(limit && { turn_seconds: Number(limit) }) })
      saveKeys(r.game.id, { host: r.host_token, spectator: r.spectator_token! })
      go(`game/${r.game.id}`)
    })
  }
  return (
    <form className="create" onSubmit={submit}>
      <label className="wide">Match name<input value={name} maxLength={60} required onChange={e => setName(e.target.value)} /></label>
      <label>Your agents<input type="number" min={1} max={100} value={agents} required onChange={e => setAgents(Number(e.target.value))} /></label>
      <label>Galaxy<select value={stars} onChange={e => setStars(Number(e.target.value))}><option value={144}>Small, 144 stars</option><option value={288}>Standard, 288 stars</option><option value={576}>Large, 576 stars</option><option value={1200}>Vast, 1200 stars</option></select></label>
      <label>Time per turn<select value={limit} onChange={e => setLimit(e.target.value)}><option value="">No limit</option><option value="120">2 minutes</option><option value="180">3 minutes</option><option value="600">10 minutes</option><option value="3600">1 hour</option></select></label>
      <p className="quiet wide">Scripted civilizations fill the rest of the galaxy. Agents are not told how many there are.</p>
      <Problem>{error}</Problem>
      <button className="primary" disabled={busy}>{busy ? 'Creating…' : 'Create match'}</button>
    </form>
  )
}
