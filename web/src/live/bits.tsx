import type { ReactNode } from 'react'
import { BASESCAN, nameFor } from '../config'
import { short } from '../format'

/** Address link to Basescan, with our name for it when we know one. */
export function Addr({ a, name }: { a: string; name?: string | null }) {
  const label = name === undefined ? nameFor(a) : name
  return (
    <a className="addr" href={`${BASESCAN}/address/${a}`} target="_blank" rel="noreferrer" title={a}>
      {label && <span>{label}</span>}
      <code>{short(a)}</code>
    </a>
  )
}

export function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="sec">
      <h2>{title}</h2>
      {children}
    </section>
  )
}

/** Key/value line in mono. */
export function Row({ k, children }: { k: ReactNode; children: ReactNode }) {
  return (
    <div className="row">
      <span className="k">{k}</span>
      <span className="v">{children}</span>
    </div>
  )
}

export function Pill({ tone = 'dim', children }: { tone?: 'dim' | 'hot' | 'ok' | 'bad'; children: ReactNode }) {
  return <span className={`pill pill-${tone}`}>{children}</span>
}

/**
 * A time lock drawn as the story's pink thread: it fills from queue time to
 * release time, with a glowing bead at "now".
 */
export function LockThread({ start, end, now }: { start: number; end: number; now: number }) {
  const f = end > start ? Math.min(1, Math.max(0, (now - start) / (end - start))) : 1
  return (
    <div className="lock" aria-hidden="true">
      <i style={{ width: `${(f * 100).toFixed(3)}%` }} />
    </div>
  )
}
