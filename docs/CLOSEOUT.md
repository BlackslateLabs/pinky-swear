# Pinky Swear · final handoff to Suparno and Claude Code

**Read [FINAL-CHECKS.md](FINAL-CHECKS.md) first.** It supersedes this earlier snapshot and includes the deployed consent experiment.

Updated 2026-12-06 21:18 IST. Main is at `1416939`. Suparno's [evidence branch](https://github.com/BlackslateLabs/pinky-swear/tree/a3779a3) has three further commits with receipts and feed labels. It merged cleanly in a Git conflict check. Keep this memo local. The live sequence below is a receipt checklist. Never repeat completed actions.

## Earlier snapshot and reasoning

1. **Loans 1–3 are settled.** At block 68,250,647 the monitor read CLOSED, REPAID and REPAID respectively with zero outstanding. I checked the 30 and 80 collection transfers, rejected retry, escape cancellation, 100 supplier transfer, 80 vendor approval transfer, rejected repeat and [110 repayment](https://sepolia.basescan.org/tx/0xa7ae481dd7a080408dd4ff5ba5710dbeddc25514fa04e6f633915e38411822d0). Reverts establish failure. Retain the matching decoded preflight or trace for reasons.
2. **B still needs cleanup at this snapshot.** At block 68,250,715 the full-exit profile returned 11 passed, 2 failed. The lender was still a creditor and allowance was max. At 68,250,904 B held 120 and had pending #3 and #4. A held 130 with #4 and #5. IDs are account-local. Preserve A's sandbox recovery record. Re-read before taking action.
3. **Treat both B phases as required for the full-exit claim.** Use the rehearsed exitb then exitb-cancel sequence after reconciling current state. Mark the intermediate state explicitly. Only declare completion after both requests are CANCELLED and grants, allowance and settlement pass verification. Inspect every pending record, including any unexpected one. The temporary owner cancel grant must be removed. Suparno owns broadcasts.
4. **Strengthen the proof below and publish evidence.** The public sandbox GET answered closed. Check Loan 4, run the six presets once open, and replace the time-relative closed message with historical proof links. Merge evidence through human review, redeploy and rerun the verifier. Update the README count, links, roadmap statuses and feedback confirmation. Check the existing cut and submission portal. Bilateral consent remains a design.
5. **Use receipts as the historical source.** The local recorder checkpoint stalled at 68,226,344. Current observations came from separate public reads. Preserve gaps and backfill in bounded ranges if using the recorder history.

## Jacob's exit checklist against the pinned implementation

[EngineBlox](https://github.com/PracticalParticle/Bloxchain-Protocol/blob/a7fd898759a3c3e39256caada302718494696967/contracts/core/lib/EngineBlox.sol#L477-L691) checks current permissions for approval. Removing a role can make a request inert while the record remains pending. Another valid approver or later grant matters. EXECUTING is an intermediate state during execution. Check each known ID for terminal status and enumerate pending records at a pinned finalized block. A pending activation cannot independently collect against repaid Loan 2 because collect requires DEFAULTED. The switch permanently records activation by account and loan ID, so cancel spare requests too.

- In [fully-released.json](../sdk/profiles/fully-released.json), set `noPendingExcept` to an empty list for this dedicated B fixture, add `activate(uint256)` to `noGrantsOn` and assert an empty approval whitelist. The current profile positively accepts both pending records. For a general shared account, scope exclusions to agreement selectors, targets and governance paths. Document other requests.
- In [roles.ts](../sdk/roles.ts), replace the hard-coded passing released pending-recovery check with a real absence test. Keep the independent all-role activate grant check. Enumerate the former lender's effective memberships across all roles and privileged identities, including direct, signed and relay paths. The reusable profile checks named roles. A different role can escape those checks.
- In [verify.ts](../sdk/verify.ts), require complete exit evidence, even if the manifest's label array is empty. Verify both cancellation IDs and final statuses, zero allowance, no remaining temporary grants, zero outstanding, no active loan and a linked settlement receipt. Keep the switch whitelist visible and explain why no activation grant suffices. Pin the checks together and mark read errors unknown.
- In [Live.tsx](../web/src/live/Live.tsx), show individual conditions, or use narrower wording until all pass. The green badge can currently appear before cancellation. In Decision.tsx label the three actually compared fields. Preserve the current seven-page navigation.
- Regression cases should reject one surviving request, hidden alternate grant, restored allowance, incomplete evidence, unsettled debt and failed reads. Show the same strict profile before and after at named blocks. This is a compact sponsor demonstration other builders can reproduce.

Read the repo rules and current log first. Fetch, check open PRs, use your own topic branches and rebase. Humans merge. Use FINAL-CHECKS.md for current status and priorities. Implement against fresh main. Keep private notes, keys, signed payloads and local caches out of commits. Use the [agreed upstream pin](https://github.com/PracticalParticle/Bloxchain-Protocol/tree/a7fd898759a3c3e39256caada302718494696967).

## What we can already defend

- Two official BasicAccounts. The Controller mediates outbound activity while adopted. Borrower operator, creditor, broadcaster, owner and built-in recovery have different authority. Show the actual grants and targets with [roles.ts](../sdk/roles.ts).
- Existing mined evidence includes routine success, unknown recipient, former broadcaster refusal, reserve and cap refusals, creditor cancellation, repayment and B's broadcaster restoration. These are usable video fallbacks. The earlier manifest verifier reported 152 passed, 0 failed. A separate reusable account verifier is now shipped, including four profiles and a deliberate negative fixture. Rerun both on final evidence.
- [Loan 3 decision](../agents/evidence/loan3-decision.json) is a frozen Gemini choice. Both offers passed the local fork. A deliberate mismatch stopped spending. Groq worked independently. Only the financing selection uses a model. Pricing, order inputs, payment intents, eligibility and enforcement are deterministic or fixture-driven. Use free-tier Gemini and optional Groq only. The existing decision needs no further model call.
- The new custom domain answers and main has a seven-page dashboard, choice cards, full-exit detection and an updated monitor reader. Suparno logged 37 SDK tests for the reusable verifier work and six monitor tests after the read fix. Refresh repository test counts from final runs.
- The strongest claim is that the borrower can keep buying under rules and a counterparty can review an exception and recover a bounded debt. The lender chooses recorded origination terms today. Recovery needs reachable assets. Shared test wallets and self-minted pUSD demonstrate enforcement, with no independent revenue or credit performance established.

## Live sequence and evidence to retain

At the 20:51 check the pending list no longer showed escape #13. Record its exact disposition from the account record and cancellation receipt. The monitor saw Loan 1 [first collection](https://sepolia.basescan.org/tx/0x61e5437a09c25448b0781ed8590b998a6d932c5b98f3e7507815fe5e6c7d4313), [second collection and closure](https://sepolia.basescan.org/tx/0x71971e0f0928068eb0a570517557d657ad65e1f0db310935a8c07e997dd46b84) and [Loan 3 origination](https://sepolia.basescan.org/tx/0xe942020ac929bbeadfd8abeb503817b6d2f7b029c90713b0ac9380818702fa07). At this snapshot main ends at b13 and the evidence branch adds the later hashes. Decode amounts, balances and the intervening/refused steps from receipts.

Use [gate3.sh](../contracts/script/gate3.sh), the [agent runbook](../agents/README.md) and your existing environment. Read the target chain, signer roles, nonce, requests and receipts before each transition. The multi-step phases can partially succeed. On interruption reconcile the last hash and resume only the missing operation. Keep one writer for each output directory. Record chain, account, loan, block, tx hash, decoded event, inner BasicAccount status and before/after balances. Distinguish simulations, successful receipts, expected mined reverts and fork tests.

| Stage | Expected proof, conditional on the observed starting state |
|---|---|
| Loan 1 on A, recovery | Mined collection and closure observed. Backfill a09–a13 from chain and local run outputs. First collection takes 30 of 110 and leaves 80 outstanding. The 200 fixture mint enables the second collection of exactly 80, leaving 120 in A. Check CLOSED, zero outstanding and the refused further collection. Record a09–a13. |
| Escape and origination | Loan 3 origination observed. Verify #13 cancellation and that the executed terms match **Offer B on Account A**, recovery record #4. Confirm 100 principal, 110 due, cap 100, reserve 30, expected maturity, borrower signer, approved supplier, vendor excluded and balance 220 at funding. |
| Agent operations | From repo root set `export PINKY_DECISION_FILE="$PWD/agents/evidence/loan3-decision.json"` for the runner. Preserve the same checkout and `agents/out/live` files. Confirm supplier 100 completed. Ordinary vendor refusal here may be simulation only. Capture the 80 held request ID and registration. Confirm the lender approves this exact request, with inner status COMPLETED. |
| Narrow approval | Keep approve → vendorcheck → topup → repay. After approval A holds 40 with reserve 30. A routine 10 to that vendor fits the balance and reserve, yet must fail with RecipientNotAllowed. Capture a20's mined revert and preflight reason. This is the cleanest proof that approval did not permanently authorize the vendor. |
| Settlement | Record the 200 fixture top-up and repayment of actual outstanding. Expect Loan 3 REPAID, zero owed and A holding 130 before sandbox funding. Show B's release separately under Loan 2 and keep the balance snapshot before sandbox funding. |
| Loan 4 sandbox | Once Loan 3 is settled and review resolved, use the sandbox phase's computed reserve. Check ACTIVE and spendable 50. Verify hosted GET and all six POST presets from a fresh session. Supplier 50 should pass, and unknown recipient, over-cap, spending past reserve, early collection and fast escape should each fail for the expected reason. Save any unexpected result and fix the cause. |

**Recovery arithmetic matters.** [CreditFacility.collect](../contracts/src/CreditFacility.sol) has no requested amount argument. It takes the minimum of outstanding, balance and allowance after default and switch activation. Anyone may trigger collection into the facility. Only the lender can withdraw from it. Show the 200 available versus 80 taken, plus the remaining 120. The subsequent refusal proves closure. Avoid describing it as an arbitrary over-cap amount reverting. The earlier 111 repayment refusal is a separate borrower action. The 30 reserve constrains operating spend and can itself be collected on default.

**Quantify risk honestly.** At first collection only 27.3% of 110 is covered. The remaining exposure is 80. The fixture top-up is why final recovery reaches 100%. Show a shortfall example with no top-up as a labelled counterfactual. This answers what happens if the business fails. The protocol cannot guarantee payment, price credit risk or reach other accounts.

## Architecture decisions worth reviewing now

### 1. The most important trust gap is origination

In [CreditFacility.originate](../contracts/src/CreditFacility.sol) the lender supplies the financial terms. [Controller.checkOriginationReady](../contracts/src/Controller.sol) checks configuration and the queued recovery call. That call contains a loan ID. The borrower runner compares funded values before new purchases, after funding has occurred. An inflated recorded debt could already exist when the runner stops. A frozen JSON decision and its file digest are evidence of intent. They confer no on-chain veto. Even a perfect debt cap is only as fair as the recorded debt.

**Proposed bilateral design for independent review.** Use a narrow terms registry or a facility entry point allowlisted on the BasicAccount. The borrower requests the exact commitment and a distinct creditor approves the same account request. Check the pinned protocol's direct versus meta approval timing, grant union, broadcaster route and target whitelist. Exclude any route that lets either party complete both actions alone. The receiving contract sees the account as caller, so prove separation in the account's actual configuration. An event alone is insufficient to gate funding.

Bind chain, facility, account, lender, token, loan ID, principal, total due, maturity, reserve, per-payment cap, operator, recovery record, canonical recipient list hash, nonce and approval expiry. Bind any other value that changes authority. Funding recomputes the commitment from actual calldata, checks expiry and current readiness, and consumes it once atomically before transferring principal. Specify cancellation, invalidation after material configuration changes and failed-transfer rollback. Domain-separate recovery too. The current switch is keyed by account and loan ID across facilities.

**Acceptance tests.** Exact terms fund once. Mutate each field separately, change a supplier, replay on another chain/facility/account, reuse a nonce, expire or cancel, change a role after approval, attempt single-actor completion and fail funding mid-transfer. Check no unexpected debt, balance or authority changes. Compare normal and meta execution paths. If doing a fork prototype, publish its test command and label the deployment scope in the README. Reject partial solutions where a wrapper can be bypassed by the original lender call.

**Decision for this submission.** Preserve the existing verified run. A new enforcement path needs updated facility/controller wiring, account grants, tests, fresh evidence and agreement. Existing mature records unlock their encoded calls only. New time-locked operations can introduce fresh waits. Opening Loan 5 with the existing lender-only path would undo B's release without solving consent. If the prototype cannot meet the checks, publish the precise limitation and design now.

### 2. Define and test release

B restored its broadcaster after repayment. The old repaid loan cannot collect. Full revocation was rehearsed on forks in [ExitB.s.sol](../contracts/script/ExitB.s.sol). The fork showed interrupted runs resume, the former creditor loses approval and reads, the facility cannot transfer approved funds and the owner retains ordinary control. The live manifest still says pending.

Suparno should reconcile the deployed state, then follow both recorded `exitb` and `exitb-cancel` phases. Verify allowance zero, creditor removed, temporary approve whitelists and grants gone, owner and broadcaster unchanged. Verify B #3/#4 cancelled. Record b14–b20 as applicable and check the fully released profile at an explicit block. If any intermediate step fails, resume via the script's state checks and promptly confirm approval is locked again.

### 3. Prove the sponsor contribution

A judge can reasonably ask why a lending vault alone is insufficient. Show a borrower-signed request refused by the BasicAccount when submitted by a former broadcaster, a valid one-off approval that fails to confer ongoing recipient access, and capped collection from the borrower's own account. Attribute roles, request lifecycle, time locks and broadcaster enforcement to Bloxchain. Attribute amounts, reserve, recipients and debt accounting to Pinky Swear. Explain that meta approval can skip delay and the Controller limits which relays are available. The delayed owner path creates a visible intervention window. Someone still has to act.

Jacob also wanted a reusable verifier. [verify-account.ts](../sdk/verify-account.ts) is already built. Suparno's log reports 29/29 on the financed profile, 12/12 on B's released profile, two expected failures on the full-exit profile before release and four expected failures on the deliberately wrong profile. Publish a pinned-block example after live exit and include the wrong profile. Explain catalog-skipped clone checks, configuration assumptions and read failures. Use [verify.ts](../sdk/verify.ts) separately for the repository's transaction evidence.

## Product verdict and the best use of the remaining hours

This is a credible sponsor contender. A top-three prediction would require seeing the final entries and judging. Our biggest risk is that a judge sees a scripted wallet demo and never discovers why an independent creditor matters. Another risk is overstating what the borrower agreed to. Lead with two adversarial questions. **Can the borrower spend outside the deal? Can the lender take the surplus?** Give the judge a way to check both. Then volunteer the harder question about who set the original debt.

The comparison notes suggest useful standards. Match Payable's short path to a working interaction, Niyam's explicit bypass evidence, Kavach's quantitative limits and Public Plan's clear human review. CredETH's receivables story raises the hardest economic question. Who pays back this loan? Our buyer revenue is a fixture. Show the loss if it never arrives. These are design lessons from prior research, without a fresh competitor ranking. Additional chains, more models, a chat window and invented customer traction would dilute the evidence.

### Make the financing choice intelligible

Use one concrete scenario throughout. A service agent has 120 pUSD and needs to pay a supplier 100 and a new vendor 80 before a customer pays 200. It is 60 short. Both demo offers advance a fixed 100. Say explicitly why it borrows 100 given a 60 shortfall. Neither offer lets it choose a smaller advance and each requires a reserve. Vendor approval remains discretionary.

| If both payments clear | Offer A | Offer B, selected |
|---|---:|---:|
| Cash before customer payment | 40 | 40 |
| Reserve / usable headroom | 40 / 0 | 30 / 10 |
| Due / financing cost | 105 / 5 | 110 / 10 |
| Net order margin if paid, before gas | 15 | 10 |

Gemini paid 5 in extra projected fees for 10 more operating headroom. A is economically better if flexibility is worthless. Explain when a rational operator would choose A. The saved rationale means headroom **before** incoming revenue and repayment. It is not the final profit. Use “Offer B on Account A” throughout.

**Best new interaction after the live proof.** Let the judge change the hypothetical vendor quote from 80 to 88. Show both budgets recomputing together. A breaches reserve by 8, B has 2 left and still needs review. Show both failing above 90. No signature or LLM call. Label the comparison hypothetical and keep the recorded decision unchanged. Test exact boundaries 80, 81, 90, 91 and six-decimal units. Keep this separate from the real Loan 4 simulation. A compact table alone works if the control distracts.

## Dashboard and backend audit

Keep the existing animated landing, pink palette and typography. No Figma pass or new styling system needed. Use one plain sentence above the fold, for example “An agent borrows in its own account. Its lender can review a new vendor and recover only the recorded debt.” Put **See the proof** and **Try a payment** within one tap. Preserve a direct GitHub link. The seven existing routes already load independently with state kept in the shell. Put a small proof summary above the address inventory on the overview, using the current tabs for detail. [Live.tsx](../web/src/live/Live.tsx)

1. **Show both sides of the limit.** Two compact panels. Borrower side pairs approved 80 with rejected 10 to the same vendor. Lender side pairs 200 available with 80 collected and 120 retained. Include loan IDs, receipt links and a plain explanation. Until confirmed use pending states or earlier verified examples. Never populate success from this memo's expected numbers.
2. **Show the money over time.** Loan 1 timeline with initial debt, first collection, fixture inflow, final collection and refused retry. Derive history from checked receipts, transfers and block reads. Show block and token units. Label historical balances since A is reused. Add “What if the customer never pays?” showing 80 unrecovered at that point. Keep current Loan 4 balances separate. Show B's actual release scope nearby.
3. **Let people try and inspect.** Link to the existing sandbox, agent, payments and evidence tabs. Use the custom-domain deep links and verify reload and Back. [Overview](https://pinky-swear.blackslate.me/#live) · [Sandbox](https://pinky-swear.blackslate.me/#live/sandbox) Make identifiers copyable with full text accessible. Use text as well as color for refused, pending and complete.
4. **Design acceptance.** Inspect 360 and 390 px phones, laptop and recording resolution. No horizontal overflow, clipped rationale, unreadable dim text or animation blocking evidence. Check keyboard focus, reduced motion, touch targets, zoom, long hashes, sticky header overlap and return navigation. Capture the final deployed screens. Keep the existing video visually coherent.

### What connects today and where it can mislead

| Surface | Reality and specific change |
|---|---|
| Browser reads | [chain.ts](../web/src/chain.ts) reads Base Sepolia via viem. [hooks.ts](../web/src/hooks.ts) retains last good data on errors. Polls can observe different blocks. Label stale sections and last successful read. Pin related checks to one block where possible. Never imply the header block authenticates every card. |
| Agent choice | [Decision.tsx](../web/src/live/Decision.tsx) imports a frozen JSON at build. Its match currently compares just principal, total due and reserve. Immediately label exactly those three fields. Distinguish loading, unavailable, definitely absent, mismatch and last known. For a stronger comparison check chain, facility, loan, account, token, maturity, signer, cap via covenant reads and relevant recipient permissions at the appropriate historical block. Mark anything unobservable. Even a complete match cannot prove pre-funding consent. |
| Agent execution | [demo.mjs](../agents/demo.mjs) runs separately from the website. Ensure the explicit decision file is present for the proof run. A legacy default can coincide with B. Consider a strict proof mode that refuses missing or malformed evidence before signing. Preserve existing CLI compatibility and tests. Save decision digest, commit, funding hash and comparison result together. Check publication predates funding before saying so. Never regenerate a more flattering rationale. |
| Traffic | [feed.ts](../web/src/feed.ts) combines known hashes with recent logs. Reverts emit no surviving events. Include mined refusals in the manifest with receipt status. Attach decoded reason from matching preflight or trace, clearly sourced. Verify the account's inner outcome too. Update titles including b13, regenerate the manifest and redeploy. Test old and new receipts in a clean browser. |
| Public API | [Sandbox.tsx](../web/src/live/Sandbox.tsx) checks availability on mount. Recheck on retry, tab focus or a modest interval. Distinguish closed, offline, stale and expected refusal. Expose the simulated call, block and reason. Offer permanent real receipts when the loan expires or RPC fails. Test stale open → closed and closed → open without reload. Keep preset-only server simulation, no signing, no wallet prompts, private keys or model tokens in the browser. |
| Monitor | Local observer only. The site does not consume its files. No database, public transaction relay or persistent backend is needed for these changes. If showing a monitor alert, identify its observation block and source. |

**Recorder continuity.** Kai found an interrupted process, preserved the local checkpoint and resumed. A bounded backfill found zero matching facility logs from 68,195,862 through 68,200,066. This cannot reconstruct every intermediate state, attempted transaction or governance event. Keep an independent recorder in your checkout during live operations. Compare receipts against both histories. The recorder captured both collection transactions and Loan 3 origination. Its large-gap handling still needs a patch, and the fresh block 68,243,052 snapshot came from a separate one-shot read. In [monitor/index.mjs](../monitor/index.mjs), split long catch-up reads into provider-sized ranges, retry transient failures, deduplicate by chain/block hash, tx hash and log index, and advance the durable checkpoint only after success. Test a long gap, failure in the middle, restart and a boundary event. Preserve gaps explicitly. Publish only a reviewed, sanitized excerpt if useful.

## Documentation, video and sponsor delivery

**One source for each fact.** Update [deployment data](../deployments/base-sepolia.json) from receipts first. Then align [README](../README.md), package READMEs, [interfaces](INTERFACES.md), [demo script](DEMO-SCRIPT.md), dashboard copy and images, verifier assumptions, [feedback](../FEEDBACK.md) and submission. Keep historical logs intact. Search for “pending”, “tomorrow”, “rules off”, “70”, “modelDriven”, “confirmed here”, old fallback text, obsolete links and conflicting loan IDs. Keep accurate historical or conditional references. Date snapshots and pin source links to the tested revision where helpful.

- First screen of README should give the problem, live demo, video, one keyless verification command and the two strongest receipt pairs. Follow with a compact four-loan map, role/target table, trust assumptions, reproduction steps and limitations. Include a diagram of who signs, who submits, who decides, who receives funds and which checks each contract owns.
- For every headline claim give chain, account, loan, tx, expected outcome and code path. Show one allowed and one refused action with the exact enforcement layer. Distinguish fork, fixture, recorded choice, live read, simulation and mined evidence wherever a judge might confuse them. Make headings and links searchable by both human and automated reviewers.
- Explain the actual operator, lender and owner trust model, delayed escape and monitoring dependence, exposed test-only keys, residual grants, mutable conditions, token assumptions and no audit. Use fresh credentials for any future real deployment. Never fund these shared demo identities with real assets. Check artifacts, browser bundles, screenshots and history for inadvertent secret exposure without printing secrets.
- Give the sponsor one actionable upstream observation with pinned source, reproduction, expected versus actual behaviour, workaround and suggested developer experience improvement. Separate protocol design choices from SDK issues and our integration mistakes. Ensure the feedback count and links are current.

### Review the existing cut before recording anything

I have not seen the video. Keep it if it tells the truth and meets the event rules. Watch once muted for legibility and once with sound for claims. Note timestamp, questionable line, supporting evidence and smallest correction. Replace or voice over inaccurate claims. Add a short screen insert only where it materially improves the proof. A possible three-minute edit follows.

| Time | What a judge should understand |
|---|---|
| 0–20 s | Show the 60 shortfall, why the agent needs credit and why handing over the wallet is unacceptable. Preview the surplus left behind. |
| 20–45 s | Show the two offers, actual model decision and lender funding. Say borrower checks terms after origination. Identify the fixture order. |
| 45–90 s | Show the official account, a permitted supplier receipt, a refused bypass and the held vendor action approved once. Zoom into the smaller rejected repeat. Label loan changes. |
| 90–130 s | Switch explicitly to Loan 1. Show matured recovery, partial collection, fixture top-up, 80 cap, 120 retained and refused retry. Explain the shortfall without top-up. |
| 130–155 s | Show Loan 3 repayment and Loan 2 on B with Controller gone. Name the residual role and allowance. |
| 155–180 s | Run one public simulation and show where to verify receipts without keys. End with the sponsor's specific contribution. |

Suggested pickup **only after confirmation**. “The account held 200. The agent owed 80. Even after default, collection left 120 with the borrower. On another loan the lender approved an 80 payment, but the same vendor could not receive a routine 10. Both sides have limits.” Show the fixture mint visibly. Avoid claiming automated debt recovery, guaranteed repayment, irreversible lock, full cleanup, independent customers or bilateral origination.

**Submission owner, human.** Check [event details](https://ethglobal.com/events/agenticmarkets/info/details) and [ParticleCS track](https://ethglobal.com/events/agenticmarkets/prizes/particlecs) against the portal. Target 2–4 minutes, at least 720p, human narration, normal speed, no AI voice. Verify public playback signed out, audio, links, team attribution, AI/tool disclosure, correct track and repository visibility. Check whether the [builder feedback form](https://forms.gle/DKkTisEkeEeh7nay7) has already been submitted. Complete it once with the correct repo and feedback, save confirmation privately and update README only when true. Confirm final submission in the portal. A draft, PR or uploaded video alone does not establish submission.

**Optional message for Jacob, human to send after checking the table.** “Thanks for flagging origination and revocation. We shipped a keyless profile verifier and rehearsed clearing the allowance and deleting the creditor role on B. Exact-term borrower request and creditor approval are designed in the roadmap. Which effective grant combinations and meta paths would you test first to prove a single actor cannot complete both sides? Here are the role table and verifier [insert links].” Add B’s live result only after verification. No need to wait for a reply.

## Finish in this order

| Order | Owner and exit condition |
|---|---|
| Now | Suparno and Claude reconcile branch, private run outputs and chain. Check Loan 4 and finish B exit as agreed. Record evidence on the branch. Check actual hashes before repeating any phase. |
| In parallel | Review the cut, draft the ETHGlobal fields, check feedback form status and verify all public links signed out. Use existing mined allowed/refused evidence if further footage is delayed. |
| After receipts | Reconcile manifest, README, video and deployed site. Verify receipt status and inner account outcome. Show the recovery arithmetic and vendor check first. Use the reusable verifier as a second check on authority. |
| Before polishing | Have a submission-ready cut and populated portal by 21:30. Spend remaining time on stale/unknown UI states, proof shortcuts and the offer comparison after the essential package is ready. |
| Handback | Log revision and PRs, the two recovery hashes, vendor approval and refusal, B's allowance and role before/after, Loan 3/4 states, public URLs, video check and the remaining human clicks. Confirm submit status before 22:30. |

Run checks where the corresponding change occurs. From root use `npm test --prefix agents`, `npm test --prefix sdk`, `npm test --prefix monitor`, `npm test --prefix web`, `npm run typecheck:server --prefix web` and `npm run build --prefix web`. For contract/script changes run the applicable Foundry tests and the pinned fork rehearsal with recording disabled. Follow the package READMEs for dependencies. On the final revision run `node sdk/verify.ts` with no signing keys, then both the correct and intentionally wrong account profiles. Check the hosted deployment against that revision, on mobile and desktop. Put actual results and evidence links in the log.

If full exit or the sandbox takes longer, submit the valid package with confirmed earlier evidence, the live recovery receipts and precise statuses. Update the portal before cutoff if stronger evidence lands. A clear proof of what works is more valuable than a new surface with ambiguous state.
