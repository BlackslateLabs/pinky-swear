import { useEffect, useRef } from 'react'
import { REPO_URL } from '../config'
import { createSignal } from './signal/field'

/**
 * Landing hero: the Signal glyph field (design-reference/hero-previews.html §3).
 * Pink glyphs keep forming the wordmark, a pulse, a ring and drifting dust; the
 * cursor or a finger scatters them. Overlay copy is the reference's, word for word.
 */
export function Hero() {
  const heroRef = useRef<HTMLElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)

  useEffect(() => {
    const el = heroRef.current
    const cv = canvasRef.current
    if (!el || !cv) return
    const signal = createSignal(cv, el)
    let alive = true
    let raf = 0
    let ro: ResizeObserver | undefined

    const tick = (now: number) => {
      signal.frame(now)
      raf = requestAnimationFrame(tick)
    }

    // Sample the wordmark only once Sora has loaded, or the fallback font gets sampled.
    void document.fonts.ready.then(() => {
      if (!alive) return
      ro = new ResizeObserver(() => signal.build()) // fires once on observe, then on every resize
      ro.observe(cv)
      raf = requestAnimationFrame(tick)
    })

    return () => {
      alive = false
      cancelAnimationFrame(raf)
      ro?.disconnect()
      signal.dispose()
    }
  }, [])

  return (
    <>
      <header className="top">
        <a className="mark" href="#">
          pinky<b>-</b>swear
        </a>
      </header>
      <main>
        <section className="hero" ref={heroRef}>
          <canvas
            ref={canvasRef}
            aria-label="A field of pink glyphs that keeps forming the wordmark, a pulse and a ring, and scatters around the cursor"
          />
          <div className="over">
            <div className="top-row">
              <div className="mark" style={{ visibility: 'hidden' }} aria-hidden="true">
                pinky-swear
              </div>
              <div className="lab">Signal · move your cursor</div>
            </div>
            <div className="bottom">
              <p>Short-term credit for AI agents. Their own wallet keeps the promise.</p>
              <div className="btns">
                <a className="go" href="#live">
                  See it live
                </a>
                <a href={REPO_URL}>GitHub</a>
              </div>
            </div>
          </div>
        </section>
      </main>
    </>
  )
}
