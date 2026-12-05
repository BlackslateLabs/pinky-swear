import { formatUnits } from 'viem'

export const short = (a: string, n = 4) => (a.length > 2 * n + 4 ? `${a.slice(0, n + 2)}…${a.slice(-n)}` : a)

/** "23h 04m 12s", "2d 03h 10m", or null once elapsed. */
export function countdown(secondsLeft: number): string | null {
  if (secondsLeft <= 0) return null
  const s = Math.floor(secondsLeft)
  const d = Math.floor(s / 86400)
  const h = Math.floor((s % 86400) / 3600)
  const m = Math.floor((s % 3600) / 60)
  const sec = s % 60
  const pad = (x: number) => String(x).padStart(2, '0')
  return d > 0 ? `${d}d ${pad(h)}h ${pad(m)}m` : `${pad(h)}h ${pad(m)}m ${pad(sec)}s`
}

export const ist = (unix: number) =>
  new Date(unix * 1000).toLocaleString('en-IN', {
    timeZone: 'Asia/Kolkata',
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  }) + ' IST'

export const amount = (v: bigint, decimals: number, symbol: string) =>
  `${Number(formatUnits(v, decimals)).toLocaleString('en-US', { maximumFractionDigits: 2 })} ${symbol}`

export const ago = (ms: number) => {
  const s = Math.max(0, Math.round(ms / 1000))
  return s < 60 ? `${s}s ago` : `${Math.floor(s / 60)}m ago`
}

export const errText = (e: unknown) =>
  e instanceof Error ? ((e as { shortMessage?: string }).shortMessage ?? e.message) : String(e)
