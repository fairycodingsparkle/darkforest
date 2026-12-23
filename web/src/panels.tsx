import { useMemo, useState, type CSSProperties, type ReactNode } from 'react'
import type { Replay, TurnRecord, View } from './api'
import { Civ } from './bits'
import { HeatChart } from './charts'
import { Icon, type IconName } from './icons'
import { acts, readings, standing, type Talk } from './logic'
import { Portrait } from './Portrait'
import { planetNames, planetsOf } from './planets'
import { nameOf, sunOf } from './stars'

const SHUT = 'darkforest:shut'
const shut = (): string[] => { try { return JSON.parse(localStorage.getItem(SHUT) ?? '[]') } catch { return [] } }

/** A panel that folds down to its heading, and stays as it was left. */
export function Module({ id, title, aside, children, className = '' }: { id: string; title: ReactNode; aside?: ReactNode; children: ReactNode; className?: string }) {
  const [open, set] = useState(() => !shut().includes(id))
  const flip = () => { set(!open); try { localStorage.setItem(SHUT, JSON.stringify(open ? [...shut(), id] : shut().filter(x => x !== id))) } catch { /* private windows forget */ } }
  return <section className={`module ${className}`}><header><h2><button aria-expanded={open} onClick={flip}><Icon name="chevron" />{title}</button></h2>{aside}</header>{open && <div className="inside">{children}</div>}</section>
}

/** One number with its name, and how it moved since the last turn. */
export function Tile({ icon, label, value, was, of, level }: { icon?: IconName; label: string; value: number; was?: number; of?: number; level?: boolean }) {
  const show = (v: number) => Math.round(v * 10) / 10 === Math.round(v) || Math.abs(v) >= 100 ? Math.round(v).toLocaleString() : v.toFixed(1), moved = was == null ? 0 : Math.round((value - was) * 10) / 10
  return <div className="tile"><dt>{icon && <Icon name={icon} />}{label}</dt><dd>{show(value)}{moved !== 0 && <small>{moved > 0 ? '+' : '−'}{show(Math.abs(moved))}</small>}</dd>
    {of != null && <span className={`gauge${level ? ' steps' : ''}`} style={{ '--share': Math.min(1, value / of), '--of': of } as CSSProperties} aria-hidden="true" />}</div>
}

const FIELDS: IconName[] = ['industry', 'sensing', 'propulsion', 'weapons', 'shielding', 'efficiency']

export function AgentModule({ n, data, turn, color, state, onStar }: { n: number; data: Replay; turn: number; color: string; state?: string; onStar: (id: string) => void }) {
  const h = data.turns[turn], c = h.civs[n], before = data.turns[turn - 1]?.civs[n], name = data.civilizations[n].name, place = standing(h.civs, n)
  const [whole, setWhole] = useState(false)
  // Agents need not explain every turn, so show the latest plan and when it was written.
  const plan = useMemo(() => { for (let t = turn; t > 0; t--) { const text = data.turns[t].civs[n].intent; if (text) return { turn: t, text } } }, [data.turns, turn, n])
  return (
    <Module id={`agent-${name}`} className={c.alive ? 'agent' : 'agent gone'} title={<Civ name={name} color={color} />}
      aside={<>{state && <span className={`state ${state.split(' ')[0].toLowerCase()}`}>{state}</span>}<span className="place" title={`Number ${place} of ${h.civs.length} by legacy`}>#{place}</span><b className="score" title="Legacy">{c.alive ? Math.round(c.legacy) : 'extinct'}</b></>}>
      {turn > 0 && plan && <button className="plan" aria-expanded={whole} title={whole ? 'Show less' : 'Show all of it'} onClick={() => setWhole(!whole)}>{plan.turn < turn && <span className="quiet">T{plan.turn} </span>}{plan.text}</button>}
      {c.alive && <>
        <dl className="tiles"><Tile icon="worlds" label="Worlds" value={c.worlds} was={before?.worlds} /><Tile icon="development" label="Active dev" value={c.development} was={before?.development} /><Tile icon="energy" label="Energy" value={c.energy} was={before?.energy} /></dl>
        {FIELDS.some(f => c.tech[f]) && <ul className="tech" aria-label="Research">{FIELDS.filter(f => c.tech[f]).map(f => <li key={f} title={`${f.replace(/^./, x => x.toUpperCase())} ${c.tech[f] ?? 0}`}><Icon name={f} label={f} />{c.tech[f] ?? 0}</li>)}</ul>}
      </>}
      {turn > 0 && c.orders.length > 0 && <dl className="orders" aria-label={`Orders on turn ${turn}`}>{acts(c.orders).map(([verb, all]) => <div key={verb}><dt>{verb}</dt><dd>{all.map((a, i) => a.star
        ? <button key={i} className={a.hostile ? 'star-id hostile' : 'star-id'} title={a.full} onClick={() => onStar(a.star!)}>{a.text}</button> : <span key={i} title={a.full}>{a.text}</span>)}</dd></div>)}</dl>}
    </Module>)
}

/** Every scripted civilization as a square, hollow once it is gone. */
export function ScriptedModule({ data, turn }: { data: Replay; turn: number }) {
  const all = data.turns[turn].civs.flatMap((c, i) => (data.civilizations[i].scripted ? [{ name: data.civilizations[i].name, ...c }] : [])), alive = all.filter(c => c.alive).length
  if (!all.length) return null
  return <Module id="scripted" title="Scripted" aside={<b className="score">{alive}<small>/{all.length}</small></b>}><ul className="squares" aria-label={`${alive} of ${all.length} alive`}>{all.map(c => <li key={c.name} className={c.alive ? '' : 'none'} title={c.alive ? `${c.name}: ${c.worlds} worlds, legacy ${Math.round(c.legacy)}` : `${c.name}: extinct`} />)}</ul></Module>
}

const PLANETS = ['#8d857c', '#d5532a', '#4f93c9', '#dfeaf2', '#8fc0c4', '#d3a271', '#4f7fd6', '#c97f4d']
export function StarModule({ id, data, turn, matter, color, view, seen, close }: { id: string; data: Replay; turn: number; matter: number; color: (c: number) => string; view?: View; seen: View[]; close: () => void }) {
  const h = data.turns[turn], w = h.worlds[id], rs = readings(seen, id), fact = view?.survey.find(s => s.star === id)?.fact, sun = sunOf(id), planets = planetsOf(sun), left = h.matter[id] ?? matter
  const past = data.turns.slice(0, turn + 1).flatMap(t => t.log.filter(l => l.star === id).map(l => ({ turn: t.turn, l }))).reverse()
  return (
    <section className="module starcard"><header><h2>{id}{w?.capital && <span className="capital-mark" title="Capital">◆</span>}</h2>{w ? <Civ name={data.civilizations[w.owner].name} color={color(w.owner)} /> : <span className="quiet">Uninhabited</span>}<button className="plain" aria-label="Close star details" onClick={close}><Icon name="close" /></button></header>
      <div className="inside">
        <Portrait star={id} matter={Math.min(1, left / matter)} />
        <p className="sort" title="Scenery: the rules treat every star alike"><span className="quiet">{nameOf(sun)}</span>{planets.length > 0 && <span className="planets" role="img" aria-label={planetNames(planets)} title={planetNames(planets)}>{planets.map((p, i) => <i key={i} style={{ background: PLANETS[p.kind], '--w': `${Math.round(4 + 2.6 * Math.sqrt(p.earths))}px` } as CSSProperties} />)}</span>}</p>
        <dl className="tiles">{w && <Tile label="Development" value={w.development} of={8} level />}{w && w.active !== w.development && <Tile label="Active" value={w.active} of={8} level />}<Tile label="Matter" value={left} of={matter} /><Tile label="Heat" value={h.heat[id] ?? 0} of={40} />{!!w?.forts && <Tile label="Forts" value={w.forts} />}</dl>
        {view && fact && <p className="quiet">Confirmed on turn {fact.turn}: {fact.inhabited ? `inhabited, development ${fact.development}` : 'empty'}</p>}
        {rs.length > 0 && <HeatChart data={rs} />}
        {past.length > 0 && <details><summary>History <span className="num">{past.length}</span></summary><ul className="log">{past.slice(0, 100).map(({ turn: t, l }, i) => <li key={i}><span className="when">T{t}</span><span>{l.civ != null && data.civilizations[l.civ].name} {l.text}</span></li>)}</ul></details>}
      </div>
    </section>)
}

const KIND: Record<string, IconName> = { strike: 'strike', destroyed: 'strike', contact: 'dot', extinct: 'extinct', homeless: 'extinct', capital: 'crown', end: 'crown', settle: 'settle', launch: 'launch', grow: 'development', research: 'sensing', speak: 'speak', starved: 'extinct' }
const BAD = new Set(['strike', 'destroyed', 'extinct', 'homeless'])
export const alarming = (kind: string) => BAD.has(kind)
type Line = { turn: number; l: TurnRecord['log'][number] }
type Tab = 'moments' | 'messages' | 'turn'

/** What happened, in three lists that share one filter. */
export function FeedModule({ data, talk, moments, now, color, all, setAll, onTurn }: { data: Replay; talk: Talk[]; moments: Line[]; now: Line[]; color: (c: number) => string; all: boolean; setAll: (v: boolean) => void; onTurn: (t: number) => void }) {
  const [tab, setTab] = useState<Tab>('moments'), civ = (n: number) => <Civ name={data.civilizations[n].name} color={color(n)} />
  const tabs: [Tab, string, number][] = [['moments', 'Events', moments.length], ['messages', 'Messages', talk.length], ['turn', 'This turn', now.length]]
  const lines = (list: Line[], none: string) => (list.length ? <ul className="log">{list.slice(0, 200).map(({ turn, l }, i) => <li key={i} className={BAD.has(l.kind) ? 'alarm' : ''}>{tab !== 'turn' && <button className="when" onClick={() => onTurn(turn)} aria-label={`Go to turn ${turn}`}>T{turn}</button>}<Icon name={KIND[l.kind] ?? 'dot'} /><span>{l.civ != null && civ(l.civ)} {l.text}{l.target != null && <span className="target">{civ(l.target)}</span>}</span></li>)}</ul> : <p className="quiet">{none}</p>)
  return (
    <Module id="feed" className="feed" title="Log" aside={<button className="filter" aria-pressed={all} title="Include what scripted civilizations do" onClick={() => setAll(!all)}>Scripted</button>}>
      <div className="tabs" role="tablist" onKeyDown={e => { const d = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? 2 : 0; if (d) { const next = tabs[(tabs.findIndex(([k]) => k === tab) + d) % 3][0]; setTab(next); document.getElementById(`tab-${next}`)?.focus() } }}>
        {tabs.map(([k, label, n]) => <button key={k} id={`tab-${k}`} role="tab" aria-selected={tab === k} aria-controls="feed" tabIndex={tab === k ? 0 : -1} onClick={() => setTab(k)}>{label}<span className="num">{n}</span></button>)}
      </div>
      <div id="feed" role="tabpanel" aria-labelledby={`tab-${tab}`}>
        {tab === 'moments' ? lines(moments, 'No contact or weapons yet') : tab === 'turn' ? lines(now, 'A quiet turn') : talk.length ? <ul className="talk">{talk.slice(0, 200).map((m, i) => <li key={i}><header>{civ(m.from)}<Icon name="launch" label="to" />{m.toCiv != null ? civ(m.toCiv) : <span className="quiet">{m.to}</span>}<button className="when" onClick={() => onTurn(m.turn)} aria-label={`Go to turn ${m.turn}`}>T{m.turn}</button></header>
          <blockquote>{m.text}</blockquote><p className="quiet">as {m.name}{m.terms && ' · terms on record'}{m.extras.map(x => ` · ${x}`)}</p></li>)}</ul> : <p className="quiet">Nobody has spoken yet</p>}
      </div>
    </Module>)
}

/** Play, step and scrub, with a mark on every turn when something big happened. */
export function Timeline({ speed, onSpeed, turn, last, playing, live, following, marks, onPlay, onTurn, onLive }: { speed: number; onSpeed: (rate: number) => void; turn: number; last: number; playing: boolean; live: boolean; following: boolean; marks: Map<number, boolean>; onPlay: () => void; onTurn: (t: number) => void; onLive: () => void }) {
  return (
    <div className="timeline">
      <button className="go" aria-label={playing ? 'Pause' : 'Play'} onClick={onPlay}><Icon name={playing ? 'pause' : 'play'} /></button>
      <button className="plain" aria-label="Turn back" disabled={turn === 0} onClick={() => onTurn(turn - 1)}><Icon name="back" /></button><button className="plain" aria-label="Turn on" disabled={turn >= last} onClick={() => onTurn(turn + 1)}><Icon name="on" /></button>
      <div className="track"><div className="marks" aria-hidden="true">{[...marks].map(([t, bad]) => <i key={t} className={bad ? 'alarm' : ''} style={{ left: `${(t / Math.max(1, last)) * 100}%` }} />)}</div>
        <input type="range" min={0} max={last} value={turn} aria-label="Turn" aria-valuetext={turn ? `Turn ${turn}` : 'Setup'} style={{ '--at': `${(turn / Math.max(1, last)) * 100}%` } as CSSProperties} onChange={e => onTurn(Number(e.target.value))} /></div>
      <select aria-label="Playback speed" className="rate" title="Playback speed" value={speed} onChange={e => onSpeed(Number(e.target.value))}>
        {[.5, 1, 1.5, 2, 4].map(r => <option key={r} value={r}>{r}×</option>)}
      </select>
      <span className="now"><b>{turn}</b>/{last}</span>{live && (following ? <span className="live">Live</span> : <button onClick={onLive}>Go live</button>)}
    </div>)
}

/** What the marks on the map mean, shown and not explained. */
export function Key({ lit, view, colors }: { lit: boolean; view: boolean; colors: string[] }) {
  const items: [string, string][] = !lit ? [['dot agent', 'Agent'], ['dot', 'Scripted'], ['ring', 'Capital']]
    : view ? [['glow read', 'Heat it reads'], ['glow likely', 'Suspected life'], ['ages', 'Older news'], ['dot missed', 'Missed rival']] : [['glow', 'Heat'], ['land', 'Territory'], ['mark', 'Capital'], ['shell', 'News, at light speed']]
  return <ul className="legend" style={{ '--one': colors[0], '--two': colors[1] ?? colors[0], '--three': colors[2] ?? colors[0] } as CSSProperties}>{items.map(([k, label]) => <li key={k}><i className={k} aria-hidden="true" />{label}</li>)}</ul>
}
