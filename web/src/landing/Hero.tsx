import { useEffect, useRef } from 'react'
import { REPO_URL } from '../config'
import { useMedia } from '../hooks'
import { createSignal } from './signal/field'

/**
 * Landing hero: the Signal glyph field (design-reference/hero-previews.html §3).
 * Pink glyphs keep forming the wordmark, a pulse, a ring and drifting dust; the
 * cursor or a finger scatters them. Overlay copy is the reference's, word for word.
 */
export function Hero() {
  const heroRef = useRef<HTMLElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)

  const reduce = useMedia('(prefers-reduced-motion: reduce)')

  useEffect(() => {
    const el = heroRef.current
    const cv = canvasRef.current
    if (!el || !cv) return
    const signal = createSignal(cv, el)
    let alive = true
    let ready = false
    let onScreen = true
    let raf = 0
    let ro: ResizeObserver | undefined

    // The loop runs only while the hero is on screen, the tab is visible and motion is welcome.
    const running = () => alive && ready && onScreen && !document.hidden && !reduce
    const tick = (now: number) => {
      signal.frame(now)
      raf = running() ? requestAnimationFrame(tick) : 0
    }
    const start = () => {
      if (!raf && running()) raf = requestAnimationFrame(tick)
    }
    const stop = () => {
      cancelAnimationFrame(raf)
      raf = 0
    }
    const io = new IntersectionObserver(
      ([e]) => {
        onScreen = e.isIntersecting
        if (onScreen) start()
        else stop()
      },
      { threshold: 0.02 },
    )
    io.observe(el)
    const onVisibility = () => (document.hidden ? stop() : start())
    document.addEventListener('visibilitychange', onVisibility)

    // Sample the wordmark only once Sora has loaded, or the fallback font gets sampled.
    // fonts.ready alone can resolve before a face is even requested, so ask for both canvas faces.
    const fonts = Promise.all([document.fonts.load('800 64px Sora'), document.fonts.load('700 12px "JetBrains Mono"')])
      .catch(() => undefined)
      .then(() => document.fonts.ready)
    void fonts.then(() => {
      if (!alive) return
      // Fires once on observe, then on every resize. Reduced motion: draw the settled wordmark.
      ro = new ResizeObserver(() => {
        signal.build()
        if (reduce) signal.still()
      })
      ro.observe(cv)
      ready = true
      start()
    })

    return () => {
      alive = false
      stop()
      io.disconnect()
      ro?.disconnect()
      document.removeEventListener('visibilitychange', onVisibility)
      signal.dispose()
    }
  }, [reduce])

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
