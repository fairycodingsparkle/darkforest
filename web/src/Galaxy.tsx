import type { KeyboardEvent } from 'react'

export interface MapStar {
  id: string; x: number; y: number; size: number
  state: 'held' | 'open' | 'dead'
  /** Held stars show their owner's color. Open stars may carry a glow for how active they look. */
  color?: string; glow?: number; capital?: boolean; note?: string; label: string
  /** The real holder's color, when the civilization whose view this is does not know it. */
  secret?: string
  /** Always show its id, not only when selected. */
  named?: boolean
}
export interface MapLine { key: string; x1: number; y1: number; x2: number; y2: number; at: number; kind: string; color: string; label: string }
export interface MapWedge { x: number; y: number; bearing: number; sd: number }
export interface MapTrack { x: number; y: number; heading: number; label: string }

const WEAPONS = new Set(['weapon'])
const rad = (d: number) => (d * Math.PI) / 180

export function Galaxy({ size, stars, lines = [], wedges = [], tracks = [], rings, selected, onSelect }: {
  size: number; stars: MapStar[]; lines?: MapLine[]; wedges?: MapWedge[]; tracks?: MapTrack[]
  rings?: { x: number; y: number; step: number }; selected?: string | null; onSelect: (id: string) => void
}) {
  const Y = (y: number) => size - y                    // the game's y axis points up
  const pad = 5
  const press = (id: string) => (e: KeyboardEvent) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onSelect(id) } }
  return (
    <svg className="galaxy" viewBox={`${-pad} ${-pad} ${size + pad * 2} ${size + pad * 2}`} role="group" aria-label="Galaxy map">
      <defs><clipPath id="field"><rect x={-pad} y={-pad} width={size + pad * 2} height={size + pad * 2} /></clipPath></defs>
      <g clipPath="url(#field)">
        {rings && [1, 2, 3, 4].map(k => (
          <g key={k} className="ring">
            <circle cx={rings.x} cy={Y(rings.y)} r={k * rings.step} />
            {[-1, 1].map(side => { const ly = Y(rings.y) + side * k * rings.step; return ly > -3 && ly < size + 3 && <text key={side} x={rings.x} y={ly - 0.6}>{k} light-turn{k > 1 && 's'}</text> })}
          </g>
        ))}
        {wedges.map((w, i) => {
          const far = size * 1.6, p = (d: number) => `${w.x + far * Math.cos(rad(d))} ${Y(w.y + far * Math.sin(rad(d)))}`
          return <path key={i} className="wedge" d={`M${w.x} ${Y(w.y)}L${p(w.bearing - 2 * w.sd)}L${p(w.bearing + 2 * w.sd)}Z`} />
        })}
      </g>
      {lines.map(l => {
        const x = l.x1 + (l.x2 - l.x1) * l.at, y = l.y1 + (l.y2 - l.y1) * l.at
        return (
          <g key={l.key} className={`flight ${WEAPONS.has(l.kind) ? 'weapon' : ''}`} style={{ color: l.color }}>
            <title>{l.label}</title>
            <line x1={l.x1} y1={Y(l.y1)} x2={l.x2} y2={Y(l.y2)} />
            {WEAPONS.has(l.kind) ? <path transform={`translate(${x} ${Y(y)}) rotate(${(Math.atan2(l.y1 - l.y2, l.x2 - l.x1) * 180) / Math.PI})`} d="M1.5 0L-.8 .95V-.95Z" /> : <circle cx={x} cy={Y(y)} r={0.7} />}
          </g>
        )
      })}
      {stars.map(s => {
        const r = 0.55 + s.size * 0.17, cy = Y(s.y)
        return (
          <g key={s.id} className={`star ${s.state}${selected === s.id ? ' selected' : ''}`} style={{ color: s.color }} role="button" tabIndex={0} aria-label={s.label} aria-pressed={selected === s.id}
            onClick={() => onSelect(s.id)} onKeyDown={press(s.id)}>
            <title>{s.label}</title>
            <circle className="hit" cx={s.x} cy={cy} r={2.6} />
            {!!s.glow && s.glow > 0 && <circle className="glow" cx={s.x} cy={cy} r={r + Math.sqrt(Math.min(s.glow, 40)) * 0.6} />}
            {s.state === 'dead' ? <path className="cross" d={`M${s.x - 1} ${cy - 1}l2 2m0-2l-2 2`} /> : <circle className="body" cx={s.x} cy={cy} r={r} />}
            {s.secret && <circle className="secret" cx={s.x} cy={cy} r={r + 0.9} style={{ stroke: s.secret }} />}
            {s.capital && <circle className="capital" cx={s.x} cy={cy} r={r + 0.9} />}
            {selected === s.id && <path className="cursor" d={[[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([a, b]) => `M${s.x + a * 3} ${cy + b * 1.8}V${cy + b * 3}H${s.x + a * 1.8}`).join('')} />}
            {(s.named || selected === s.id) && <text x={s.x} y={cy + r + 2.4}>{s.id}{s.note && <tspan className="note"> {s.note}</tspan>}</text>}
          </g>
        )
      })}
      {tracks.map((t, i) => (
        <g key={i} className="track" transform={`translate(${t.x} ${Y(t.y)}) rotate(${-t.heading})`}><title>{t.label}</title><path d="M2.6 0L-1.2 1.3L-.5 0L-1.2 -1.3Z" /></g>
      ))}
    </svg>
  )
}
