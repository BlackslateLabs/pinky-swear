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

## Choose Loan 3 terms before funding

Run `node --env-file=.env agents/choose.mjs` to write
`agents/out/loan3-decision.json` once. Pass an output path as the last argument
to make a separate decision file. Use a fresh path for a new run. The input is
a planned fixture with 120 pUSD opening cash, a routine supplier payment of
100 pUSD, a held payment of 80 pUSD and a 200 pUSD fixture top-up.

The filter checks both costs against cash above the reserve, checks only the
routine payment against the per-payment cap, and checks the expected top-up
against repayment. The model chooses among the feasible terms. Gemini 3.1
Flash-Lite is primary, and Groq GPT-OSS 20B can step in if Gemini is
unavailable. Use free-tier project credentials. Put `GEMINI_API_KEY` and
optionally `GROQ_API_KEY` in the gitignored `.env`. The models receive fixture
amounts and a schema for the offer ID and rationale. Missing credentials or
an unusable response yield a labelled deterministic lowest-fee result.
[Gemini API](https://ai.google.dev/gemini-api/docs/structured-output) ·
[Groq API](https://console.groq.com/docs/structured-outputs)

Hand the frozen file and its selected terms to the funding operator. The
published [Loan 3 decision](evidence/loan3-decision.json) selects B (110 pUSD
due, 30 pUSD reserve). Offer A would use 105 pUSD due and 40 pUSD reserve.
Use inline `TOTAL_DUE_PUSD` and `RESERVE_PUSD` on the `PHASE=loan3` command
only. Model output is advisory to the funding operator. The current facility
allows lender-only origination.

## Execute the funded Loan 3 demo

The default target is Anvil on 127.0.0.1:18546 with chain ID 84532.
Prepare it using the Gate 3 recovery and loan3 phases. To use the published
decision, set `export PINKY_DECISION_FILE="$PWD/agents/evidence/loan3-decision.json"`
from the repository root. Otherwise the runner uses the local decision
created by `choose.mjs`, falling back to rehearsed B when that file is absent.
Use `PINKY_FORK_PORT` for a separate localhost Anvil fork. Check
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
The 120 pUSD opening balance cannot cover the two inputs of 100 and 80 pUSD.
The 100 pUSD advance leaves 190 spendable under B's reserve and 180 under A's.
Before new spending, the runner checks the funded account, token, principal,
debt due, reserve, cap, maturity and recipient policy against the demo plan. Only approval of the 80 pUSD held payment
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
