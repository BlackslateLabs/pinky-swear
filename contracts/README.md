# contracts/

Foundry project for pinky-swear. Owner: Suparno (see `docs/CLAUDE.md`).

## Setup

```bash
cd contracts
npm install                                    # @bloxchain/contracts 2.0.0 + OpenZeppelin 5.6.1
git clone --depth 1 https://github.com/foundry-rs/forge-std lib/forge-std
forge build                                    # solc 0.8.35, via_ir, evm osaka (matches the Bloxchain catalog)
```

## Tests

```bash
export BASE_SEPOLIA_RPC_URL=https://sepolia.base.org
forge test -vv                                 # *.fork.t.sol fork live Base Sepolia (real factory + account bytecode)
```

Fork tests warp time. They are fork evidence, never live elapsed-time evidence.

## What's here

| File | What |
|---|---|
| `src/RecoverySwitch.sol` | Immutable latch. The borrower's account flips it for itself by executing the pre-queued, 1-day time-locked request. One precondition for default collection; never the only one. |
| `script/Gate1.s.sol` | Configures a freshly minted official BasicAccount and queues the protected recovery request. |
| `test/Gate1.fork.t.sol` | Who can and cannot approve/cancel that request, before and after release. |

Live addresses and tx hashes: [`../deployments/base-sepolia.json`](../deployments/base-sepolia.json).
