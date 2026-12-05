# web

The pinky-swear site: a scroll story (`#`) and a live chain status page (`#live`).

```sh
npm install
npm run dev     # http://localhost:5188
npm run build
npm run lint
```

- Addresses come only from `../deployments/base-sepolia.json`; state comes only from Base Sepolia (`https://sepolia.base.org`), read with viem.
- Read-only. No keys, no wallet, no transactions. Role-gated Bloxchain getters are `eth_call`ed with `from` = the lender address (see `accessControl.note`).
- Hand art lives in `src/landing/hands.ts` (path strings + pinky pivots). Swap it there.
- Approved design: `design-reference/the-swear.html`.
