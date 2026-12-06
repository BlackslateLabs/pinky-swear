# Borrower and underwriter

Run `npm test` with Node 24+. Import the functions from `index.ts`.
All amounts are unsigned six-decimal token base units. Supply canonical checksummed
addresses and Unix seconds. The caller must verify the account configuration,
token, facility and approved suppliers before setting verified. Prices are demo
fixtures. Revenue is assumed collectible before repayment.

1. Call `underwrite(order, policy, now)` to generate terms.
2. Call `select(order, offers, now)`. Stop on null. The deterministic borrower
   chooses the lowest fee that supports a routine payment and full repayment
   from revenue. It reports modelDriven=false.
3. After funding, read the active loan, terms and balance from the chain. Match
   the funded account and terms to the selected offer. Call
   `payment(order, funded, loanId, currentBalance, active)` for a PaymentIntent.
4. Pass the intent to the team's SDK pay function. Display its
   actual result. This package never signs, broadcasts or reports settlement.

## Reproduce the decision

From the repository root install dependencies with `npm ci --prefix agents`
and `npm ci --prefix sdk`. Run `node agents/selection.mjs 67860499` to
rebuild evidence/selection.json at the recorded Base Sepolia block. Omitting
the block refreshes the transcript at the current head. The order is a replay
of the original 30 pUSD starting balance. Loan 3 starts with different cash.

## Execute the funded Loan 3 demo

The default target is Anvil on 127.0.0.1:18546 with chain ID 84532.
Prepare it using the Gate 3 recovery and loan3 phases. Check
`node agents/demo.mjs status fork`. Once ACTIVE, run the following from root.

```sh
node --env-file=.env agents/demo.mjs supplier fork
node --env-file=.env agents/demo.mjs refusal fork
node --env-file=.env agents/demo.mjs review fork
# Lender approves or cancels the printed request ID. Top up if needed to repay.
node --env-file=.env agents/demo.mjs repay fork
node agents/demo.mjs status fork
```

For the coordinated Base Sepolia run, replace the final argument with
`live`. Payment commands then use the SDK to submit real testnet transactions.
Loan 3 is a separate deterministic fixture. The 120 pUSD opening balance
cannot cover the two inputs of 100 and 80 pUSD. The 100 pUSD advance leaves
190 spendable after the reserve. Only approval of the 80 pUSD held payment
completes both fixture purchases. The historical Loan 2 replay is separate.

Capture the printed hashes for Suparno. The expected vendor refusal occurs
during simulation. A pending request exists in the BasicAccount even
when registration is unconfirmed. The monitor reads that queue directly.
If the SDK reports an unknown outcome, reconcile receipts and the queue
before retrying. Repay after confirmed review resolution and once the account
holds at least the outstanding amount.

Each step reserves its own ignored file under agents/out/<mode> before signing.
Use the same checkout throughout. If interrupted, reconcile the account,
receipts and local file before retrying. A reserved step blocks duplicate
execution in that checkout. Archive the fork directory when resetting Anvil.
