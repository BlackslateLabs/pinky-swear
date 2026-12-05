# Handoff to Kai (Priyanshu): agents + monitor

From: Suparno's side · 5 Dec 2026 · branch rules and log protocol are in [CLAUDE.md](CLAUDE.md).

## What's already true

- Two official Bloxchain accounts on Base Sepolia (A and B). Each has a time-locked recovery request pending. The demo requests mature **6 Dec, 17:16 IST**, and the rehearsal ones at 17:28. Everything is in `deployments/base-sepolia.json`.
- The credit facility, controller and test token are being built on Suparno's side right now. Their **read surface is fixed** in [INTERFACES.md](INTERFACES.md), so you can build against it today with a mock.
- **All frontend is Suparno's side.** Your work has no UI. The dashboard will consume your monitor output and show your agents' decisions.

## Your scope

### 1. `agents/`: borrower and underwriter (P1)

The demo scenario (handoff §2):
- A research business has a $200 customer order. It needs $100 of compute and holds $30.
- The underwriter offers two facilities:
  - **A:** $100 principal, $105 due, $50 reserve.
  - **B:** $100 principal, $110 due, $30 reserve.
- The borrower picks B, because A's reserve makes the $100 supplier payment impossible.

**Underwriter**
- A deterministic offer generator produces `Offer[]` (types in INTERFACES.md §2) from fixed inputs: order size, the borrower's balance, and the facility's verified account configuration.
- No made-up risk pricing. Fees are demo parameters.

**Borrower**
- Gets `Offer[]` plus its budget, and returns a `Selection` with a rationale.
- The model may choose. The arithmetic check (can it still pay the supplier and keep the reserve?) is plain code, and the rationale should cite it.
- After funding, it emits `PaymentIntent`s for supplier payments.

**Rules**
- Agents never hold keys for money actions and never build calldata.
- No generic "call any contract" tool.
- Every output says which parts were model-driven (`modelDriven`).

Hand-off point: Suparno's `sdk/` will expose:

```ts
pay(intent: PaymentIntent): Promise<PaymentResult>
```

Until it exists, stub it. Then swap in the real import.

### 2. `monitor/`: watch the accounts (P1)

- **Poll each account** in `deployments/base-sepolia.json`. Call `getPendingTransactions()` and `getTransaction(id)` with `from` set to the **lender address**; reads revert for callers without a role.
- **Flag escape attempts.** A pending `BROADCASTER_UPDATE` or `OWNERSHIP_TRANSFER` operation is an escape attempt. Report its `releaseTime` (the lender's intervention window).
- **Flag matured recovery requests.** A `PINKY_RECOVERY_ACTIVATE` request still `PENDING` after `releaseTime` has matured.
- **Watch the loans.** Once the facility address is filled in, watch its events too. Always confirm an event with a direct state read, since event forwarding is best effort.
- **Output** `MonitorEvent[]` (INTERFACES.md §3) over HTTP, or to a JSON file. Say which in the log.
- **Read-only.** The monitor sends no transactions.

### 3. ENS Connect (P2, only after the core demo works end to end)

Handoff §8. Don't start it until Suparno's side reports that Gate 3 has passed.

## Practicalities

- Get the handoff file and `.env` from Suparno privately. Use the shared wallets; don't generate new ones. You only need the RPC URL and **addresses**. Your code must not need any private key.
- TypeScript + viem is the default. Put each package in its own folder with its own `package.json`.
- Branches are `kai/<topic>`. Open a PR into `main`; only the humans merge. Prepend a log entry to `docs/PROGRESS-LOG.md` in each PR.
- **Timing:** recording happens after 17:30 IST on 6 Dec, and submission closes at 22:30 IST. Have agents and monitor working end to end against the live contracts by **~16:00 IST on 6 Dec**.
