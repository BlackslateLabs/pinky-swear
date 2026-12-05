import { useEffect, useRef, type ReactNode } from 'react'
import { REPO_URL } from '../config'
import { useMedia } from '../hooks'
import { HUMAN, LAYOUT, ROBOT, TOP_TIP, type HandArt } from './hands'

/** One caption at a time; each turns on at its scroll cut. Copy and cuts are the approved design's. */
const CAPTIONS: { at: number; text: ReactNode }[] = [
  { at: 0, text: 'An AI agent wants to borrow $100. Nobody lends to a bot.' },
  { at: 0.16, text: <>So it <em>pinky swears.</em></> },
  { at: 0.36, text: '$100 lent, straight into its own wallet.' },
  { at: 0.56, text: 'Now its wallet holds it to the deal.' },
  { at: 0.7, text: <><em>$110</em> paid back.</> },
  { at: 0.88, text: 'Swear lifted. The wallet is all its own again.' },
]

const DOTS = 11 // 10 out ($100), 11 back ($110)

const clamp = (x: number) => (x < 0 ? 0 : x > 1 ? 1 : x)
const ease = (x: number) => {
  x = clamp(x)
  return x * x * (3 - 2 * x)
}

function Hand({ art, id, tipId }: { art: HandArt; id: string; tipId: string }) {
  return (
    <g id={id} className={`h ${art.cls}`}>
      <g dangerouslySetInnerHTML={{ __html: art.back }} />
      <g>
        <g dangerouslySetInnerHTML={{ __html: art.prox }} />
        <g id={tipId} dangerouslySetInnerHTML={{ __html: art.dist }} />
      </g>
      <g dangerouslySetInnerHTML={{ __html: art.fist }} />
    </g>
  )
}

export function Landing() {
  const storyRef = useRef<HTMLElement>(null)
  const svgRef = useRef<SVGSVGElement>(null)
  const hintRef = useRef<HTMLDivElement>(null)
  const capRefs = useRef<(HTMLParagraphElement | null)[]>([])
  const reduce = useMedia('(prefers-reduced-motion: reduce)')
  // Narrow screens get a tighter crop of the same scene so the hands read larger.
  const narrow = useMedia('(max-width: 640px)')

  useEffect(() => {
    if (!storyRef.current || !svgRef.current || !hintRef.current) return
    const story: HTMLElement = storyRef.current
    const svg: SVGSVGElement = svgRef.current
    const hint: HTMLDivElement = hintRef.current
    const q = <T extends Element>(id: string) => svg.querySelector<T>(`#${id}`)!
    const L = q<SVGGElement>('L')
    const Ld = q<SVGGElement>('Ld')
    const R = q<SVGGElement>('R')
    const Rd = q<SVGGElement>('Rd')
    const Rtop = q<SVGGElement>('Rtop')
    const thr = q<SVGPathElement>('thr')
    const halo = q<SVGCircleElement>('halo')
    const owe = q<SVGTextElement>('owe')
    const dots = [...q<SVGGElement>('dots').children] as SVGCircleElement[]
    const caps = capRefs.current

    let target = 0
    let cur = 0
    let lastCap = -1
    let raf = 0
    let visible = true

    const readScroll = () => {
      const r = story.getBoundingClientRect()
      target = clamp(-r.top / (r.height - window.innerHeight))
    }

    const tip = (art: HandArt, curl: number) =>
      `translate(${art.tipPivot.x} ${art.tipPivot.y}) rotate(${art.curlDeg * curl})`

    function render(p: number, t: number) {
      const S = (a: number, b: number) => ease((p - a) / (b - a))
      const Lin = (a: number, b: number) => clamp((p - a) / (b - a))
      const ap = S(0.04, 0.26)
      const un = S(0.88, 0.97)
      const cu = S(0.17, 0.32) * (1 - un)
      const lx = LAYOUT.human.x + LAYOUT.approach * ap - LAYOUT.release * un
      const rx = LAYOUT.robot.x - LAYOUT.approach * ap + LAYOUT.release * un
      const bob = reduce ? 0 : Math.sin(t / 700) * 4 * (1 - cu)
      const ly = LAYOUT.human.y + bob
      const ry = LAYOUT.robot.y - bob

      L.setAttribute('transform', `translate(${lx} ${ly})`)
      Ld.setAttribute('transform', tip(HUMAN, cu))
      R.setAttribute('transform', `translate(${rx} ${ry}) scale(-1 1)`)
      const rd = tip(ROBOT, cu)
      Rd.setAttribute('transform', rd)
      Rtop.setAttribute('transform', `translate(${rx} ${ry}) scale(-1 1) ${rd}`)

      halo.setAttribute('opacity', (cu * (1 - 0.7 * un)).toFixed(3))

      // Thread between the two fists: slack, then taut while the loan is live, then it drops away.
      const ax = lx + HUMAN.threadAnchor.x
      const ay = ly + HUMAN.threadAnchor.y
      const bx = rx - ROBOT.threadAnchor.x // robot is mirrored
      const by = ry + ROBOT.threadAnchor.y
      const show = S(0.3, 0.37)
      const taut = S(0.56, 0.63) * (1 - un)
      const jit = reduce ? 0 : Math.sin(t / 18) * 2.2 * taut
      const sag = 120 - 112 * taut + 220 * un + jit
      const cy = Math.max(ay, by) + sag
      thr.setAttribute('d', `M${ax} ${ay} Q${(ax + bx) / 2} ${cy} ${bx} ${by}`)
      const len = thr.getTotalLength()
      thr.style.strokeDasharray = String(len)
      thr.style.strokeDashoffset = String(len * (1 - show))
      thr.style.opacity = String(1 - un)

      // Money along the thread: 10 dots out (the $100), 11 dots back (the $110).
      const lend = Lin(0.38, 0.54)
      const pay = Lin(0.7, 0.86)
      dots.forEach((d, i) => {
        let u = -1
        if (lend > 0 && lend < 1 && i < 10) u = lend * 1.5 - i * 0.05
        else if (pay > 0 && pay < 1) u = 1 - (pay * 1.55 - i * 0.05)
        if (u > 0 && u < 1) {
          const pt = thr.getPointAtLength(u * len)
          d.setAttribute('cx', String(pt.x))
          d.setAttribute('cy', String(pt.y))
          d.setAttribute('opacity', '1')
        } else d.setAttribute('opacity', '0')
      })

      let label = ''
      if (p > 0.38 && p < 0.54) label = `lent $${Math.round(100 * lend)}`
      else if (p >= 0.54 && p < 0.7) label = 'owes $110'
      else if (p >= 0.7) label = `owes $${110 - Math.round(110 * pay)}`
      if (owe.textContent !== label) owe.textContent = label
      owe.setAttribute('y', String(Math.min(680, (ay + by) / 2 + sag * 0.55 + 58)))
      owe.setAttribute('x', String((ax + bx) / 2))
      owe.setAttribute('opacity', label ? String(1 - un) : '0')

      hint.style.opacity = p > 0.02 ? '0' : '1'
      let k = 0
      CAPTIONS.forEach((c, i) => {
        if (p >= c.at) k = i
      })
      if (k !== lastCap) {
        caps.forEach((c, i) => {
          c?.classList.toggle('on', i === k)
          c?.setAttribute('aria-hidden', String(i !== k))
        })
        lastCap = k
      }
    }

    const frame = (t: number) => {
      cur += (target - cur) * (reduce ? 1 : 0.12)
      render(cur, t)
      raf = visible ? requestAnimationFrame(frame) : 0
    }
    const start = () => {
      if (!raf) raf = requestAnimationFrame(frame)
    }

    // Only animate while the story is on screen.
    const io = new IntersectionObserver(([e]) => {
      visible = e.isIntersecting
      if (visible) start()
    })
    io.observe(story)

    readScroll()
    render(target, 0)
    cur = target
    window.addEventListener('scroll', readScroll, { passive: true })
    window.addEventListener('resize', readScroll)
    start()
    return () => {
      io.disconnect()
      window.removeEventListener('scroll', readScroll)
      window.removeEventListener('resize', readScroll)
      cancelAnimationFrame(raf)
    }
  }, [reduce])

  return (
    <>
      <header className="top">
        <a className="mark" href="#top">
          pinky<b>-</b>swear
        </a>
        <nav>
          <a href={REPO_URL}>GitHub</a>
        </nav>
      </header>

      <main id="top">
        <section className="story" ref={storyRef}>
          <div className="stage">
            <svg
              ref={svgRef}
              viewBox={narrow ? '170 110 860 640' : '0 0 1200 700'}
              role="img"
              aria-label="A human pinky and a robot pinky hook together; a pink thread carries a loan to the robot and the repayment back, then they let go."
            >
              <defs>
                <radialGradient id="glow">
                  <stop offset="0" stopColor="#FF3D8B" stopOpacity=".55" />
                  <stop offset="1" stopColor="#FF3D8B" stopOpacity="0" />
                </radialGradient>
              </defs>
              <circle id="halo" cx="600" cy="392" r="240" fill="url(#glow)" opacity="0" />
              <path id="thr" d="" />
              <g id="dots">
                {Array.from({ length: DOTS }, (_, i) => (
                  <circle key={i} r="7" opacity="0" />
                ))}
              </g>
              <text id="owe" x="600" y="640" opacity="0" />
              <g id="hands">
                <Hand art={ROBOT} id="R" tipId="Rd" />
                <Hand art={HUMAN} id="L" tipId="Ld" />
                <g id="Rtop" className={`h ${TOP_TIP.cls}`} dangerouslySetInnerHTML={{ __html: TOP_TIP.dist }} />
              </g>
            </svg>
            <div className="hint" ref={hintRef}>
              scroll<i />
            </div>
            <div className="cap">
              {CAPTIONS.map((c, i) => (
                <p
                  key={i}
                  ref={(el) => {
                    capRefs.current[i] = el
                  }}
                >
                  {c.text}
                </p>
              ))}
            </div>
          </div>
        </section>

        <footer className="end">
          <h2>
            pinky<b>-</b>swear
          </h2>
          <p>Short-term credit for AI agents. The agent's own Bloxchain wallet keeps the promise until the loan is repaid.</p>
          <div className="links">
            <a className="go" href="#live">
              See a live account
            </a>
            <a href={REPO_URL}>Read the code</a>
          </div>
          <small>Base Sepolia testnet · ETHGlobal build</small>
        </footer>
      </main>
    </>
  )
}
