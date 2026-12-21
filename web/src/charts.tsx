import { useState, type KeyboardEvent, type PointerEvent } from 'react'
import type { Estimate, Reading } from './logic'

const W = 320, L = 28, R = 58, T = 10, B = 22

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

/** Every reading of one star, with its noise, against what a colony or capital would add. */
export function SignalChart({ data, est }: { data: Reading[]; est: Estimate | null }) {
  const H = 150, xs = data.map(d => d.emitted)
  const x0 = Math.min(...xs), x1 = Math.max(...xs, x0 + 4)
  const lo = Math.min(-2, ...data.map(d => d.signal - d.sd)), hi = Math.max(8, ...data.map(d => d.signal + d.sd))
  const px = (x: number) => L + ((x - x0) / (x1 - x0)) * (W - L - R), py = (y: number) => T + ((hi - y) / (hi - lo)) * (H - T - B)
  const { i, on } = useNearest(xs, px)
  const d = i == null ? null : data[i]
  return (
    <figure className="chart">
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`Signal readings by the turn the light left the star. ${est ? `Average ${est.mean.toFixed(1)}, give or take ${est.se.toFixed(1)}.` : ''}`} {...on}>
        {ticks(lo, hi).map(v => <g key={v} className="grid"><line x1={L} x2={W - R} y1={py(v)} y2={py(v)} /><text x={L - 5} y={py(v) + 3} textAnchor="end">{v}</text></g>)}
        <text className="axis" x={L} y={H - 5}>turn {x0}</text><text className="axis" x={W - R} y={H - 5} textAnchor="end">turn {x1}</text>
        {est && <><rect className="band" x={px(Math.max(1, x0))} width={Math.max(0, W - R - px(Math.max(1, x0)))} y={py(est.mean + est.se)} height={py(est.mean - est.se) - py(est.mean + est.se)} />
          <line className="mean" x1={px(Math.max(1, x0))} x2={W - R} y1={py(est.mean)} y2={py(est.mean)} /><text className="tag" x={W - R + 5} y={py(est.mean) + 3}>avg {est.mean.toFixed(1)}</text></>}
        {d && <line className="cross" x1={px(d.emitted)} x2={px(d.emitted)} y1={T} y2={H - B} />}
        {data.map((r, k) => <g key={r.seen} className={`reading${r.emitted < 1 ? ' old' : ''}${k === i ? ' on' : ''}`}><line x1={px(r.emitted)} x2={px(r.emitted)} y1={py(r.signal - r.sd)} y2={py(r.signal + r.sd)} /><circle cx={px(r.emitted)} cy={py(r.signal)} r={k === i ? 4.5 : 3.5} /></g>)}
      </svg>
      <figcaption aria-live="polite">{d ? <><b>{d.signal.toFixed(1)}</b> ± {d.sd.toFixed(1)}, left the star on turn {d.emitted}, seen on turn {d.seen}{d.emitted < 1 && ' (before the game: noise only)'}</>
        : 'Dots are single readings with their noise. A colony adds about 2 and a capital 4 or more.'}</figcaption>
      <details><summary>Readings as a table</summary><table><thead><tr><th>Emitted</th><th>Seen</th><th>Signal</th><th>Noise</th></tr></thead>
        <tbody>{data.map(r => <tr key={r.seen}><td>{r.emitted}</td><td>{r.seen}</td><td>{r.signal.toFixed(1)}</td><td>± {r.sd.toFixed(1)}</td></tr>)}</tbody></table></details>
    </figure>
  )
}

export interface Series { name: string; color: string; values: number[] }
/** Score by turn. Colors match the civilization cards beside it, which act as the legend. */
export function ScoreChart({ series, turn, onTurn }: { series: Series[]; turn: number; onTurn: (t: number) => void }) {
  const H = 170, n = series[0].values.length, xs = [...Array(n).keys()], hi = Math.max(10, ...series.flatMap(s => s.values))
  const px = (x: number) => L + (x / Math.max(1, n - 1)) * (W - L - 12), py = (y: number) => T + ((hi - y) / hi) * (H - T - B)
  const { i, on } = useNearest(xs, px)
  const at = i ?? turn
  return (
    <figure className="chart">
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Score by turn for each civilization" {...on} onClick={() => i != null && onTurn(i)}>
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
