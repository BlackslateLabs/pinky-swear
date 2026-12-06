# Final handoff for Suparno and Claude

This branch contains the handoff. Start implementation from fresh main on a separate `suparno/*` branch. Read the repo rules and both teams' latest progress logs first. Rebase and follow the human merge process. The technical baseline is main `287ada0`. Reconcile newer work and chain state before sending anything. A single designated operator owns the shared testnet wallets.

## Start here

1. **Submission in parallel.** Kai and Suparno confirm the existing video, public links, sponsor form and ETHGlobal submission. Aim to file a valid entry promptly. The published deadline in the working agreement is **22:30 IST on 6 December**. Keep time for upload and confirmation. If any optional work runs long, submit with verified evidence and precise status.
2. **Loan 4 is already open.** All six hosted presets returned their expected verdicts, including the exact reserve refusal. Reuse this [origination receipt](https://sepolia.basescan.org/tx/0xe488166df2909572ecbdf3222736be4c2cd32f7a34a5899101ae248de2383d6d). Reconcile the deployment record, run the final verifier and test the browser. Leave the current sandbox loan running.
3. **Complete and prove B's exit.** At block 68,257,467, B still had pending recovery records #3 and #4, the lender remained a creditor, and allowance was unlimited. Suparno has rehearsed both cleanup phases. Re-read B, execute only outstanding steps if you own the live wallets, then prove terminal record states, effective grants, zero allowance and settlement. Preserve A's active sandbox configuration.
4. **Fix the verifier and polish the proof.** Use the acceptance checks below. While the operator works, harden the profiles, tests, UI wording and README on your own branch. Lead the overview with the receipt pairs for capped recovery and one-time vendor approval. Keep the seven-page design.
5. **Keep bilateral loan origination in the roadmap for this release.** Exact two-party payment approval is live. Two-party authorization of every funding term was designed by Suparno. The deployed facility still accepts lender-set terms.

The earlier product and video audit is in [CLOSEOUT.md](CLOSEOUT.md). Its snapshots and timelines are historical. This page controls the current handoff.

## Answer on bilateral consent

Three different things have been called consent.

| Claim | Evidence |
|---|---|
| Borrower requests a payment and the creditor approves that exact exception | Live Loan 3. See [Controller.sol](../contracts/src/Controller.sol#L157) and the [approval receipt](https://sepolia.basescan.org/tx/0x8de5db62509eec8b919b88e82774e87d3f8b5959c09d39c7c0326a0378fb6d64). |
| Borrower picks terms before funding and compares them to the funded loan before buying | Implemented in [loan3.mjs](../agents/loan3.mjs#L46) and [demo.mjs](../agents/demo.mjs#L89). A mismatch can stop the agent after the debt exists. |
| The contract refuses to create debt unless both actors approved the same terms | Design only. Suparno recorded that agreement at 19:23 IST in the progress log. Commit c813f4e documents it. [originate](../contracts/src/CreditFacility.sol#L130) accepts lender parameters. [checkOriginationReady](../contracts/src/Controller.sol#L245) checks account configuration and an activation request encoding a loan ID. Neither consumes a borrower authorization over the full terms. |

### Reproduced on the deployed facility

At Base Sepolia block 68218577, immediately before [Loan 3 funding](https://sepolia.basescan.org/tx/0xe942020ac929bbeadfd8abeb503817b6d2f7b029c90713b0ac9380818702fa07), the lender's original 110-due call succeeded in eth_call. Changing only totalDue to 111 also succeeded. Substituting the borrower as caller reverted. The actual 110 loan was unaffected. I checked address equality and byte-for-byte re-encoding of the original input. This directly distinguishes the two-party payment control from funding consent. Unpublished code on a teammate's machine would need independent review.

Reproduce with Node 24+ and installed monitor dependencies. Use an archive-capable Base Sepolia endpoint. A transport or historical-state failure is inconclusive.

```sh
cd monitor
node --input-type=module <<'JS'
import assert from 'node:assert/strict'
import { createPublicClient, http, decodeFunctionData, encodeFunctionData, isAddressEqual } from 'viem'
import abi from '../deployments/abi/CreditFacility.json' with { type: 'json' }
import m from '../deployments/base-sepolia.json' with { type: 'json' }
const c = createPublicClient({ transport: http('https://sepolia.base.org') })
const tx = await c.getTransaction({ hash: m.txs['gate3.a15-originate-loan3.originate'] })
const { functionName, args: [p] } = decodeFunctionData({ abi, data: tx.input })
assert(isAddressEqual(tx.to, m.contracts.CreditFacility))
assert(isAddressEqual(tx.from, m.roles.lender))
assert.equal(functionName, 'originate')
assert.equal(p.loanId, 3n)
assert.equal(p.totalDue, 110000000n)
const encode = totalDue => encodeFunctionData({ abi, functionName, args: [{ ...p, totalDue }] })
assert.equal(encode(p.totalDue), tx.input)
for (const due of [110000000n, 111000000n]) {
  await c.call({ account: tx.from, to: tx.to, data: encode(due), blockNumber: tx.blockNumber - 1n })
  console.log('accepted in simulation', String(due))
}
JS
```

Keep deployed contracts stable. Both humans previously agreed exact-term origination belongs in the roadmap. A future change must bind all terms, target, identities, domain, nonce and expiry, enforce two distinct actors across direct and meta paths, and consume authorization once in the sole funding path. Further design and adversarial checks are in [CLOSEOUT.md](CLOSEOUT.md).

## Verified baseline on 287ada0

- Both Solidity suites passed on an isolated Anvil fork of Base Sepolia block 67768708. Forge reported `30 tests passed, 0 failed, 0 skipped` in 560.73 seconds. The initial invocation lacked the RPC environment variable. The configured historical rerun resolved it. Total automated suite count is 95.
- All 65 package tests passed (agents 10, SDK 38, monitor 6, web 11). SDK and web server type checks and web production build passed.
- At Base Sepolia block 68252513, `node sdk/verify.ts` printed `176 passed, 0 failed`. This verifies the manifest's explicit pre-exit expectations. Loan 1 CLOSED, Loans 2 and 3 REPAID, both active loan IDs zero. The deliberately wrong A profile exited 1 with four expected policy mismatches.
- At that same block I ran a temporary stricter B profile with the three JSON changes below. It printed `11 passed, 4 failed`. Failures were lender membership, activation grants, max allowance and pending activations #3/#4. At block 68254133 the two pending IDs, membership and max allowance remained. This is the reproducible before state. Run that same policy after cleanup. A green original profile alone would still permit both queued records.
- Public dashboard assets matched the local build filenames and included the new hashes. All seven routes opened at desktop and 360 px without page-level horizontal overflow. The feed loaded 34 steps and 11 refusals. Roles displayed a historical A snapshot at 68082410. Refresh and label that snapshot. This browser smoke test preceded Loan 4 opening. Repeat the sandbox interaction now that the API passes.
- No real transactions or publication occurred in this audit. Confirm video, form and portal status with the human submitting.

## Order of work

**First secure submission.** The designated submitter checks portal, team, track, upload, public playback and builder feedback receipt. Replace README placeholders and stale counts (70 tests and 152 checks at the audited revision), confirm public repo and URLs signed out, disclose AI assistance as required, and save submission confirmation. Review the existing cut for claims about bilateral funding, fixture revenue and B exit. Use a short correction if needed. Never wait for an optional enhancement to submit.

**Then reconcile live state.** Check current branch and pending PRs. Read A and B at the same block. Loan 1 is closed, Loans 2 and 3 repaid in the reviewed evidence. Preserve the actual receipts. Do not repeat those chapters. Check whether B cleanup has since landed and confirm Loan 4 remains active. Read the manifest and newest log before assigning a live operator. Avoid concurrent sends. Local verification can proceed independently.

### 1. Make full exit a claim that can fail

Start with a failing fixture test in sdk/verify-account.test.ts. Keep the old released profile for the intermediate state. In sdk/profiles/fully-released.json use an empty noPendingExcept list for this dedicated B fixture, add activate(uint256) to noGrantsOn and assert an empty approve whitelist. The existing evaluator supports these checks. Update the stale test that expects exactly two failures on the earlier state. An unrelated pending request on a general-purpose account may require a scoped policy.

In sdk/roles.ts replace the unconditional released pending-recovery pass with an absence check. Keep the existing independent grant-union checks. In sdk/verify.ts verify cancelled B records #3 and #4 individually, require the full applicable exit evidence, Loan 2 settlement, zero outstanding and no active loan. Verify the creditor lacks effective authority through any alternate role, privileged identity or direct/meta relay. The switch may stay whitelisted if no role has activation grants. Confirm removal of temporary cancel and approve rights. Treat unavailable reads as unknown. A pending record can survive role revocation and become usable after reauthorization.

Test failures independently for retained allowance, one surviving activation, an alternate approver, creditor membership, missing evidence, missing settlement, temporary grants and RPC failure. Verify the owner still controls B. Test a clean fixture and the deliberately wrong profile. Show before/after at explicit blocks. A fully released profile must fail on the earlier state even if allowance and membership alone are corrected.

Only the coordinated operator executes remaining rehearsed B phases. Read existing results first. Complete both exitb and exitb-cancel if still outstanding. Check the expected inner statuses and both final cancellations before advertising full exit. Do not cancel A's Loan 4 activation. If cleanup cannot finish, publish the exact partial state.

### 2. Make the public demo reliable

Loan 4 was ACTIVE with 110 pUSD outstanding at block 68,257,286. Its origination at block 68,256,948 records principal 100 pUSD and maturity timestamp 1799165061. The six public POST calls succeeded with the expected verdicts. The reserve refusal decoded to `ReserveViolation(179999999, 180000000)`. Reconcile the receipt and actual parameters with deployments and the progress log. The global verifier flags a discovered loan absent from the manifest. Re-build, redeploy as authorized, and rerun the six presets through both the API and browser. Confirm spendable 50.

| Preset | Required result with intended fixture |
|---|---|
| pay-supplier | Allowed |
| pay-unknown | Recipient refusal |
| pay-over-cap | Routine cap refusal |
| spend-everything | Reserve refusal |
| lender-collects | Refused while active |
| owner-escapes | Active covenant refusal |

Require the intended decoded cause. A timeout, transport failure or HTTP success alone proves nothing. Confirm balances and nonces remain unchanged by simulation. Reject malformed input and arbitrary actions. Keep provider and signing keys out of the browser and build output.

In web/src/live/Live.tsx show observed facts until all exit checks pass. Label intermediate states independently. In Decision.tsx narrow the green label to principal, due and reserve, or expand actual comparison. Distinguish loading, missing loan, mismatched and stale. In Sandbox.tsx support retry after opening, closure or network failure. Replace “opens tonight” with durable receipt links. Invalidate stale verdicts after scenario changes.

### 3. Make the proof memorable

Keep the seven-page design. Put two linked receipt pairs above the technical inventory. Show 200 available, 80 collected, 120 retained and the refused retry on Loan 1. Show the approved 80 and refused routine 10 to the same vendor on Loan 3. Explain fixture revenue and the 80 shortfall before the top-up. Distinguish historical amounts from current balances. Add a third link to B's exit report when confirmed. These are the best additions for judges.

On phone and desktop check all seven routes, deep links, refresh, Back, keyboard, reduced motion, long hashes, explorer links, RPC loss and retry. Verify the public domain actually serves the final assets. The browser polls chain data, imports evidence and the decision at build time, and calls the simulation API. The local monitor is independent. Its historical checkpoint stalled, so use receipts for final proof.

### 4. Regression and publication gates

Run affected tests after each isolated change. Before handback run the full set from the repo root with installed locked dependencies and Node 24+.

```sh
npm test --prefix agents
npm test --prefix sdk
npm test --prefix monitor
npm test --prefix web
npm run typecheck --prefix sdk
npm run typecheck:server --prefix web
npm run build --prefix web
node sdk/verify.ts
```

Use the documented sdk/verify-account.ts CLI on financed A, the appropriate B profile and wrong-financed A at one block. Record block, commit, counts and failures. Wrong-financed must exit nonzero for policy mismatch. Recheck expected profile after each live transition. Refresh the README verifier count from the final output.

The Solidity Gate 2 suite re-adopts original accounts. Recreate pre-adoption block 67768708 on local Anvil, point BASE_SEPOLIA_RPC_URL at that local endpoint, provide only the required test roles to Forge and run forge test -vv in contracts. Do not broadcast. Keep fork results separate from chain evidence. Report fixture, RPC and assertion failures separately.

Review git status, diff, secrets exclusions and conflict state. Log results in IST. Return exact revision, remaining failures, public URL, receipt links, portal and feedback confirmation status, and any required human action. Use the team PR workflow for implementation. This handoff branch is for reading and review.
