import { useEffect, useState, useSyncExternalStore } from 'react'
import { errText } from './format'
import { POLL_MS } from './config'

export type Polled<T> = {
  data: T | undefined
  error: string | undefined
  updatedAt: number | undefined
}

/**
 * Calls `fn` now, then every `every` ms after each call settles (no overlapping
 * requests). `every = null` reads once. Keeps the last good value on error so a
 * flaky RPC never blanks the page; the error is shown next to the data instead.
 * `startAfter` staggers first reads so several polls don't hit the RPC in the same second.
 * `fn` must be stable (a module-level function).
 */
export function usePoll<T>(fn: () => Promise<T>, every: number | null = POLL_MS, startAfter = 0): Polled<T> {
  const [state, setState] = useState<Polled<T>>({ data: undefined, error: undefined, updatedAt: undefined })
  useEffect(() => {
    let alive = true
    let timer: number | undefined
    const tick = async () => {
      try {
        const data = await fn()
        if (alive) setState({ data, error: undefined, updatedAt: Date.now() })
      } catch (e) {
        if (alive) setState((s) => ({ ...s, error: errText(e) }))
      }
      if (alive && every !== null) timer = window.setTimeout(tick, every)
    }
    timer = window.setTimeout(tick, startAfter)
    return () => {
      alive = false
      window.clearTimeout(timer)
    }
  }, [fn, every, startAfter])
  return state
}

/** Wall clock in unix seconds, ticking once a second. */
export function useNow(): number {
  const [now, setNow] = useState(() => Date.now() / 1000)
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now() / 1000), 1000)
    return () => window.clearInterval(id)
  }, [])
  return now
}

const subscribeHash = (cb: () => void) => {
  window.addEventListener('hashchange', cb)
  return () => window.removeEventListener('hashchange', cb)
}

/** Current location hash without the leading "#". */
export function useHash(): string {
  return useSyncExternalStore(subscribeHash, () => window.location.hash.replace(/^#/, ''))
}

/** Live media-query match. */
export function useMedia(query: string): boolean {
  return useSyncExternalStore(
    (cb) => {
      const m = window.matchMedia(query)
      m.addEventListener('change', cb)
      return () => m.removeEventListener('change', cb)
    },
    () => window.matchMedia(query).matches,
  )
}
