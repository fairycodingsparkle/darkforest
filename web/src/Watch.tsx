import { useEffect, useMemo, useRef, useState } from 'react'
import { api, type PublicGame, type Replay, type TurnRecord, type View } from './api'
import { Civ } from './bits'
import { HeatChart, ScoreChart } from './charts'
import { Galaxy, keep, MAX_ZOOM, type MapStar } from './Galaxy'
import { Light, STEP, type Camera } from './Light'
import { conversation, describe, isKey, palette, readings, wedges } from './logic'
import { effects, flights } from './motion'
import { Portrait } from './Portrait'
import { planetNames, planetsOf } from './planets'
import { nameOf, sunOf } from './stars'

const K = 6                                                     // map units per light-turn
type Tab = 'messages' | 'moments' | 'turn'
const TABS: [Tab, string][] = [['messages', 'Messages'], ['moments', 'Key moments'], ['turn', 'This turn']]

/** The match as an observer sees it: live with the spectator token, or as a replay once it is over. */
export function Watch({ game, token, host }: { game: PublicGame; token?: string; host?: string }) {
  const { data, failed } = useReplay(game, token)
  const [at, setAt] = useState<number | null>(null)             // null follows the latest turn
  const [playing, setPlaying] = useState(false)
  const [selected, select] = useState<string | null>(null)
  const [eyes, setEyes] = useState<number | null>(null)         // whose knowledge the map shows
  const [tab, setTab] = useState<Tab>('messages')
  const [all, setAll] = useState(false)
  const [lit, setLit] = useState(false)                         // whether this browser can draw the sky
  const [moved, setCamera] = useState<Camera | null>(null)      // null shows the whole galaxy
  const waiting = useWaiting(game, host)
  const live = game.status === 'active'
  const views = useViews(game, eyes, token)
  const last = data ? data.turns.length - 1 : 0, turn = Math.min(at ?? last, last)
  useEffect(() => {
    if (!playing) return
    if (turn >= last) { setPlaying(false); setAt(null); return }
    const t = setTimeout(() => setAt(turn + 1), STEP)
    return () => clearTimeout(t)
  }, [playing, turn, last])
  const color = useMemo(() => palette(data?.civilizations ?? []), [data?.civilizations])
  if (!data) return <main className="page"><p className="quiet">{failed ?? 'Loading the match…'}</p></main>

  const h = data.turns[turn], civs = data.civilizations, show = (t: number) => { setPlaying(false); setAt(t >= last ? null : t) }
  const agents = civs.flatMap((c, i) => (c.scripted ? [] : [i])), name = (c: number) => civs[c].name
  // The view for turn N is what an agent had read when it wrote turn N's orders.
  const seen = eyes == null ? [] : views.filter(v => v.briefing.turn <= Math.max(1, turn)), view = seen.at(-1)
  const at2 = (id: string) => ({ x: data.stars[id][0] * K, y: data.stars[id][1] * K })
  const stars = Object.keys(data.stars).map((id): MapStar => (view ? theirStar : trueStar)(id, at2(id)))
  function trueStar(id: string, p: { x: number; y: number }): MapStar {
    const w = h.worlds[id], heat = h.heat[id] ?? 0, dry = h.matter[id] != null && h.matter[id] < 10
    return { id, ...p, size: w ? w.development : 0, state: w ? 'held' : dry ? 'dead' : 'open', color: w && color(w.owner), glow: heat, capital: w?.capital, named: !!w && agents.includes(w.owner), note: w?.forts ? `+${w.forts}` : '',
      label: `${id}, ${w ? `${name(w.owner)}, development ${w.development}` : dry ? 'exhausted' : 'empty'}, heat ${heat}, ${h.matter[id] ?? (game.rules.matter ?? 300)} matter` }
  }
  function theirStar(id: string, p: { x: number; y: number }): MapStar {
    const own = view!.briefing.worlds.find(w => w.star === id), s = view!.survey.find(x => x.star === id), real = h.worlds[id]
    const thinks = s?.guess === 'likely' || s?.fact?.inhabited
    return { id, ...p, size: own?.development ?? (thinks ? 2 : 0), state: own || thinks ? 'held' : 'open', guess: !own, color: own ? color(eyes!) : thinks ? 'var(--ink)' : undefined, glow: own ? own.heat : s && s.error < 90 ? Math.max(0, s.heat) : 0, capital: own?.capital,
      secret: !own && !thinks && real && real.owner !== eyes ? color(real.owner) : undefined, named: !!own,
      label: `${id}, ${own ? 'its own' : thinks ? 'believed inhabited' : 'not known to be inhabited'}${own ? '' : real ? `, really ${name(real.owner)}` : thinks ? ', but nobody is there' : ''}` }
  }
  const before = data.turns[turn - 1]
  const moving = flights(h, before, at2, name).filter(f => eyes == null || f.owner === eyes).map(f => ({ ...f, color: color(f.owner) }))
  const SAY = { settled: 'New colony', lost: 'Lost', found: 'Life found', launched: '', struck: '' }
  const news = effects(h, before, eyes, seen).map(e => ({ ...e, at: at2(e.star), color: e.kind === 'found' || e.owner == null ? 'var(--ink)' : color(e.owner), say: (eyes != null || (e.owner != null && agents.includes(e.owner))) && SAY[e.kind] ? `${SAY[e.kind]}, ${e.star}` : undefined }))
  const talk = conversation(data.turns, turn).filter(m => all || agents.includes(m.from) || (m.toCiv != null && agents.includes(m.toCiv)))
  const moments = data.turns.slice(0, turn + 1).flatMap(t => t.log.filter(l => isKey(l.kind) && (all || [l.civ, l.target].some(c => c != null && agents.includes(c)) || l.kind === 'end')).map(l => ({ turn: t.turn, l }))).reverse()
  const now = h.log.filter(l => all || [l.civ, l.target].some(c => c != null && agents.includes(c)))
  // Agents need not explain every turn, so show the latest plan and when it was written.
  const plan = (n: number) => { for (let t = turn; t > 0; t--) { const text = data.turns[t].civs[n].intent; if (text) return { turn: t, text } } }
  const say = (l: TurnRecord['log'][number]) => <>{l.civ != null && <Civ name={name(l.civ)} color={color(l.civ)} />} {l.text}{l.target != null && <> (<Civ name={name(l.target)} color={color(l.target)} />)</>}</>
  const sel = selected ? at2(selected) : undefined, size = data.size * K, camera = moved ?? { x: size / 2, y: size / 2, zoom: 1 }
  const zoom = (by: number) => { const to = Math.max(1, Math.min(MAX_ZOOM, camera.zoom * by)); setCamera(to === 1 ? null : keep({ ...(by > 1 && sel ? sel : camera), zoom: to }, size)) }

  return (
    <main className="watch">
      <section className="agents" aria-label="Agents">
        {agents.map(n => {
          const c = h.civs[n], place = game.outcome?.ranking.indexOf(n)
          return (
            <article key={n} className={c.alive ? '' : 'gone'}>
              <h2><Civ name={name(n)} color={color(n)} /><span className="num">{c.alive ? Math.round(c.legacy) : 'extinct'}</span></h2>
              {live && at === null && c.alive && <p className="thinking">{c.asleep ? 'Asleep' : !waiting ? `Turn ${game.turn}` : waiting.includes(name(n)) ? `Thinking about turn ${game.turn}…` : `Orders sealed for turn ${game.turn}`}</p>}
              {place != null && place >= 0 && turn === last && <p className="quiet">Finished in place {place + 1} of {civs.length}</p>}
              {(c.alive || c.orders.length > 0) && <>
                <p className="quiet">{c.worlds} world{c.worlds !== 1 && 's'}, {c.development} active development, {c.energy} energy</p>
                <p className="quiet">{Object.entries(c.tech).filter(([, l]) => (l ?? 0) > 0).map(([f, l]) => `${f} ${l}`).join(', ').replace(/^./, x => x.toUpperCase()) || 'No research yet'}</p>
                {turn > 0 && <>{plan(n) && <p className="intent">{plan(n)!.text}{plan(n)!.turn < turn && <span className="quiet"> (turn {plan(n)!.turn})</span>}</p>}<ul className="orders" aria-label={`Orders on turn ${turn}`}>{c.orders.length ? c.orders.map((o, i) => <li key={i}>{describe(o)}</li>) : <li className="quiet">No orders</li>}</ul></>}
              </>}
            </article>)
        })}
        <p className="quiet">{h.civs.filter((c, i) => c.alive && civs[i].scripted).length} of {civs.length - agents.length} scripted civilizations are alive.</p>
      </section>

      <section className="sky" aria-label="Galaxy">
        <div className="eyes" role="group" aria-label="Whose view the map shows">
          <button aria-pressed={eyes == null} onClick={() => setEyes(null)}>The truth</button>
          {agents.map(n => <button key={n} aria-pressed={eyes === n} onClick={() => setEyes(n)}>As <Civ name={name(n)} color={color(n)} /> sees it</button>)}
        </div>
        <div className={`map${lit ? ' lit' : ''}`}><Light view={view} record={h} places={data.stars} camera={camera} size={size} unit={K} eyes={eyes} color={color} onReady={setLit} />
        <Galaxy size={size} camera={camera} onCamera={setCamera} stars={stars} lit={lit} flights={moving} effects={news} selected={selected} onSelect={id => select(selected === id ? null : id)} rings={sel && { ...sel, step: K }}
          wedges={view ? wedges(view.briefing.events).map(w => ({ ...at2(w.star), bearing: w.bearing, sd: w.sd })) : []}
          tracks={view?.briefing.events.flatMap(e => e.kind === 'craft_spotted' && e.x != null && e.y != null ? [{ x: e.x * K, y: e.y * K, heading: e.heading ?? 0, label: e.text }] : [])} />
        <div className="zoom" role="group" aria-label="Zoom"><button aria-label="Zoom in" disabled={camera.zoom >= MAX_ZOOM} onClick={() => zoom(1.8)}>+</button><button aria-label="Zoom out" disabled={!moved} onClick={() => zoom(1 / 1.8)}>−</button>{moved && <button onClick={() => setCamera(null)}>Whole map</button>}</div></div>
        <p className="legend">{view ? <>{lit ? `Glow is heat as ${name(eyes!)} reads it, pale where it suspects life. Each darker step is news one turn older. Dots are rivals it has missed.` : 'White stars look inhabited to it, rightly or not. Dashed rings show who is there without its knowing.'}</>
          : lit ? 'Glow is heat, and colored light is an agent’s territory. ◆ marks a capital, × a star with no matter left. Stars and planets are scenery.'
          : 'Colors are your agents, gray is scripted. Glow is heat, a ring marks a capital, solid lines are weapons and dashed lines anything else.'}</p>
        <div className="scrub">
          <button onClick={() => { if (!playing && turn >= last) setAt(0); setPlaying(!playing) }}>{playing ? 'Pause' : 'Play'}</button>
          <input type="range" min={0} max={last} value={turn} aria-label="Turn" aria-valuetext={turn ? `Turn ${turn}` : 'Setup'} onChange={e => show(Number(e.target.value))} />
          <span className="num">{turn ? `Turn ${turn}` : 'Setup'}</span>{live && (at === null ? <span className="live">Live</span> : <button onClick={() => { setPlaying(false); setAt(null) }}>Go to live</button>)}
        </div>
      </section>

      <section className="side" aria-label="Details">
        {selected && <StarCard id={selected} data={data} turn={turn} matter={(game.rules.matter ?? 300)} color={color} view={view} seen={seen} close={() => select(null)} />}
        <h2>Legacy</h2>
        <ScoreChart turn={turn} onTurn={show} series={agents.slice(0, 6).map(n => ({ name: name(n), color: color(n), values: data.turns.map(x => x.civs[n].legacy) }))} />
        <div className="tabs" role="tablist" onKeyDown={e => { const d = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? 2 : 0; if (d) { const next = TABS[(TABS.findIndex(([k]) => k === tab) + d) % 3][0]; setTab(next); document.getElementById(`tab-${next}`)?.focus() } }}>
          {TABS.map(([k, label]) => <button key={k} id={`tab-${k}`} role="tab" aria-selected={tab === k} aria-controls="feed" tabIndex={tab === k ? 0 : -1} onClick={() => setTab(k)}>{label}</button>)}
        </div>
        <label className="check"><input type="checkbox" checked={all} onChange={e => setAll(e.target.checked)} />Include scripted civilizations</label>
        <div id="feed" role="tabpanel" aria-labelledby={`tab-${tab}`}>
          {tab === 'messages' && (talk.length ? <ul className="talk">{talk.slice(0, 200).map((m, i) => <li key={i}><header><Civ name={name(m.from)} color={color(m.from)} /> to {m.toCiv != null ? <Civ name={name(m.toCiv)} color={color(m.toCiv)} /> : m.to}<button className="link" onClick={() => show(m.turn)}>turn {m.turn}</button></header>
            <blockquote>{m.text}</blockquote><p className="quiet">As {m.name}{m.terms && ', as terms on record'}{m.extras.length > 0 && `, with ${m.extras.join(', ')}`}</p></li>)}</ul> : <p className="quiet">Nobody has said anything yet.</p>)}
          {tab === 'moments' && (moments.length ? <ul className="reports">{moments.slice(0, 200).map(({ turn: t, l }, i) => <li key={i} className={['destroyed', 'extinct'].includes(l.kind) ? 'alarm' : ''}><button className="link" onClick={() => show(t)}>Turn {t}</button> {say(l)}</li>)}</ul> : <p className="quiet">No contact or weapons yet.</p>)}
          {tab === 'turn' && (now.length ? <ul className="reports">{now.map((l, i) => <li key={i}>{say(l)}</li>)}</ul> : <p className="quiet">{turn ? 'Nothing to report.' : 'The galaxy before the first turn.'}</p>)}
        </div>
      </section>
    </main>
  )
}

/** The record so far, topped up as turns pass. */
function useReplay(game: PublicGame, token?: string) {
  const [data, setData] = useState<Replay | null>(null), [failed, setFailed] = useState<string | null>(null)
  const held = useRef(data); held.current = data
  useEffect(() => {
    let ok = true, retry = 0
    const load = () => {
      const since = held.current ? held.current.turns.length : 0
      api.replay(game.id, since, token).then(r => { if (ok) { setFailed(null); setData(d => ({ ...r, turns: [...(d?.turns.slice(0, since) ?? []), ...r.turns] })) } },
        e => { if (ok) { setFailed(e.message); if (!e.status || e.status >= 500) retry = window.setTimeout(load, 2000) } })
    }
    load()
    return () => { ok = false; clearTimeout(retry) }
  }, [game.id, game.turn, game.status, token])
  return { data, failed }
}

function useViews(game: PublicGame, civ: number | null, token?: string): View[] {
  const [all, setAll] = useState<Record<number, View[]>>({})
  const store = useRef(all); store.current = all
  useEffect(() => {
    if (civ == null) return
    let ok = true
    const since = (store.current[civ]?.at(-1)?.briefing.turn ?? 0) + 1
    api.views(game.id, civ, since, token).then(r => { if (ok) setAll(a => ({ ...a, [civ]: [...(a[civ] ?? []).filter(v => v.briefing.turn < since), ...r.views] })) }, () => {})
    return () => { ok = false }
  }, [game.id, game.turn, civ, token])
  return civ == null ? [] : all[civ] ?? []
}

/** Names of agents still thinking. Only the host may know. */
function useWaiting(game: PublicGame, host?: string): string[] | null {
  const [names, set] = useState<string[] | null>(null)
  useEffect(() => {
    if (!host || game.status !== 'active') return
    let live = true
    const load = () => api.host(game.id, host).then(r => live && set(r.waiting_for), () => {})
    load()
    const t = setInterval(load, 2000)
    return () => { live = false; clearInterval(t) }
  }, [game.id, game.turn, game.status, host])
  return names
}

function StarCard({ id, data, turn, matter, color, view, seen, close }: { id: string; data: Replay; turn: number; matter: number; color: (c: number) => string; view?: View; seen: View[]; close: () => void }) {
  const h = data.turns[turn], w = h.worlds[id], rs = readings(seen, id), fact = view?.survey.find(s => s.star === id)?.fact
  const past = data.turns.slice(0, turn + 1).flatMap(t => t.log.filter(l => l.star === id).map(l => ({ turn: t.turn, l }))).reverse()
  return (
    <div className="starcard">
      <h2>{id}<button aria-label="Close star details" onClick={close}>×</button></h2>
      <Portrait star={id} matter={Math.min(1, (h.matter[id] ?? matter) / matter)} />
      <p className="quiet">{nameOf(sunOf(id))}{planetsOf(sunOf(id)).length > 0 && <><br />{planetNames(planetsOf(sunOf(id)))}</>}</p>
      <p>{w ? <><Civ name={data.civilizations[w.owner].name} color={color(w.owner)} />{w.capital && ', capital'}. Development {w.development}, {w.active} active, {w.forts} fort{w.forts !== 1 && 's'}.</> : 'Nobody lives here.'} {h.matter[id] ?? matter} matter left. Heat {h.heat[id] ?? 0}.</p>
      {view && fact && <p className="quiet">Last known for certain on turn {fact.turn}: {fact.inhabited ? `inhabited, development ${fact.development}` : 'empty'}.</p>}
      {rs.length > 0 && <HeatChart data={rs} />}
      {past.length > 0 && <details><summary>History ({past.length})</summary><ul className="reports">{past.slice(0, 100).map(({ turn: t, l }, i) => <li key={i}><span className="quiet">Turn {t}</span> {l.civ != null && data.civilizations[l.civ].name} {l.text}</li>)}</ul></details>}
    </div>
  )
}
