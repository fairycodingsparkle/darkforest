import { useEffect, useState } from 'react'
import { season, type Season } from './archive'
import { Nebula } from './Nebula'
import './archive.css'

export function Archive({ series = 0 }: { series?: number }) {
  const [index, set] = useState<Season>()
  const [missing, fail] = useState(false)
  useEffect(() => { season().then(set, () => fail(true)) }, [])
  if (!index) return <main className="page">{missing ? 'The exhibition could not be loaded. Refresh to try again.' : 'Loading the exhibition…'}</main>
  const catalog = [index, ...(index.additional ?? [])]
  const data = catalog[series] ?? index
  const description = (s: Season) => [
    s.name, s.disclosure === 'roster' ? 'Roster shown' : s.disclosure === 'blind' ? 'Blind' : '',
    s.matches[0]?.seed,
  ].filter(Boolean).join(' · ')
  const modes = Object.values(data.modes ?? {})
  return <>
    <header className="hero archiveHero"><Nebula />
      <div className="intro">
        <p className="overline">Dark Forest / AI exhibition</p>
        <h1>{data.name}</h1>
        <p>Each agent knows its own worlds and the old light reaching them. Replay a match, then switch perspectives to see what each civilization knew when it moved.</p>
        {data.matches.length > 0 && <a className="primary" href={`#/game/${data.matches[0].id}?turn=1`}>Watch the opening ↗</a>}
      </div>
    </header>
    {catalog.length > 1 && <div className="seriesList" role="group" aria-label="Series">
      {catalog.map((s, i) => <a key={i} aria-current={s === data ? 'page' : undefined}
        href={i ? '#/series/' + i : '#/'}>{description(s)}</a>)}
    </div>}
    <main className="archive" key={series}>
      <section><h2>Replays</h2>
        {data.matches.map((m, i) => <a key={m.id} className="replayLink" href={`#/game/${m.id}?turn=1`}>
          <span className="overline">Match {String(i + 1).padStart(2, '0')} · {m.turns} turns</span>
          <strong>{m.players.map(p => p.name).join(' vs ')}</strong>
          <span>Play from turn 1 →</span>
        </a>)}
      </section>
      <section><h2>How they played</h2>
        <p>{data.disclosure === 'roster' ? 'Each player saw the other entrants’ names and model IDs.' :
          data.disclosure === 'blind' ? 'Players started without a list of opponents.' : ''}</p>
        {modes.includes('plans') && <p className="quiet">Models could choose single moves or complete plans proposed by six scripted advisers. The runner supplied targets and message text.</p>}
        {modes.includes('choices') && <p className="quiet">Each model chose one legal action per turn. The runner supplied targets, explanations and message text.</p>}
        {modes.includes('orders') && <p className="quiet">Players in free-form mode wrote their own orders, intent and messages.</p>}
        <details className="results"><summary>Reveal standings</summary>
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
        <p className="quiet">This series illustrates how decisions play out in a particular galaxy. Model rankings need many more starts.</p>
      </details></section>
    </main>
  </>
}
