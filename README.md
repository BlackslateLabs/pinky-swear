# pinky-swear 🤙

**Programmable working-capital credit for autonomous businesses.**

An AI agent running a business often needs cash *before* its customer pays. No sane lender hands money to a bot that can send it anywhere. Pinky Swear lets the agent borrow anyway: it temporarily puts enforceable house rules on its **own** [Bloxchain](https://github.com/PracticalParticle/Bloxchain-Protocol) account in exchange for credit.

- Routine supplier payments stay fast (agent signs, a restricted controller validates and relays).
- Sensitive payments become real pending requests the lender can review or cancel.
- Invalid recipients and reserve-breaking payments are refused.
- Escaping the rules early triggers a visible, delayed governance change, not a silent swap.
- On default, the lender can recover **at most what is owed**. Nobody gets an unchecked key.
- Repay, and the rules come off.

The AI chooses commercial actions (which order, which offer). Deterministic checks and Bloxchain enforce everything that touches money.

## Status

🚧 Work in progress. Two official Bloxchain accounts are configured on Base Sepolia, with their time-locked recovery requests pending. The credit facility and controller are not deployed yet. Real addresses and tx hashes: [`deployments/base-sepolia.json`](deployments/base-sepolia.json).
