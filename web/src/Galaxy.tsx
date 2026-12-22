import { useEffect, useRef, type CSSProperties, type KeyboardEvent, type PointerEvent } from 'react'
import { PAD as pad, STEP, type Camera } from './Light'
import type { Effect, Flight, Point } from './motion'
import { systemOf } from './planets'
import { sunOf } from './stars'

export interface MapStar {
  id: string; x: number; y: number; size: number
  state: 'held' | 'open' | 'dead'
  /** Held stars show their owner's color. Open stars may carry a glow for how active they look. */
  color?: string; glow?: number; capital?: boolean; note?: string; label: string
  /** The real holder's color, when the civilization whose view this is does not know it. */
  secret?: string
  /** Someone is believed to live here, but how developed it is stays unknown. */
  guess?: boolean
  /** Always show its id, not only when selected. */
  named?: boolean
}
export interface MapFlight extends Flight { color: string }
export interface MapEffect extends Effect { at: Point; color: string; say?: string }
export interface MapWedge { x: number; y: number; bearing: number; sd: number }
export interface MapTrack { x: number; y: number; heading: number; label: string }

const WEAPONS = new Set(['weapon'])
const rad = (d: number) => (d * Math.PI) / 180
const LEVELS = 8                                                // a full ring is a fully developed world
const dashes = (n: number) => `${'.76 .24 '.repeat(n)}0 ${Math.max(0, LEVELS - n)}`

export const MAX_ZOOM = 40
/** Keep the middle of the view inside the galaxy, and the whole map centered when zoomed out. */
export function keep(c: Camera, size: number): Camera {
  const room = (size / 2) * (1 - 1 / c.zoom), clamp = (v: number) => Math.max(size / 2 - room, Math.min(size / 2 + room, v))
  return { x: clamp(c.x), y: clamp(c.y), zoom: c.zoom }
}

/** With a sky behind it (`lit`), stars are drawn there, and the map adds rings for who lives where. */
export function Galaxy({ size, stars, lit, flights = [], effects = [], wedges = [], tracks = [], rings, selected, camera, onCamera, onSelect }: {
  size: number; stars: MapStar[]; lit?: boolean; flights?: MapFlight[]; effects?: MapEffect[]; wedges?: MapWedge[]; tracks?: MapTrack[]
  rings?: { x: number; y: number; step: number }; selected?: string | null; camera: Camera; onCamera: (c: Camera) => void; onSelect: (id: string) => void
}) {
  const Y = (y: number) => size - y                    // the game's y axis points up
  const press = (id: string) => (e: KeyboardEvent) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onSelect(id) } }
  const svg = useRef<SVGSVGElement>(null), now = useRef(camera), held = useRef<{ x: number; y: number; from: Camera; moved: boolean } | null>(null)
  const dragged = useRef(false)                                 // letting go after a drag is not a click
  now.current = camera
  const side = (size + pad * 2) / camera.zoom, z = camera.zoom ** -0.85 * Math.min(1.5, (size + pad * 2) / 116)     // marks and names stay readable on any size of galaxy, and grow more slowly than the map
  const inside = !!lit && camera.zoom >= 9                      // near enough to see planets, which marks would cover
  const close = camera.zoom >= 2.2                              // far out, only capitals and the star you point at are named
  const perUnit = () => { const b = svg.current!.getBoundingClientRect(); return Math.min(b.width, b.height) / ((size + pad * 2) / now.current.zoom) }
  useEffect(() => {
    const el = svg.current!
    const wheel = (e: WheelEvent) => {
      if (!e.ctrlKey && document.documentElement.scrollHeight > innerHeight + 1) return        // the page itself needs to scroll
      e.preventDefault()
      const c = now.current, b = el.getBoundingClientRect(), u = perUnit(), dx = (e.clientX - b.x - b.width / 2) / u, dy = (b.y + b.height / 2 - e.clientY) / u
      const zoom = Math.max(1, Math.min(MAX_ZOOM, c.zoom * Math.exp(-e.deltaY * 0.0016))), k = 1 - c.zoom / zoom
      onCamera(keep({ x: c.x + dx * k, y: c.y + dy * k, zoom }, size))
    }
    el.addEventListener('wheel', wheel, { passive: false })
    return () => el.removeEventListener('wheel', wheel)
  }, [size, onCamera])
  const move = (e: PointerEvent) => {
    const h = held.current
    if (!h || (!h.moved && Math.hypot(e.clientX - h.x, e.clientY - h.y) < 5)) return
    if (!h.moved) { h.moved = true; svg.current!.setPointerCapture(e.pointerId) }
    onCamera(keep({ ...h.from, x: h.from.x - (e.clientX - h.x) / perUnit(), y: h.from.y + (e.clientY - h.y) / perUnit() }, size))
  }
  const box = `${camera.x - side / 2} ${Y(camera.y) - side / 2} ${side} ${side}`, style = { '--step': `${STEP}ms`, '--z': z } as CSSProperties
  return (
    <>
    <svg ref={svg} className={`galaxy${camera.zoom > 1 ? ' zoomed' : ''}`} viewBox={box} role="group" aria-label="Galaxy map" style={style}
      onPointerDown={e => { if (camera.zoom > 1 && e.button === 0) held.current = { x: e.clientX, y: e.clientY, from: camera, moved: false } }} onPointerMove={move} onPointerUp={() => { const h = held.current; held.current = null; if (h?.moved) { dragged.current = true; setTimeout(() => (dragged.current = false)) } }} onPointerCancel={() => (held.current = null)}
      onClickCapture={e => { if (dragged.current) e.stopPropagation() }}>
      <defs><clipPath id="field"><rect x={-pad} y={-pad} width={size + pad * 2} height={size + pad * 2} /></clipPath></defs>
      <g clipPath="url(#field)">
        {rings && [1, 2, 3, 4].map(k => (
          <g key={k} className="ring">
            <circle cx={rings.x} cy={Y(rings.y)} r={k * rings.step} />
            <text x={rings.x} y={Y(rings.y) + (Y(rings.y) > size / 2 ? -1 : 1) * k * rings.step - 0.6}>{k} light-turn{k > 1 && 's'}</text>
          </g>
        ))}
        {wedges.map((w, i) => {
          const far = size * 1.6, p = (d: number) => `${w.x + far * Math.cos(rad(d))} ${Y(w.y + far * Math.sin(rad(d)))}`
          return <path key={i} className="wedge" d={`M${w.x} ${Y(w.y)}L${p(w.bearing - 2 * w.sd)}L${p(w.bearing + 2 * w.sd)}Z`} />
        })}
      </g>
      {stars.map(s => {
        const r = lit ? sunOf(s.id).span : (0.55 + s.size * 0.17) * z, cy = Y(s.y), home = s.state === 'held', gap = 0.75 * z + 0.16 * r, q = lit ? r + 2 * z : 3 * z
        return (
          <g key={s.id} className={`star ${s.state}${selected === s.id ? ' selected' : ''}`} style={{ color: s.color }} role="button" tabIndex={0} aria-label={s.label} aria-pressed={selected === s.id}
            onClick={() => onSelect(s.id)} onKeyDown={press(s.id)}>
            <title>{s.label}</title>
            <circle className="hit" cx={s.x} cy={cy} r={Math.max(r * 1.15, 2.6 * z)} />
            {!lit && !!s.glow && s.glow > 0 && <circle className="glow" cx={s.x} cy={cy} r={r + Math.sqrt(Math.min(s.glow, 40)) * 0.6 * z} />}
            {lit && s.state === 'dead' && <path className="cross" d={`M${s.x + r * 0.7 + 0.4 * z} ${cy + r * 0.7 + 0.4 * z}l${z} ${z}m0 ${-z}l${-z} ${z}`} />}
            {lit && home && !inside && <g className={`rim${s.guess ? ' guess' : s.named ? ' ours' : ''}`} transform={`rotate(-90 ${s.x} ${cy})`}><circle className="track" cx={s.x} cy={cy} r={r + gap} />{!s.guess && <circle cx={s.x} cy={cy} r={r + gap} pathLength={LEVELS} strokeDasharray={dashes(Math.min(LEVELS, s.size))} />}</g>}
            {!lit && (s.state === 'dead' ? <path className="cross" d={`M${s.x - z} ${cy - z}l${2 * z} ${2 * z}m0 ${-2 * z}l${-2 * z} ${2 * z}`} /> : <circle className="body" cx={s.x} cy={cy} r={r} />)}
            {s.secret && (lit ? <circle className={`unseen${!close && s.secret === 'var(--gray)' ? ' shy' : ''}`} cx={s.x} cy={cy + r * 1.2 + 0.9 * z} r={0.3 * z} style={{ fill: s.secret }} /> : <circle className="secret" cx={s.x} cy={cy} r={r + 0.9 * z} style={{ stroke: s.secret }} />)}
            {s.capital && !inside && <circle className="capital" cx={s.x} cy={cy} r={r + (lit ? gap + 0.75 * z : 0.9 * z)} />}
            {selected === s.id && !inside && <path className="cursor" d={[[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([a, b]) => `M${s.x + a * q} ${cy + b * q * 0.6}V${cy + b * q}H${s.x + a * q * 0.6}`).join('')} />}
            {(s.named || selected === s.id || (lit && close)) && <text className={lit && !close && !s.capital ? 'shy' : undefined} x={s.x} y={cy + (inside ? systemOf(sunOf(s.id)).outer * 0.62 + 2 * z : lit ? 1.2 * r + 2.3 * z : r + 2.4 * z)}>{s.id}{lit && s.capital && <tspan className="note"> ◆</tspan>}{s.note && <tspan className="note"> {s.note}</tspan>}</text>}
          </g>
        )
      })}
      {tracks.map((t, i) => (
        <g key={i} className="track" transform={`translate(${t.x} ${Y(t.y)}) rotate(${-t.heading})`}><title>{t.label}</title><path d="M2.6 0L-1.2 1.3L-.5 0L-1.2 -1.3Z" /></g>
      ))}
    </svg>
    {/* What moves has a layer of its own, so that the stars' marks are not painted again on every frame. */}
    <svg className="galaxy moving" viewBox={box} style={style} aria-hidden="true">
      <defs><radialGradient id="bloom"><stop offset="0" stopColor="#fff" /><stop offset=".16" stopColor="#fff" stopOpacity=".75" /><stop offset=".4" stopColor="currentColor" stopOpacity=".32" /><stop offset="1" stopColor="currentColor" stopOpacity="0" /></radialGradient></defs>
      {flights.map(f => {
        const px = (p: Point) => [`${p.x}px`, `${Y(p.y)}px`], [x0, y0] = px(f.from), [x1, y1] = px(f.to)
        return (
          <g key={f.key} className={`flight ${f.kind}${f.landing ? ' landing' : ''}`} style={{ color: f.color, '--x0': x0, '--y0': y0, '--x1': x1, '--y1': y1 } as CSSProperties}>
            <title>{f.label}</title>
            <polyline points={f.path.map(p => `${p.x} ${Y(p.y)}`).join(' ')} />
            <g className="craft"><g transform={`rotate(${-f.heading})`}><g transform={`scale(${z})`}><path className="wake" d="M0 .34L-4.6 0L0-.34Z" /><path d={WEAPONS.has(f.kind) ? 'M1.5 0L-.8 .8V-.8Z' : 'M.95 0A.62 .62 0 1 1 .95-.01Z'} /></g></g></g>
          </g>
        )
      })}
      {effects.map(e => (
        <g key={e.key} className={`effect ${e.kind}`} style={{ color: e.color }} transform={`translate(${e.at.x} ${Y(e.at.y)})`}>
          <circle r={z} /><circle r={z} />{e.say && <text y={-3.4 * z}>{e.say}</text>}
        </g>
      ))}
    </svg>
    </>
  )
}
