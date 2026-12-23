import { useEffect, useState, type ReactNode } from 'react'

export const Civ = ({ name, color }: { name: string; color: string }) => <span className="civ"><i style={{ background: color }} />{name}</span>
export const Problem = ({ children }: { children: ReactNode }) => (children ? <p className="problem" role="alert">{children}</p> : null)

export function Countdown({ until }: { until: number }) {
  const [now, tick] = useState(Date.now())
  useEffect(() => { const t = setInterval(() => tick(Date.now()), 1000); return () => clearInterval(t) }, [])
  const s = Math.max(0, Math.round((until - now) / 1000)), h = Math.floor(s / 3600), m = Math.floor(s / 60) % 60
  return <span>{h > 0 && `${h}h `}{(h > 0 || m > 0) && `${m}m `}{s % 60}s left</span>
}

export function Copy({ text, label, hidden, manualFallback }: { text: string; label: string; hidden?: boolean; manualFallback?: boolean }) {
  const [done, set] = useState<string | null>(null)
  const [manual, show] = useState<string | null>(null)
  const fallback = () => manualFallback ? show(text) : set('Copy it by hand')
  const copy = () => navigator.clipboard?.writeText(text).then(() => set('Copied'), fallback) ?? fallback()
  useEffect(() => { if (done) { const t = setTimeout(() => set(null), 2000); return () => clearTimeout(t) } }, [done])
  if (manual) return <input aria-label="Copy link manually" className="manual-copy" readOnly autoFocus value={manual} onFocus={e => e.target.select()} onBlur={() => show(null)} />
  return <div className="copy">{!hidden && <code>{text}</code>}<button type="button" onClick={copy}>{done ?? label}</button></div>
}
