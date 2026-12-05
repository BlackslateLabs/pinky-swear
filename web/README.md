# web

The pinky-swear site: the Signal hero (`#`) and a live chain status page (`#live`).

```sh
npm install
npm run dev     # http://localhost:5188
npm run build
npm run lint
```

- Addresses come only from `../deployments/base-sepolia.json`; state comes only from Base Sepolia (`https://sepolia.base.org`), read with viem.
- Read-only. No keys, no wallet, no transactions. Role-gated Bloxchain getters are `eth_call`ed with `from` = the lender address (see `accessControl.note`).
- Hero design: section 3 (Signal) of `design-reference/hero-previews.html`.
