import { useMemo, useState } from 'react'
import type { PublicGame, Replay } from './api'
import { Civ, Copy } from './bits'
import { useViews } from './hooks'
import type { Talk } from './logic'
import { Module } from './panels'
import { diplomacy, observations, recap, turnLink, type Highlight } from './spectator'
import './insights.css'

interface Props {
  data: Replay; game: PublicGame; token?: string; turn: number; eyes: number | null; selected: string | null
  agents: number[]; color: (n: number) => string; talk: Talk[]; onStar: (id: string) => void
  hidden: boolean; reveal?: (show: boolean) => void
  auto: boolean; setAuto: (on: boolean) => void
  highlights: Highlight[]; touring: boolean; onTour: () => void; onJump: (h: Highlight) => void
}

export function Insights(props: Props) {
  const { data, turn, eyes, selected, agents, highlights, touring, onTour, onJump } = props
  const [tab, setTab] = useState('Highlights')
  const link = turnLink(new URL(location.href), props.game.id, turn, selected, eyes)
  const story = useMemo(() => recap(data), [data])
  return <Module id="insights" title="Match report" className="insights"
    aside={props.game.id !== 'practice' && <Copy label="Copy turn link" text={link} hidden manualFallback />}>
    <div className="tabs" role="group" aria-label="Match report">
      {['Highlights', 'Diplomacy', ...(agents.length > 1 ? ['Compare'] : [])].map(label =>
        <button key={label} aria-pressed={label === tab} onClick={() => setTab(label)}>{label}</button>)}
    </div>
    {tab === 'Highlights' && <>
      {props.reveal && <label className="check"><input type="checkbox" checked={!props.hidden} onChange={e => props.reveal?.(e.target.checked)} />Show final result and future events</label>}
      {!props.hidden && story && <p className="story">{story}</p>}
      <div className="transport">
        <button className="tour" aria-pressed={touring} disabled={!highlights.length} onClick={onTour}>{touring ? 'Stop highlights' : 'Play highlights'}</button>
        <label className="check" title="Follow events in regular playback and live matches">
          <input type="checkbox" disabled={touring} checked={touring || props.auto} onChange={e => props.setAuto(e.target.checked)} />Auto camera
        </label>
      </div>
      {highlights.length ? <>
        <small className="quiet">Space to play or pause · Arrow keys to step</small>
        <div className="scroll">{highlights.map(h => <button key={h.turn} className="moment" aria-current={h.turn === turn} onClick={() => onJump(h)}>
          <span className="num">T{h.turn}</span><span>{props.hidden && h.turn > turn ? 'Jump to highlight' : h.text}</span>
        </button>)}</div>
      </> : <p className="quiet">No highlights yet.</p>}
    </>}
    {tab === 'Diplomacy' && <Diplomacy {...props} />}
    {tab === 'Compare' && <Compare {...props} />}
    {props.token && <small className="quiet">Turn links require separate watch access until the match ends.</small>}
  </Module>
}

function Diplomacy({ data, turn, talk, color }: Props) {
  const edges = diplomacy(data.turns, turn, talk)
  if (!edges.length) return <p className="quiet">No direct messages received or strikes recorded through turn {turn}.</p>
  const name = (n: number) => data.civilizations[n].name
  // Fit the busiest pairs in the diagram. The list below retains every direction and count.
  const nodes = [...new Set(edges.flatMap(e => [e.from, e.to]))].slice(0, 6)
  const point = (n: number) => {
    const a = 2 * Math.PI * nodes.indexOf(n) / nodes.length
    return { x: 72 - 57 * Math.cos(a), y: 72 + 57 * Math.sin(a) }
  }
  return <>
    <div className="network">
      <svg viewBox="0 0 144 144" aria-hidden="true">
        {edges.filter(e => nodes.includes(e.from) && nodes.includes(e.to)).map(e => {
          const a = point(e.from), b = point(e.to)
          const x = (a.x + b.x) / 2 + (a.y - b.y) * .18, y = (a.y + b.y) / 2 + (b.x - a.x) * .18
          return <path key={e.from + '-' + e.to} d={`M${a.x},${a.y} Q${x},${y} ${b.x},${b.y}`}
            fill="none" stroke={e.strikes ? 'var(--alarm)' : 'var(--accent)'} strokeWidth={Math.min(5, 1 + Math.log2(e.messages + e.strikes))}>
            <title>{name(e.from)} → {name(e.to)}</title></path>
        })}
        {nodes.map((n, i) => <g key={n} transform={`translate(${point(n).x} ${point(n).y})`}>
          <circle r="10" stroke={color(n)} strokeWidth="2" fill="var(--panel)" />
          <text y="4" textAnchor="middle" fill="var(--ink)" fontSize="11">{i + 1}</text>
        </g>)}
      </svg>
      <ol>{nodes.map((n, i) => <li key={n}>{i + 1}. <Civ name={name(n)} color={color(n)} /></li>)}</ol>
    </div>
    <small className="quiet">Through T{turn} · Busiest pairs · <span className="peace">Messages</span> / <span className="urgent">Strikes</span>. Thicker lines mean more activity.</small>
    <ul className="scroll">{edges.map(e => <li key={e.from + '-' + e.to}>
      <Civ name={name(e.from)} color={color(e.from)} /> → <Civ name={name(e.to)} color={color(e.to)} />
      <small>{e.messages} messages · {e.terms} with terms · {e.strikes} strikes · {e.losses} worlds lost</small>
    </li>)}</ul>
  </>
}

function Compare({ data, game, token, agents, eyes, turn, selected, onStar }: Props) {
  const [a, setA] = useState(eyes ?? agents[0])
  const [b, setB] = useState(agents.find(n => n !== a)!)
  const [differences, setDifferences] = useState(true)
  const left = useViews(game, a, token), right = useViews(game, b, token)
  const t = Math.max(1, turn)
  const l = left.find(v => v.briefing.turn === t), r = right.find(v => v.briefing.turn === t)
  const one = l && observations(l), two = r && observations(r)
  const picker = (label: string, value: number, other: number, change: (n: number) => void) =>
    <select aria-label={label} value={value} onChange={e => change(Number(e.target.value))}>
      {agents.map(n => <option key={n} value={n} disabled={n === other}>{data.civilizations[n].name}</option>)}
    </select>
  const stars = Object.keys(data.stars).filter(s => !differences || selected === s || one?.get(s) !== two?.get(s))
  if (selected) stars.sort((x, y) => Number(y === selected) - Number(x === selected))
  return <>
    <div className="pair">{picker('Left agent', a, b, setA)}{picker('Right agent', b, a, setB)}</div>
    <small className="quiet">Before turn {t} · Belief and heat ± error. Confirmed observations show their original turn.</small>
    {one && two ? <>
      <label className="check"><input type="checkbox" checked={differences} onChange={e => setDifferences(e.target.checked)} />Only differences and selected star</label>
      <div className="scroll"><table>
        <thead><tr><th>Star</th><th>{data.civilizations[a].name}</th><th>{data.civilizations[b].name}</th></tr></thead>
        <tbody>{stars.map(s => <tr key={s} aria-current={s === selected}>
          <td><button className="star-id" onClick={() => onStar(s)}>{s}</button></td>
          <td>{one.get(s) ?? 'Unknown'}</td><td>{two.get(s) ?? 'Unknown'}</td>
        </tr>)}</tbody>
      </table>{!stars.length && <p className="quiet">Identical readings.</p>}</div>
    </> : <p className="quiet" role="status">Waiting for both briefings. An eliminated agent may have no briefing for this turn.</p>}
  </>
}
