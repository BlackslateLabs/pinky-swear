/**
 * What the Signal glyphs form, in order: the wordmark, a pulse line, a ring, then free
 * drifting dust; on a loop. Ported from design-reference/hero-previews.html §3.
 */
import type { Particle, Pt } from './engine'

export const WORD = 'pinky-swear'
/** How long each shape holds: the wordmark longer, the others shorter. */
export const WORD_MS = 5200
export const OTHER_MS = 3200
/** Vertical centre of every shape, as a fraction of the field height. */
const CY = 0.44

/** Sampling grid: denser on narrow screens so the wordmark stays legible. */
export const gapFor = (W: number) => (W < 600 ? 5 : 9)

/** Narrow screens stack the wordmark on two lines so each glyph can be about twice as tall. */
export const linesFor = (W: number, H: number, txt = WORD): string[] =>
  W < 600 && H > W && txt === WORD ? ['pinky-', 'swear'] : [txt]

/**
 * Grid points inside the rendered wordmark. Draw it in Sora 800 (call after
 * `document.fonts.ready`, or the browser's fallback font gets sampled instead).
 */
export function sampleText(off: HTMLCanvasElement, W: number, H: number, gap: number, txt = WORD): Pt[] {
  const oc = off.getContext('2d', { willReadFrequently: true })
  if (!oc || W < 1 || H < 1) return []
  off.width = W
  off.height = H
  oc.clearRect(0, 0, W, H)
  const lines = linesFor(W, H, txt)
  const LH = 1.02 // line height, in font sizes
  const fits = () => lines.every((l) => oc.measureText(l).width <= W * 0.86) && lines.length * fs * LH <= H * 0.5
  let fs = Math.min(W * (lines.length > 1 ? 0.34 : 0.17), H * 0.3)
  oc.font = `800 ${fs}px Sora, sans-serif`
  while (!fits() && fs > 20) {
    fs -= 4
    oc.font = `800 ${fs}px Sora, sans-serif`
  }
  oc.textAlign = 'center'
  oc.textBaseline = 'middle'
  oc.fillStyle = '#fff'
  const top = H * CY - ((lines.length - 1) * fs * LH) / 2
  lines.forEach((l, k) => oc.fillText(l, W / 2, top + k * fs * LH))
  const d = oc.getImageData(0, 0, W, H).data
  const pts: Pt[] = []
  for (let y = 0; y < H; y += gap) for (let x = 0; x < W; x += gap) if (d[(y * W + x) * 4 + 3] > 128) pts.push([x, y])
  return pts
}

/** A heartbeat-style blip across the middle: flat, a sharp oscillation in the centre, flat. */
export function pulse(n: number, W: number, H: number): Pt[] {
  return Array.from({ length: n }, (_, i) => {
    const u = i / n
    const k = (u - 0.5) * 14
    const x = W * (0.1 + 0.8 * u)
    const y = H * CY - Math.exp(-k * k) * H * 0.22 * Math.cos(k * 3) + ((i % 4) - 1.5) * 3
    return [x, y] as Pt
  })
}

/** Three interleaved concentric circles. */
export function ring(n: number, W: number, H: number): Pt[] {
  return Array.from({ length: n }, (_, i) => {
    const a = (i / n) * Math.PI * 2
    const r = Math.min(W, H) * (0.24 + 0.03 * (i % 3))
    return [W / 2 + r * Math.cos(a), H * CY + r * Math.sin(a)] as Pt
  })
}

/** Free drift: each particle wanders its own slow Lissajous path. */
export function dust(p: Particle, now: number, W: number, H: number): Pt {
  return [W / 2 + Math.sin(p.i * 12.9 + now / 1400) * W * 0.45, H * CY + Math.cos(p.i * 7.3 + now / 1700) * H * 0.38]
}

/** A shape is a list of points, or null for dust. */
export type Shape = Pt[] | null

/**
 * Cycles word → pulse → ring → dust → word… The first call starts the wordmark;
 * the wordmark holds WORD_MS, every other shape OTHER_MS. Times are rAF timestamps (ms).
 */
export function sequence(shapes: Shape[]) {
  let i = 0
  let nextSwap = 0
  return {
    reset() {
      i = 0
      nextSwap = 0
    },
    /** Advance if due, then return the target for `p` at `now`. */
    tick(now: number) {
      if (now > nextSwap) {
        i = nextSwap === 0 ? 0 : (i + 1) % shapes.length
        nextSwap = now + (i === 0 ? WORD_MS : OTHER_MS)
      }
    },
    target(p: Particle, now: number, W: number, H: number): Pt {
      const s = shapes[i]
      if (!s) return dust(p, now, W, H)
      if (s.length === 0) return [W / 2, H * CY]
      return s[p.i % s.length]
    },
    get index() {
      return i
    },
  }
}
