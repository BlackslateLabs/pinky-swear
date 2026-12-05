# pinky-swear: working agreement for humans and agents

This file is how the two halves of the team, and their coding agents, stay in sync. Read it at the start of every session. Then read the top of [PROGRESS-LOG.md](PROGRESS-LOG.md).

| Person | GitHub | Agent | Tag in the log |
|---|---|---|---|
| Suparno | letsbecool9792 | Claude Code | `[Suparno]` |
| Priyanshu (Kai) | Kai-972 | his agent | `[Kai]` |

## What we're building (one paragraph)

AI-agent businesses need short-term working capital, and no lender trusts a bot that can send money anywhere. **Pinky Swear** lets the agent borrow anyway. For the length of the loan, it puts enforceable house rules on its **own** Bloxchain `BasicAccount`:

- A restricted controller contract is the only party that can relay transactions.
- Routine supplier payments go through fast.
- Sensitive payments become real pending requests that the lender can cancel.
- Bad payments are refused (unknown recipient, or a payment that would break the cash reserve).
- Swapping out the controller to escape the rules takes a visible 24-hour delay.
- On default, the lender can recover **at most the outstanding debt**.
- Once the loan is repaid, the rules come off.

The AI picks commercial actions (which order to take, which offer to accept). Contracts and deterministic code decide everything that touches money. Track: ETHGlobal Agentic Markets, ParticleCS/Bloxchain (primary), with ENS as an optional extra only once the core works.

"Covenant" is the project's **old name**. Don't use it in new code, docs or UI.

## Sources of truth, in priority order

1. **On-chain state** on Base Sepolia (chain 84532). It beats anything a backend, log or document says.
2. **The handoff spec**, `Covenant-Final-Handoff-for-Claude.md`, kept at the repo root. It is **gitignored and never committed**. If you don't have it, ask Suparno for it directly; don't recreate it in the repo. Its contract and interface names are *proposed*, not existing code.
3. **This file**, for team process and ownership.
4. **[PROGRESS-LOG.md](PROGRESS-LOG.md)**, for what is done, what is in flight and what is blocked.
5. **The Bloxchain source** at commit `a7fd898759a3c3e39256caada302718494696967`. Suparno keeps a local clone at `../refs/Bloxchain-Protocol`. Clone the same commit if you need one.

## Hard rules (both agents)

- **Never commit** `Covenant-Final-Handoff-for-Claude.md`, `ens-llms-full.txt`, `.env` or any private key. All are gitignored; keep it that way.
- **Never claim** that a test passed, a deploy succeeded or a transaction landed without pasting the real output, hash or address into the log.
- **Never guess contract addresses.** Use `@bloxchain/contracts` `official-deployed-addresses.json` (catalog `createx-v1.1.0`) or our own `deployments/` file.
- **Label evidence honestly.** Fork or time-warp results are "fork tests" and never "live". Self-funded test transfers are fixtures, not real revenue.
- **The model never authorizes money.** No generic "call any contract" tool for an agent. Agents emit typed requests; contracts and deterministic checks accept or refuse them.
- **No architecture changes without both humans agreeing.** Write the proposal in the log as `DECISION NEEDED` and wait. Small fixes that keep the invariants are fine.
- **Stay in your lane.** Don't edit the other side's directories without a log note first; prefer filing a request in the log.

## Who owns what (agreed 5 Dec; amend through the log if it needs to change)

| Area | Owner | Notes |
|---|---|---|
| `contracts/` (Foundry): controller, credit facility, test token, tests | Suparno | Includes all bilateral invariants and adversarial tests |
| Live chain operations: account setup, controller adoption, funding, recovery | Suparno | Only Suparno's side sends live transactions from the shared role wallets |
| `deployments/`: addresses and ABIs | Suparno writes, Kai reads | **The seam between the two halves**; see below |
| `sdk/` (TypeScript): read loan state, build and sign borrower payments, relay through the controller | Suparno | Kai's agents call this; they never build raw transactions |
| `web/`: dashboard and all other frontend work | Suparno | Shows real chain state only |
| `agents/`: borrower and underwriter negotiation, offer generator | Kai | Deterministic offers + model-based selection; disclose which is which |
| `monitor/`: watch pending governance requests and loan state | Kai | Reconcile against direct state reads; don't trust events alone |
| ENS "Connect" (Gate 4, optional) | Kai | Only after the core works end to end |
| `README.md`, `FEEDBACK.md`, demo video, evidence | Both | |

## The seam: `deployments/`

Kai's code must not hardcode addresses or ABIs. Suparno's side publishes:

```
deployments/
  base-sepolia.json   # addresses + metadata (schema below)
  abi/<Contract>.json # ABIs exported from forge build
```

```jsonc
{
  "chainId": 84532,
  "bloxchainCatalog": "createx-v1.1.0",
  "sourceCommit": "<git sha of this repo at deploy>",
  "contracts": { "Controller": "0x…", "CreditFacility": "0x…", "TestToken": "0x…" },
  "accounts":  { "borrower1": { "basicAccount": "0x…", "loanId": 1 } },
  "roles":     { "owner": "0x…", "borrowerSigner": "0x…", "recovery": "0x…", "lender": "0x…" },
  "txs":       { "<label>": "0x<hash>" }
}
```

`deployments/base-sepolia.json` exists and is live. Contracts that aren't deployed yet are `null`; build against a local mock until they're filled in. If you need a field that isn't there, request it in the log rather than editing the file yourself.

## Environment and wallets

- Copy `.env.example` to `.env`. Suparno generated the shared role wallets. **Get the actual `.env` from Suparno through a private channel, never through git.** Don't generate new wallets for the shared roles, or the two halves will disagree about who the owner and lender are.
- Roles: `DEPLOYER` (pays gas and tops up the others), `OWNER`, `SETUP_BROADCASTER` (temporary; removed after controller adoption), `RECOVERY`, `BORROWER_SIGNER` (the agent's signing key), `LENDER`.
- Toolchain: Foundry 1.5.1, Node, `@bloxchain/sdk` 2.0.2, `@bloxchain/contracts` 2.0.0, viem.

## Git workflow

- **Nobody works on `main` directly.** Not humans, not agents.
- Work on your own branches: `suparno/<topic>` or `kai/<topic>`. Agents working for a person use that person's prefix.
- Get work into `main` through a pull request. **Only the humans merge**; agents open PRs and stop there.
- Keep PRs small and merge often, so the other side sees changes (including log entries) quickly.
- Make small commits with an area prefix, e.g. `contracts: …`, `agents: …`, `docs: …`. Rebase your branch on `main` before opening a PR.
- Never force-push `main`, and never force-push someone else's branch.
- **Rebase merges only.** Every PR goes into `main` with GitHub's **Rebase and merge**. Don't use squash merges or merge commits. That keeps `main` a straight line of the original small commits.
- So **never merge `main` into a branch.** When a PR conflicts or falls behind, its author runs `git rebase origin/main`, fixes the conflicts and runs `git push --force-with-lease` on their **own** branch. A rebase merge skips merge commits and replays each commit alone, so a branch that "fixed" conflicts by merging `main` in still can't be rebase-merged.
- Most conflicts come from the progress log, because every PR adds entries at the top. When rebasing, keep every entry from both sides, newest first.
- If someone else's PR can't be rebase-merged, don't force-push their branch. Replay their commits onto `main` on your own branch (`git cherry-pick` keeps them as the author), open a new PR that says which one it replaces, and let them close theirs.

## Progress log protocol

`docs/PROGRESS-LOG.md` is the message board between the two sides.

- **Read it** at the start of every session (top ~100 lines is enough).
- **Write to it** after each meaningful chunk of work, and **immediately** when you're blocked or need something from the other side.
- **Newest entry goes at the top**, directly under the `<!-- new entries here -->` marker.
- Log entries travel with your branch and land in `main` with your PR. Before starting, read the log on `main` **and** in the other side's open PRs (`gh pr list`). Only ever prepend, so merges stay trivial.
- Anything urgent that can't wait for a merge goes to the other human directly, then gets written into the log afterwards.
- Times are IST (`date` → `2026-12-05 17:05 IST`).
- Entry format:

```markdown
### 2026-12-05 17:05 IST · [Suparno] · short title
**Done:** what actually happened, with evidence (commit, tx hash, test output summary).
**Next:** what this side does next.
**Blocked / needs:** anything stopping progress.
**→ Kai:** requests for the other side (or **→ Suparno:**). Delete the line if none.
**DECISION NEEDED:** only when both humans must agree.
```

- When you finish a request someone made, say so in your own new entry ("re: 17:05 request: done in abc123"). Never edit someone else's old entry.

## Timeline

Submission closes **6 Dec 2026, 22:30 IST** (re-check the event page).

| Gate | What | Who |
|---|---|---|
| 1 | Mint official BasicAccounts, configure roles, **queue the 24h recovery requests**. ✅ Done 5 Dec 17:16 IST; they mature 6 Dec from 17:16 IST | Suparno |
| 2 | Facility, controller, repayment allowance, recovery, all invariant tests; adopt the controller on the live accounts | Suparno |
| parallel | Agents + monitor | Kai |
| parallel | `sdk/` + dashboard | Suparno |
| 3 | Live: fund, allowed payment, refused payment, pending → cancelled, recovery/fallback, repayment | Both |
| 4 | ENS Connect (optional, only if Gate 3 passes) | Kai |
| 5 | README evidence, `FEEDBACK.md`, demo video, builder feedback form, submission | Both |

If the 24-hour request isn't queued in time, we use the handoff's **fallback**: collection is gated directly by the contract's trigger, and the 24-hour delay is shown separately. The fallback is less impressive but still complete. Don't let UI or ENS work delay Gate 1.
