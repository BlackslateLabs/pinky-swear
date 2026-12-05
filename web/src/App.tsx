import { lazy, Suspense, useEffect } from 'react'
import { useHash } from './hooks'
import { Landing } from './landing/Landing'

// The live page carries viem and the Bloxchain ABIs; load it only when visited.
const Live = lazy(() => import('./live/Live'))

/** Two views, routed by hash: `#live` is the chain status page, anything else is the story. */
export default function App() {
  const route = useHash() === 'live' ? 'live' : 'story'
  // Each view starts at its top (the story is scroll-driven, so a leftover offset would skip scenes).
  useEffect(() => {
    window.scrollTo(0, 0)
  }, [route])
  return route === 'live' ? (
    <Suspense fallback={null}>
      <Live />
    </Suspense>
  ) : (
    <Landing />
  )
}
