import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { api, type PublicGame, type Replay } from './api'
import { Civ } from './bits'
import { ScoreChart } from './charts'
import { Galaxy, keep, MAX_ZOOM, type MapStar } from './Galaxy'
import { Light, STEP, type Camera } from './Light'
import { useViews } from './hooks'
import { Insights } from './Insights'
import { bookmark, cameraTarget, highlights, type Highlight } from './spectator'
import { Icon } from './icons'
import { conversation, isKey, lightOf, palette, voiceAt, wedges } from './logic'
import { effects, flights } from './motion'
import { AgentModule, alarming, FeedModule, Key, Module, ScriptedModule, StarModule, Timeline } from './panels'

const K = 6                                                     // map units per light-turn

/** The match as an observer sees it: live with the spectator token, or as a replay once it is over. */
interface WatchProps { game: PublicGame; token?: string; host?: string; title: ReactNode; tools?: ReactNode }

export function Watch(props: WatchProps) {
  const { data, failed } = useReplay(props.game, props.token)
  if (!data) return <main className="page"><p className="quiet">{failed ?? 'Loading the match…'}</p></main>
  return <Deck {...props} data={data} />
}

export function Deck({ game, token, host, title, tools, data, initialScene }: WatchProps & { data: Replay; initialScene?: Pick<Highlight, 'turn' | 'star'> }) {
  const [start] = useState(() => initialScene ? { turn: initialScene.turn, star: initialScene.star ?? null, eyes: null } : bookmark(location.hash, data))
  const [at, setAt] = useState(start.turn)                      // null follows the latest turn
  const reel = useMemo(() => highlights(data), [data])
  const [tour, setTour] = useState<Highlight[]>([])
  const scene = tour[0]
  const [playing, setPlaying] = useState(false)
  const [speed, setSpeed] = useState(1)
  const [spoilers, reveal] = useState(false)
  const [selected, select] = useState(start.star)
  const [eyes, setEyes] = useState(start.eyes)         // whose knowledge the map shows
  const [bare, setBare] = useState(false)                       // only the map
  const [help, setHelp] = useState(false)
  const [all, setAll] = useState(false)
  const [lit, setLit] = useState(false)                         // whether this browser can draw the sky
  const [moved, setCamera] = useState<Camera | null>(null)      // null shows the whole galaxy
  const [auto, setAuto] = useState(false)
  const manual = (camera: Camera | null) => { setAuto(false); setCamera(camera) }
  const waiting = useWaiting(game, host)
  const live = game.status === 'active'
  const views = useViews(game, eyes, token)
  const last = data.turns.length - 1, turn = Math.min(at ?? last, last)
  const beforeEnd = !!game.outcome && turn < last
  const hidden = beforeEnd && !spoilers
  const visible = hidden ? data.turns.slice(0, turn + 1) : data.turns
  useEffect(() => {
    if (!auto || scene) return
    const star = cameraTarget(data, turn, eyes)
    if (star) setCamera(focus(data, star))
  }, [auto, scene, data, turn, eyes])
  useEffect(() => {
    if (!playing) return
    if (scene) {
      const t = setTimeout(() => {
        if (!tour[1]) { setPlaying(false); if (!live) setAt(null) }
        else { setAt(tour[1].turn); setCamera(focus(data, tour[1].star)) }
        setTour(tour.slice(1))
      }, 3600 / speed)
      return () => clearTimeout(t)
    }
    if (turn >= last) { setPlaying(false); setAt(null); return }
    const line = voiceAt(data.turns, data.civilizations, turn, eyes)
    const t = setTimeout(() => setAt(turn + 1), (STEP + (line?.turn === turn ? Math.min(3600, 700 + 26 * line.text.length) : 0)) / speed)       // time to read a new line
    return () => clearTimeout(t)
  }, [playing, turn, last, data, eyes, scene, tour, speed, live])
  const color = useMemo(() => palette(data.civilizations), [data.civilizations])
  const stop = () => { setPlaying(false); setTour([]) }
  const h = data.turns[turn], civs = data.civilizations, show = (t: number) => { stop(); setAt(t >= last ? null : t) }
  const toggle = () => {
    if (playing) stop()
    else { if (turn >= last) setAt(0); setPlaying(true) }
  }
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      // Leave keyboard controls, including the chart and timeline, to their local handlers.
      if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || e.target !== document.body) return
      if (e.code === 'Space') { if (!e.repeat) toggle() }
      else if (e.key === 'ArrowLeft') show(Math.max(0, turn - 1))
      else if (e.key === 'ArrowRight') show(Math.min(last, turn + 1))
      else if (e.key === 'Home') show(0)
      else if (e.key === 'End') show(last)
      else return
      e.preventDefault()
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  })
  const jump = (h: Highlight) => { stop(); setAt(h.turn); select(null); manual(focus(data, h.star)) }
  const onTour = () => {
    if (scene) { stop(); return }
    jump(reel[0]); setEyes(null); setTour(reel); setPlaying(true)
  }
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
  // In a crowded galaxy the scripted civilizations' losses fade back, so that the agents' stay clear.
  const known = lightOf(data.turns, turn).filter(e => (eyes == null ? !e.call || agents.includes(e.civ!) : e.call && e.civ === eyes)), ours = (c?: number) => c != null && agents.includes(c), crowd = Math.max(1, known.filter(e => !ours(e.civ)).length / 14)
  const echoes = known.map(e => ({ ...e, ...at2(e.star), power: e.power * (ours(e.civ) ? 1.5 : 0.32 / crowd) }))
  const voice = turn ? voiceAt(data.turns, civs, turn, eyes) : undefined
  const messages = conversation(data.turns, turn)
  const talk = messages.filter(m => all || agents.includes(m.from) || (m.toCiv != null && agents.includes(m.toCiv)))
  const moments = data.turns.slice(0, turn + 1).flatMap(t => t.log.filter(l => isKey(l.kind) && (all || [l.civ, l.target].some(c => c != null && agents.includes(c)) || l.kind === 'end')).map(l => ({ turn: t.turn, l }))).reverse()
  const now = h.log.filter(l => all || [l.civ, l.target].some(c => c != null && agents.includes(c))).map(l => ({ turn, l }))
  const marks = new Map<number, boolean>()
  for (const t of visible) for (const l of t.log) if (isKey(l.kind) && l.kind !== 'end' && (all || [l.civ, l.target].some(c => c != null && agents.includes(c)))) marks.set(t.turn, marks.get(t.turn) || alarming(l.kind))
  const sel = selected ? at2(selected) : undefined, size = data.size * K, camera = moved ?? { x: size / 2, y: size / 2, zoom: 1 }
  const pick = (id: string) => select(selected === id ? null : id)
  /** Show a star named in a panel, moving the map to it when zoomed in. */
  const open = (id: string) => { select(id); if (moved) manual(keep({ ...at2(id), zoom: moved.zoom }, size)) }
  const zoom = (by: number) => { const to = Math.max(1, Math.min(MAX_ZOOM, camera.zoom * by)); manual(to === 1 ? null : keep({ ...(by > 1 && sel ? sel : camera), zoom: to }, size)) }

  const state = (n: number) => (!live || at !== null || !h.civs[n].alive ? undefined : h.civs[n].asleep ? 'Asleep' : !waiting ? undefined : waiting.includes(name(n)) ? 'Thinking' : 'Sealed')

  return (
    <main className={`deck${bare ? ' bare' : ''}`}>
      <header className="bar">{hidden ? <div className="title"><h1>{game.name}</h1><p>Replay · {game.stars} stars</p></div> : title}
        <div className="eyes" role="group" aria-label="Whose view the map shows"><Icon name="eye" />
          <button aria-pressed={eyes == null} onClick={() => setEyes(null)}>Truth</button>
          {agents.map(n => <button key={n} aria-pressed={eyes === n} title={`What ${name(n)} knew when it gave its orders`} onClick={() => setEyes(n)}><Civ name={name(n)} color={color(n)} /></button>)}
        </div>{tools}
      </header>

      <section className={`map${lit ? ' lit' : ''}`} aria-label="Galaxy"><Light view={view} record={h} places={data.stars} camera={camera} size={size} unit={K} eyes={eyes} color={color} match={game.id} matter={game.rules.matter ?? 300} echoes={echoes} onReady={setLit} />
        <Galaxy size={size} camera={camera} onCamera={manual} stars={stars} lit={lit} flights={moving} effects={news} selected={selected} onSelect={pick} rings={sel && { ...sel, step: K }}
          wedges={view ? wedges(view.briefing.events).map(w => ({ ...at2(w.star), bearing: w.bearing, sd: w.sd })) : []}
          tracks={view?.briefing.events.flatMap(e => e.kind === 'craft_spotted' && e.x != null && e.y != null ? [{ x: e.x * K, y: e.y * K, heading: e.heading ?? 0, label: e.text }] : [])} />
        {scene ? <p key={scene.turn} className="voice"><q>{scene.text}</q></p> : voice && <p key={`${voice.turn}:${voice.civ}`} className={`voice ${voice.kind}`} aria-hidden="true"><Civ name={name(voice.civ)} color={color(voice.civ)} /><q>{voice.text.length > 240 ? `${voice.text.slice(0, voice.text.lastIndexOf(' ', 235))}…` : voice.text}</q></p>}
        {help && <Key lit={lit} view={!!view} colors={agents.slice(0, 3).map(color)} />}
        <div className="zoom" role="group" aria-label="Map"><button aria-label="Zoom in" disabled={camera.zoom >= MAX_ZOOM} onClick={() => zoom(1.8)}><Icon name="plus" /></button><button aria-label="Zoom out" disabled={!moved} onClick={() => zoom(1 / 1.8)}><Icon name="minus" /></button>
          <button aria-label="Whole map" title="Whole map" disabled={!moved} onClick={() => manual(null)}><Icon name="whole" /></button><button aria-label="What the marks mean" title="What the marks mean" aria-pressed={help} onClick={() => setHelp(!help)}><Icon name="help" /></button><button className="hide" aria-label="Hide panels" title="Hide panels" aria-pressed={bare} onClick={() => setBare(!bare)}><Icon name="panels" /></button></div>
      </section>

      <Timeline turn={turn} last={last} playing={playing} live={live} following={at === null} marks={marks} onTurn={show} onLive={() => { stop(); setAt(null) }} onPlay={toggle} speed={speed} onSpeed={setSpeed} />

      <div className="rail" role="region" aria-label="Agents">
        {agents.map(n => <AgentModule key={n} n={n} data={data} turn={turn} color={color(n)} state={state(n)} onStar={open} />)}
        <ScriptedModule data={data} turn={turn} />
      </div>
      <div className="rail right" role="region" aria-label="Details">
        {selected && <StarModule key={selected} id={selected} data={data} turn={turn} matter={game.rules.matter ?? 300} color={color} view={view} seen={seen} close={() => select(null)} />}
        <Module id="legacy" title="Legacy"><ScoreChart turn={turn} onTurn={show} series={agents.slice(0, 6).map(n => ({ name: name(n), color: color(n), values: visible.map(x => x.civs[n].legacy) }))} /></Module>
        <Insights data={data} game={game} token={token} turn={turn} eyes={eyes} selected={selected} agents={agents} color={color} talk={messages}
          hidden={hidden} reveal={beforeEnd ? reveal : undefined} auto={auto} setAuto={setAuto} onStar={open} highlights={reel} touring={!!scene} onTour={onTour} onJump={jump} />
        <FeedModule data={data} talk={talk} moments={moments} now={now} color={color} all={all} setAll={setAll} onTurn={show} />
      </div>
    </main>
  )
}

function focus(data: Replay, star?: string) {
  if (!star) return null
  const [x, y] = data.stars[star]
  return keep({ x: x * K, y: y * K, zoom: 3 }, data.size * K)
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
