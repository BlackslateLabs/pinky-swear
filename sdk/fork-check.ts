/**
 * Exercises every PaymentResult against a chain with an ACTIVE loan (default: loan 3 on A).
 * FORK ONLY: refuses to run unless RPC points at localhost. Prepare the fork with the Gate 3
 * runbook (PHASE=tomorrow, then PHASE=loan3), then:
 *   RPC=http://127.0.0.1:8546 node sdk/fork-check.ts
 * Keys come from the environment (same .env as the runbook).
 */
import assert from "node:assert/strict";
import { createPinky, type PaymentResult } from "./index.ts";

const rpcUrl = process.env.RPC ?? "";
if (!/^http:\/\/(127\.0\.0\.1|localhost):/.test(rpcUrl)) throw new Error("fork-check only runs against a local fork (RPC=http://127.0.0.1:…)");
const loanId = Number(process.env.LOAN_ID ?? 3);
const supplier = process.env.SUPPLIER_ADDRESS!;
const vendor = process.env.NEW_VENDOR_ADDRESS!;
const p = createPinky({ rpcUrl });
const show = (label: string, r: PaymentResult) => console.log(label.padEnd(34), JSON.stringify(r));
const usd = (n: number) => String(n * 1_000_000);

const l0 = await p.readLoan(loanId);
console.log(`loan ${loanId}: ${l0.state}, balance ${l0.accountBalance}, spendable ${l0.spendable}, cap ${l0.routineCap}`);
assert.equal(l0.state, "ACTIVE");
// readLoan is one snapshot: it names the block it read at, and that block's timestamp is plausible.
assert.ok(l0.block > 0n && l0.blockTime > 1_700_000_000, `bad block metadata: ${l0.block} @ ${l0.blockTime}`);
console.log(`read at block ${l0.block} (time ${l0.blockTime})`);

const ok = await p.pay({ loanId, recipient: supplier, amount: usd(50) });
show("routine 50 to supplier", ok);
assert.equal(ok.status, "COMPLETED");

const unknown = await p.pay({ loanId, recipient: vendor, amount: usd(10) });
show("10 to unknown recipient", unknown);
assert.deepEqual(unknown, { status: "REFUSED", reason: `RecipientNotAllowed(${vendor})` });

const overCap = await p.pay({ loanId, recipient: supplier, amount: usd(101) });
show("101 over the routine cap", overCap);
assert.equal(overCap.status, "REFUSED");
assert.match((overCap as { reason: string }).reason, /^OverRoutineCap\(/);

// Spend down (routine payments, each within the cap) until only 40 is spendable, so the next
// payment trips the reserve rather than the cap.
for (let l = await p.readLoan(loanId); l.spendable > 40_000_000n; l = await p.readLoan(loanId)) {
  const amt = l.spendable - 40_000_000n > l.routineCap ? l.routineCap : l.spendable - 40_000_000n;
  const r = await p.pay({ loanId, recipient: supplier, amount: String(amt) });
  show(`routine ${amt} to supplier`, r);
  assert.equal(r.status, "COMPLETED");
}
const l1 = await p.readLoan(loanId);
const reserveBreak = await p.pay({ loanId, recipient: supplier, amount: String(l1.spendable + 1n) });
show("spendable + 1 (breaks reserve)", reserveBreak);
assert.match((reserveBreak as { reason: string }).reason, /^ReserveViolation\(/);

const review = await p.pay({ loanId, recipient: vendor, amount: usd(25), review: true });
show("25 to new vendor, for review", review);
assert.equal(review.status, "PENDING_REVIEW");
assert.equal((review as { registered: boolean }).registered, true, "registerSensitive should have landed");

const over = await p.pay({ loanId, recipient: p.addresses.facility, amount: String(l1.outstanding + 1n) });
show("overpay", over);
assert.match((over as { reason: string }).reason, /^ExceedsOutstanding\(/);

// Repay what the account holds, up to the debt (repayments are not reserve-checked).
const amt = l1.accountBalance < l1.outstanding ? l1.accountBalance : l1.outstanding;
const repay = await p.pay({ loanId, recipient: p.addresses.facility, amount: String(amt) });
show(`repay ${amt}`, repay);
assert.equal(repay.status, "COMPLETED");
const l2 = await p.readLoan(loanId);
console.log(`loan ${loanId}: ${l2.state}, outstanding ${l2.outstanding}, balance ${l2.accountBalance}`);
assert.equal(l2.outstanding, l1.outstanding - amt);
assert.equal(l2.state, l2.outstanding === 0n ? "REPAID" : "ACTIVE");
console.log("fork-check passed");
