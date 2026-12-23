import { useEffect, useMemo, useState } from 'react'
import type { Order, Replay, View } from './api'
import { Galaxy, keep, type MapFlight, type MapStar } from './Galaxy'
import { Light, type Camera } from './Light'
import { LocalViews } from './hooks'
import { Deck } from './Watch'
import { HeatChart } from './charts'
import { Copy } from './bits'
import { describe, readings } from './logic'
import { advisers, currentAdviser, defaultPlan, type Plan, challenge, challengeLink, daily, debrief, freshSeed, load, saved, slot, type Engine, type Position, type Quote, type Save, type Snapshot } from './practice'
import { Letter, Transmit } from './Transmit'
import './practice.css'

const K = 6
const ownColor = () => '#d3dc8c'
const fmt = (x: number) => String(Math.round(x * 10) / 10)
const explain = (e: unknown) => e instanceof Error ? e.message : 'Could not apply this move.'
type Field = Extract<Order, { do: 'research' }>['field']
type Session = { save: Save; state: Snapshot; past: View[] }

export default function Practice({ url }: { url: string }) {
  const [engine, ready] = useState<Engine>()
  const [session, setSession] = useState<Session>()
  const [replay, watch] = useState<{ turn: number; star?: string }>()
  const [error, fail] = useState('')
  const [resume, store] = useState(saved)
  const [temporary, warn] = useState(false)
  const [opening] = useState(() => challenge(location.hash))
  const [seed, setSeed] = useState(() => opening?.seed ?? freshSeed())
  const [turns, setTurns] = useState(opening?.turns ?? 24)
  // An unversioned challenge predates exact grid distances. Keep it playable.
  const grid = opening?.seed !== seed.trim() || opening.turns !== turns || !!opening.grid
  const [replace, confirm] = useState(false)
  useEffect(() => {
    let cancelled = false
    load(url).then(x => { if (!cancelled) ready(x) }, () => { if (!cancelled) fail('Could not load WebAssembly. Refresh or try another browser.') })
    return () => { cancelled = true }
  }, [url])

  function run(save: Save, move?: Order[]) {
    if (!engine) return
    try {
      const state = move ? engine.play(save.history.length + 1, move) : engine.start(save)
      const next = move ? { ...save, history: [...save.history, move] } : save
      const past = move && session && 'view' in session.state ? [...session.past, session.state.view] : engine.past()
      setSession({ state, save: next, past }); store(next); watch(undefined); fail(''); confirm(false)
      try { localStorage.setItem(slot, JSON.stringify(next)); warn(false) } catch { warn(true) }
    } catch (e) { fail(explain(e)) }
  }
  const note = <>{error && <p role="alert" className="banner">{error}</p>}
    {temporary && <p className="banner">Storage unavailable. Play will last until you close this page.</p>}</>
  if (!session || !engine) return <main className="training setup">
    <div><p className="overline">Practice / Single player</p>
      <h1>Lead a quiet star.</h1>
      <p>Build a civilization while your rivals can see only the light you left behind. Survive with the highest legacy to win.</p>
      <ol>
        <li>Grow for income. Each active level consumes finite matter and makes you brighter.</li>
        <li>Choose a nearby star and send settlers before your home runs dry.</li>
        <li>Watch the signals. A distant star may have changed since its light left.</li>
      </ol>
      <p className="quiet">Scripted rivals play by the same rules. This browser keeps one save, including your orders and messages. Nothing is sent to the game server.</p>
    </div>
    <div className="console">
      {resume && <button className="resume" disabled={!engine} onClick={() => run(resume)}>Resume {resume.seed} · {resume.history.length} turns played</button>}
      <h2>New galaxy</h2>
      <label>Match length<select value={turns} onChange={e => setTurns(+e.target.value)}>
        <option value={24}>24 turns · 48 stars</option><option value={60}>60 turns · 96 stars</option><option value={100}>100 turns · 144 stars</option>
      </select></label>
      <label>Galaxy seed<input maxLength={64} value={seed} onChange={e => setSeed(e.target.value)} /></label>
      <div className="duo"><button onClick={() => setSeed(freshSeed())}>Random seed</button>
        <button onClick={() => { setSeed(daily()); setTurns(24) }}>Today's galaxy</button></div>
      {seed === daily() && <small className="quiet">The daily seed changes at midnight UTC. Everyone with the same seed and length gets the same opening.</small>}
      {!grid && <small className="quiet">This challenge uses the original map generator.</small>}
      {replace && <p className="urgent">Starting over replaces your saved match.</p>}
      <button className="primary" disabled={!engine || !seed.trim()} onClick={() => resume && !replace ? confirm(true) : run({ seed:seed.trim(), turns, grid, history:[] })}>
        {!engine ? 'Loading engine…' : replace ? 'Replace saved match' : 'Start practice'}</button>
      {note}
    </div>
  </main>

  const { state, save } = session
  const back = () => { setSession(undefined); setSeed(freshSeed()); fail('') }
  const undo = () => run({ ...save, history: save.history.slice(0, -1) })
  if ('replay' in state) {
    const data = state.replay, game = data.game, o = game.outcome!
    if (replay) return <LocalViews.Provider value={state.views}><Deck data={data} game={game} initialScene={replay}
      title={<h1>Practice replay</h1>} tools={<button onClick={() => watch(undefined)}>Results</button>} /></LocalViews.Provider>
    return <main className="training setup"><div><p className="overline">{save.seed} / Turn {o.last_turn}</p>
      <h1>{o.winner === 0 ? 'You won.' : data.civilizations[o.winner].name + ' won.'}</h1>
      <p>{o.qualified[0] ? 'Your civilization qualified.' : 'Your civilization did not qualify.'} You finished #{o.ranking.indexOf(0) + 1} with {fmt(o.legacy[0])} legacy.</p>
      {save.history.length < o.last_turn && <p>The remaining civilizations played on after your extinction on turn {save.history.length}.</p>}
      <button className="primary" onClick={() => watch({turn:0})}>Watch replay</button>
      <button onClick={undo}>Retry last decision</button> <button onClick={back}>New galaxy</button>
      <p><Copy label="Copy starting galaxy" text={challengeLink(new URL(location.href), save)} hidden manualFallback /></p>{note}
      <Decisions data={data} save={save} watch={watch} retry={run} />
    </div><div className="console"><h2>Final standings</h2>
      {o.ranking.map((n, i) => <div className="standingRow" key={n}><span>{i + 1}. {data.civilizations[n].name}</span><span>{fmt(o.legacy[n])}{!o.qualified[n] && ' · out'}</span></div>)}
    </div></main>
  }
  return <>{note}<Table past={session.past} position={state} engine={engine} seed={save.seed} onPlay={orders => run(save, orders)} back={back} undo={undo} /></>
}

function Decisions({ data, save, watch, retry }: {
  data: Replay; save: Save; watch: (m: { turn: number; star?: string }) => void; retry: (save: Save) => void
}) {
  const last = save.history.length
  const summary = useMemo(() => debrief(data.turns, last), [data, last])
  const [turn, choose] = useState(last)
  return <section className="decisions">
    <h2>Your turning points</h2>
    <p>Peak worlds · {summary.peak}　 Ran dry · {summary.dry}　 Destroyed · {summary.destroyed}</p>
    {summary.moments.map(m => <button key={m.text} onClick={() => watch(m)}>Turn {m.turn} · {m.text}</button>)}
    <details>
      <summary>Retry an earlier turn</summary>
      <label>Decision to retry<select value={turn} onChange={e => choose(Number(e.target.value))}>
        {save.history.map((orders, i) => <option key={i} value={i + 1}>Turn {i + 1} · {orders.length} {orders.length === 1 ? 'order' : 'orders'}</option>)}
      </select></label>
      <p>Rewinding replaces your save and removes all orders from turn {turn} onward.</p>
      <button onClick={() => retry({ ...save, history: save.history.slice(0, turn - 1) })}>Rewind to turn {turn}</button>
    </details>
  </section>
}

function Chart({ position, queue, quotes, selected, pick, seed }: { position: Position; queue: Order[]; quotes: Quote[]; selected?: string; pick: (s: string) => void; seed: string }) {
  const [lit, setLit] = useState(false)
  const [moved, move] = useState<Camera>()
  const { size, view, rules } = position
  const side = size * K
  const camera = moved ?? { x: side / 2, y: side / 2, zoom: 1 }
  const { stars, places } = useMemo(() => {
    const stars: MapStar[] = [], places: Replay['stars'] = {}
    for (const w of view.briefing.worlds) {
      places[w.star] = [w.x, w.y]
      stars.push({ id:w.star, x:w.x*K, y:w.y*K, size:w.development, state:'held', glow:w.heat, capital:w.capital,
        color:ownColor(), named:true, label:w.star + ' · your world' })
    }
    for (const s of view.survey) {
      places[s.star] = [s.x, s.y]
      const life = s.fact?.inhabited || s.guess === 'likely'
      stars.push({ id:s.star, x:s.x*K, y:s.y*K, size:life ? 2 : 0, state:life ? 'held' : 'open', glow:s.error < 90 ? Math.max(0,s.heat) : 0,
        color:life ? '#f0a06a' : undefined, guess:true, label:s.star + ' · ' + (life ? 'possible life' : s.guess) })
    }
    return { stars, places }
  }, [view])
  const routes = useMemo(() => {
    const point = (id: string) => ({ x: places[id][0] * K, y: places[id][1] * K })
    const flights: MapFlight[] = []
    // A civilization in flight with no worlds has no survey. Keep its countdown in the report.
    for (const [i,c] of view.briefing.craft.entries()) {
      const track = position.flights[i]
      if (!track || track.id !== c.id || !places[c.from] || !places[c.to]) continue
      const path = track.via ? [point(c.from), point(track.via), point(c.to)] : [point(c.from), point(c.to)]
      const to = { x:track.x * K, y:track.y * K }
      flights.push({ key:c.id, owner:0, kind:c.cargo, color:c.cargo === 'weapon' ? '#ffa075' : '#cbdff9',
        from:to, to, path, landing:false, heading:track.heading, label:c.cargo + ' → ' + c.to })
    }
    queue.forEach((o,i) => {
      const source = quotes[i].at
      if (o.do !== 'launch' || !source || !places[source] || !places[o.to]) return
      const from = point(source), to = point(o.to)
      const path = o.via ? [from, point(o.via), to] : [from,to]
      flights.push({ key:'plan-' + i, owner:0, kind:'planned', color:ownColor(), from, to:from,
        path, landing:false, heading:0, label:describe(o) })
    })
    return flights
  }, [view, places, position, queue, quotes])
  const target = stars.find(s => s.id === selected)
  const zoom = (by: number) => move(keep({ x:target?.x ?? camera.x, y:target?.y ?? camera.y, zoom:Math.min(16, Math.max(1,camera.zoom * by)) },side))
  return <div className={`practiceMap${lit ? " lit" : ""}`}>
    <Light view={view} places={places} camera={camera} size={side} unit={K} eyes={0} color={ownColor} match={seed} matter={rules.matter ?? 300} echoes={[]} onReady={setLit} />
    <Galaxy size={side} camera={camera} onCamera={move} flights={routes} stars={stars} selected={selected} onSelect={pick} lit={lit} />
    <div className="adjust"><button aria-label="Zoom in" onClick={() => zoom(1.7)}>+</button>
      <button aria-label="Zoom out" onClick={() => zoom(.6)}>−</button>
      <button onClick={() => move(undefined)}>Fit</button></div>
  </div>
}

function Table({ past, position, seed, engine, onPlay, undo, back }: {
  past: View[]; position: Position; seed: string; engine: Engine; onPlay: (orders: Order[]) => void; undo: () => void; back: () => void
}) {
  const { view, suggestions } = position
  const b = view.briefing
  const [plan, consult] = useState<Plan>(() => defaultPlan(b.turns))
  const adviser = currentAdviser(plan, b.turn)
  const suggestion = suggestions[adviser]
  const [focus, pick] = useState<string>()
  const [queue, setQueue] = useState<Order[]>([])
  const [problem, report] = useState('')
  const [speed, pace] = useState<'slow' | 'half' | 'fast'>('half')
  const [source, launchFrom] = useState('')
  const [waypoint, detour] = useState('')
  const [amount, spend] = useState(5)
  const sorted = useMemo(() => [...view.survey].sort((a,b) => a.distance-b.distance), [view])
  const selected = focus && [...b.worlds, ...sorted].some(s => s.star === focus) ? focus : b.capital ?? undefined
  const own = b.worlds.find(w => w.star === selected)
  const star = sorted.find(s => s.star === selected)
  const trace = useMemo(() => star ? readings([...past, view], star.star) : [], [past, view, star])
  const from = b.worlds.find(w => w.star === source)?.star
  // Automatic launch uses the nearest supplied origin to the waypoint. Choosing an
  // owned origin itself would make a zero-length first leg.
  const stops = [...(from ? b.worlds : []), ...sorted].filter(s => s.star !== selected && s.star !== from)
  const via = stops.find(s => s.star === waypoint)?.star
  const quotes = useMemo(() => engine.quote(b.turn, queue), [engine, b.turn, queue])
  const energy = b.energy - quotes.reduce((sum,q) => sum + q.energy, 0)
  function change(orders: Order[]) {
    try {
      engine.quote(b.turn, orders)
      setQueue(orders); report('')
      return true
    } catch (e) { report(explain(e)); return false }
  }
  function order(o: Order, name: string) {
    let cost = '', reason = ''
    try {
      const q = engine.quote(b.turn, [...queue, o]).at(-1)!
      cost = fmt(q.energy) + ' E' + (q.arrives ? ' · T' + q.arrives : '')
    } catch (e) { reason = explain(e).replace(/^Order \d+ · /, '') }
    return <button className="choice" aria-disabled={!!reason} title={reason || describe(o)} onClick={() => change([...queue, o])}>
      {name}<small>{reason ? 'Unavailable' : cost}</small></button>
  }
  function jump(id: string) {
    const target = document.getElementById(id)
    target?.focus({ preventScroll: true })
    target?.scrollIntoView({ block: 'start' })
  }
  return <main className="training playing">
    <div className="quick" role="group" aria-label="Practice shortcuts">
      <span>T{b.turn} · {fmt(energy)} E</span>
      <button onClick={() => jump('practice-map')}>Map</button>
      <button onClick={() => jump('practice-star')}>{selected || 'Star'}</button>
      <button onClick={() => jump('practice-orders')}>Orders ({queue.length})</button>
    </div>
    <div className="pilotHead" id="practice-map" tabIndex={-1}>
      <div><p className="overline">{seed} / Practice</p><h1 aria-live="polite">Turn {b.turn} <span className="quiet">/ {b.turns}</span></h1></div>
      <div><small>Energy left</small><strong>{fmt(energy)}</strong> <span className="quiet">/ {fmt(b.energy)}</span></div>
      <div><small>Income</small><strong>+{fmt(b.income)}</strong></div>
      <div><small>Legacy</small><strong>{fmt(b.legacy)}</strong></div>
      <button onClick={back}>Menu</button>
    </div>
    <div className="bridge">
      <div className="observatory">
        <Chart position={position} queue={queue} quotes={quotes} selected={selected} pick={pick} seed={seed} />
        <div className="mapKey"><span>● Your worlds</span><span>◌ Possible life</span><span>Select a star to plan</span></div>
        <div className="bulletin">
          <h2>Incoming light</h2>
          {b.turn === 1 && <p>Try Grow to raise your income. Then choose a nearby star to inspect the cost of a colony. Preview your orders before ending your turn.</p>}
          {b.urgent.map((text,i) => <p key={i} className="urgent">{text}</p>)}
          {b.events.map((e,i) => <p key={i}>{!b.urgent.includes(e.text) && e.text}{e.message && <Letter message={e.message} />}</p>)}
          {b.turn > 1 && !b.urgent.length && !b.events.length && <p className="quiet">No new signals this turn.</p>}
          {b.craft.map((c,i) => <button key={c.id} onClick={() => pick(c.to)}>{c.cargo} · {c.from}
            {position.flights[i]?.via && ' → ' + position.flights[i].via} → {c.to} · T{c.arrives}</button>)}
          {queue.some(o => o.do === 'launch') && <small className="routeHint">Dashed paths show queued flights. Solid paths show craft in transit.</small>}
        </div>
        {past.length > 0 && <details className="inbox"><summary>Earlier reports</summary>
          {[...past].reverse().map(({ briefing: r }) => <div key={r.turn}>
            <strong>T{r.turn} · {fmt(r.legacy)} legacy · {r.worlds.length} worlds</strong>
            {r.events.map((e,i) => <p key={i}>{e.text}{e.message && <Letter message={e.message} />}</p>)}
          </div>)}</details>}
      </div>
      <div className="orders">
        <section className="console" id="practice-star" tabIndex={-1}>
          {selected ? <label>Selected star<select value={selected} onChange={e => pick(e.target.value)}>
            <optgroup label="Your worlds">{b.worlds.map(w => <option key={w.star} value={w.star}>{w.star} · {w.capital ? 'Capital' : 'Colony'}</option>)}</optgroup>
            <optgroup label="Survey by distance">{sorted.map(s => <option key={s.star} value={s.star}>{s.star} · {s.distance} lt · {s.guess}</option>)}</optgroup>
          </select></label> : <p>Waiting for settlers. Rescue window ends on turn {b.rescue_until}.</p>}
          {own && <>
            <div className="condition"><span>Development {own.development}/8</span><span>Forts {own.forts}/3</span><span>Heat {fmt(own.heat)}</span></div>
            <div><div className="standingRow"><span>{own.matter} matter</span><span className={own.turns_left <= 6 ? 'urgent' : ''}>~{own.turns_left} turns left</span></div>
              <meter min="0" max={position.rules.matter ?? 300} value={own.matter} /></div>
            <div className="duo">
              {order({do:'grow',world:own.star}, 'Grow')}
              {order({do:'fortify',world:own.star}, 'Fortify')}
              {order({do:'set_active',world:own.star,active:own.active_limit === 1 ? 8 : 1}, own.active_limit === 1 ? 'Run all' : 'Run one level')}
              {order({do:'monument',world:own.star,energy:Math.floor(energy)}, 'Monument')}
            </div>
            <small className="quiet">Run one level to save matter. A monument spends all remaining energy on legacy.</small>
          </>}
          {star && <>
            <p>{star.distance} light-turns from {star.nearest} · {star.guess === 'likely' ? 'Likely inhabited' : star.guess === 'quiet' ? 'Quiet' : 'Unclear'}</p>
            <small>{star.error >= 90 ? 'No light has reached you yet.' : 'Heat ' + star.heat + ' ± ' + star.error}
              {star.fact && ' · T' + star.fact.turn + (star.fact.inhabited ? ' inhabited' : ' empty') + ' · ' + star.fact.matter + ' matter'}</small>
            {trace.length > 1 && <details><summary>Heat history</summary><HeatChart data={trace} /></details>}
            <div className="duo">{order({do:'observe',star:star.star},'Observe')}{order({do:'ping',star:star.star},'Ping')}</div>
            <small className="quiet">Observe silently for a clearer reading. A ping returns an exact report and reveals your scan.</small>
            <label>Launch speed<select value={speed} onChange={e => pace(e.target.value as typeof speed)}>
              <option value="slow">Slow · ¼ light speed</option><option value="half">Standard · ½ light speed</option><option value="fast">Fast · ¾ light speed</option>
            </select></label>
            <details className="course"><summary>Route · {from ?? 'Automatic'}{via && ' via ' + via}</summary>
              <div className="duo">
                <label>Launch from<select value={from ?? ''} onChange={e => launchFrom(e.target.value)}>
                  <option value="">Nearest able</option>{b.worlds.map(w => <option key={w.star}>{w.star}</option>)}
                </select></label>
                <label>Waypoint<select value={via ?? ''} onChange={e => detour(e.target.value)}>
                  <option value="">Direct</option>{stops.map(s => <option key={s.star}>{s.star}</option>)}
                </select></label>
              </div>
              <small className="quiet">A waypoint changes the incoming bearing. Check the extra flight time before committing.</small>
            </details>
            <div className="duo">{(['settlers','probe','relay','weapon'] as const).map(cargo =>
              <div key={cargo}>{order({do:'launch',to:star.star,cargo,speed,from,via}, cargo[0].toUpperCase()+cargo.slice(1))}</div>)}</div>
            <small className="quiet">T marks arrival. Settlers claim empty stars. Probes report back. Relays carry messages. Weapons can destroy worlds.</small>
          </>}
          {selected && <details><summary>Research</summary>
            <small className="quiet">Industry raises income. Efficiency lowers heat. Sensing improves detection. Propulsion cuts launch costs. Weapons and shielding shift the odds of a hit.</small>
            <label>Energy per investment<input type="number" min={1} max={Math.floor(energy)} value={amount} onChange={e => spend(+e.target.value)} /></label>
            <div className="duo">{(Object.keys(b.tech) as Field[]).map(field => {
              const t = b.tech[field]
              return <div key={field}>{order({do:'research',field,energy:amount}, field + ' · ' + t.level)}
                <small className="quiet">{t.next_cost == null ? 'Maxed' : t.progress + ' / ' + t.next_cost}</small></div>
            })}</div></details>}
          {selected && <Transmit view={view} selected={selected} queue={o => change([...queue, o])} />}
        </section>
        <section className="console turnPlan" id="practice-orders" tabIndex={-1}><div className="standingRow"><h2>Orders · {queue.length}</h2>
          <button disabled={!!queue.length || !suggestion.length} onClick={() => change(suggestion)}>Suggest plan</button></div>
          <label>Adviser<select value={plan} onChange={e => consult(e.target.value as Plan)}>
            {b.turns === 100 && <option value="switch">Sprawler → Raider after turn 60</option>}
            {Object.entries(advisers).map(([id, name]) => <option key={id} value={id}>{name}</option>)}
          </select></label>
          {plan === 'switch' && <small className="quiet" aria-live="polite">{advisers[adviser]}</small>}
          {!queue.length && <p className="quiet">{suggestion.length ? 'Preview the suggested orders or end the turn to bank energy.' : 'This adviser suggests saving your energy.'}</p>}
          {queue.map((o,i) => <div className="standingRow" key={i}><div>{describe(o)}{o.do === 'speak' && <><q>{o.text}</q>
              {o.terms && <small>Agreement · </small>}
              {o.readings?.map(s => <small key={s}>Reading of {s} · </small>)}
              {o.blueprints?.map(f => <small key={f}>{f} blueprint · </small>)}</>}
            <small className="quiet">{fmt(quotes[i].energy)} E · {fmt(quotes[i].heat)} heat{quotes[i].at && ' at ' + quotes[i].at}{quotes[i].arrives && ' · arrives T' + quotes[i].arrives}</small>
            {o.do === 'launch' && <small className="quiet">{quotes[i].warning} turns of possible launch warning</small>}
            {(quotes[i].arrives ?? 0) > b.turns && <small className="urgent">Arrives after the final turn</small>}</div>
            <button aria-label={'Remove order ' + (i+1)} onClick={() => change(queue.filter((_,n) => n !== i))}>×</button></div>)}
          {problem && <p role="alert" className="problem">{problem}</p>}
          <button className="primary" onClick={() => { onPlay(queue); setQueue([]); report(''); detour(''); launchFrom('') }}>End turn {b.turn}</button>
          <div className="standingRow"><button disabled={!queue.length} className="link" onClick={() => change([])}>Clear orders</button>
            <button disabled={b.turn === 1} className="link" onClick={() => { setQueue([]); report(''); detour(''); launchFrom(''); undo() }}>Undo last turn</button></div>
        </section>
      </div>
    </div>
  </main>
}
