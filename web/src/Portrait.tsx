import { useEffect, useRef } from 'react'
import { systemOf } from './planets'
import { sunOf } from './stars'
import { createSuns } from './suns'

/** One star up close, slowly turning, with its planets. The belt is the matter left around it. */
export function Portrait({ star, matter }: { star: string; matter: number }) {
  const ref = useRef<HTMLDivElement>(null), left = useRef(matter)
  left.current = matter
  useEffect(() => {
    const el = ref.current!, canvas = document.createElement('canvas'), gl = canvas.getContext('webgl2', { antialias: false, depth: false, powerPreference: 'low-power' })
    el.hidden = !gl
    if (!gl) return
    el.append(canvas)
    const { span } = sunOf(star), { outer } = systemOf(sunOf(star)), calm = matchMedia('(prefers-reduced-motion: reduce)').matches
    let suns: Awaited<ReturnType<typeof createSuns>> = null, frame = 0, last = -99, belt = left.current, gone = false
    const paint = (t: number) => {
      frame = requestAnimationFrame(paint)
      if (t - last < 32 || (calm && last >= 0 && belt === left.current)) return            // 30 frames a second is plenty
      last = t; belt += calm ? left.current - belt : (left.current - belt) * 0.12
      const d = Math.min(2, devicePixelRatio || 1), w = Math.round(el.clientWidth * d), h = Math.round(el.clientHeight * d)
      if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h }
      const scale = Math.min(60 / span, (el.clientWidth * 0.49) / outer) * d, time = calm ? 0 : t / 1000
      gl.viewport(0, 0, w, h); gl.clearColor(0.03, 0.045, 0.04, 1); gl.clear(gl.COLOR_BUFFER_BIT)
      suns!.draw({ perUnit: [(2 * scale) / w, (2 * scale) / h], mid: [0, 0], pxPerUnit: scale, time, clock: time * 0.3, belt: Math.max(belt, 0.001), dpr: d })
    }
    void createSuns(gl).then(made => { if (gone) return; el.hidden = !made; suns = made; if (made) { made.set([{ id: star, x: 0, y: 0 }], true); frame = requestAnimationFrame(paint) } })
    return () => { gone = true; cancelAnimationFrame(frame); gl.getExtension('WEBGL_lose_context')?.loseContext(); canvas.remove() }
  }, [star])
  return <div className="portrait" ref={ref} aria-hidden="true" />
}
