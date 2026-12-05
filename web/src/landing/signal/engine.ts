/**
 * Signal glyph field: a spring-damper particle engine drawn as text glyphs on a 2D canvas.
 * Ported from design-reference/hero-previews.html §3. No DOM or timers here: the caller
 * owns the canvas, the loop and the targets, so a test harness can step it by hand.
 */

export type Pt = readonly [number, number]

export type Particle = {
  x: number
  y: number
  vx: number
  vy: number
  /** Glyph drawn while the particle is slow. */
  g: string
  /** Stable index, used to pick its point in each shape. */
  i: number
}

/** A radial push away from (x, y), scaled by `amount` (0..1). */
export type Push = { x: number; y: number; radius: number; amount: number }

export const GLYPHS = '#+*:·'
const SPRING = 0.018
const DAMP = 0.86
const PUSH = 4
/** Faster than this (|vx| + |vy|, px per frame) a glyph renders as a pale "·". */
const FAST = 2.2
/** Partial clear each frame: what's left of the last frames reads as trails. */
const TRAIL = 'rgba(14,10,16,.55)'
const HOT = '#FF3D8B'
const PALE = 'rgba(255,208,225,.55)'

/** `n` particles scattered at random over a W×H field. Slow glyphs cycle through `# + * :`. */
export function seed(n: number, W: number, H: number, rand: () => number = Math.random): Particle[] {
  return Array.from({ length: n }, (_, i) => ({ x: rand() * W, y: rand() * H, vx: 0, vy: 0, g: GLYPHS[i % 4], i }))
}

/** One physics step: spring toward the target, optional push, damping, integrate. */
export function step(parts: Particle[], target: (p: Particle) => Pt, push: Push | null): void {
  const r2 = push ? push.radius * push.radius : 0
  for (const p of parts) {
    const [tx, ty] = target(p)
    p.vx += (tx - p.x) * SPRING
    p.vy += (ty - p.y) * SPRING
    if (push && push.amount > 0.05) {
      const dx = p.x - push.x
      const dy = p.y - push.y
      const dd = dx * dx + dy * dy
      if (dd < r2) {
        const m = Math.sqrt(dd) || 1
        const f = (1 - Math.sqrt(dd) / push.radius) * PUSH * push.amount
        p.vx += (dx / m) * f
        p.vy += (dy / m) * f
      }
    }
    p.vx *= DAMP
    p.vy *= DAMP
    p.x += p.vx
    p.y += p.vy
  }
}

/** Fade the last frame (trails) and draw every particle. `gap` is the sampling grid; glyphs are gap + 2 px. */
export function draw(cx: CanvasRenderingContext2D, parts: Particle[], W: number, H: number, gap: number): void {
  cx.fillStyle = TRAIL
  cx.fillRect(0, 0, W, H)
  cx.font = `700 ${gap + 2}px "JetBrains Mono", monospace`
  cx.textAlign = 'center'
  cx.textBaseline = 'middle'
  for (const p of parts) {
    const fast = Math.abs(p.vx) + Math.abs(p.vy) > FAST
    cx.fillStyle = fast ? PALE : HOT
    cx.fillText(fast ? '·' : p.g, p.x, p.y)
  }
}

/** Put every particle on its target at rest (the settled frame, for reduced motion). */
export function settle(parts: Particle[], target: (p: Particle) => Pt): void {
  for (const p of parts) {
    const [tx, ty] = target(p)
    p.x = tx
    p.y = ty
    p.vx = 0
    p.vy = 0
  }
}
