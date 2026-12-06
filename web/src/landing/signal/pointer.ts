/**
 * Cursor / touch tracking for the Signal hero (pointer events cover mouse, pen and touch).
 * Position is eased in 0..1 with y up; `amt` eases toward 1 while the pointer is moving
 * and back to 0 about a second after it stops. Ported from design-reference/hero-previews.html.
 */
import type { Push } from './engine'

export type Pointer = {
  /** Advance the easing one frame. `now` is a rAF timestamp (ms). */
  step(now: number): void
  /** The push to apply this frame for a W×H field (scatter radius 16% of the short side). */
  push(W: number, H: number): Push
  dispose(): void
}

const FOLLOW = 0.08
const FADE = 0.04
const ACTIVE_MS = 900

/** Listens on `el`; positions are measured against `area` (the canvas), which may be smaller than `el`. */
export function createPointer(el: HTMLElement, area: Element = el): Pointer {
  const st = { x: 0.5, y: 0.5, tx: 0.5, ty: 0.5, amt: 0, last: -1e9 }
  const mv = (e: PointerEvent) => {
    const r = area.getBoundingClientRect()
    st.tx = (e.clientX - r.left) / r.width
    st.ty = 1 - (e.clientY - r.top) / r.height
    st.last = performance.now()
  }
  el.addEventListener('pointermove', mv, { passive: true })
  el.addEventListener('pointerdown', mv, { passive: true })
  return {
    step(now) {
      st.x += (st.tx - st.x) * FOLLOW
      st.y += (st.ty - st.y) * FOLLOW
      const on = now - st.last < ACTIVE_MS ? 1 : 0
      st.amt += (on - st.amt) * FADE
    },
    push(W, H) {
      return { x: st.x * W, y: (1 - st.y) * H, radius: Math.min(W, H) * 0.16, amount: st.amt }
    },
    dispose() {
      el.removeEventListener('pointermove', mv)
      el.removeEventListener('pointerdown', mv)
    },
  }
}
