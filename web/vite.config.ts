import react from '@vitejs/plugin-react'
import { defineConfig, loadEnv, type Plugin } from 'vite'

/**
 * Vite does not serve /api, so for `npm run dev` this serves the sandbox function
 * (api/simulate.ts) locally. It bundles server/handler.ts once when the dev server starts
 * (restart after editing server/ or ../sdk). Keys come from web/.env.local, never from git:
 *   BORROWER_SIGNER_PRIVATE_KEY=0x…   SANDBOX_LOAN_ID=4   BASE_SEPOLIA_RPC_URL=…  (last two optional)
 * Without them /api/simulate answers 503 and the page shows its "not available" message.
 */
function devApi(): Plugin {
  return {
    name: 'pinky-dev-api',
    apply: 'serve',
    configureServer(server) {
      const env = loadEnv(server.config.mode, server.config.root, '')
      for (const k of ['BORROWER_SIGNER_PRIVATE_KEY', 'SANDBOX_LOAN_ID', 'BASE_SEPOLIA_RPC_URL']) {
        if (env[k] && !process.env[k]) process.env[k] = env[k]
      }
      type Handler = (req: unknown, res: unknown) => Promise<void>
      let loaded: Promise<Handler> | undefined
      const load = () =>
        (loaded ??= (async () => {
          const { buildApi } = await import('./scripts/build-api.mjs')
          await buildApi()
          const mod = await import(new URL('./server/dist/simulate.mjs', import.meta.url).href)
          return mod.default as Handler
        })())
      server.middlewares.use('/api/simulate', (req, res) => {
        load().then((h) => h(req, res), (err) => {
          console.error('dev api failed to build:', err instanceof Error ? err.message : err)
          res.statusCode = 500
          res.end(JSON.stringify({ ok: false, error: 'the dev api failed to build, see the terminal' }))
        })
      })
    },
  }
}

// The dashboard imports ../deployments/base-sepolia.json at build time,
// so the dev server must be allowed to read one level up.
export default defineConfig({
  plugins: [react(), devApi()],
  server: { port: 5188, fs: { allow: ['..'] } },
  preview: { port: 5189 },
})
