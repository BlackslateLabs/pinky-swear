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
4. Pass the intent to the team's SDK pay function when available. Display its
   actual result. This package never signs, broadcasts or reports settlement.
