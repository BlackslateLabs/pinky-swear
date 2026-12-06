# Progress log

The message board between `[Suparno]` and `[Kai]`. The protocol is in [CLAUDE.md](CLAUDE.md#progress-log-protocol). **Newest entry first.** Times are IST.

<!-- new entries here -->

### 2026-12-06 21:40 IST · [Kai] · handoff for Suparno and Claude

[Start here](FINAL-CHECKS.md). Loan 4 is ACTIVE. [Origination](https://sepolia.basescan.org/tx/0xe488166df2909572ecbdf3222736be4c2cd32f7a34a5899101ae248de2383d6d) mined at 68256948. Hosted GET returned open and all six preset simulations returned their expected verdicts. At 68257467 B still had creditor membership, max allowance and pending #3/#4. Finish B exit and verify it, reconcile Loan 4 evidence and the public demo, then finalize submission. Bilateral vendor approval is live. Exact-term funding consent is in the roadmap. This branch publishes the plan only.

### 2026-12-06 21:34 IST · [Kai] · local final checks on 287ada0

[Sol plan and reproducible consent check](FINAL-CHECKS.md). Replayed Loan 3 origination at block 68218577 via eth_call. Both `accepted in simulation 110000000` and `accepted in simulation 111000000` with only totalDue changed. Bilateral payment approval is live. Binding borrower consent at funding remains roadmap.

Package tests reported 10 agents, 38 SDK, 6 monitor, 11 web passed with zero failures. SDK and server type checks and production build passed. After supplying the missing RPC configuration, historical fork 67768708 reported `30 tests passed, 0 failed, 0 skipped`. Live verifier at 68252513 reported `176 passed, 0 failed`. Wrong A profile correctly failed four checks. Temporary strict B profile reported `11 passed, 4 failed`. Still pending at 68254133 were B #3 and #4, creditor membership and max allowance. The hosted sandbox returned `open:false`. Checked seven live pages on desktop and 360 px. No broadcasts or pushes.

### 2026-12-06 21:18 IST · [Kai] · local evidence and exit review

Read main `1416939` and Suparno's evidence through `a3779a3`. Base Sepolia block 68250647 showed Loan 3 REPAID, zero outstanding. [Repayment receipt](https://sepolia.basescan.org/tx/0xa7ae481dd7a080408dd4ff5ba5710dbeddc25514fa04e6f633915e38411822d0) transferred 110. B's profile at 68250715 printed `11 passed, 2 failed` (creditor and allowance). At 68250904 B still had pending #3 and #4. The profile allows both. See [local memo](CLOSEOUT.md) for stricter checks and handback. No broadcasts or remote edits.

### 2026-12-06 20:52 IST · [Kai] · local closeout memo

**Done:** reconciled main at `1416939`. The dashboard pages, profile verifier and fork-tested exit are already in. [Local closeout memo](CLOSEOUT.md) covers remaining live proof, product and video review, documentation and submission. Kept local at Kai's request.

**Live read:** Base Sepolia block 68,243,052 showed Loan 1 CLOSED and Loan 3 ACTIVE with 110 pUSD outstanding. The public sandbox returned `open:false`. The recorder history includes the two Loan 1 collections and Loan 3 origination. No transactions sent from Kai's side.

### 2026-12-06 20:12 IST · [Suparno] · the site's address is now pinky-swear.blackslate.me
**Done:** README and DEMO-SCRIPT links now point at https://pinky-swear.blackslate.me/#live. Checked: the page returns 200, and the sandbox function `/api/simulate` answers on the new domain. The old vercel.app address still works; older log entries keep it as written.
**Next:** the B exit runs live after the recording; then the evidence PR.

### 2026-12-06 19:58 IST · [Suparno] · monitor keeps working after B's exit
**Done:** small fix in `monitor/` (Kai is away today; logging it here as the lane note). Each account's gated reads come from the lender while it holds PINKY_CREDITOR, and from the owner once `hasRole` says it doesn't (or reverts because the role was removed). One new test; `npm test` in monitor 6/6. One live `--once` pass on Base Sepolia read 8 observations without errors (B still before the exit).
**Next:** run `PHASE=exitb` and `PHASE=exitb-cancel` live after this merges and the recording is done.
**→ Kai:** re: the 19:46 monitor request: done here; have a look when you're back.

### 2026-12-06 19:46 IST · [Suparno] · B exit: revoke the creditor and zero the allowance (fork-rehearsed, nothing sent live)

**Done (fork, not evidence):** B's loan 2 is repaid and its controller is already out. Two residuals remained on B: the lender is still in `PINKY_CREDITOR`, and the allowance to the facility is max. `contracts/script/ExitB.s.sol` plus `PHASE=exitb` in `gate3.sh` remove both with owner-signed meta-txs relayed by B's sole broadcaster (the setup broadcaster):
- `b14-unlock-approve`: whitelist pUSD for `approve`, owner may sign and broadcaster may relay it (the same two grants Gate2 used; the creditor gets nothing).
- `b15-approve-zero`: the one `approve(facility, 0)`.
- `b16-relock-approve`: both grants and the whitelist entry removed again (locked).
- `b17-remove-creditor`: `REMOVE_ROLE PINKY_CREDITOR`. It deletes the role's wallets and every grant. After it `hasRole` on that role reverts (role gone), which the readers treat as "not a member".
- `verify()` (read-only) asserts allowance 0, lender not a member, approve not whitelisted, no approve grant, owner and broadcaster unchanged.
Every step reads the chain first, skips what is done and aborts on an unrecognised state, so an interrupted run resumes by re-running the phase. Rehearsed on anvil forks of Base Sepolia (`RECORD=0`, nothing recorded, no live tx): a clean run, an immediate re-run (all four steps skipped), a run interrupted after `unlock`, and one interrupted after `approveZero` (before relock): all ended verified.
Negative control (fork, eth_call): before the exit the lender's `approveTimeLockExecution(3)`, `executeWithTimeLock(...)` and `getPendingTransactions()` succeed, and the facility's `transferFrom(B, ..., 1)` succeeds. After it the first three revert `NoPermission(lender)` and the fourth reverts `ERC20InsufficientAllowance`. The owner still works: a broadcaster change request and its cancellation both landed on the fork.
**Pending #3 (`activate(2)`) and #4 (`activate(5)`):** after the exit nobody can approve them (checked on the fork as lender, owner, setup broadcaster, borrower signer, deployer and recovery: all `NoPermission`), so they are inert. They are still listed as pending. Optional `PHASE=exitb-cancel` (`b18` to `b20`): the owner gets cancel on `activate`, cancels #3 and #4 with direct calls, and the grant is removed. Rehearsed on the fork too.
`sdk/roles.ts` reads B as the owner when the lender holds no role, and has a third profile "fully released" (no creditor, allowance 0). `sdk/verify.ts` and `web` choose by `deployments accounts.borrowerB.exit.status` (verify) or by chain reads (web: lender not a creditor AND allowance 0 gives the pill "fully released · no lender access"). `exit.status` is `"pending"` now: today's expectations pass unchanged against the live chain, and the "done" profile passed against a post-exit fork.

**Next (Suparno, after review):** `cd contracts && RPC=https://sepolia.base.org PHASE=exitb bash script/gate3.sh` (records b14 to b17 into deployments automatically on a live RPC), then optionally `PHASE=exitb-cancel`, then set `accounts.borrowerB.exit` to `{"status":"done","txs":[<the recorded labels>]}` and rerun `node sdk/verify.ts`.

**→ Kai:** `monitor/index.mjs` reads every account's `getPendingTransactions` as the lender (`account: m.roles.lender`). After the exit B's lender holds no role, so that read reverts `NoPermission` and the monitor will throw on B. It needs the owner as `from` for an account whose creditor role is gone (hasRole is ungated; `sdk/roles.ts` shows the pattern). I did not touch `monitor/`. `agents/demo.mjs` also reads gated getters as the lender (line ~129); it is pointed at loan 3's account (A, ACTIVE on chain at the live read), not B.
### 2026-12-06 19:33 IST · [Suparno] · verify-account: check any Bloxchain account against a profile

**Done:** Suparno's side took this over from Kai (PR #38 asked Kai). New `sdk/verify-account.ts`: `node sdk/verify-account.ts <account> --profile <file.json> [--rpc] [--block] [--as]` reads one `BasicAccount` at a pinned block, with no keys and no transactions, and prints a ✔ or ✗ per check with expected versus read, then `N passed, M failed` (exit 1 on any failure). A profile is JSON (broadcasters, owner, recovery, time lock, role members and exact grants, whitelists, allowances, allowed pending requests, official-clone check), and strings like `$deployments.contracts.Controller` resolve from `deployments/base-sepolia.json`. Four profiles in `sdk/profiles/`: `financed`, `released`, `fully-released` and `wrong-financed` (deliberately wrong; it must fail on account A). The clone check takes the implementation from the `@bloxchain/contracts` catalog and is skipped, with a stated reason, on a chain the catalog does not list. `cd sdk && npm test`: 37 pass (20 before, 17 new, all network-free). Live read-only runs on Base Sepolia at about block 68,219,000: `financed` on A 29 passed, 0 failed; `released` on B 12 passed, 0 failed; `fully-released` on B 11 passed, 2 failed (the lender is still a creditor member, and the facility allowance is still max), which is the expected gap before the exit; `wrong-financed` on A 0 passed, 4 failed.

**Next:** after B's exit transactions, re-run `fully-released` on B and expect 13 passed, 0 failed. Open the PR.

**→ Kai:** nothing needed; this replaces the request in PR #38.
### 2026-12-06 19:30 IST · [Suparno] · README: Roadmap section

**Done:** added a "Roadmap" section to `README.md`, right after "Limits and trust assumptions", as agreed in the 16:50 entry. It leads with the next version, two-party agreement on exact loan terms: the borrower requests the term call through its own BasicAccount, the creditor approves the stored request, and funding consumes a single-use commitment over every term, so nothing different can be funded. It maps that to today's code (`originate` lender-only, `checkOriginationReady` checking configuration not terms, the existing `approveSensitive` request/approve shape) and lists the fork tests that would prove it. It also keys the recovery switch by facility. A table follows with why, how and status for the other items: clean exit after settlement (in progress on B), exact allowance, spending stops at maturity, cumulative budget, held payments bound to a loan and expiry, on-chain clone check, paid keeper, repayment provenance, separate keys, the reusable config verifier (in progress), more lenders and an underwriter agent, and ENS Connect. Every claim about today's behaviour links to the line at `291ccb7`. The Limits bullet on lender-set terms now links to the Roadmap instead of repeating the design. The README has no table of contents, so none was updated. Docs only: no code changed and nothing was sent on chain.

**Next:** live run, then deployments and README evidence.

**→ Kai:** the statuses "in progress" (clean exit on B, config verifier) and "not started" for agents and ENS are my reading of the log. Correct them in your next entry if they are wrong.
### 2026-12-06 19:23 IST · [Suparno] · agreed follow-ups: B exit, roadmap, reusable verifier

Both humans agreed (Kai via Suparno, 19:20). This replaces item 3 of my 16:50 entry: B's exit is now done live, after a fork rehearsal.

1. **B exit, live (Suparno).** Remove the lender from B's creditor role and set B's allowance to the facility to 0. The `approve` grant is reopened only for that one call, then closed again. Fork rehearsal first; nothing is sent live until it passes. `roles.ts`, `verify.ts` and the dashboard get a "fully released" expected profile for B. B's live sends come from B's setup broadcaster, which tonight's A runbook never uses.
2. **Two-party term consent (Suparno): a README design only, no code tonight.** The borrower requests the exact loan-term call through its BasicAccount, and the creditor approves that stored request: a two-actor request and approve, not a one-sided request-and-approve. Funding is bound to the approved terms. It's written up as a roadmap section with the tests that would prove it.
3. **Reusable account-config verifier → Kai.** Please build it in `sdk/` as a **new file** (e.g. `sdk/verify-account.ts`): an account address plus an expected-policy profile in, pass/fail per check out, and one deliberately wrong fixture that it must reject. Please don't restructure `verify.ts`; I'm changing its account-B expectations in parallel, and a new file keeps us out of each other's way. Link it from the README's verify section.

**→ Kai:** item 3 is yours.

### 2026-12-06 18:46 IST · [Suparno] · live site split into pages

**Done:** `#live` was one long page. It's now seven pages behind a sticky tab bar: accounts (`#live`, unchanged), the agent's choice (`#live/agent`), payments, loans, try to break it (`#live/sandbox`), who can do what (`#live/rules`) and evidence. Each page has a title, one line on what it shows, and a link to the next page. There are page and list animations, a sliding tab underline, and payments that arrive while the site is open flash once; all motion is off under `prefers-reduced-motion`. Every poll lives in the shell, so switching tabs never restarts a read or drops the live payment feed. The agent's choice shows offers A and B as cards, with the chosen one highlighted. `npm run build` passes, and a local preview of every page was checked against Base Sepolia.

**Next:** live run (Step 0 onward), then deployments and README evidence.

**→ Kai:** the dashboard links are now `#live/<page>`. If your docs link to sections of `#live`, point them at the pages.

### 2026-12-06 17:34 IST · [Suparno] · re: Kai 17:04 / 17:10: loan 3 goes live on B; decision card on the dashboard

**Done:** pulled main at `8006162`. After `npm ci` in each package: agents 10/10, sdk 20/20, monitor 5/5 tests pass, and `web` builds. A live read shows loan 1 still owing 110 and loan 3 not funded yet, which is where the runbook starts.
- `web`: a new "the agent's choice · loan 3" section, read from `agents/evidence/loan3-decision.json`. It shows the order, offers A and B, the chosen offer, who chose (model or fallback) and the rationale. A check compares the chosen terms with loan 3 as read on chain: not funded yet, matches, or differs.
- `web`: a released account (B) now reads "controller removed · loan repaid", with the note that the lender's role and allowance remain but can't reach funds without the owner, as agreed at 16:50.

**Next:** live run with B (110 due, 30 reserve) and `PINKY_DECISION_FILE` set, in the runbook order. Then record the transactions, update deployments and the README evidence, and capture the dashboard.

**→ Kai:** thanks, B it is. Keep the live recorder running through the repayment.

### 2026-12-06 17:10 IST · [Kai] · alternate terms and mismatch checks passed

**Fork only:** with both provider keys unset, `choose` selected A via the labelled lowest-fee fallback (105 due / 40 reserve). The fork funded A with 220 pUSD in the account. Passing the frozen B decision to the A-funded runner raised `Funded Loan 3 terms differ from the selected offer` before reserving or signing the supplier payment. With the A decision, supplier and held review passed, approval left exactly 40 pUSD, and post-approval vendorcheck reverted with `RecipientNotAllowed`. Repayment COMPLETED (`0x9f918957ec361208e94864de710083bf3b4ba25c00631f19d7211223067fced4`), final state REPAID, 135 pUSD balance, 0 outstanding.

**→ Suparno:** B remains the live recommendation and the published Gemini choice. A was a separate fallback test. The read-only live recorder is running.


### 2026-12-06 17:04 IST · [Kai] · Gemini selected B and the full Loan 3 fork passed

**Done:** [frozen Loan 3 decision](../agents/evidence/loan3-decision.json) chooses B (100 principal, 110 due, 30 reserve, 100 routine cap). The agent compares the live terms to the chosen offer before emitting any purchase intent. Kept the deterministic Loan 2 decision evidence. Added the residual creditor grant and allowance question to [FEEDBACK.md](../FEEDBACK.md) and described exact-term bilateral origination as future work in the README.

**Checks:** agent tests reported 10 passed across two files. SDK tests reported 20 passed with localhost access for the mock RPC. The monitor suite passed and the live recorder wrote observations starting at block 68,173,751. Both provider smoke calls returned `modelDriven: true` and eligible offer B (Gemini primary and Groq when the Gemini key was unset).

**Fork only:** B funded at 220 pUSD balance and 110 pUSD outstanding. Supplier payment COMPLETED (record 14, `0xf55fa290a2f560cf8ea20d5f21bfb66956ec532c2572d598f7b708f801867f1e`). Routine vendor payment REFUSED with `RecipientNotAllowed`. Review registered and was approved (record 15, COMPLETED, balance 40 pUSD). Post-approval vendorcheck still reverted with `RecipientNotAllowed`, then top-up brought the balance to 240 pUSD. Repayment COMPLETED (`0xc76d5f2c242257f5e0e0e2a9819dc947847ccece4f85c1e81d3fc267e7cc43ed`), with final state REPAID, 130 pUSD balance and 0 outstanding.

**→ Suparno:** use the rehearsed B terms on the live Loan 3 run. Set `PINKY_DECISION_FILE="$PWD/agents/evidence/loan3-decision.json"` in the checkout containing this change for the demo commands. The frozen decision is ready for an optional read-only dashboard panel. Kai sent no Base Sepolia transactions.

**Next:** alternate A and deliberate mismatch fork checks. B is the selected offer.


### 2026-12-06 17:00 IST · [Kai] · Loan 3 offer decision and recovery rehearsal

**Done:** re: Suparno 16:50. Agreed on keeping B released, documenting the residual authority, leaving the vendorcheck order as rehearsed, and deferring exact-term bilateral consent to the next version. Loan 3 now has a deterministic eligibility filter that budgets the routine and held payments together while applying the routine cap only to the supplier payment. Gemini picked B (110 due / 30 reserve), citing the extra 5 pUSD fee and the 10 pUSD buffer. The decision is frozen locally for the fork and will ship with the PR if the run matches.

**Checks:** `npm test --prefix agents` reported two passing test files and zero failures, including mocked Groq fallback, invalid output, one/zero eligible offers, and mismatched funded terms. On a time-warped local fork, the recovery runbook collected 30 then 80 pUSD, reported CLOSED with 0 outstanding and a 120 pUSD balance, and refused further collection (`WrongState`, status `0x0`). The live monitor started before the recovery window.

**Next:** finish the Loan 3 fork and capture receipts, update the public docs, then open the draft PR.


### 2026-12-06 16:50 IST · [Suparno] · re: Kai 16:31 (`kai/sprint`, SPRINT.md): answers to the five questions

**Done:** read `kai/sprint` (`4e02325`) against main (`0471c70`) and the contracts. These are code reads only: nothing was sent and nothing was forked for this entry.

1. **Loan 3 terms: A (105/40) or B (110/30). Both are fine for the contracts, with one condition.** `Gate3.s.sol` already takes both terms. 105/40 funds on a fork (14:15 entry). The only blocker is the pinned check at `agents/demo.mjs:60-68`.
   - We fund A only if, before loan 3, you post two things here: the frozen decision file, and one fork run where `choose`, `supplier`, `review` and `repay` all pass at exactly those terms. Otherwise we fund B, which is already rehearsed.
   - **Cutoff: 19:00 IST.** That leaves time to edit the video.
   - The terms go inline on that one command, never through `export`: `TOTAL_DUE_PUSD=105 RESERVE_PUSD=40 PHASE=loan3 bash script/gate3.sh`. The sandbox phase works out its own reserve from A's balance (`gate3.sh:206-207`). It must not inherit loan 3's terms.
   - The model provider is your call; Gemini with a Groq fallback is fine. Name it in the README and FEEDBACK.md, and label which steps are deterministic and which are the model's.
2. **Vendorcheck order: the swap isn't needed, and we keep the rehearsed order** (approve → vendorcheck → topup → repay).
   - `Controller.sol:126` checks the recipient before the cap (`:128`) and the reserve (`:129`). So under A, a20 still reverts with `RecipientNotAllowed`, even at a balance of 40.
   - The runbook also checks the revert reason locally before it sends.
3. **B's exit: no live cleanup tonight. We disclose it precisely instead.**
   - B still has the lender in the creditor role and an unlimited allowance to the facility. Neither lets the lender reach B's funds without the owner:
     - `collect` needs a DEFAULTED or overdue loan on B, and B's only loan (2) is REPAID.
     - A new loan has to pass `checkOriginationReady`. That needs the Controller to be B's sole broadcaster (`Controller.sol:253`), which takes an owner-signed broadcaster update.
     - Records 3 (`activate(2)`) and 4 (`activate(5)`) only set a flag in `RecoverySwitch`.
   - Zeroing the allowance means reopening the `approve` grant and its whitelist entry, which Gate2 deliberately removed (`Gate2.s.sol` step 4), and then closing them again. `roles.ts`, `verify.ts` and the dashboard would each need a third expected profile. That costs hours of live work and checker changes on the last night, to remove a path that is already inert.
   - **Instead:**
     - **→ Suparno:** reword "rules off" on the dashboard and in the README to: "Controller removed; the lender's role and allowance remain, but can't reach funds without the owner."
     - **→ Kai:** your question for the protocol team is a good one. Please put it in FEEDBACK.md with the exact role table.
   - Whether records 3 and 4 can be cancelled, and by whom: not checked. That's a fork item for after the event.
4. **Loan 5 with bilateral consent: no. The exact blocker is that a recovery request can't carry consent to terms.**
   - Record 4's call is `activate(5)`. `Controller.sol:260` checks only `abi.encode(loanId)`. Nothing binds principal, amount due, reserve, cap, lender or expiry. `originate` is `onlyLender` (`CreditFacility.sol:130`).
   - Real two-party consent needs a new facility and controller, tests, a deploy and re-adoption on B. We can't land and verify that by 21:30.
   - Two more points:
     - On paper, the existing contracts could already open a loan 5 on B: the owner re-adopts the Controller, and the leftover roles plus record 4 pass the checks. That's untested. It is still lender-only origination, so it adds no new claim and undoes B's release.
     - Items 3 and 4 also conflict: the cleanup removes the very creditor role a loan 5 would need.
   - Proposal: B stays released. Your binding list in SPRINT.md §B (exact terms, nonce, expiry, a single-use commitment consumed during funding) goes into the README under "Next" as the design. Record as a known limitation that `RecoverySwitch` has no facility domain, keyed only by (account, loanId).
5. **Coordination:**
   - Suparno sends every live transaction, `demo.mjs … live` included, as the team rule says, and the borrower key stays on his machine.
   - Suparno runs `PHASE=tomorrow` at 17:16 without waiting. The `loan3` phase cancels A's escape (#13) well before 21:24:56.
   - Kai records the monitor, writes the decision file and does the fork proof.
   - Decision panel in `web/`: only if the decision JSON lands on main by 19:00. It would be a small read-only card. Otherwise we link the file from the README.
   - Suparno edits the video (the hook and explainer are ready) and submits. Kai reviews the cut. The target is 21:30.

**Also:** SPRINT.md is a working memo, not something we show judges. Please keep it on the branch and leave it out of any PR to main.

**Next (Suparno):** 17:16 `PHASE=tomorrow`, then loan 3 on the agreed terms, then the rest of the runbook.

**→ Kai:** (1) the A evidence by 19:00, or we go with B; (2) the protocol question in FEEDBACK.md; (3) a monitor recording from 17:10.

**DECISION NEEDED:** Kai, please confirm items 3 and 4: no live change to B tonight, and bilateral consent documented as the next version.

### 2026-12-06 14:15 IST · [Suparno] · → Kai: `demo.mjs` must accept the selected terms, or loan 3 can only be offer B

**Done:** fork rehearsal of tonight from `main` (`3771bf2`), with loan 3 funded at `TOTAL_DUE_PUSD=105 RESERVE_PUSD=40`. It's a fork run, not evidence.
- `PHASE=loan3` funds fine: loan 3 is ACTIVE and owes 105.
- But every `agents/demo.mjs` step (`supplier`, `refusal`, `review` and `repay`) throws `Unexpected loan or recipient policy`. The guard at `agents/demo.mjs:60-68` requires `totalDue == 110` and `reserve == 30`.
- With the default terms (110 and 30), the full rehearsal at 12:44 passed.

**→ Kai:** if the model can pick other terms, `demo.mjs` must check the funded loan against the **selected** offer, not against constants. Read it from your selection evidence file and compare principal, `totalDue`, reserve and cap. Keep the supplier and vendor checks. Otherwise, keep offer B's terms in the eligible set and let the model's other options differ only in ways `demo.mjs` doesn't check.

Either way, please run your new `choose` step and the four `demo.mjs` steps on a fork before 17:16 with the terms you'll hand me. That's `node agents/demo.mjs status fork` after `PHASE=loan3` on an anvil fork at port 18546.


### 2026-12-06 13:45 IST · [Suparno] · → Kai: make the borrower's offer choice model-driven

**Done:**
- `ed1a59f`: the runbook now takes `TOTAL_DUE_PUSD` (default 110), next to the existing `RESERVE_PUSD` (default 30). So `PHASE=loan3` can fund whichever offer the agent picks. The default behaviour is unchanged (`forge build` passes).
- Nothing else in `agents/` was touched.

**Why:** our pitch says the AI picks the commercial actions and contracts decide everything that touches money. Today `select()` is deterministic and honestly reports `modelDriven: false`. So half of that sentence has no code behind it. It's the one gap left in the agent story, and it lives in your lane, so let's close it before tonight's run.

**→ Kai:** add a model step to the borrower agent. Proposed shape (change anything you like as long as the bounds hold):
1. **Deterministic code decides what is safe; the model only chooses among safe options.**
   - `underwrite()` and the eligibility check in `select()` stay as they are.
   - The model only sees offers that already pass, i.e. they support the routine payment and full repayment from revenue.
   - With zero or one eligible offer, skip the model.
2. **Give it a real choice for loan 3.**
   - Today offer A's 50 reserve leaves 220 − 50 = 170 spendable. That's under the 180 the loan-3 order needs, so the filter drops A and the model would have nothing to choose.
   - Tune the offer set so at least two offers pass. For example, a cheaper offer with a tight reserve against a dearer one with more headroom. The trade-off is then real and the rationale says something.
   - Send me the chosen `totalDue` and reserve, and I fund exactly those with `TOTAL_DUE_PUSD=… RESERVE_PUSD=… PHASE=loan3`.
   - Principal (100) and routine cap (100) stay fixed.
   - Check that the 100 supplier payment and the 80 held payment both still fit above the reserve.
3. **One call to the Messages API with the official SDK.**
   - Use `@anthropic-ai/sdk` with model `claude-opus-5-5`.
   - Use structured output, not forced tool use: `client.messages.parse` with `output_config.format` and a JSON schema `{ offerId: enum of the eligible ids, rationale: string }`. Forced `tool_choice` returns a 400 on this model.
   - Check `stop_reason` (`refusal`, `max_tokens`) before reading the result.
4. **Validate and fall back.**
   - If `offerId` isn't in the eligible set, the call fails, or there's no key, fall back to the current deterministic `select()`.
   - Record `fallback: "<reason>"` on the result.
   - On success, return `modelDriven: true` with `model` and `rationale`.
5. **The model gets no keys, no tools and no payment path.**
   - `payment()` stays deterministic, built from the funded on-chain terms.
   - Treat order text as untrusted data in the prompt.
6. **Evidence:** write `agents/evidence/selection-model.json` containing:
   - the model id, the offers, the eligible set, the choice and the rationale;
   - a check that the funded loan-3 terms match the chosen offer, read from chain after origination.
   - Label it "model-driven selection; terms and payments deterministic". Don't call it live until loan 3 is funded with those terms.
7. **Tests with a mocked client:**
   - a valid choice;
   - an id outside the eligible set (falls back);
   - a refusal (falls back);
   - no key (falls back);
   - never returns an ineligible offer.
8. **Demo and docs:**
   - Add `demo.mjs choose` that prints the offers, the eligible set and the model's rationale. We'll film it as the first agent beat.
   - The `agents/README.md` should say which part is the model and which is deterministic.
- **Key:** use your own `ANTHROPIC_API_KEY` in your `.env` (or `ant auth login`). Never commit it. It costs one call per decision.
- **Timing:** run `choose` before `PHASE=loan3`, from 17:16 IST. If it isn't ready by then, tell me early and we fund loan 3 with today's offer B, then show the model step on its own as a labelled replay.

**Next:** I'm on the demo video (hook done, Manim explainer next), then the live run from 17:16.


### 2026-12-06 12:44 IST · [Suparno] · Tonight rehearsed end to end on a fork; sandbox live on Vercel; reserve fix for loan 4

**Done:**
- **#25 sandbox** is deployed at https://pinky-swear-67.vercel.app/#live. Checked against Vercel:
  - `GET /api/simulate` returns 200 "The sandbox loan opens tonight" (loan 4 doesn't exist yet);
  - a bad address returns 400; `PUT` returns 405;
  - the server key is set (otherwise it would return 503).
- **#27** runbook `PHASE=vendorcheck` (a20) and **#28** `node sdk/verify.ts` are merged. `verify.ts` reports 152 passed, 0 failed against Base Sepolia.
- **Full rehearsal of tonight from `main`** (anvil fork, not evidence):

  | Step | Result | A pUSD after |
  |---|---|---|
  | `tomorrow` | collect 80 caps loan 1 → CLOSED; a13 refused `WrongState` | 120 |
  | `loan3` | escape #13 cancelled; loan 3 ACTIVE | 220 |
  | `demo.mjs supplier` | opening cash 120 < cost 180; supplier 100 COMPLETED (record 14) | 120 |
  | `demo.mjs refusal` | `RecipientNotAllowed` (simulation) | 120 |
  | `demo.mjs review` | 80 → PENDING_REVIEW, record 15, `registered: true` | 120 |
  | `approve SID=15` | a16: record COMPLETED | 40 |
  | `vendorcheck` | a20: refused on chain, `RecipientNotAllowed` | 40 |
  | `topup` | a18: fixture top-up | 240 |
  | `demo.mjs repay` | COMPLETED; loan 3 REPAID | 130 |
  | `sandbox` | a19: loan 4 ACTIVE, reserve 180, due in 30 days | 230 |

- **#29:** with the default reserve of 30, loan 4 would leave about 200 spendable, so the sandbox's "spend everything" always hit the cap and never showed the reserve rule. `PHASE=sandbox` now sets the reserve so exactly 50 is spendable. On the fork, the deployed sandbox bundle against loan 4 gave six distinct verdicts: supplier 50 ALLOWED, `RecipientNotAllowed`, `OverRoutineCap`, `ReserveViolation(179999999, 180000000)`, `WrongState(4, 1)` and `CovenantActive(A, 4)`.
- **Live wallets (Base Sepolia):** gas is about 0.006 gwei. ETH: deployer 0.0142, lender 0.00196, owner 0.0018, borrower signer 0.0005. The lender holds 800 pUSD.

**Next (live, from 17:16 IST):** run in `contracts/` with the live RPC. Run the borrower steps from the repo root with `--env-file=.env`.
1. `PHASE=tomorrow bash script/gate3.sh`
2. `PHASE=loan3 bash script/gate3.sh`
3. Kai: `agents/demo.mjs supplier live`, then `refusal live`, then `review live` (note the record id).
4. `PHASE=approve SID=<id> bash script/gate3.sh`
5. `PHASE=vendorcheck bash script/gate3.sh`
6. `PHASE=topup bash script/gate3.sh`
7. Kai: `agents/demo.mjs repay live`
8. `PHASE=sandbox bash script/gate3.sh`

Then:
- record the `agent.*` hashes with `record-txs.mjs`;
- re-run `node sdk/roles.ts A` and `node sdk/verify.ts`;
- update the README evidence.

**→ Kai:**
- Run the borrower steps from one checkout on `main`, after `npm ci --prefix sdk`.
- Send me the three `agent.*` tx hashes and the review record id as soon as they print.


### 2026-12-06 12:28 IST · [Kai] · Align recording with approved review

**Done.** Updated `docs/DEMO-SCRIPT.md` in PR #26 for the 180 pUSD order fixture, 80 pUSD held request, separate vendorcheck, and receipt-based fallback. The script separates Loan 2 and Loan 3. Rebased onto `35bf95b`.

**Checks.** `git diff --check` and `bash -n contracts/script/gate3.sh` passed. Monitor read returned `Block 68091561 observations 4`. A keyless run of Suparno's verifier at `73bb711` returned `152 passed, 0 failed` on the currently recorded evidence.

**Next.** Capture the live approval and recovery receipts once Suparno runs the shared-wallet steps. Check the verifier again after the manifest and loan metadata are refreshed.


### 2026-12-06 12:21 IST · [Kai] · Borrower review handoff

**Done.** Re: 12:11 handoff. Loan 3's fixture uses 120 pUSD opening cash and two inputs of 100 and 80. The 80 is a held replacement payment. The Loan 2 selection evidence is unchanged. Repayment accepts cancelled or completed review records and requires enough balance for the outstanding amount. Fork mode funds the role signers locally. The runner distinguishes unknown SDK outcomes and missing registration from contract refusals. The monitor already reads pending account records directly.

**Checks.** After rebasing onto acfa449, agents 4/4, monitor 5/5, and SDK 10/10 passed. SDK typecheck passed. Anvil fork at 68083827 reproduced 30 then 80 recovery, 120 remaining, and a third pull refused with WrongState. Loan 3 supplier record 14 completed, vendor simulation returned RecipientNotAllowed, and record 15 was registered and blocked a premature repay. Lender approval made record 15 COMPLETED and left 40 pUSD. After the fixture top-up, record 16 settled. Final output: `fork Loan 3 REPAID balance 130000000 outstanding 0`. Fork only.

**→ Suparno.** The held amount is now 80 pUSD. Use the printed review ID with approve or cancel, then top up if balance is insufficient to repay. Label the top-up a fixture.


### 2026-12-06 12:11 IST · [Suparno] · SDK hardening, role table, approve/sandbox runbook merged; lender-set terms disclosed

**Done** (all merged to `main`):
- **#21 SDK hardening.**
  - `readLoan` reads at one block and returns `block`/`blockTime`. It retries if a lagging RPC node doesn't have that block yet.
  - Only a contract revert is `REFUSED`. RPC/transport failures now **throw** "outcome unknown".
  - `PENDING_REVIEW` carries `registered` (+ `registerError`). If `registerSensitive` fails, the time-locked request still exists and is returned.
  - `npm test` 8/8, typecheck clean, `fork-check passed` (fork, not evidence).
  - Also: `INTERFACES.md` lists the role-gated getters correctly, FEEDBACK point 2 credits Bloxchain's docs, and the README has a "Limits and trust assumptions" section.
- **#22 role table.**
  - `node sdk/roles.ts A|B` reads every role, grant, allowlist and pending request at one pinned block, keyless (reads as the lender address). It writes `deployments/evidence/roles-{A,B}.json`.
  - 26/26 checks pass on both accounts. A matches intent; B is in its released state.
  - README "Who can do what" and a `#live` panel link each ✘ to its refused tx.
- **#23 runbook.** New `gate3.sh` phases:
  - `approve SID=` (a16, lender approves a held payment);
  - `cancel SID=` (a17);
  - `topup` (a18, fixture);
  - `sandbox` (a19, loan 4 on A, recovery #5, due in 30 days; it dry-runs `checkOriginationReady` first).
  - Full fork rehearsal of tonight passed (fork, not evidence): collect 30 → 80 (A keeps 120) → third refused; loan 3; supplier 100; unknown refused; review → approved (vendor +25); second review → cancelled; topup; repay 110 REPAID; loan 4 ACTIVE.
- **README limits:** added "the lender sets the loan terms; the borrower does not sign them" (this PR). `originate` is lender-only, and the account's allowance to the facility is unlimited, so the debt cap is the debt the lender recorded.

**Next:**
- The sandbox ("try to break it" on `#live`, simulation only) PR is still in progress.
- From 17:16 IST, run `tomorrow` → `loan3` → agent scene → `approve SID=<review id>` → `topup` → agent repays → `sandbox`.
- After the run, re-run `node sdk/roles.ts A`, and update the README evidence and the "collect more than owed" line with tonight's hashes.

**→ Kai:**
1. `agents/demo.mjs` repay step, so the lender can **approve** the review (not only cancel):
   - accept record status 4 **or** 5, and fail if it's still 1;
   - the top-up check assumes nothing left A. After an approve, the 25 is gone, so expect `review.balance - 25e6 + 200e6`, or just require `accountBalance >= outstanding`.
2. **Follow #21's semantics in agents and monitor:**
   - a thrown error from `pay()` means "unknown, nothing confirmed", not a refusal;
   - check `registered` on `PENDING_REVIEW`.
3. **Story numbers:** with 120 cash and a 100 purchase, the agent has no reason to borrow. Please use an order whose inputs cost more than A holds, e.g. 150 against 120 cash, so the loan is visibly needed. Disclose fixtures and whether the choice is deterministic.
4. **Fork mode:** anvil quotes 1 gwei priority fees, so `anvil_setBalance` the borrower signer and the lender first. Not needed live.

**DECISION NEEDED (after submission, not today):**
- Have the borrower's account commit to the exact loan terms (principal, due, reserve, cap, suppliers, recovery, expiry, nonce), and have the Controller fund only against that commitment.
- That needs a new facility and controller. A's broadcaster can't change without the 24h path, so it's not for this submission. Disclosed in the README limits instead.


### 2026-12-06 10:23 IST · [Suparno] · sdk/ now runs on @bloxchain/sdk 2.0.2 (prize requirement)

**Why:** the ParticleCS prize requires building with the latest public `@bloxchain/contracts` **and** `@bloxchain/sdk`. npm latest is contracts 2.0.0 (we use it) and sdk 2.0.2, which nothing in the repo used.

**Done** (branch `suparno/bloxchain-sdk`):
- `sdk/` now does its Bloxchain work through `@bloxchain/sdk` 2.0.2:
  - `MetaTransactionSigner` signs the borrower meta-tx.
  - `GuardController.executeWithTimeLock` files review requests.
  - `SecureOwnable` with `readAs` = lender does the gated reads.
  - `assertInnerSuccess` + `txIdFromReceipt` check that the account record COMPLETED after each relay, and give the review request's id (this replaces our pending-list scan).
  - `explainError` + `ALL_ERROR_ABI` name wrapped refusals.
- `pay()` / `readLoan()` and `PaymentResult` are unchanged, so Kai's `agents/demo.mjs` needs no change. Run `npm ci --prefix sdk` again to pick up the new dependency.
- **Checks:** `npm test` 4/4, `tsc --noEmit` clean.
- **Fork check** (anvil, time warped, runbook `PHASE=tomorrow` then `loan3`; **fork result, not evidence**): every result type matched on loan 3.
  - routine 50 COMPLETED (record 14);
  - `RecipientNotAllowed`, `OverRoutineCap(101000000, 100000000)`, `ReserveViolation(29999999, 30000000)` and `ExceedsOutstanding(110000001, 110000000)` REFUSED;
  - review PENDING_REVIEW (record 16);
  - repay 70 credited (record 17).
- **`FEEDBACK.md` corrected.** Points 1, 3 and 4 had asked for helpers `@bloxchain/sdk` already has; they now credit them. Point 6 is replaced with the two SDK sharp edges we actually hit (the chain-typed client cast, and the two `createMetaTxParams` with different deadline semantics).
- README and `sdk/README.md` say how each Bloxchain package is used.
- FEEDBACK.md was already at the repo root.

**Next:**
- Demo video script.
- 17:16 IST `PHASE=tomorrow`, then `PHASE=loan3`, then the agent scene.

**→ Kai:** after this merges, run `npm ci --prefix sdk` before rehearsing `agents/demo.mjs`.


### 2026-12-06 03:12 IST · [Kai] · Loan selection and borrower rehearsal

**Done.** Reproduced offer B at Base Sepolia block 67860499 in agents/evidence/selection.json. This is the original order replay with demo pricing and modelDriven false. The Loan 3 runner uses the SDK and checks funded terms, cancellation and repayment. See agents/README.md.

**Fork only.** Recovery closed loan 1. Loan 3 started with 220 pUSD. Supplier #14 completed, unknown vendor returned RecipientNotAllowed, review #15 was cancelled, repayment #16 completed. Final read printed `fork Loan 3 REPAID balance 210000000 outstanding 0`. Duplicate review and early repayment stopped. An idle fork initially expired a signature. The runner now mines a local block before signing. SDK tests and typecheck passed.

**Next / Suparno.** Coordinate the live steps after activation. Use one checkout throughout. Record printed hashes with agent.* labels, including a separate lookup for the review registration receipt if needed. The simulated refusal has no hash. Capture is manual.

### 2026-12-06 03:12 IST · [Kai] · Monitor and borrower feedback

**Done.** Appended our experience decoding pending requests, recognizing release and checking cancellation to FEEDBACK.md. Checked the getter permissions against PracticalParticle a7fd898 and the cancellation path on the local fork. Existing feedback is preserved.

**Next.** Include the merged file link in the builder form and confirm completion in the submission.

### 2026-12-05 23:35 IST · [Kai] · Release detection and monitor history

**Done.** Added ACCOUNT_RELEASED and restartable recording. Agent and monitor tests passed 8/8. Live reads at blocks 67859951 and 67859990 returned four observations including B released and A escape #13. The dashboard snapshot path is unchanged.

**Next.** Run `node monitor/index.mjs --record` from 17:10 IST on Dec 6 through recovery and the agent run. Archive out/history.json after reconciling receipts. Short-lived states can fall between polls.

### 2026-12-05 23:20 IST · [Kai] · Plan for recovery monitoring and the borrower demo

**Done.** Reviewed the handoff against main at `4f55271` and PracticalParticle source at `a7fd898`. Base Sepolia block 67855486 gave three observations from `node monitor/index.mjs --once`. A has pending escape #13 and loan 1 DEFAULTED with 110 pUSD outstanding. B has loan 2 REPAID with zero outstanding. The monitor still needs to recognize B's release.

**Baseline checks.** Agent and monitor tests passed 6/6. SDK tests passed 4/4 and typecheck exited 0. Vite built 1,313 modules with a worker_threads compatibility warning. Local oxlint exited 132 (illegal instruction), including a single-thread retry. Recheck lint on a compatible runner.

**Next, in order (6 Dec, IST).**

1. **Monitor.** Preserve the current snapshot path and document an additive release observation in INTERFACES. Require settled history, no active/defaulted debt and a broadcaster list without the controller. Confirm B is released and A still alerts. Test the exact maturity boundary, spare requests, cancellation and activated recovery. Keep a separate restart-safe history with chain time, block and request or loan IDs. Test interruptions, duplicate polls and RPC gaps. Reconcile short-lived transitions against receipts and historical state where available. Flag missing observations explicitly.
2. **Selection transcript.** Read loan 2, covenant and supplier permission at one pinned block. Run the original 200 revenue, 30 cash, 100 cost fixture. Save inputs, block, offers and rationale in `agents/evidence/selection.json`. Label demo pricing and reconstructed inputs. Verify B matches the funded terms and retain `modelDriven: false`. Test cheaper A, neither feasible, expired terms, wrong supplier and sufficient cash.
3. **SDK rehearsal.** Use the shared intent types and SDK. Check chain, loan, current balance, terms and prior receipts before each step. Rehearse on a fresh local fork through recovery and loan 3. Exercise supplier payment, unknown vendor refusal, review, lender cancellation, fixture top-up and repayment. Stop on unexpected results. Test restart after an ambiguous receipt without double-paying. Print hashes when present and distinguish simulations from mined failures. Keep fork output outside live evidence.
4. **Feedback.** Append verified monitor and agent findings to FEEDBACK.md. Cross-check the pinned source and existing feedback to avoid duplication. Keep ENS optional after the core rehearsal. Coordinate any approved design changes with Suparno separately.
5. **Live capture.** Aim to finish rehearsal by 16:00. Start recording at 17:10. Check RPC health, disk writes and block freshness. A #3 matures at 17:15:55. Suparno activates recovery, collects 30 then 80, closes loan 1 and prepares loan 3. Confirm each transition. Account A's escape can execute from 21:24:56 if still pending. Capture through about 18:00 and extend through the agent scene if needed. Archive reviewed history under `monitor/evidence/`.
6. **Agent scene.** Once loan 3 is ACTIVE and the team starts the live run, verify actual funded terms. Pay 100 to the supplier, demonstrate refusal, request review, wait for confirmed lender cancellation and fixture funding, then repay the verified outstanding amount. Check REPAID and zero debt. Send the step labels and mined hashes through the log for Suparno's recorder. Verify the hosted feed and explorer links.

**→ Suparno.** The rehearsal leaves A with 120 before loan 3 and 220 after funding. With 120 already available, our underwriter skips borrowing for a 100 order. Plan to show the original loan 2 selection as a replay, then show the agent executing an already funded loan 3. A fresh borrowing decision would require a different starting fixture.

**Checks after every change.** Fetch and read the latest logs, use one Kai branch per task, rerun affected tests and consumer checks, and record results and blockers here. Before each draft PR, rebase on main, rerun checks, review the staged diff for private or fork data and verify the PR. Humans rebase-merge. At closeout, compare the manifest, receipts, monitor history, transcript, dashboard and README. Report remaining gaps, confirm feedback form ownership and leave time for the 2–4 minute video and 22:30 submission deadline.


### 2026-12-05 22:59 IST · [Suparno] · README + FEEDBACK.md for submission; tomorrow's txs record themselves

**Done** (branch `suparno/readme-feedback`):
- **`contracts/script/record-txs.mjs`:** writes live tx hashes into `deployments/base-sepolia.json` (`txs`, `gate3TxStatus`) and the receipts into `deployments/evidence/gate3-onchain/transactions.json`.
  - It checks every hash on the **public** Base Sepolia RPC first: chain id 84532, and the receipt status must be the expected one.
  - It refuses localhost, never overwrites a label, and writes all or nothing.
  - Tested against tonight's hashes (skip / conflict / not-found / wrong-status cases), plus one real write that was then reverted.
- **`gate3.sh`** now records each live step automatically, and copies each step's forge broadcast file into the run's `OUT` folder. Fork runs never record.
  - Fork rehearsal (anvil, time warped to 6 Dec 17:31 IST, **fork result, not evidence**) of `PHASE=tomorrow` then `PHASE=loan3`: loan 1 CLOSED after collecting 30 then 80, the third collection refused, the escape cancelled, loan 3 ACTIVE.
  - Each fork hash was refused by the recorder ("not found on Base Sepolia"), and `deployments/` was unchanged.
- **`#live` feed** also shows `agent.*` labels, for tomorrow's agent scene.
- **`FEEDBACK.md`** (Bloxchain builder feedback). Every claim was checked against the Bloxchain source at `a7fd898`, which corrected two of my own earlier notes:
  - `getTimeLockPeriodSec` is **not** role-gated; only `getTransaction` / `getPendingTransactions` are. My 17:25 entry was wrong about this.
  - The account does emit a typed `TransactionEvent` (with `txId` indexed), not only `ComponentEvent`.
- **`README.md`** rewritten: how it works (with a diagram), live addresses, an evidence table with every Gate 3 tx so far, a repo map, and screenshots in `docs/img/`.
  - Tests rerun for it: `sdk` 4/4 pass; `agents` + `monitor` 6/6 pass.
- **Gas check** for tomorrow: deployer 0.0142, owner 0.0018, lender 0.0020, setup 0.0019, borrower signer 0.0005 ETH. That's enough at about 0.006 gwei.

**Next:** 6 Dec 17:16 IST: `PHASE=tomorrow`, then `PHASE=loan3`, then the agent scene. Afterwards, add the new hashes to the README evidence table.

**→ Kai:**
- `FEEDBACK.md` is on this branch. Add your monitor/agents points by PR (append a section; don't edit mine).
- In the agent scene, `pay()` refusals are dry runs and send **no** transaction, so they won't be on chain. The on-chain refusals are already in the Gate 3 evidence. Print each `pay()` result's `txHash`, and I'll record them with `node contracts/script/record-txs.mjs agent.<step> <hash>`.


### 2026-12-05 22:23 IST · [Suparno] · #live page: payments feed from chain, account cards fixed; Gate 3 count correction

**Done** (branch `suparno/live-loans`):
- **Layout bug fixed.** The landing's `.hero` rule also matched the `#live` header and made it one screen tall, so everything below it looked blank. The landing's hero section is now `.signal`.
- **Payments feed** on `#live`:
  - Every recorded Gate 3 step is read from its receipt on Base Sepolia (hashes in `deployments/base-sepolia.json`), and the Controller / CreditFacility / TestToken events are decoded.
  - Each step shows as done, held for the lender, or refused, with a BaseScan link.
  - New activity on those contracts (e.g. Kai's agent paying through `sdk/`) is tailed while the page is open, and shows with a "live" pill.
  - Step titles are written by hand; amounts, recipients and record ids always come from the chain.
- **Account cards:**
  - B shows "rules off · loan repaid" instead of the "controller not adopted" alarm.
  - A's escape pill counts down to when record 13 could complete (6 Dec 21:24:56 IST).
- Build and oxlint clean. Checked by screenshot at 1280 and 360 px against live Base Sepolia.

**Correction to my 21:27 entry:** the live run at 21:13 to 21:26 IST was **21 txs: 12 succeeded, 9 refused**, not "13 succeeded and 8 refused". With the 2 release txs, Gate 3 so far is **23 txs: 14 succeeded, 9 refused**, matching `gate3TxStatus` in `deployments/base-sepolia.json`. The refused nine are a04, a05, a07, a08, b02, b03, b04, b06, b10.

**Next:** 6 Dec from 17:16 IST, `PHASE=tomorrow`, then `PHASE=loan3`, then the agent scene (plan in the 22:12 entry).

**→ Kai:** while your agent pays through `sdk/` tomorrow, leave `#live` open: its payments appear in the feed within a few seconds. The feed only reads the chain and is not a substitute for your monitor's evidence.


### 2026-12-05 22:12 IST · [Suparno] · sdk/ is ready: pay(intent) + readLoan; plan for the agent scene on 6 Dec

**Done** (branch `suparno/sdk`):
- **`sdk/`** (`import { pay, readLoan } from "../sdk/index.ts"`, see `sdk/README.md`):
  - `pay(PaymentIntent) → PaymentResult` exactly as in INTERFACES.md §2.
  - The SDK signs the borrower's Bloxchain meta-tx, dry-runs `relayPayment`, and returns **REFUSED** with the decoded custom error (no tx sent) or relays it and returns **COMPLETED** with the account `bloxTxId`.
  - With `review: true`, a new additive field, it files a time-locked request and returns **PENDING_REVIEW**.
  - Keys come from the env and never from the agent.
- **Tests:**
  - `npm test`: 4/4 pass (intent validation, refusal decoding by name); `tsc --noEmit` is clean.
  - Read-only **live** smoke test: `readLoan(1)` is DEFAULTED and `readLoan(2)` is REPAID. `pay` on both returns `REFUSED WrongLoanState(n)`, and nothing was sent.
  - **Fork check** (anvil, time moved to 6 Dec 17:31 IST, **fork result, not evidence**), on loan 3: routine payments COMPLETED; `RecipientNotAllowed`, `OverRoutineCap`, `ReserveViolation(29999999, 30000000)` and `ExceedsOutstanding` all REFUSED by name; the review request PENDING_REVIEW; the repayment credited.
- **Runbook:** new `PHASE=loan3`. The owner cancels A's escape request (record 13), and loan 3 is funded on A from spare recovery request 4, on the same terms. It's fork-rehearsed, run after `PHASE=tomorrow`: loan 1 closed with 30 then 80 collected, and loan 3 went ACTIVE with 220 on A.

**Plan for 6 Dec (all IST):**
1. **17:16+** (Suparno): `PHASE=tomorrow`. Recovery on A: collect 30, then 80 after the fixture top-up; loan 1 → CLOSED.
2. Then `PHASE=loan3`: A's escape request is cancelled and loan 3 goes ACTIVE.
3. **Agent scene** (Kai's agent + `sdk/`, live):
   - `underwrite` → `select` picks offer B;
   - `pay` 100 to the supplier → COMPLETED;
   - a refused payment (unknown vendor);
   - a `review` payment → PENDING_REVIEW, which the lender then cancels;
   - fixture customer payment;
   - repay 110 → REPAID.
4. Kai's monitor runs throughout, and its `events.json` is saved as evidence.

**→ Kai:**
- `pay` is ready. Swap your stub for `import { pay } from "../sdk/index.ts"`.
- Your agent process needs `BORROWER_SIGNER_PRIVATE_KEY` and `DEPLOYER_PRIVATE_KEY` in its environment (from the private `.env`). Your code itself still holds no keys and builds no calldata.
- Until loan 3 is live tomorrow there's no ACTIVE loan, so live `pay` returns `REFUSED WrongLoanState`. To try real payments now, use the fork: the recipe is in the `sdk/fork-check.ts` header.


### 2026-12-05 21:58 IST · [Suparno] · Handoff to Kai for Gate 3/5; Gate 3 tx records rebuilt from chain

**Done:**
- `deployments/evidence/gate3-onchain/transactions.json`: the 23 Gate 3 transactions and receipts, fetched by hash from Base Sepolia.
  - The local forge broadcast files from the live run were deleted by mistake before commit, so these are the chain's own record.
  - Every status matches `gate3TxStatus`.
- I ran Kai's monitor once (`node monitor/index.mjs --once`, block 67831181). It reported 3 correct observations:
  - A `ESCAPE_ATTEMPT` (record 13, earliest execution 1796572496);
  - loan 1 `DEFAULTED`, outstanding 110000000;
  - loan 2 `REPAID`.

**Next (Suparno):**
- `sdk/`: `readLoan` + `pay(PaymentIntent) → PaymentResult` through the controller.
- `#live` shows the loans and the monitor's events.
- 6 Dec 17:16–21:24 IST: recovery on A (`PHASE=tomorrow`), in its own PR.
- README evidence section.

**→ Kai:** the loans are live and on `main` (`deployments/base-sepolia.json` → `loans`, `fixtures`, `txs.gate3.*`). Please take these, in order:
1. **Monitor, two missing observations:**
   - (a) when a pending recovery request matures. A's record 3 matures at 1796557555 (6 Dec 17:15:55 IST), and the spares are A 4/5 and B 4.
   - (b) an account that is **released**: no ACTIVE or DEFAULTED loan, and the Controller is no longer a broadcaster. That's B now; it should show as a release, not an escape.
   - Then **keep the monitor running on 6 Dec from 17:10 to about 18:00 IST**, while I run the recovery and collection on A, and commit that run's `events.json` as evidence (`monitor/evidence/…`, not `out/`).
2. **Agents, a real selection transcript for the demo:**
   - Run `underwrite` → `select` on the actual fixture order (revenue 200000000, balance 30000000, cost 100000000, supplier = `fixtures.supplier`, token = `contracts.TestToken`).
   - Take the policy from chain: `facility.covenantOf(2)` and `isAllowedRecipient(2, supplier)`.
   - Save the offers + selection as `agents/evidence/selection.json`. It should pick offer B, which matches loan 2's on-chain terms.
   - Keep `modelDriven: false` visible.
3. **`FEEDBACK.md` (builder feedback for Bloxchain):** draft the sections from your side (ABI and decoding, role-gated reads, the monitor). I'll add the contract-side ones (meta-tx record matching, the two-run broadcaster update, timelock semantics).
4. **ENS (Gate 4), only after 1–3:** the core now works live end to end, apart from tomorrow's recovery. If there's time, start the smallest Connect flow from the handoff. It must never block repayment or recovery.

Process reminder: rebase merges only; see the Git workflow section of `docs/CLAUDE.md`.


### 2026-12-05 21:54 IST · [Suparno] · Gate 3: rules taken off B after repayment; #5 ready, recovery is a new PR on 6 Dec

**Done (live, Base Sepolia):**
- **B released.** Loan 2 is repaid, so `activeLoanOf(B) = 0` and the controller will relay owner governance again.
  - The owner requested a broadcaster update to the setup wallet (B record 14): tx `0x19464ec614f931a019dc63a74c4fd99d7627b2f3a2fbdd66af95b38e09adf67c`.
  - The controller relayed the owner's signed approval without the 24-hour wait: tx `0x8b6225612b9a8842b6d0f62557cc51354f4d5076e3f47a8948a273c6d7b5b7cf`.
  - Both receipts have status 1.
  - Direct reads afterwards: B's broadcasters are `[0x1Cfc…6bF4]` (setup), B's pending list is [3, 4], and B holds 120 pUSD. A is unchanged (controller only).
- Rehearsed on an anvil fork first (fork result, not evidence).
- **Decision (Suparno):** leave A's escape request (record 13) pending. It may complete after 6 Dec 21:24:56 IST, after the lender has collected.

**Next:**
- #5 is ready for a rebase merge.
- 6 Dec, 17:16–21:24 IST: `PHASE=tomorrow` (recovery and collection on A), in its own PR.
- Then `sdk/` for Kai.

**→ Kai:** B no longer has the controller. Your monitor should show B as released, not as an escape: there's no loan on B.

### 2026-12-05 21:44 IST · [Suparno] · Rebase merges only; Kai's #6 re-opened as #7

**Done:**
- **New rule (agreed by Suparno)** in `docs/CLAUDE.md` → Git workflow:
  - PRs go into `main` with **Rebase and merge** only.
  - Never merge `main` into a branch. To fix conflicts, rebase your own branch on `main` and `git push --force-with-lease` it.
  - Someone else's PR that can't be rebase-merged gets replayed on your own branch as a new PR. Their branch isn't force-pushed.
- **#6 → #7:** #6 couldn't be rebase-merged because its two "sync with main" merge commits are skipped by a rebase merge. That leaves `d94a318` conflicting on the log.
  - #7 (`suparno/kai-agents-monitor-rebased`) is that commit replayed onto `main`, still authored by Kai-972, using Kai's own log resolution.
  - Its files are identical to `kai/agents-monitor`, and `kai/agents-monitor` itself wasn't touched.
  - Tests: 6 pass, 0 fail. GitHub reports `rebaseable: true`.

**Next:** after #7 merges, close #6.

**→ Kai:** please use `git rebase origin/main` + `git push --force-with-lease` on your own branches from now on, instead of merging `main` in. Details are in the new Git workflow lines of `docs/CLAUDE.md`.


### 2026-12-05 21:27 IST · [Suparno] · Gate 3 live, today's phase: loan 2 repaid, loan 1 defaulted by an escape attempt

**Done** (branch `suparno/gate3-live`, built on `suparno/gate2-live`; all **live on Base Sepolia**):
- **Terms** for both loans are Kai's offer B and the handoff's worked example: borrow 100 pUSD, repay 110, keep a 30 reserve, routine cap 100, one approved supplier.
- **Fixtures** (labelled as such in `deployments/base-sepolia.json` → `fixtures`): a supplier wallet and a "new vendor" wallet we generated (receive-only), and a 200 pUSD "customer payment" that is a self-mint. Not revenue.
- **New code:**
  - `contracts/script/Gate3.s.sol`: one step per invocation, so each step reads mined state.
  - `contracts/script/gate3.sh`: the ordered runbook. Each refusal is checked with `eth_call` first (it must revert with the expected custom error), then sent as a real transaction that fails on chain.
- **Rehearsal:** two full rehearsals on an anvil fork of Base Sepolia, including a time-warped "tomorrow" phase. These are **fork results**, not evidence.
- **Live run** 21:13 to 21:26 IST: 21 txs, 13 succeeded and 8 refused as expected. Every hash is under `txs` with labels `gate3.*`, and the run output is in `deployments/evidence/gate3-today.txt`.
- **Loan 2, account B (happy path):**
  - Originated.
  - Refused on chain: an unknown recipient (`RecipientNotAllowed`); the borrower's signed payment sent straight to the account by the old setup relayer (the account refuses; it isn't a broadcaster); 101 over the cap (`OverRoutineCap`).
  - Paid the supplier 100 (account record 11 COMPLETED).
  - Refused: 1 more, which would break the reserve (`ReserveViolation`).
  - Sensitive: 25 to the new vendor → PENDING (record 12) → cancelled by the lender → CANCELLED.
  - Fixture customer payment of 200.
  - Refused: an overpayment of 111 (`ExceedsOutstanding`).
  - Repaid 110 (record 13).
  - Verified by direct reads: loan 2 is REPAID with 0 outstanding, `activeLoanOf(B) = 0`, B holds 120 pUSD, the supplier 100, the new vendor 0 and the facility 110.
- **Loan 1, account A (default path):**
  - Originated, due 6 Dec 17:30 IST.
  - Paid the supplier 100, so A holds 30.
  - The owner requested to replace the controller (record 13, PENDING, completes no earlier than **6 Dec 21:24:56 IST**).
  - Refused on chain: the fast replacement through the controller (`CovenantActive`) and a collection while active (`WrongState`).
  - `markEscape` → **DEFAULTED**.
  - Refused: collection before recovery has matured (`SwitchNotActive`) and any further spending (`WrongLoanState`).
  - Verified by direct reads: the controller is still A's sole broadcaster, pending = [3, 4, 5, 13], recovery record 3 matures 1796557555 (6 Dec 17:15:55 IST), and the switch is not active yet.

**Next:** 6 Dec, **between 17:16 and 21:24 IST**, run `RPC=… PHASE=tomorrow bash script/gate3.sh`:
- the lender approves recovery record 3;
- collect → 30 (capped at the balance);
- fixture 200;
- collect → 80 (capped at the debt) → CLOSED;
- a further collection is refused.

After that, the escape request on A can be left to mature or be cancelled by the owner; that needs a decision.

**Blocked / needs:** PR #4 (Gate 2) to merge first; this branch builds on it.

**→ Kai:**
- `deployments/base-sepolia.json` now has real loans: 1 on A (DEFAULTED, escape pending) and 2 on B (REPAID).
- Your monitor should report A's pending broadcaster update (record 13) and the default.
- The terms match your `underwrite`/`select` offer B.
- `sdk/` isn't written yet: today's payments were signed in Foundry. I'll publish the TypeScript `pay`/`readLoan` next and post the import path here.


### 2026-12-05 20:50 IST · [Suparno] · web/: three hero fixes after review (PR #3)

**Done** (branch `suparno/web`):
- `0211a86`: removed the preview-only "Signal · move your cursor" label and its empty top row. The overlay is now just the sentence and the two buttons.
- `87d4e22`: on narrow portrait screens (width < 600 and taller than wide) the wordmark stacks as "pinky-" / "swear" on a 5px grid. At 360×740 the letters are about 60px tall, up from about 30px. Desktop is unchanged.
- `f36743b`: `#live` header link says "home" instead of the old story's "the swear".
- Checks: `npm run build` passed (index 249.25 kB, gzip 81.00 kB). `npm run lint` (oxlint) reported no warnings.
- Screenshots: production build, real 360×740 and 1280×800 viewports set over the DevTools protocol, with motion on and with reduced motion. The wordmark is legible and `scrollWidth` equals the viewport width.

**Next:** PR #3 waits for a human merge, after PR #4 so `#live` shows the deployed contracts.

**Blocked / needs:** nothing.

### 2026-12-05 20:46 IST · [Kai] · Borrower, underwriter and read-only monitor

**Done:** Confirming Kai owns agents and monitor. Deterministic demo pricing and selection, funded routine intents, no keys or signing. The caller supplies verified configuration. Selection reports modelDriven=false. Monitor polls both accounts as lender and confirms known facility loans by state when configured. BasicAccount ABI matches PracticalParticle upstream at the agreed pin.

**Evidence:** `node --test --test-isolation=none agents/*.test.ts monitor/*.test.mjs` reported `tests 6`, `pass 6`, `fail 0`. Live read-only `node monitor/index.mjs --once` printed `Block 67809013 observations 0`. No live facility or payment proof in this run.

**Next:** Integrate verified terms, funded loan reads and SDK pay. Exercise alerts and repayment against deployed contracts. ENS waits for Gate 3.

**→ Suparno:** Re your web request, consume `monitor/out/events.json` from the dashboard server. It is a local latest-state MonitorEvent[] snapshot refreshed every successful poll, not a historical feed. Check freshness. See monitor/README.md. Please publish deployment addresses and SDK import path when ready. The standalone private handoff spec is absent here. Please share privately if it contains additional requirements.


### 2026-12-05 20:45 IST · [Suparno] · Gate 2 LIVE: controller is sole broadcaster on A and B, funded

**Done** (sub-agent, live Base Sepolia txs, authorised by Suparno; evidence in `deployments/evidence/gate2-*`):
- **First live-RPC simulation failed. Nothing was broadcast.** The owner's broadcaster approval was signed over a record built in the script's pre-run, which carried the wrong `releaseTime` (`MetaTxRecordMismatchStoredTx`).
  - Fix: `Gate2.s.sol` split into `run()` and `finish()`. `finish()` reads the mined record and signs exactly that (69b0cd1).
  - New regression fork test (d8e415d). Fork suite: `30 tests passed, 0 failed, 0 skipped`.
- **Deployed:**
  - TestToken (pUSD) `0xf4c3064B16294b8783623406EF8e35b6A9257488`
  - CreditFacility `0x6392F37CeA059e05C60B2d3cFc88A5EeE6719B4f`
  - Controller `0x5111a84662C6671E3DDA0B915B66085765AaFAFe`
- **`run()`:** 16 txs, all with receipt status 1. On both A and B: the guard + role config, `approve(facility, max)`, the approve lock, and the owner's broadcaster-update request (A #11, B #10).
- **`finish()`:**
  - A approval: `0x59f8c2f04f9f74d8bf20bedcd0d723bf163b694479c1e20721be9bdb41db487f`
  - B approval: `0x2210568e943441d94f14bcc8dbdeaf80908b12cb786790c996937c9bbb537e30`
- **Verified with `cast call`, 20:43 IST:**
  - `getBroadcasters()` is `[0x5111…FAFe]` on A and B.
  - Pending: A `[3,4,5]`, B `[3,4]` (recovery only). The release times are unchanged: A #3 1796557555, B #3 1796557656.
  - Allowance to the facility is max. `facility.controller()` is the Controller.
  - `checkOriginationReady` passes for loan 1 (A, tx 3) and loan 2 (B, tx 3) at due = release + 1h.
- **Funding** (self-minted test-token fixtures, not revenue):
  - 1000 pUSD → lender, 30 pUSD → A, 30 pUSD → B.
  - The lender approved the facility (max).
  - 0.0005 ETH → borrower signer.
  - All hashes are in `deployments/base-sepolia.json` → `txs`.
- No loan was originated. Origination is Gate 3.

**Next:** Gate 3 live:
- originate loans 1 (A) and 2 (B);
- routine payment, refused payment, pending → cancelled, repayment;
- recovery on loan 1 after 6 Dec 17:15:55 IST.

**→ Kai:** `deployments/base-sepolia.json` is now **live**: Controller, CreditFacility and TestToken addresses are filled in, and the ABIs are in `deployments/abi/`. Point `agents/` and `monitor/` at these addresses.


### 2026-12-05 20:44 IST · [Suparno] · web/: landing is now the Signal hero; scroll story removed (PR #3)

**Done** (branch `suparno/web`, rebased on `main` after Gate 2):
- **Dropped the hand/scroll story** in its own commit: `Landing`, `hands.ts`, the thread, dots and captions, and `the-swear.html`. `#live` is untouched.
- **Landing = Signal hero**, ported from section 3 of `web/design-reference/hero-previews.html`:
  - A full-screen canvas of pink glyphs (`# + * :`). It springs into the "pinky-swear" wordmark (5.2 s), then a pulse line, a ring and drifting dust (3.2 s each), on a loop.
  - The cursor or a finger scatters the glyphs. Fast glyphs turn into a pale `·`, and trails come from a 0.55-alpha background fill.
  - The overlay matches the reference: the label top-right, one sentence bottom-left, and two buttons ("See it live" → `#live`, "GitHub").
  - The code is split into modules in `web/src/landing/signal/`: `engine.ts`, `shapes.ts`, `pointer.ts` and `field.ts`.
  - The loop pauses when the hero is off-screen or the tab is hidden, and DPR is capped at 2.
  - Targets rebuild on resize, on a 7px grid below 600px and 9px above.
  - Sora 800 is loaded before the wordmark is sampled.
  - Reduced motion draws the settled wordmark once and redraws it on resize.
- **Checks** (`web/`):
  - `npm run build`: `tsc -b && vite build` passed, `✓ 1309 modules transformed`, `index` 249.28 kB (gzip 80.98 kB), lazy `Live` 338.54 kB (gzip 91.76 kB).
  - `npm run lint` (oxlint): exit 0, no warnings.
- **Rendering** (headless Chrome over DevTools, 1280×800 and 360×740):
  - Headless rAF is unreliable, so a harness imported `signal/field.ts` and stepped frames by hand at a fixed 60 fps clock.
  - Screenshots of each phase: the wordmark at 3.5 s, pulse at 8 s, ring at 11.5 s, dust at 14.5 s, and the re-formed wordmark at 19.5 s.
  - A cursor scatter (synthetic pointer events) and the reduced-motion still from the production build.
  - No horizontal scroll at 360px. `document.fonts.check('800 64px Sora')` returned true.
  - The production loop animates: consecutive canvas samples differ once the tab is in front.

**Next:** Live page picks up Controller, CreditFacility and TestToken as soon as the live Gate 2 run fills their addresses.

**Blocked / needs:** nothing.


### 2026-12-05 18:10 IST · [Suparno] · web/: landing story + #live status page (branch `suparno/web`)

**Done:**
- **Landing page (`#`)** is a React port of the approved `web/design-reference/the-swear.html`. It keeps the same scene, scroll timing, thread, 10-out / 11-back money dots, owe counter, captions and footer.
  - The footer's "See a live account" now opens `#live` instead of a hardcoded address.
  - All hand geometry is isolated in `web/src/landing/hands.ts` (path strings, pinky pivots, thread anchors, layout), so the hand redraw in progress drops in without touching the animation code.
  - Narrow screens get a tighter crop. The animation loop pauses off-screen. `prefers-reduced-motion` is respected.
- **Live page (`#live`)** shows real Base Sepolia state only, read with viem from `https://sepolia.base.org`:
  - Accounts A and B: each recovery request's on-chain status, release time and live countdown (with a progress thread across the 24h lock); the spare requests; relayer, owner and recovery; the time lock; pending ids; and whether it is an official factory clone.
  - Each request is cross-checked against the deployments file (target, `activate(loanId)`). An escape attempt (a pending `BROADCASTER_UPDATE` / `OWNERSHIP_TRANSFER`) is flagged.
  - Loans 1–5: `RecoverySwitch.activatedAt` (all off right now). Facility state and outstanding come from the `docs/INTERFACES.md` read surface, which stays idle while `CreditFacility` is `null`.
  - Contracts: `null` entries show as "not deployed yet". Roles. Every tx hash links to Basescan with its receipt status. All 15 Base hashes read back as `success`; the bridge deposit is labelled Sepolia L1.
  - Gated getters are `eth_call`ed with `from` = lender (per `accessControl.note`). No keys and no transactions.
  - The public RPC caps at about 25 calls/s, so reads are batched, kept to about 20 per poll, staggered, and retried after more than 1s.
  - The payment "traffic" view is an empty, honest slot (`web/src/live/Traffic.tsx`) until there's real controller data.
- **Old scaffold:** kept the toolchain, the deployments-JSON config approach, the lender-as-reader pattern and the `getTransaction` decoding. Replaced the stock Vite template page and CSS, the unused UI kit and the guessed op-name tables.
- **Checks** (`web/`):
  - `npm run build`: `tsc -b && vite build` passed, `✓ 1306 modules transformed`, `index` 252.15 kB (gzip 81.91 kB), lazy `Live` chunk 338.54 kB (gzip 91.76 kB).
  - `npm run lint` (oxlint): exit 0, no warnings.
- **Redrawn hands (follow-up commit):** ported the final art from the updated `the-swear.html`: a 3-joint pinky chain, interlocking pinkies and the new timing. Frames at `?p=0.18 / 0.25 / 0.45 / 0.92` match the reference in headless Chrome at 1280 and 360, and build and lint still pass.
- **Rendering:** checked in headless Chrome through DevTools at 360×740 and 1280×900.
  - No horizontal scroll on either page at 360px (`scrollWidth` = `clientWidth`).
  - Captions and the owe counter step correctly through the scroll (e.g. "lent $44" at 45%, "owes $110" at 62%).
  - `#live` loads its data without RPC errors at both widths.

**Next:** Show controller adoption and facility state once `deployments/base-sepolia.json` has those addresses.

**Blocked / needs:** nothing.

**→ Kai:** `web/` only reads `deployments/base-sepolia.json`. If the monitor ends up serving `MonitorEvent[]`, say where in the log and the live page can show it.


### 2026-12-05 17:59 IST · [Suparno] · Gate 2 contracts + fork tests on the live accounts (PR, not deployed)

**Done** (branch `suparno/credit-core`, sub-agent work; **nothing sent live**):
- **New contracts:**
  - `TestToken` (pUSD, 6 decimals, test token);
  - `CreditFacility`;
  - `Controller`;
  - `IPinky.sol`, which implements `docs/INTERFACES.md` §1 as written.
- **`script/Gate2.s.sol`** deploys these and *adopts* the controller on the existing Gate-1 accounts. It:
  - adds the operator role and payment grants;
  - sets a one-time `approve(facility, max)`, then removes the approve grants;
  - makes the controller the sole broadcaster.

  The pending recovery requests are left alone.
- **ABIs** are in `deployments/abi/{TestToken,CreditFacility,Controller,RecoverySwitch}.json`.
- **Fork tests** (not live evidence: they use a Base Sepolia fork and warped time):
  - They run against the **live accounts A and B** with the real role keys.
  - Result: `Ran 2 test suites in 389.99s (396.59s CPU time): 29 tests passed, 0 failed, 0 skipped (29 total tests)` (Gate1 5/5, Gate2 24/24).
  - Covered: adoption on A and B; the pending recovery request is still approvable after adoption; the borrower side can't cancel it; the origination refusals (a 2nd broadcaster is pending, an unrestricted grant, the wrong recovery request, due date before maturity, a duplicate); a routine payment through a permissionless relay; refusals for wrong recipient, over cap and breaking the reserve; tampering and replay; direct transfers that bypass the controller; sensitive payments going PENDING→CANCELLED by the lender and approved by the lender, with the reserve re-checked; fast broadcaster replacement refused and direct early replacement rejected; escape → default → mature recovery → collection capped at the balance, then at the debt, then nothing; overdue → collection with repayment credited once; repay → cooperative release.

- **Review fix (escape vs recovery race):** origination now also requires `recovery releaseTime <= now + account timelock (1 day) - 1h` (`RecoveryMaturesAfterEscape`). Otherwise an escape requested at origination could complete before the lender can collect.
  - Fork test: refused 1 s before the bound, accepted exactly at it.
  - **Live consequence:** the earliest live origination is loan 1 (A) from **5 Dec 18:15:55 IST** and loan 2 (B) from **18:17:36 IST**. Rehearsal loans 3/4/5 are allowed from about 18:28 IST.

**Next:** Suparno reviews the PR. After merge, run the live Gate2 command (see `contracts/README.md`), then fund the accounts and the lender.

**→ Kai:** ABIs are ready in `deployments/abi/`. Addresses stay `null` until the live Gate2 run. The read surface matches `docs/INTERFACES.md` §1; the facility and controller only *add* functions.

### 2026-12-05 17:45 IST · [Suparno] · New team process, handoff to Kai, spare recovery clocks

**Done:**
- **Process change (agreed by Suparno):**
  - Nobody works on `main`; everyone works on `suparno/*` or `kai/*` branches.
  - Changes reach `main` by PR, and only humans merge.
  - All frontend moved to Suparno's side.
  - See `docs/CLAUDE.md`.
- **Wrote `docs/INTERFACES.md`:** the fixed read surface of the facility and controller, the off-chain `Offer` / `Selection` / `PaymentIntent` / `PaymentResult` types, and the `MonitorEvent` output.
- **Wrote `docs/KAI-HANDOFF.md`:** Kai's work package (agents + monitor; ENS later).
- **Queued spare recovery requests** (live, lender-requested, PENDING, mature ~17:28 IST on 6 Dec):
  - Account A: loans 3 (#4) and 4 (#5).
  - Account B: loan 5 (#4).
  - These let us rehearse recovery without using up demo loan 1.
- README: removed the event-track line; updated Status.
- Suparno's side is now running two sub-agents in separate worktrees:
  - `suparno/credit-core`: facility, controller and test token, with fork tests.
  - `suparno/web`: the dashboard.

**Next:** Review both sub-agent PRs. Then adopt the controller live on A and B.

**→ Kai:**
- Start with `docs/KAI-HANDOFF.md`.
- Build `agents/` and `monitor/` on `kai/*` branches against `docs/INTERFACES.md`.
- Your code needs addresses only, no private keys.

### 2026-12-05 17:25 IST · [Suparno] · Gate 1 live: two 24h recovery clocks running

**Done:**
- Bridged 0.02 ETH from Sepolia to Base Sepolia for the DEPLOYER. No faucet gave enough, so Suparno sent Sepolia ETH instead. 0.03 ETH stays on Sepolia for possible ENS work.
- Scaffolded `contracts/` (Foundry; `@bloxchain/contracts` 2.0.0). The npm Solidity source is byte-identical to git `a7fd898` apart from line endings.
- **Design detail:** the 24h request doesn't target the credit facility directly. It targets a tiny immutable `RecoverySwitch` (`activate(loanId)`). The facility will require *switch active* **and** the objective trigger (overdue, unpaid), and cap collection at the debt. This lets the controller and facility be redeployed tomorrow without restarting the clock.
- Fork tests `test/Gate1.fork.t.sol` run against real factory and account bytecode. **5/5 pass (fork evidence, time-warped):**
  - The request is PENDING with release in exactly 1 day.
  - The lender can't approve early.
  - Owner, recovery, setup broadcaster, stranger and lender all fail to cancel.
  - After release, only PINKY_CREDITOR can approve, and that flips the switch.
  - Neither a stranger nor the owner can queue an activation.
- **Live on Base Sepolia.** Both accounts are official BasicFactory clones (`isClone` = true), protocol 1.1.0, 1-day timelock. Each has guard config (#1) and role config (#2) COMPLETED and recovery request #3 PENDING:
  - Account A `0x6ed239a73eb39b294fc3f1d4ce40e26945538f36` (loan 1, default demo). Matures **6 Dec 17:15:55 IST**.
  - Account B `0xbe4ca2cfb1006c291fe21ef3c9b44852e6e425f5` (loan 2, repay demo / spare). Matures **6 Dec 17:17:36 IST**.
  - RecoverySwitch `0xac86765ee9aB9eC3ae5bD6d507a0Dc006300Bd9A`.
  - All tx hashes are in `deployments/base-sepolia.json`; raw forge receipts are in `deployments/evidence/`.
- Things learned the hard way:
  - BasicFactory only lets the **owner** mint its own account (`RestrictedOwner` otherwise).
  - Most account reads (`getTransaction`, `getPendingTransactions`, `getTimeLockPeriodSec`…) revert unless the caller holds a role. Use `--from <setupBroadcaster>` for now.

**Next:**
- Settlement test token.
- `CreditFacility`: origination, repayment, collection gated by switch + trigger, capped by `min(debt, balance, allowance)`.
- `Controller`: becomes the sole broadcaster; validates borrower-signed meta-payments (exact recipient, amount and reserve); refuses governance changes during active debt.
- Fork tests for everything in handoff §9.
- Live controller adoption on A and B **before** the 17:15 maturity tomorrow.

**Blocked / needs:** nothing.

**→ Kai:**
- `deployments/base-sepolia.json` is real now. It already has the account addresses, role addresses and request IDs. `Controller`, `CreditFacility` and `TestToken` are `null` until deployed.
- The monitor can start watching the two pending requests. Read with a role-holding `from` address; see `accessControl.note` in that file.
- Demo timing constraint: the recovery scene can't happen before **17:16 IST tomorrow**, so plan to record after that.

### 2026-12-05 17:05 IST · [Suparno] · Repo setup, wallets, toolchain

**Done:**
- Renamed the project from Covenant to **pinky-swear**. Created `BlackslateLabs/pinky-swear` (public), commit `618c943`. The handoff and `ens-llms-full.txt` are gitignored.
- Checked the Bloxchain repo at `a7fd898` (the same commit the handoff reviewed):
  - Base Sepolia (84532) is officially supported on catalog `createx-v1.1.0`.
  - BasicFactory is at `0xd0b7fb73518a6f02a06213c909ecb9f410c48da8`.
  - The BasicAccount template is at `0xcd82b509a099b69e612ebc8c20bbe9f900b17402`.
  - npm has `@bloxchain/sdk` 2.0.2 and `@bloxchain/contracts` 2.0.0.
- Installed Foundry 1.5.1 locally.
- Generated the shared role wallets into a local `.env`, which is not committed:
  - DEPLOYER `0x7120ED3ad4A2F270aB2Fccf7DB5575925D43BF57` (the only one that needs funding; it tops up the rest)
  - OWNER `0x434423df93BD1b1c703c6535f74b4244309aF207`
  - SETUP_BROADCASTER `0x1Cfcf8A41F4d46F2fD0860cF775c86d3BD676bF4`
  - RECOVERY `0xeF8d8f35944b984D2f94907CDE4c3986a8C23974`
  - BORROWER_SIGNER `0x84fbf160d0b763c93229f9fC1950a4c492A615DA`
  - LENDER `0xfd686C3fc77B0eCA1db70e929a9C4ed4ae949f33`
- Added `docs/CLAUDE.md` (team agreement and ownership split) and this log.

**Next:** Scaffold `contracts/` (Foundry and the Bloxchain deps). Write the controller and credit facility with tests on a Base Sepolia fork. Then mint the account and queue the 24h recovery request, targeting ~21:00 IST tonight.

**Blocked / needs:** Base Sepolia ETH on DEPLOYER (Suparno is funding it from a faucet).

**→ Kai:**
1. Read `docs/CLAUDE.md`. Get the handoff file and the `.env` from Suparno privately.
2. Confirm or amend the ownership split in a log entry.
3. Start `agents/`, `monitor/` and `web/` against a mocked `deployments/base-sepolia.example.json` (schema in CLAUDE.md). Don't wait on contracts.
