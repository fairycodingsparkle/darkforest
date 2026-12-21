import { useState, type KeyboardEvent, type PointerEvent } from 'react'
import type { Reading } from './logic'

const W = 320, L = 28, T = 10, B = 22

function ticks(lo: number, hi: number, n = 4) {
  const raw = (hi - lo) / n, mag = 10 ** Math.floor(Math.log10(raw)), step = [1, 2, 2.5, 5, 10].map(k => k * mag).find(s => s >= raw)!
  const out = []; for (let v = Math.ceil(lo / step) * step; v <= hi + 1e-9; v += step) out.push(Math.round(v * 100) / 100)
  return out
}

/** Pointer and arrow-key selection of the nearest x position. */
function useNearest(xs: number[], px: (x: number) => number) {
  const [i, set] = useState<number | null>(null)
  return {
    i: i != null && i < xs.length ? i : null,
    on: {
      tabIndex: 0,
      onPointerMove: (e: PointerEvent<SVGSVGElement>) => {
        const box = e.currentTarget.getBoundingClientRect(), x = ((e.clientX - box.left) / box.width) * W
        set(xs.reduce((best, v, k) => (Math.abs(px(v) - x) < Math.abs(px(xs[best]) - x) ? k : best), 0))
      },
      onPointerLeave: () => set(null), onBlur: () => set(null), onFocus: () => set(xs.length - 1),
      onKeyDown: (e: KeyboardEvent) => {
        const d = e.key === 'ArrowLeft' ? -1 : e.key === 'ArrowRight' ? 1 : 0
        if (d) { e.preventDefault(); set(k => Math.max(0, Math.min(xs.length - 1, (k ?? xs.length - 1) + d))) }
      },
    },
  }
}

/** What one agent's telescopes made of a star, turn by turn: average heat with its error. */
export function HeatChart({ data }: { data: Reading[] }) {
  const H = 150, xs = data.map(d => d.turn), x0 = xs[0], x1 = Math.max(xs.at(-1)!, x0 + 4)
  const lo = Math.max(-10, Math.min(0, ...data.map(d => d.heat - d.error))), hi = Math.min(60, Math.max(8, ...data.map(d => d.heat + d.error)))
  const px = (x: number) => L + ((x - x0) / (x1 - x0)) * (W - L - 12), py = (y: number) => T + ((hi - Math.max(lo, Math.min(hi, y))) / (hi - lo)) * (H - T - B)
  const { i, on } = useNearest(xs, px)
  const d = data[i ?? data.length - 1]
  return (
    <figure className="chart">
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`Average heat by turn. Latest ${d.heat}, error ${d.error}.`} {...on}>
        {ticks(lo, hi).map(v => <g key={v} className="grid"><line x1={L} x2={W - 12} y1={py(v)} y2={py(v)} /><text x={L - 5} y={py(v) + 3} textAnchor="end">{v}</text></g>)}
        <text className="axis" x={L} y={H - 5}>turn {x0}</text><text className="axis" x={W - 12} y={H - 5} textAnchor="end">turn {x1}</text>
        <polygon className="band" points={[...data.map(r => `${px(r.turn)},${py(r.heat + r.error)}`), ...[...data].reverse().map(r => `${px(r.turn)},${py(r.heat - r.error)}`)].join(' ')} />
        <polyline className="line mean" points={data.map(r => `${px(r.turn)},${py(r.heat)}`).join(' ')} />
        <line className="cross" x1={px(d.turn)} x2={px(d.turn)} y1={T} y2={H - B} />
      </svg>
      <figcaption aria-live="polite"><b>{d.heat.toFixed(1)}</b> ± {d.error.toFixed(1)} heat on turn {d.turn}. A small world gives off about 3, a large one 17.</figcaption>
      <details><summary>As a table</summary><table><thead><tr><th>Turn</th><th>Heat</th><th>Error</th></tr></thead><tbody>{data.map(r => <tr key={r.turn}><td>{r.turn}</td><td>{r.heat.toFixed(1)}</td><td>± {r.error.toFixed(1)}</td></tr>)}</tbody></table></details>
    </figure>
  )
}

export interface Series { name: string; color: string; values: number[] }
/** Legacy by turn. Colors match the agent cards beside it, which act as the legend. */
export function ScoreChart({ series, turn, onTurn }: { series: Series[]; turn: number; onTurn: (t: number) => void }) {
  const H = 170, n = series[0].values.length, xs = [...Array(n).keys()], hi = Math.max(10, ...series.flatMap(s => s.values))
  const px = (x: number) => L + (x / Math.max(1, n - 1)) * (W - L - 12), py = (y: number) => T + ((hi - y) / hi) * (H - T - B)
  const { i, on } = useNearest(xs, px)
  const at = i ?? turn
  return (
    <figure className="chart">
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Legacy by turn for each agent" {...on} onClick={() => i != null && onTurn(i)}>
        {ticks(0, hi).map(v => <g key={v} className="grid"><line x1={L} x2={W - 12} y1={py(v)} y2={py(v)} /><text x={L - 5} y={py(v) + 3} textAnchor="end">{v}</text></g>)}
        <text className="axis" x={L} y={H - 5}>setup</text><text className="axis" x={W - 12} y={H - 5} textAnchor="end">turn {n - 1}</text>
        <line className="cross" x1={px(at)} x2={px(at)} y1={T} y2={H - B} />
        {series.map(s => <polyline key={s.name} className="line" stroke={s.color} points={s.values.map((v, k) => `${px(k)},${py(v)}`).join(' ')} />)}
        {series.map(s => <circle key={s.name} className="dot" cx={px(at)} cy={py(s.values[at])} r={4} fill={s.color} />)}
      </svg>
      <figcaption aria-live="polite" className="readout"><span>Turn {at}</span>{[...series].sort((a, b) => b.values[at] - a.values[at]).map(s => <span key={s.name}><i className="key" style={{ background: s.color }} /><b>{Math.round(s.values[at])}</b> {s.name}</span>)}</figcaption>
    </figure>
  )
}
