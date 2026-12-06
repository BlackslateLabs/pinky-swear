# Pinky Swear · decisions for Suparno

6 December 2026 IST · Discussion branch based on `0471c70`. Read the first section on mobile. The rest gives Claude Code the reasoning and acceptance criteria. Please assess the proposals and reply before changing account configuration. Both humans need to agree on architecture.

## Five decisions we need from you

1. **Loan 3.** Can we use offers A (105 due, 40 reserve) and B (110 due, 30 reserve), both advancing 100 with a routine cap of 100? Kai will send the exact selection and rehearsal result before funding. Default to the rehearsed B path if the new runner is unready.
2. **Vendor check.** Can we run the 200 fixture top-up after approval and before vendorcheck, then repay? This isolates the recipient rule under either offer.
3. **Account B exit.** Can you investigate revoking creditor authority and zeroing the allowance on a fork, including what happens to pending records 3 and 4? This is my preferred additional live feature.
4. **Bilateral origination.** Is there a defensible way to reuse B's spare Loan 5 request on an isolated fork? Please identify the exact blocker or viable sequence. Keep the existing live path available. Decide together before reusing B.
5. **Coordination.** Who will operate the borrower commands, integrate the decision panel, record the video and submit? Please confirm the actual joint start. The previous log requested rehearsal before 17:16. Kai expects you back around 18:00.

A short reply with the chosen terms policy, vendorcheck order, cleanup feasibility, Loan 5 recommendation and named operators is enough. If Claude reads this, please inspect the current branch and pinned protocol first. Report evidence and assumptions. This memo proposes work and authorizes no live sends.

## Why these changes matter

The most persuasive demonstration is one in which the borrower and creditor each try something they cannot do. The borrower gets one exceptional payment approved, then fails to pay that vendor routinely. The creditor recovers 30 and then only 80 when 200 fixture funds arrive, leaving 120. A subsequent pull fails. Finally show what the creditor can still do after settlement. Use separate loan IDs on screen and claim each outcome only when receipts exist.

The borrower needs financing because 120 cannot cover 180 of inputs. A lender still bears delivery and shortfall risk. If only 30 is collectible on a 100 advance, the lender is down 70 principal. A reserve constrains spending. It provides no guarantee of repayment. A repeat contractor with a known order and a changing supplier is a credible first user. If a buyer can prepay or a financier can pay a single fixed vendor directly, the value of delegated operating freedom is weaker.

Jacob supports the role split, recommends a two-actor request and approval over exact terms, wants residual grants and allowances removed, and sees value in reusable verification. These are technical suggestions. We should make each claim independently reproducible.

## What is already established

The [progress log](PROGRESS-LOG.md) records the original live payments, refusal, cancellation and restoration on B. It also records the successful default-terms fork rehearsal and the 14:15 failure with alternate terms. The latter funded successfully and then hit the hardcoded borrower guard. The new selection flow below is proposed.

At the last direct read used here, Base Sepolia block 68,159,140, Loan 1 had 110 outstanding and zero collected, Loan 2 was repaid, and Loans 3 and 4 were absent. B had pending IDs 3 and 4. Refresh before acting. Read the stored records to verify their exact targets and loan IDs.

The sandbox, role report, keyless verifier and reviewer evidence map are already on main. They give us a way to demonstrate claims to asynchronous judges. The verifier is specific to our deployment and current permissions. Its earlier pass count applies to that evidence snapshot.

## Kai's implementation proposal

### Decide before funding

Use free-tier Gemini first and optional free-tier Groq on provider unavailability. A validated decision ends inference. With no eligible offer decline, with one choose directly. With missing credentials, invalid output, refusal or exhausted providers use the cheapest eligible deterministic fallback and record why. Never let the model sign, supply calldata, change terms or see wallet material.

Preserve the historical Loan 2 replay and its original offer set. Introduce a separate Loan 3 plan. The existing [selector](../agents/index.ts) compares one purchase to the routine cap. Feeding it 180 as one transfer would reject both offers. Validate the 100 routine purchase separately from the conditional 80 vendor request, including reserve after each, eligibility, deadline and margin. Approval remains discretionary. Decline if no plan is feasible.

| Quantity in test pUSD | A | B |
|---|---:|---:|
| Due / reserve | 105 / 40 | 110 / 30 |
| Spendable after funding | 180 | 190 |
| Maximum second payment after spending 100 | 80 | 90 |
| Final cash after inputs of 180, fixture income of 200 and repayment | 135 | 130 |
| Gain over starting cash before costs | 15 | 10 |

Ask the model to interpret a firm quote versus a supplier that may surcharge. If an 88 quote becomes necessary, A would leave 32 against a required 40. B permits it with review and leaves only 2 profit. At 90 the margin disappears. Use a matched fork comparison and disclose the hypothetical price change. Preserve the rehearsed 80 purchase for the primary run. If the model agrees with the cheap baseline, report that honestly.

### Bind the runner to the decision

Kai will add a choose command and a sanitized decision artifact. Record the source block, offer set, eligibility, model/provider or fallback, rationale, baseline, selected terms and exact funding parameters. Freeze the decision before origination. Reconcile the actual funding event and current loan at a pinned block. Compare account, chain, facility, token, signer, principal, due, reserve, cap, maturity, recovery record and recipient policy. Stop new spending on mismatch. Preserve explicit repayment of verified debt even if an evidence file goes missing.

This detects disagreement after origination. The existing facility still trusts the designated lender to originate as agreed. Never call the recorded decision on-chain bilateral consent.

Kai owns agents, monitor and decision evidence. Proposed web handoff is a small public JSON record of offers, chosen terms, rationale, evidence mode and matched funding receipt. Suparno owns web and SDK. Please confirm the integration path. Show the choice before the payment feed. Refresh the README's deterministic-selection wording, source links and demo figures together.

### Acceptance checks for the later testing pass

Exercise both offers, zero/one eligible, invalid IDs, unavailable providers, refusal, stale inputs, mismatch, pending review, cancellation and approval. Run choose and all four borrower steps on isolated forks. Include the alternative 88 quote comparison if shown. Keep separate evidence directories. A simulated refusal has no mined hash. Reconcile unknown outcomes before retrying. The current review is planning only.

## Suparno's architecture review

### A. Complete the exit on B

B repaid Loan 2 and restored the setup broadcaster. Earlier reads showed residual creditor permissions and maximum allowance. The closed loan cannot collect. An exit demonstration should show exactly which capabilities disappear and whether the owner can operate without further creditor cooperation.

1. Pin the before state. Check active debt, owner, recovery, broadcaster, all effective role memberships, target lists, spender allowances, pending calls and any already signed rights. Check whether the spare activation can remain executable through another path after revocation.
2. Rehearse cleanup with owner and current broadcaster on a fork. Investigate removing creditor membership and grants, and temporarily enabling the narrowest possible token approval to set the old facility allowance to zero. The [setup script](../contracts/script/Gate2.s.sol) removes approval grants and the token target after setup. Reopening them has a real permission cost. Plan interruption recovery and close that path again. Avoid giving the creditor any approval authority.
3. Record each remaining pending ID and its effective executability. If an old record cannot be cancelled, report whether it is inert and under what assumptions. Check the locked direct recovery path explicitly. Verify owner continuity, a permitted owner action, and a former creditor refusal with a meaningful control. Keep any intentional borrower operator grants visible.
4. Update [roles.ts](../sdk/roles.ts), [verify.ts](../sdk/verify.ts) and the dashboard together. Current checks expect creditor membership, approval grants on transfers, a maximum allowance and pending activation. Use distinct expected profiles for financed, broadcaster restored and fully released. Authorize reads using an appropriate remaining role after creditor removal. Preserve the earlier evidence and show the block. If a read is unavailable report unknown.
5. Ship only after a successful rehearsal and an agreed live sequence. Otherwise retain B's verified restoration and disclose the residuals. The current dashboard phrase “rules off” needs qualification either way.

### B. Exact two-actor consent

The old [facility](../contracts/src/CreditFacility.sol) has lender-only origination and a one-time controller setter. A post-funding check cannot close that entry path. A new enforceable version needs a guarded funding path with no unilateral alternative.

Proposed fork experiment:

- A specifically authorized borrower principal requests an allowlisted commitment over exact terms. Ordinary payment authority alone must be insufficient to borrow.
- Bind chain, account, facility, lender, token, loan ID, principal, total due, reserve, cap, canonical supplier set, signer, maturity, recovery record, policy version, expiry and single-use nonce. Make the preimage readable.
- The creditor independently approves that stored request. Verify requester, current authority, handler, target, calldata, zero auxiliary payment, expiry and exact record. Keep the direct-only recovery delay intact.
- Consider a small immutable commitment recorder called by the account. Relay approval, check inner COMPLETED status, verify a fresh matching commitment, consume it and fund authorized liquidity in one outer transaction. Revert everything on failure. Check callback reentrancy, stale commitments, owner rotation and cancellation.
- [Controller](../contracts/src/Controller.sol) currently rejects extra runtime grants and unrelated pending records. Prove when the approved record leaves the pending list and how the new selector is constrained. Check alternate direct and meta paths.
- On identical pre-state, agreed 110 succeeds, changed 111 fails before balances or debt change. Add changed reserve, replay and failed-funding cases. If a typed owner signature is the practical fallback, describe its different trust and execution path.

### C. Is another day actually required?

The direct recovery delay is real. A blanket 24-hour delay for every governance change is too broad. The existing adoption script uses an owner-approved broadcaster update through the current broadcaster. The current controller blocks governance relay while debt is active. The exact account and state matter.

The [manifest](../deployments/base-sepolia.json) maps B record 4 to Loan 5. The existing [switch](../contracts/src/RecoverySwitch.sol) keys activation by account and loan ID. A separate facility might use the existing request if its provenance, maturity, unused latch, permissions and timing checks all hold. The switch has no facility domain, so inspect possible cross-facility reuse and stale activation. Confirm what former permissions must be removed before any new adoption. A new request may require a fresh wait.

**Choose a single live purpose for B.** My preference is a complete exit and an isolated fork prototype for bilateral funding. A second live facility changes B's story, accounting, verifier, monitor and deployment manifest. Proceed only with joint agreement and a coherent separate evidence trail. Leave A dedicated to recovery, the borrower scene and sandbox.

### D. Smaller protections and deferred work

- A dedicated finite allowance can cap the upper bound of originated debt because origination requires allowance at least equal to total due. It leaves other terms open and may survive normal repayment. Consider it for a new configuration. Keep the rehearsed A configuration stable.
- Maturity currently needs an explicit default call. A later version should stop new spending at maturity, preserve repayment, and bind reviewed records to the loan and expiry. Per-transfer caps allow repeated eligible purchases. Add an aggregate budget only when explicitly promised.
- Buyer escrow and late settlement would strengthen repayment provenance. A future version should repay only current outstanding, release surplus and handle disputes, refunds and duplicate assignment. Bounded recovery expiry needs a priced loss policy. Defer both from the primary submission.
- The existing verifier could become reusable through a parameterized account and expected-policy profile plus one intentionally invalid fixture. Keep the public claim limited to the checks actually performed.

## Joint operating sequence

1. Confirm one checkout and one operator per send. Suparno owns shared-wallet live operations under the team agreement. Confirm any explicit delegation before using wallet keys elsewhere. Kai handles borrower tooling, read-only monitor recording and evidence. Start recording with the actual run. Keep keys out of screenshots and commits.
2. Suparno handles matured recovery and escape cancellation per runbook. Verify the pending escape and its actual timing. Earlier evidence places earliest completion at 21:24:56 IST. A watcher must act while intervention is possible.
3. Freeze the offer before funding. Scope TOTAL_DUE_PUSD and RESERVE_PUSD to Loan 3's invocation only. Confirm exact selected terms, or agree on the rehearsed B fallback. Keep any later model replay labeled.
4. Supplier 100, simulated ordinary vendor refusal, held 80, capture ID, lender approves once. Top up 200 fixture funds, then run vendorcheck before repayment. After approval the account holds 40. A repeat of 10 would violate A's reserve before top-up. After top-up it fits both reserves, so recipient eligibility is the isolated reason for failure. An alternative is a matched pre-state probe with sufficient balance.
5. Repay actual outstanding. Confirm zero debt. Record three borrower transaction hashes, review ID, registration status and mined refusal. Open Loan 4 using its own dynamically calculated reserve. Recheck hosted sandbox verdicts.
6. Refresh loan metadata, receipts, role reads and verification after all changes. Reconcile monitor history and short-lived gaps. Keep simulations, fork evidence and mined history visibly distinct.
7. Record the 2–4 minute video with allowed and rejected on-chain actions. Show loan IDs when switching stories. Keep existing mined receipts as fallback. Verify public access, upload video, complete the builder feedback form with the repository and FEEDBACK.md links, disclose AI usage, select ParticleCS and submit. Aim for 21:30 IST against the published 22:30 deadline.

## Question for the protocol team

Would a released account with a zero facility allowance and revoked creditor grants still have any executable creditor path through an already queued direct activation? Which on-chain checks should a reusable exit verifier perform to establish that the old creditor cannot act? Ask with the exact role table and pending record details.

[Official pinned protocol](https://github.com/PracticalParticle/Bloxchain-Protocol/tree/a7fd898759a3c3e39256caada302718494696967) · [Prize requirements](https://ethglobal.com/events/agenticmarkets/prizes#particlecs) · [Submission details](https://ethglobal.com/events/agenticmarkets/info/details)
