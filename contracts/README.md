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
| `src/interfaces/IPinky.sol` | `IPinkyFacility` / `IPinkyController`: the read surface frozen in `docs/INTERFACES.md` §1. |
| `src/TestToken.sol` | "Pinky Test USD" (pUSD), 6 decimals, plain OZ ERC-20. **Test token, no value.** Only the deployer can mint. |
| `src/CreditFacility.sol` | Loans: originate (after the controller verifies the account), repay, objective default (`markOverdue`, `markEscape`), capped `collect`. |
| `src/Controller.sol` | The account's **sole broadcaster**. Relays borrower-signed routine payments that meet the covenant, lender-signed approvals of sensitive payments, and owner governance only when no loan is active. |
| `script/Gate2.s.sol` | Deploys token + facility + controller, then adopts the controller on existing Gate-1 accounts without touching their pending recovery requests. |
| `test/Gate2.fork.t.sol` | Runs Gate2 against the **live** accounts A and B on a fork with the real role keys, then attacks it. |

## Gate 2 fork tests (need the real role keys)

```bash
cd contracts
set -a; source ../.env; set +a                 # role keys are read at runtime only
forge test --match-path test/Gate2.fork.t.sol  # ~6 min: every test re-forks + re-adopts
```

## Gate 2 live adoption (Suparno only; sends real transactions)

Two invocations. The owner's approval of the broadcaster swap must sign the **mined** request
record (its `releaseTime` comes from the request's block), so it can't be built in the same run.

```bash
cd contracts
set -a; source ../.env; set +a
export SWITCH=0xac86765ee9aB9eC3ae5bD6d507a0Dc006300Bd9A
export ACCOUNTS=0x6ed239A73eb39b294Fc3f1d4CE40E26945538F36,0xbE4Ca2CFB1006c291FE21eF3c9B44852E6E425F5

# 1. deploy + configure accounts + REQUEST broadcaster update (simulate first: drop --broadcast)
forge script script/Gate2.s.sol:Gate2 --sig "run()" --rpc-url "$BASE_SEPOLIA_RPC_URL" --broadcast --slow

# check: each account has exactly one pending BROADCASTER_UPDATE (setup -> controller)

# 2. approve it from the stored record (simulate first: drop --broadcast)
export CONTROLLER=<Controller address printed by step 1>
forge script script/Gate2.s.sol:Gate2 --sig "finish()" --rpc-url "$BASE_SEPOLIA_RPC_URL" --broadcast --slow
```

Until step 2 lands, origination is refused (`ConflictingPending`), which is the safe failure mode.

## Gate 3 live runbook

`script/gate3.sh` runs one `Gate3.s.sol` step per call; live steps are recorded into `../deployments/` automatically, fork runs never. Rehearse on `anvil --fork-url https://sepolia.base.org --port 18546` first (`RPC=http://127.0.0.1:18546`).

| `PHASE=` | Step | What |
|---|---|---|
| `today`, `tomorrow`, `release`, `loan3` | `a01`..`a15`, `b01`..`b13` | The original runbook (see the header of the script) |
| `approve SID=<id>` | `a16-approve-held-payment` | Lender signs an approval of the stored held payment (a review request); the deployer relays it through the controller. It completes and the reserve is re-checked. |
| `cancel SID=<id>` | `a17-cancel-held-payment` | Lender cancels the held payment on the account; the controller publishes it. |
| `topup` | `a18-fixture-customer-pays` | **Fixture**: the deployer mints 200 pUSD to A, standing in for a customer. Not revenue. |
| `vendorcheck` | `a20-approved-vendor-still-not-routine` | Run after `approve`: the agent signs a routine 10 pUSD payment to the vendor whose held payment was just approved. The controller still refuses it with `RecipientNotAllowed`, so approving one payment does not make the vendor a routine recipient. Sent as a refused transaction (recorded as `--expect reverted`). `LOANID` defaults to 3; `VENDOR=0x…` overrides the vendor (default `NEW_VENDOR_ADDRESS`). |
| `sandbox` | `a19-originate-sandbox-loan4` | Loan 4 on A, bound to A's spare recovery request 5, due 30 days after the chain's clock, with the reserve set so exactly 50 pUSD is spendable (so the cap and the reserve each refuse on their own). Stays open as a long-lived sandbox loan. |

`sandbox` needs loan 3 REPAID (one active loan per account) and no pending request on A except recovery activations, so every held payment must be approved or cancelled first. It dry-runs `checkOriginationReady` and names the blocker before sending anything.

ABIs for the `sdk/`, `web/`, `agents/` and `monitor/`: `../deployments/abi/<Contract>.json` (regenerate with `node script/export-abis.mjs` after `forge build`).

Live addresses and tx hashes: [`../deployments/base-sepolia.json`](../deployments/base-sepolia.json).
