# Demo video script (target 3:15, hard limit 4:00)

For Suparno and Kai, recording on 6 Dec after the live run. The prize asks for a 2–4 minute video that shows **an allowed and a rejected action enforced on-chain**. Scene 3 includes mined examples of both.

**Have open before recording:**
- [the live dashboard](https://pinky-swear.blackslate.me/#live)
- a terminal in the repo root, after `npm ci --prefix sdk` and `npm ci --prefix agents`
- these BaseScan tabs, in order:
  1. [b05, paid the supplier](https://sepolia.basescan.org/tx/0xfe5f42de20463bce67900e6e4ce3b50810a1f4f50b9e297dc7e4bf3f8ffc2048) (Success)
  2. [b02, unknown recipient](https://sepolia.basescan.org/tx/0xa4da2e2cc516a58d211d061d4ca63df1ee4cac16c1db69f3aad69d8590985bbd) (Fail, `RecipientNotAllowed`)
  3. [a04, fast escape](https://sepolia.basescan.org/tx/0x14fbbbead5765e5e64b7ea7ba3f24e86051e0d044a529c578e91fbe7eb272b35) (Fail, `CovenantActive`)
  4. [b13, rules off after repayment](https://sepolia.basescan.org/tx/0x8b6225612b9a8842b6d0f62557cc51354f4d5076e3f47a8948a273c6d7b5b7cf) (Success)
  5. [b03, former broadcaster refused by BasicAccount](https://sepolia.basescan.org/tx/0x040580a6aafb61e0fc2f5b4e14fe35831747985170ffe5a26eb7e454a6994313) (Fail)
  6. a12 capped collection, a13 collection after close, a16 approved review and a20 vendor refusal, once their live receipts are recorded

Say "test token" once. The Loan 2 offer selection is a historical replay with deterministic demo inputs. The Loan 3 scene is a separate order fixture. Its two inputs cost 180 pUSD and the account starts with 120 pUSD before funding. The top-up represents a hypothetical customer payment.

**Before recording:** Suparno coordinates the live runbook, including held-payment approval, the vendor check and fixture funding. Kai captures the monitor snapshots, request ID and receipts. Use the same checkout for all borrower steps. If a transaction was already recorded, show its receipt or replay the video capture. Run the repay step only after approval or cancellation and once the account holds enough to cover the debt.

| # | Time | On screen | Say (roughly) |
|---|---|---|---|
| 1 | 0:00–0:20 | Landing page, then click "See it live" | "AI agents running a business need cash before their customer pays. No lender trusts a bot that can send money anywhere. Pinky Swear lets the agent borrow anyway: its own Bloxchain account keeps the promise." |
| 2 | 0:20–0:50 | `#live`, account A card: "controller only", the recovery countdown, "official clone" | "This is the agent's own BasicAccount, an official Bloxchain clone. For the loan, our controller is its only broadcaster, and a 24-hour recovery request was queued before the money went out. The borrower can't cancel it." |
| 3 | 0:50–1:40 | Loan 3 order inputs, recorded supplier payment and BaseScan tabs 1, 2 and 5 | "The two inputs cost 180 pUSD. The agent starts with 120. The advance funds both while keeping the reserve. The SDK signs the first payment through Bloxchain and the controller relays it. The policy refuses spending with a new vendor. BasicAccount also refuses a previously authorized broadcaster that tries to bypass the controller." |
| 4 | 1:40–2:15 | `#live` feed shows held request, then approval and vendor check (a16 and a20) | "The second payment is an 80 pUSD request to a new vendor. The creditor can approve that exact payment. The vendor still can't receive a routine transfer, as this failed transaction shows." |
| 5 | 2:15–2:50 | Feed: A's escape request, then BaseScan tab 3, then today's recovery and collections; tab 5 | "Trying to swap the controller out to escape is a visible 24-hour request, and the fast way through the controller is refused: CovenantActive. The attempt itself defaults the loan. Once recovery matured, the lender collected 30, then 80 against the 110 owed. The account kept 120 from the fixture top-up. A third collection was refused." |
| 6 | 2:50–3:15 | Loan 3 repayment receipt and zero debt; separate account B in tab 4 | "Loan 3 is repaid. On the earlier Loan 2, the owner also restored B's broadcaster after repayment. The closed loan cannot collect, even though the old grants and allowance remain." |
| 7 | 3:15–3:30 | README, scrolled to "Built with Bloxchain", and FEEDBACK.md | "Built on @bloxchain/contracts and @bloxchain/sdk on Base Sepolia. Every hash is in the repo." |

**If short on time,** shorten the landing and B release. Keep the confirmed allowed and rejected transaction links in scene 3.

**If a later live receipt is missing,** use the existing supplier success, former broadcaster refusal, held cancellation and B release. Show those as earlier live evidence. Label any capped recovery or positive review shown from the fork as rehearsal. A simulated refusal has no mined receipt. If the verifier has landed, show its keyless command alongside the linked transactions.

**After recording:**
- Upload the video.
- Put the link in the README and in the submission.
- Submit the [Builder Feedback Form](https://forms.gle/DKkTisEkeEeh7nay7) with the repo URL and the FEEDBACK.md link.
- Say in the write-up that the form is done.
