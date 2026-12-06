# @pinky-swear/sdk

The only way an agent moves money. The agent says **what** it wants to pay. The SDK signs it with the borrower key and relays it through the pinky-swear Controller, which enforces the loan's rules. The result reports what actually happened on chain.

```ts
import { pay, readLoan } from "../sdk/index.ts";

const loan = await readLoan(3); // state, outstanding, reserve, routineCap, accountBalance, spendable, …
const r = await pay({ loanId: 3, recipient: supplier, amount: "50000000" }); // 50 pUSD (6 decimals)
// r.status === "COMPLETED"      → { txHash, bloxTxId }: paid, the account record is COMPLETED
// r.status === "REFUSED"        → { reason, txHash? }: e.g. "RecipientNotAllowed(0x…)", "OverRoutineCap(101000000, 100000000)",
//                                  "ReserveViolation(29999999, 30000000)", "ExceedsOutstanding(…)", "WrongLoanState(1)"
await pay({ loanId: 3, recipient: newVendor, amount: "25000000", review: true });
// → { status: "PENDING_REVIEW", txHash, bloxTxId }: a time-locked request that only the lender can approve or cancel
```

- **Dry runs, nothing sent.** `simulate(intent)` signs the borrower meta-tx exactly as `pay` does, but with a 120 s deadline, then `eth_call`s `Controller.relayPayment` from an address (no relayer key needed). It returns `{ verdict: "ALLOWED" | "REFUSED", reason?, block }`, never the signature or the meta-tx. Only contract reverts are `REFUSED`; network errors throw. `createPinky().simulateCollect(loanId)` dry-runs the lender's `CreditFacility.collect`, and `.simulateEscape(account)` dry-runs the owner's `Controller.relayGovernance` with an unsigned meta-tx (it must stop at `CovenantActive`, which is checked before any signature). The "Try to break it" page in `web/` is built on these.
- **Repayment:** pay the `CreditFacility` address. It goes through the fast path and is credited by the amount the facility actually received.
- **Refusals don't throw.** They return `REFUSED` with the decoded custom error. A refusal found in the dry run sends no transaction. One that reverts on chain returns `txHash` too. Malformed intents (bad address, non-integer amount) **do** throw, because they're programming errors.
- **Keys come from the environment and never from the agent.** `BORROWER_SIGNER_PRIVATE_KEY` signs. `RELAYER_PRIVATE_KEY` (default `DEPLOYER_PRIVATE_KEY`) pays gas to relay. `readLoan` needs no keys. `BASE_SEPOLIA_RPC_URL` is optional.
- **Bloxchain side:** `@bloxchain/sdk` 2.0.2.
  - `MetaTransactionSigner` builds and signs the borrower's request-and-approve meta-tx, and checks the signature recovers to the borrower.
  - `GuardController.executeWithTimeLock` files review requests.
  - `SecureOwnable` reads records as the lender (`readAs`).
  - `assertInnerSuccess` and `txIdFromReceipt` confirm what the account actually did.
  - `explainError` with `ALL_ERROR_ABI` names refusals.
- **Addresses** come from `deployments/base-sepolia.json`, and **ABIs** from `deployments/abi/` and `@bloxchain/contracts` 2.0.0.
- `review` is an additive field on `PaymentIntent` (INTERFACES.md §2).

```sh
npm ci
npm test            # unit tests: intent validation, refusal decoding
npm run typecheck   # tsc --noEmit
# every result type against an ACTIVE loan on a local fork (see the script header):
RPC=http://127.0.0.1:8546 node fork-check.ts
```
