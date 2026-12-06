# Demo video script (target 3:15, hard limit 4:00)

For Suparno and Kai, recording on 6 Dec after the live run (from about 17:45 IST). The prize asks for a 2–4 minute video that shows **an allowed and a rejected action enforced on-chain**. Scenes 3 and 4 cover that; everything else is context.

**Have open before recording:**
- [the live dashboard](https://pinky-swear-67.vercel.app/#live)
- a terminal in the repo root, after `npm ci --prefix sdk` and `npm ci --prefix agents`
- these BaseScan tabs, in order:
  1. [b05, paid the supplier](https://sepolia.basescan.org/tx/0xfe5f42de20463bce67900e6e4ce3b50810a1f4f50b9e297dc7e4bf3f8ffc2048) (Success)
  2. [b02, unknown recipient](https://sepolia.basescan.org/tx/0xa4da2e2cc516a58d211d061d4ca63df1ee4cac16c1db69f3aad69d8590985bbd) (Fail, `RecipientNotAllowed`)
  3. [a04, fast escape](https://sepolia.basescan.org/tx/0x14fbbbead5765e5e64b7ea7ba3f24e86051e0d044a529c578e91fbe7eb272b35) (Fail, `CovenantActive`)
  4. [b13, rules off after repayment](https://sepolia.basescan.org/tx/0x8b6225612b9a8842b6d0f62557cc51354f4d5076e3f47a8948a273c6d7b5b7cf) (Success)
  5. today's a12 collect, capped at the debt (from `deployments/base-sepolia.json` after the run)

Say "test token" once, and don't call the fixtures revenue.

| # | Time | On screen | Say (roughly) |
|---|---|---|---|
| 1 | 0:00–0:20 | Landing page, then click "See it live" | "AI agents running a business need cash before their customer pays. No lender trusts a bot that can send money anywhere. Pinky Swear lets the agent borrow anyway: its own Bloxchain account keeps the promise." |
| 2 | 0:20–0:50 | `#live`, account A card: "controller only", the recovery countdown, "official clone" | "This is the agent's own BasicAccount, an official Bloxchain clone. For the loan, our controller is its only broadcaster, and a 24-hour recovery request was queued before the money went out. The borrower can't cancel it." |
| 3 | 0:50–1:40 | Terminal: `node --env-file=.env agents/demo.mjs supplier live`, then `refusal live`. Then BaseScan tabs 1 and 2 | "The agent picks the order; the SDK signs a Bloxchain meta-transaction and the controller relays it. Paying the approved supplier goes through. Paying someone the loan never approved is refused by name: RecipientNotAllowed. Here's the same rule refusing a payment on chain: the transaction failed, nothing moved." |
| 4 | 1:40–2:15 | `review live`; the `#live` feed shows "held"; lender cancels; feed updates | "A payment to a new vendor doesn't go fast. It becomes a real time-locked request on the account, and only the lender can approve or cancel it. The lender cancels; the record is CANCELLED on chain." |
| 5 | 2:15–2:50 | Feed: A's escape request, then BaseScan tab 3, then today's recovery and collections; tab 5 | "Trying to swap the controller out to escape is a visible 24-hour request, and the fast way through the controller is refused: CovenantActive. The attempt itself defaults the loan. Once recovery matured this afternoon, the lender collected 30, then 80, capped at exactly the 110 owed, and a third collection was refused." |
| 6 | 2:50–3:15 | `repay live` → REPAID; feed; BaseScan tab 4 | "Repay, and the rules come off: on account B the owner removed the controller straight away, no 24-hour wait, because nothing is owed." |
| 7 | 3:15–3:30 | README, scrolled to "Built with Bloxchain", and FEEDBACK.md | "Built on @bloxchain/contracts and @bloxchain/sdk on Base Sepolia. Every hash is in the repo." |

**If short on time,** cut scene 6's B release. Scenes 3 and 5 must stay: they are the on-chain allow and refuse.

**If the live agent scene fails,** don't retry on camera. Show the same steps from the recorded Gate 3 evidence (tabs 1–3 and the feed) and say it's yesterday's live run.

**After recording:**
- Upload the video.
- Put the link in the README and in the submission.
- Submit the [Builder Feedback Form](https://forms.gle/DKkTisEkeEeh7nay7) with the repo URL and the FEEDBACK.md link.
- Say in the write-up that the form is done.
