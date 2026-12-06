# web

The pinky-swear site: the Signal hero (`#`) and a live chain status page (`#live`).

```sh
npm install
npm run dev     # http://localhost:5188
npm run build
npm run lint
```

- Addresses come only from `../deployments/base-sepolia.json`; state comes only from Base Sepolia (`https://sepolia.base.org`), read with viem.
- Read-only in the browser. No keys, no wallet, no transactions. Role-gated Bloxchain getters are `eth_call`ed with `from` = the lender address (see `accessControl.note`).
- Hero design: section 3 (Signal) of `design-reference/hero-previews.html`.

## Try to break it (the sandbox)

A visitor plays the agent and sees the deployed contracts' verdict for a payment. It is **simulation only**: every try is an `eth_call`, nothing is broadcast.

- The page (`src/live/Sandbox.tsx`) calls `POST /api/simulate` with `{ preset }` or `{ recipient, amount }` (amount in pUSD base units), and `GET /api/simulate` to learn whether the sandbox loan is open.
- The function's logic is `server/handler.ts` (env, rate limit, I/O) and `server/sandbox.ts` (validation, presets, plain-English errors, links to real refused txs). It calls `simulate`, `simulateCollect` and `simulateEscape` from `../sdk`. See the security notes at the top of `server/handler.ts`.
- **Bundling.** The handler imports `../../sdk` and `../../deployments`, outside this project's root directory, so Vercel's own function build cannot follow them. `npm run build` therefore bundles `server/handler.ts` with esbuild into `server/dist/simulate.mjs` (`scripts/build-api.mjs`), and `api/simulate.ts` re-exports it. That is why `@bloxchain/sdk` and `esbuild` are in this package.json.
- **Vercel env vars:** `BORROWER_SIGNER_PRIVATE_KEY` (the borrower test key, server only, never a `VITE_` name), `SANDBOX_LOAN_ID` (default `4`), and optionally `BASE_SEPOLIA_RPC_URL`. Without the key the function answers 503 and the page says the sandbox is not switched on. Until the sandbox loan is ACTIVE the page says it opens tonight.
- **Local dev.** `npm run dev` serves `/api/simulate` through a Vite middleware (it bundles the handler when the dev server starts; restart after editing `server/` or `../sdk`). Put the same variables in `web/.env.local` (git-ignored). Without them the page shows its "not available" message.
- `npm test` runs the validation, preset and rate-limit tests. `npm run typecheck:server` type-checks `server/` against the sdk.
