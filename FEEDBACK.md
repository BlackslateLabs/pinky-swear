# Builder feedback: Bloxchain

From building [pinky-swear](README.md) for ETHGlobal Agentic Markets (5–6 Dec 2026).

**What we built on:**
- `@bloxchain/contracts` 2.0.0 (Solidity source identical to Bloxchain-Protocol `a7fd898`).
- `@bloxchain/sdk` 2.0.2: our payment SDK signs, submits and verifies through it.
- The official catalog `createx-v1.1.0` on Base Sepolia (84532).
- Two `BasicAccount` clones minted from the official `BasicFactory`.

**What we did with it:** an AI-agent business borrows working capital, and its own BasicAccount enforces the loan's rules:
- Our `Controller` becomes the account's sole broadcaster and checks every payment.
- A 24-hour recovery request is queued before the loan, and the borrower can't cancel it.
- The lender can collect at most what is owed.

Every claim below comes from something we actually did. Transaction links are on [Base Sepolia BaseScan](https://sepolia.basescan.org), and every hash is in [`deployments/base-sepolia.json`](deployments/base-sepolia.json).

## What worked well

- **Time-locked requests are a real enforcement primitive.**
  - We queue a request on the borrower's account that, after 24 hours, flips a switch the lender needs before it can collect.
  - Fork tests against the real factory and account bytecode show that the owner, the recovery address, the broadcaster and a stranger all fail to cancel it, and that the lender can't approve it early on the direct path. (The meta-tx path skips the lock, see friction 2, so our Controller, the only broadcaster, has no route for that.)
  - That gave us lender protection without changing a single line of BasicAccount.
- **The broadcaster role is a clean choke point.**
  - Making our Controller the sole broadcaster added a policy layer (allowed recipients, routine cap, cash reserve, repayment accounting) on top of an unmodified official account.
  - The setup wallet stopped being a broadcaster. A valid, borrower-signed payment it then pushed straight to the account was refused: [b03](https://sepolia.basescan.org/tx/0x040580a6aafb61e0fc2f5b4e14fe35831747985170ffe5a26eb7e454a6994313).
- **Escape attempts are visible, and slow while the broadcaster is controlled.**
  - Replacing the broadcaster directly is itself a 24-hour request ([a03](https://sepolia.basescan.org/tx/0xe981322cc6e93fee493efccff3623bf6cbc733887933e8a1967b3c380e58bf62)).
  - The pending record let our facility treat the attempt as an objective default trigger ([a06](https://sepolia.basescan.org/tx/0xd34065ea959fabe8529d5a8274f253acdc26ee4ac235c167b5744ea1c01f936a)) while the lender's recovery matured.
  - The owner can withdraw the request at once with `updateBroadcasterCancellation`.
- **`@bloxchain/sdk` meant we wrote no signing or receipt-parsing code of our own.**
  - A borrower's payment is built and signed with `MetaTransactionSigner.createSignedMetaTransactionForNew`, which uses the account's own `generateUnsignedMetaTransactionForNew` and checks that the signature recovers to the borrower.
  - Review requests go through `GuardController.executeWithTimeLock`, which simulates before it sends.
  - After every relay, `assertInnerSuccess` confirms the account's own record is COMPLETED, and `txIdFromReceipt` gives the record id. A successful outer transaction alone proves nothing.
  - `explainError` with `ALL_ERROR_ABI` names refusals even when they arrive wrapped.
- **Provenance is checkable.** `official-deployed-addresses.json` plus `isClone` let our dashboard prove that both accounts are official factory clones, not look-alikes.

## Friction, with suggestions

### 1. Approving a stored request must match the stored record exactly

**What happened:** an approval meta-tx for an existing request has to match the stored record field for field. That includes `releaseTime`, which is fixed by the block that mined the request.
- Our first live simulation built the request and its approval in one Foundry script.
- The approval was signed over the pre-run's simulated `releaseTime`.
- It reverted with `MetaTxRecordMismatchStoredTx(11)` on A and `(10)` on B ([preflight notes](deployments/evidence/gate2-preflight.md)).

**What we did:** split every request-then-approve flow into two invocations. The second one reads the mined record and signs exactly that.

**Suggestion:**
- Say this up front in the meta-tx docs: "build approvals from the mined record, never from a simulation".
- Name `releaseTime` in the error, or include the expected record hash in it.
- `@bloxchain/sdk` already has the right tool (`MetaTransactionSigner.createUnsignedMetaTransactionForExisting(txId, …)`). We found it only after hitting this in Foundry. The contracts docs could point Solidity and script users at the same pattern.

### 2. The meta-tx path skips the time lock: what that means when a contract is the broadcaster

**What happened:** `EngineBlox._txApprovalWithMetaTx` intentionally does not enforce `releaseTime`.
- Bloxchain documents this well. The README has a "Signed paths skip the time lock" callout and an FAQ entry ("Are meta-transactions timelocked?"), and WHITEPAPER §3.3 explains why direct delay and meta authorization are different policies.
- We read it and designed around it. The point below is the consequence for an app like ours, not a missing doc.
- An authorized signer's approval, relayed by a broadcaster, completes a "24-hour" request at once. A dashboard that shows "completes in 23h" is only telling the truth if the broadcaster path is controlled.

**What it means for apps that put a contract in the broadcaster seat:**
- The time lock binds the direct path only. On the meta path the real limits are who can sign and who can broadcast.
- So the broadcaster contract's own checks become the policy for everything that arrives by meta-tx, including owner governance.
- Nothing in the account stops a signed governance approval from skipping the delay. The broadcaster has to refuse it.

**How our Controller compensates:**
- It refuses governance relays while a loan is active, with `CovenantActive`: [a04](https://sepolia.basescan.org/tx/0x14fbbbead5765e5e64b7ea7ba3f24e86051e0d044a529c578e91fbe7eb272b35).
- Once the loan is repaid, the same path is a feature: the owner's signed approval removed the rules from account B straight away ([b13](https://sepolia.basescan.org/tx/0x8b6225612b9a8842b6d0f62557cc51354f4d5076e3f47a8948a273c6d7b5b7cf)).

**Suggestion:** add a short note to the contract-as-broadcaster examples: "if the broadcaster is a contract, it decides which signed requests may be relayed; the account's time lock will not." That is the step we had to work out for ourselves.

### 3. Two key reads are role-gated, which costs friction but buys no privacy

**What happened:** `getTransaction` and `getPendingTransactions` call `_validateAnyRole()`.
- A dashboard or monitor therefore has to `eth_call` with `from` set to a role holder. We use the lender's address.
- `eth_call` doesn't authenticate `from`, so anyone can do the same.
- The gate adds work for honest tooling and hides nothing.

**Suggestion:** `@bloxchain/sdk` handles this with the `readAs` argument on its account classes, which we now use. Raw viem or `cast` users still hit a bare revert first. Either make these reads public, or name `readAs` / the `from` workaround in the revert docs. Pending requests are exactly what a counterparty wants to watch.

### 4. `TransactionEvent` is the right event; say so in the integration guide

**What happened:** we first assumed we'd have to decode the generic `ComponentEvent` to follow requests. In fact `TransactionEvent` has `txId`, function selector and requester all indexed, and `@bloxchain/sdk` ships `ENGINE_BLOX_EVENTS_ABI` and `txIdFromReceipt` for it, which we now use. We found both by reading source, not docs.
- The public Base Sepolia RPC limits `eth_getLogs` to 200 blocks per call (about 40 seconds of chain).
- So event history still has to come from an indexer or from stored hashes.
- Our tooling reads state directly and uses events only to explain it.

**Suggestion:** a short "watching an account" section that names `TransactionEvent` for the request lifecycle and `ComponentEvent` for configuration changes, with a decoder for `ComponentEvent.data` in `@bloxchain/sdk`.

### 5. Only the owner can mint its own account

**What happened:** `BasicFactory` reverts with `RestrictedOwner` unless the caller is the new account's owner. That's documented in the factory's NatSpec, but we expected a deployer wallet to set accounts up. The owner key had to hold gas and send the creation itself.

**Suggestion:** for platforms that onboard many agents, a mint-for path authorized by the owner's signature.

### 6. Two small SDK sharp edges

**A chain-typed client doesn't fit.** A viem `PublicClient` created with `chain: baseSepolia` carries the OP-stack transaction formatters. It isn't assignable to the SDK's `PublicClient` parameter, so TypeScript rejects passing it to `SecureOwnable`, `GuardController` or `MetaTransactionSigner`. It works at runtime, but we needed a cast.

**Suggestion:** type the constructor parameter as `PublicClient<Transport, Chain | undefined>`, or as viem's base `Client`.

**Two `createMetaTxParams` with different deadlines.**
- `MetaTransactionBuilder.createMetaTxParams` takes an **absolute** deadline and defaults the nonce to 0.
- The account classes' `createMetaTxParams` takes a **duration** and lets the contract fill in the nonce.

The JSDoc says so, but the names invite mixing them up. We use the class version so the chain sets nonce and deadline.

**Suggestion:** give one of them a distinct name (for example `createMetaTxParamsAt`).

### 7. Three things we hit hardening the agent's error handling

Our SDK must never report a network failure as "the contract refused", because the agent would then act on a refusal that didn't happen. Making that distinction ran into three things in `@bloxchain/sdk` 2.0.2:

**Read reverts lose their decoded name.** In `executeReadContract` ([`BaseStateMachine.tsx`](https://github.com/PracticalParticle/Bloxchain-Protocol/blob/a7fd898759a3c3e39256caada302718494696967/sdk/typescript/contracts/core/BaseStateMachine.tsx#L262-L280)), the decoded `new Error("Name(args)")` is thrown *inside* the same `try` whose `catch (decodeError)` rethrows the original error. So a successful decode is always discarded, and the caller gets the raw viem error.

**Suggestion:** move the `throw` out of the `try`, or route reads through `handleViemError` like writes.

**Write errors are plain objects.** `enhanceViemError` builds an object literal ([`viem-error-handler.ts`](https://github.com/PracticalParticle/Bloxchain-Protocol/blob/a7fd898759a3c3e39256caada302718494696967/sdk/typescript/utils/viem-error-handler.ts#L124)), and `handleViemError` throws it. `instanceof Error` and viem's `BaseError.walk` both miss it, so generic revert detection fails until you unwrap `originalError`. Also, with `simulationMode: 'strict'`, a failed pre-flight simulation and a failed send reach the caller in the same shape. Only the first guarantees nothing was broadcast.

**Suggestion:** throw a `BloxchainError extends Error` carrying the same fields, plus a `stage: 'simulate' | 'send'`.

**Reads can't be pinned to a block.** The getters (`owner()`, `getBroadcasters()`, `getTransaction()`, …) call `client.readContract` without a `blockNumber`. A consistent snapshot of an account (roles, grants, pending requests, balance) therefore needs a client wrapper that injects one. That's what our keyless [`sdk/roles.ts`](sdk/roles.ts) and [`sdk/verify.ts`](sdk/verify.ts) do.

**Suggestion:** an optional `{ blockNumber }` on reads, or a `.at(blockNumber)` view of each wrapper.

## A pattern worth documenting

A time-locked request's target and calldata are fixed when it's queued. We needed the recovery clock running a day before the loan contracts were final.
- So the request points at a tiny immutable [`RecoverySwitch`](contracts/src/RecoverySwitch.sol) (`activate(loanId)`), not at the facility.
- The facility then requires *switch active* **and** an objective trigger (overdue, or an escape attempt).
- This let us redeploy the facility and controller without restarting a 24-hour clock.

A short "indirection for long time locks" note would save others the same lost day.

## Following a loan from the borrower and monitor

**Reading a request.** We used the published BasicAccount ABI with viem. For
each pending ID we read the full record as the lender at the same block. A
recovery alert checks the target, selector and decoded loan ID as well as the
operation type. This matters because account A has three recovery requests.
A small read-only example showing the caller address, block number and nested
`params` fields together would help developers reproduce this without a key.

**Recognizing release.** After loan 2 was repaid, the owner restored the setup
broadcaster. The controller disappearing is expected in that state. During
loan 1, a pending broadcaster change is an escape alert. A monitoring example
that joins the account's broadcaster list with application state would explain
why the same governance operation can have different meanings over time.

**Following a reviewed payment.** A request can disappear from the pending
list after either cancellation or execution. Our borrower keeps the returned
account request ID and reads its terminal status before continuing. An SDK
example that follows a request from receipt to final status would be useful,
especially when the monitor restarts between those steps.


## Temporary creditor authority after settlement

The Loan 3 borrower uses Gemini 3.1 Flash-Lite for the commercial choice,
with Groq GPT-OSS 20B available when Gemini is unavailable. Deterministic code
selects the eligible offers and checks funded terms. The BasicAccount and
Controller remain the authority for payments. [Decision record](agents/evidence/loan3-decision.json)

For the earlier Loan 2 release, the owner removed the Controller as
broadcaster. The lender still has the `PINKY_CREDITOR` role, and the facility
still has unlimited pUSD allowance. The repaid loan is ineligible for
collection. Origination needs the owner to put the Controller back as sole
broadcaster. [Account B role snapshot](deployments/evidence/roles-B.json)

| Role on released B | Member | Relevant permission |
|---|---|---|
| `OWNER_ROLE` | Borrower owner | Account governance, including broadcaster changes |
| `BROADCASTER_ROLE` | Setup relayer | Relay approved account operations |
| `RECOVERY_ROLE` | Separate recovery wallet | Ownership recovery |
| `PINKY_OPERATOR` | Borrower signer | Request and sign pUSD transfers |
| `PINKY_CREDITOR` | Lender | Cancel pUSD transfers, sign their approval, request and approve `RecoverySwitch.activate(loanId)` |

We removed the temporary token `approve` grant and allowlist entry in setup.
What is the recommended governed settlement sequence for revoking the
creditor role and clearing the facility allowance? Can the owner couple both
updates to settlement while keeping the token approval authority limited to
the single cleanup call?
