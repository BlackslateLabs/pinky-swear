import { lazy, Suspense, useEffect } from 'react'
import { useHash } from './hooks'
import { Hero } from './landing/Hero'

// The live page carries viem and the Bloxchain ABIs; load it only when visited.
const Live = lazy(() => import('./live/Live'))

/** Two views, routed by hash: `#live` (and its pages, `#live/<page>`) is the chain status site, anything else is the hero. */
export default function App() {
  const h = useHash()
  const route = h === 'live' || h.startsWith('live/') ? 'live' : 'home'
  // Each view starts at its top.
  useEffect(() => {
    window.scrollTo(0, 0)
  }, [route])
  return route === 'live' ? (
    <Suspense fallback={null}>
      <Live />
    </Suspense>
  ) : (
    <Hero />
  )
}
