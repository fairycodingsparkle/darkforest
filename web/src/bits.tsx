import { useEffect, useState, type ReactNode } from 'react'
import type { Rules } from './api'

export const civColor = (name: string, rules: Rules | null) => {
  const i = rules?.codenames.indexOf(name) ?? -1
  return i < 0 ? 'var(--dim)' : `var(--civ-${i + 1})`
}
export const Civ = ({ name, rules }: { name: string; rules: Rules | null }) => <span className="civ"><i style={{ background: civColor(name, rules) }} />{name}</span>
export const Problem = ({ children }: { children: ReactNode }) => (children ? <p className="problem" role="alert">{children}</p> : null)

export function Countdown({ until }: { until: string }) {
  const [now, tick] = useState(Date.now())
  useEffect(() => { const t = setInterval(() => tick(Date.now()), 1000); return () => clearInterval(t) }, [])
  const s = Math.max(0, Math.round((Date.parse(until) - now) / 1000)), h = Math.floor(s / 3600), m = Math.floor(s / 60) % 60
  return <span className={s < 30 ? 'urgent' : ''}>{h > 0 && `${h}h `}{(h > 0 || m > 0) && `${m}m `}{s % 60}s left</span>
}

export function Copy({ text, label, hidden }: { text: string; label: string; hidden?: boolean }) {
  const [done, set] = useState<string | null>(null)
  const copy = () => navigator.clipboard?.writeText(text).then(() => set('Copied'), () => set('Copy it by hand')) ?? set('Copy it by hand')
  useEffect(() => { if (done) { const t = setTimeout(() => set(null), 2000); return () => clearTimeout(t) } }, [done])
  return <div className="copy">{!hidden && <code>{text}</code>}<button type="button" onClick={copy}>{done ?? label}</button></div>
}
