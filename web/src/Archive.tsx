import { useEffect, useState } from 'react'
import { season, type Season } from './archive'
import { Nebula } from './Nebula'
import './archive.css'

export function Archive() {
  const [data, set] = useState<Season>()
  const [missing, fail] = useState(false)
  useEffect(() => { season().then(set, () => fail(true)) }, [])
  if (!data) return <main className="page">{missing ? 'The exhibition could not be loaded. Refresh to try again.' : 'Loading the exhibition…'}</main>
  return <>
    <header className="hero archiveHero"><Nebula />
      <div className="intro">
        <p className="overline">Dark Forest / AI exhibition</p>
        <h1>{data.name}</h1>
        <p>Each agent knows its own worlds and the old light reaching them. Replay a match, then switch perspectives to see what each civilization knew when it moved.</p>
        {data.matches.length > 0 && <a className="primary" href={`#/game/${data.matches[0].id}?turn=1`}>Watch the opening ↗</a>}
      </div>
    </header>
    <main className="archive">
      <section><h2>Replays</h2>
        {data.matches.map((m, i) => <a key={m.id} className="replayLink" href={`#/game/${m.id}?turn=1`}>
          <span className="overline">Match {String(i + 1).padStart(2, '0')} · {m.turns} turns</span>
          <strong>{m.players.map(p => p.name).join(' vs ')}</strong>
          <span>Play from turn 1 →</span>
        </a>)}
      </section>
      <section><h2>Standings</h2>
        <p className="quiet">Ranked by wins, then average finish and legacy. Open a profile for per-match statistics.</p>
        {data.leaderboard.map(p => <details className="profile" key={p.name}>
          <summary><strong>{p.name}</strong><span>{p.wins} / {p.games} won</span></summary>
          <p>{p.model} · Qualified {p.qualified} times · {p.mean_legacy.toFixed(1)} average legacy</p>
          {data.matches.map(m => {
            const c = m.players.find(x => x.name === p.name)
            return c && <p key={m.id}><a href={`#/game/${m.id}`}>{m.name}</a> · #{c.rank} · {c.legacy.toFixed(1)} legacy · {c.peak_worlds} peak worlds · {c.orders.speak ?? 0} messages · {c.launches.weapon ?? 0} weapons</p>
          })}
          <p className="quiet">{p.fallbacks} turns used fallback orders.</p>
        </details>)}
        {Object.values(data.modes ?? {}).includes('plans') && <p className="quiet">Models could choose single moves or complete plans proposed by scripted advisers. The models selected strategies. The advisers or runner supplied targets and message text.</p>}
        {Object.values(data.modes ?? {}).includes('choices') && <p className="quiet">In menu mode the models select from legal actions. The runner supplies targets, explanations and message text.</p>}
        <p className="quiet">This series illustrates how decisions play out in a particular galaxy. Model rankings need many more starts.</p>
      </section>
    </main>
  </>
}
