import { useEffect, useRef, useState } from 'react'
import { api, type Briefing, type PublicGame, type Replay, type Rules } from './api'
import { Civ, civColor } from './bits'
import { ScoreChart, SignalChart } from './charts'
import { Galaxy, type MapLine, type MapStar } from './Galaxy'
import { conversation, describe, estimate, keyMoments, readings, STAR_TYPE, wedges } from './logic'

type Tab = 'messages' | 'moments' | 'turn'
const TABS: [Tab, string][] = [['messages', 'Messages'], ['moments', 'Key moments'], ['turn', 'This turn']]

/** The match as an observer sees it: live with the spectator token, or as a replay once it is over. */
export function Watch({ game, rules, token }: { game: PublicGame; rules: Rules; token?: string }) {
  const [data, setData] = useState<Replay | null>(null)
  const [failed, setFailed] = useState<string | null>(null)
  const [at, setAt] = useState<number | null>(null)              // null follows the latest turn
  const [playing, setPlaying] = useState(false)
  const [selected, select] = useState<string | null>(null)
  const [eyes, setEyes] = useState<string | null>(null)          // whose knowledge the map shows
  const [tab, setTab] = useState<Tab>('messages')
  const live = game.status === 'active'
  useEffect(() => {
    let ok = true, retry = 0
    const load = () => api.replay(game.id, token).then(r => { if (ok) { setData(r); setFailed(null) } }, e => { if (ok) { setFailed(e.message); if (!e.status || e.status >= 500) retry = window.setTimeout(load, 2000) } })
    load()
    return () => { ok = false; clearTimeout(retry) }
  }, [game.id, game.turn, game.status, token])
  const views = usePerspective(game, eyes, token)
  const last = data ? data.history.length - 1 : 0, turn = Math.min(at ?? last, last)
  useEffect(() => {
    if (!playing) return
    if (turn >= last) { setPlaying(false); setAt(null); return }
    const t = setTimeout(() => setAt(turn + 1), 1100)
    return () => clearTimeout(t)
  }, [playing, turn, last])
  if (!data) return <main className="page"><p className="quiet">{failed ?? 'Loading the match…'}</p></main>

  const h = data.history[turn], show = (t: number) => { setPlaying(false); setAt(t >= last ? null : t) }
  // The briefing for turn N is what an agent had read when it wrote turn N's orders.
  const seen = eyes ? views.filter(b => b.turn <= Math.max(1, turn)) : [], view = seen.at(-1)
  const color = (c: string) => civColor(c, rules)
  const stars = view ? theirStars(view, seen, h, color) : trueStars(data, h, color)
  const place = (id: string) => data.stars[id]
  const lines: MapLine[] = h.flights.filter(f => !eyes || f.owner === eyes).map(f => ({ key: f.id, x1: f.start.x, y1: f.start.y, x2: place(f.star).x, y2: place(f.star).y, at: Math.min(1, (h.turn - f.launched) / Math.max(1, f.arrives - f.launched)),
    kind: f.kind, color: color(f.owner), label: `${f.owner} ${f.kind === 'colonize' ? 'colony ship' : f.kind === 'beam' ? 'message' : f.kind} to ${f.star}, resolves on turn ${f.arrives}` }))
  const talk = conversation(data.history, turn), moments = keyMoments(data.history, turn)
  const sel = selected ? place(selected) : undefined
  const pick = (id: string) => select(selected === id ? null : id)

  return (
    <main className="watch">
      <section className="agents" aria-label="Agents">
        {Object.entries(h.civs).map(([n, c]) => {
          const seat = game.seats.find(s => s.name === data.civs[n])
          return (
            <article key={n} className={c.alive ? '' : 'gone'}>
              <h2><Civ name={n} rules={rules} /> <span className="who">{data.civs[n]}</span><span className="num">{c.alive ? Math.round(c.score) : 'extinct'}</span></h2>
              {live && at === null && c.alive && seat && <p className="thinking">{seat.bot ? 'Scripted bot' : seat.autopilot ? 'Away. A bot is playing for it' : seat.ready ? `Orders sealed for turn ${game.turn}` : `Thinking about turn ${game.turn}…`}</p>}
              {(c.alive || c.orders.length > 0) && <>
                <p className="quiet">{c.stars} stars, {c.energy} energy (+{c.income}), {c.kills} kills{c.posture === 'dark' ? ', running dark' : ''}</p>
                <p className="quiet">{Object.entries(c.tech).filter(([, l]) => l > 0).map(([f, l]) => `${f} ${l}`).join(', ').replace(/^./, x => x.toUpperCase()) || 'No technology yet'}</p>
                {turn > 0 && <>{c.intent ? <p className="intent">{c.intent}</p> : <p className="quiet">No reasoning given for turn {turn}.</p>}
                  <ul className="orders" aria-label={`Orders on turn ${turn}`}>{c.orders.length ? c.orders.map((o, i) => <li key={i}>{describe(o)}{o.type === 'research' && ` (${o.energy})`}</li>) : <li className="quiet">No orders</li>}</ul></>}
              </>}
            </article>)
        })}
      </section>

      <section className="sky" aria-label="Galaxy">
        <div className="eyes" role="group" aria-label="Whose view the map shows">
          <button aria-pressed={!eyes} onClick={() => setEyes(null)}>The truth</button>
          {Object.keys(h.civs).map(n => <button key={n} aria-pressed={eyes === n} onClick={() => setEyes(n)}>As <Civ name={n} rules={rules} /> sees it</button>)}
        </div>
        <Galaxy size={data.galaxy_size} stars={stars} lines={lines} selected={selected} onSelect={pick} rings={sel && { x: sel.x, y: sel.y, step: rules.speeds.light }}
          wedges={view ? wedges(view.events).map(w => ({ ...place(w.star), bearing: w.bearing, sd: w.sd })) : []}
          tracks={view?.events.flatMap(e => e.kind === 'track' && e.x != null && e.y != null ? [{ x: e.x, y: e.y, heading: e.heading ?? 0, label: e.text }] : [])} />
        <p className="legend">{view ? <>What {eyes} could see when it gave these orders. Glow is average signal. Dashed rings show rivals it does not know are there.</>
          : 'Glow is how brightly each star is emitting. A ring marks a capital. Solid lines are weapons, dashed lines anything else.'}</p>
        <div className="scrub">
          <button onClick={() => { if (!playing && turn >= last) setAt(0); setPlaying(!playing) }}>{playing ? 'Pause' : 'Play'}</button>
          <input type="range" min={0} max={last} value={turn} aria-label="Turn" aria-valuetext={turn ? `Turn ${turn}` : 'Setup'} onChange={e => show(Number(e.target.value))} />
          <span className="num">{turn ? `Turn ${turn}` : 'Setup'}</span>{live && (at === null ? <span className="live">Live</span> : <button onClick={() => { setPlaying(false); setAt(null) }}>Go to live</button>)}
        </div>
      </section>

      <section className="side" aria-label="Details">
        {selected && <StarCard id={selected} data={data} turn={turn} rules={rules} view={view} seen={seen} close={() => select(null)} />}
        <h2>Score</h2>
        <ScoreChart turn={turn} onTurn={show} series={Object.keys(h.civs).map(n => ({ name: n, color: color(n), values: data.history.map(x => x.civs[n].score) }))} />
        <div className="tabs" role="tablist" onKeyDown={e => { const d = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? 2 : 0; if (d) { const next = TABS[(TABS.findIndex(([k]) => k === tab) + d) % 3][0]; setTab(next); document.getElementById(`tab-${next}`)?.focus() } }}>
          {TABS.map(([k, label]) => <button key={k} id={`tab-${k}`} role="tab" aria-selected={tab === k} aria-controls="feed" tabIndex={tab === k ? 0 : -1} onClick={() => setTab(k)}>{label}{k === 'messages' && talk.length > 0 && ` (${talk.length})`}</button>)}
        </div>
        <div id="feed" role="tabpanel" aria-labelledby={`tab-${tab}`}>
          {tab === 'messages' && (talk.length ? <ul className="talk">{talk.map((m, i) => <li key={i}><header><Civ name={m.from} rules={rules} /> to {rules.codenames.includes(m.to) ? <Civ name={m.to} rules={rules} /> : m.to}<button className="link" onClick={() => show(m.turn)}>turn {m.turn}</button></header>
            <blockquote>{m.text}</blockquote>{m.signed && <p className="forged">Signed “{m.signed}”</p>}{m.extras.length > 0 && <p className="quiet">{m.extras.join('; ')}</p>}</li>)}</ul> : <p className="quiet">The agents have not said anything to each other yet.</p>)}
          {tab === 'moments' && (moments.length ? <ul className="reports">{moments.map((m, i) => <li key={i} className={['destroyed', 'extinct'].includes(m.event.kind) ? 'alarm' : ''}><button className="link" onClick={() => show(m.turn)}>Turn {m.turn}</button> {m.event.text}</li>)}</ul> : <p className="quiet">No contact, weapons or broadcasts yet.</p>)}
          {tab === 'turn' && (h.events.length ? <ul className="reports">{h.events.map((e, i) => <li key={i}>{e.text}</li>)}</ul> : <p className="quiet">{turn ? 'Nothing happened.' : 'The galaxy before the first turn.'}</p>)}
        </div>
      </section>
    </main>
  )
}

/** One civilization's briefings, fetched once and topped up as turns pass. */
function usePerspective(game: PublicGame, civ: string | null, token?: string): Briefing[] {
  const [all, setAll] = useState<Record<string, Briefing[]>>({})
  const store = useRef(all); store.current = all
  useEffect(() => {
    if (!civ) return
    let ok = true
    const since = (store.current[civ]?.at(-1)?.turn ?? 0) + 1
    api.perspective(game.id, civ, since, token).then(r => { if (ok) setAll(a => ({ ...a, [civ]: [...(a[civ] ?? []).filter(b => b.turn < since), ...r.briefings] })) }, () => {})
    return () => { ok = false }
  }, [game.id, game.turn, civ, token])
  return civ ? all[civ] ?? [] : []
}

type Turn = Replay['history'][number]
const notes = (...n: (string | false | null | undefined | 0)[]) => n.filter(Boolean).join(' ')

function trueStars(data: Replay, h: Turn, color: (c: string) => string): MapStar[] {
  return Object.entries(data.stars).map(([id, p]) => {
    const s = h.stars[id]
    return { id, ...p, state: !s.alive ? 'dead' : s.owner ? 'held' : 'open', color: s.owner ? color(s.owner) : undefined, glow: s.emission, capital: s.capital,
      note: s.alive ? notes(s.fort && `+${s.fort}`, s.crippled && 'crippled', s.decoy && 'decoy', s.marked && 'marked') : '',
      label: `${id}, ${!s.alive ? 'destroyed' : s.owner ? `${s.owner}${s.capital ? ' capital' : ' colony'}` : 'empty'}, emission ${s.emission}` }
  })
}

function theirStars(view: Briefing, seen: Briefing[], h: Turn, color: (c: string) => string): MapStar[] {
  return view.stars.map(s => {
    const known = s.dossier?.owner, est = s.status === 'unknown' ? estimate(readings(seen, s.id)) : null, real = h.stars[s.id].owner
    const secret = s.status === 'unknown' && real && real !== view.you && real !== known ? real : null
    return { id: s.id, x: s.x, y: s.y, richness: s.richness, state: s.status === 'destroyed' ? 'dead' : s.status === 'yours' || known ? 'held' : 'open',
      color: s.status === 'yours' ? color(view.you) : known ? color(known) : undefined, glow: est?.mean ?? 0, capital: !!(s.status === 'yours' ? s.capital : s.status === 'unknown' && s.dossier?.capital), secret: secret ? color(secret) : undefined,
      note: s.status === 'unknown' && s.dossier && !known ? 'thinks empty' : '',
      label: `${s.id}, ${s.status === 'yours' ? 'its own' : s.status === 'destroyed' ? 'known destroyed' : known ? `known to be held by ${known}` : 'unknown to it'}${secret ? `, really held by ${secret}` : ''}` }
  })
}

function StarCard({ id, data, turn, rules, view, seen, close }: { id: string; data: Replay; turn: number; rules: Rules; view?: Briefing; seen: Briefing[]; close: () => void }) {
  const p = data.stars[id], s = data.history[turn].stars[id], mine = view?.stars.find(x => x.id === id), rs = readings(seen, id), est = estimate(rs), d = mine?.dossier
  const past = data.history.slice(0, turn + 1).flatMap(h => h.events.filter(e => e.star === id).map(e => ({ turn: h.turn, text: e.text }))).reverse()
  return (
    <div className="starcard">
      <h2>{id} <span className="quiet">{STAR_TYPE[p.type]}, richness {p.richness}</span><button aria-label="Close star details" onClick={close}>×</button></h2>
      <p>{!s.alive ? 'Destroyed.' : s.owner ? <>Held by <Civ name={s.owner} rules={rules} />{s.capital && ', its capital'}, with {s.fort} fort{s.fort !== 1 && 's'}.</> : 'Nobody lives here.'}{s.alive && s.marked && ' Hunters have been told about it.'}</p>
      {view && mine?.status === 'unknown' && <><p><Civ name={view.you} rules={rules} /> {d ? <>last knew for certain on turn {d.as_of_turn}: {d.owner ? `${d.owner}, defense ${d.defense}` : 'empty'}.</> : 'has no certain knowledge of it.'}{est && <> Average signal {est.mean.toFixed(1)} ± {est.se.toFixed(1)}.</>}</p>{rs.length > 0 && <SignalChart data={rs} est={est} />}</>}
      {past.length > 0 && <details><summary>History ({past.length})</summary><ul className="reports">{past.map((e, i) => <li key={i}><span className="quiet">Turn {e.turn}</span> {e.text}</li>)}</ul></details>}
    </div>
  )
}
