/**
 * Ties the Signal engine, shapes and pointer to one canvas. The caller decides when to
 * call `build()` (on resize, after fonts load) and `frame(now)` (from rAF, or by hand in tests).
 */
import { draw, seed, settle, step, type Particle } from './engine'
import { createPointer } from './pointer'
import { gapFor, pulse, ring, sampleText, sequence, type Shape } from './shapes'

const MAX_DPR = 2

export function createSignal(cv: HTMLCanvasElement, el: HTMLElement) {
  const cx = cv.getContext('2d')
  const off = document.createElement('canvas')
  const pointer = createPointer(el, cv)
  let W = 0
  let H = 0
  let gap = 9
  let parts: Particle[] = []
  let shapes: Shape[] = [null]
  let seq = sequence(shapes)
  const target = (p: Particle, now: number) => seq.target(p, now, W, H)

  return {
    /** Size the canvas (DPR capped at 2), resample the wordmark and re-seed the particles. */
    build() {
      if (!cx) return
      const r = cv.getBoundingClientRect()
      const d = Math.min(window.devicePixelRatio || 1, MAX_DPR)
      W = r.width | 0
      H = r.height | 0
      cv.width = Math.max(1, W * d)
      cv.height = Math.max(1, H * d)
      cx.setTransform(d, 0, 0, d, 0, 0)
      gap = gapFor(W)
      const word = sampleText(off, W, H, gap)
      const n = word.length
      shapes = [word, pulse(n, W, H), ring(n, W, H), null]
      seq = sequence(shapes)
      parts = seed(n, W, H)
    },
    /** One animation frame at rAF time `now` (ms). */
    frame(now: number) {
      if (!cx) return
      seq.tick(now)
      pointer.step(now)
      step(parts, (p) => target(p, now), pointer.push(W, H))
      draw(cx, parts, W, H, gap)
    },
    /** Draw the wordmark at rest, once (reduced motion). */
    still() {
      if (!cx) return
      seq.reset()
      seq.tick(1)
      settle(parts, (p) => target(p, 0))
      cx.clearRect(0, 0, W, H)
      draw(cx, parts, W, H, gap)
    },
    dispose() {
      pointer.dispose()
    },
  }
}
