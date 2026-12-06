import { test } from "node:test";
import assert from "node:assert/strict";
import deployments from "../deployments/base-sepolia.json" with { type: "json" };
import {
  classifyStatus,
  expectedEvents,
  expectedOutcome,
  expectedParties,
  L1_LABELS,
  loanInvariants,
  loanStateName,
  makeLimiter,
  renderText,
  stateReachable,
  tally,
  type Known,
} from "./verify.ts";

const known = deployments as unknown as Known;
const gate3 = deployments.gate3TxStatus as Record<string, string>;
const lc = (a: string) => a.toLowerCase();

test("expectedOutcome reads gate3TxStatus, and defaults an earlier-gate label to success, visibly", () => {
  assert.deepEqual(expectedOutcome("gate3.b02-unknown-recipient", gate3).expect, "reverted");
  assert.equal(expectedOutcome("gate3.b05-pay-supplier.relayPayment", gate3).expect, "success");
  const d = expectedOutcome("gate2_deployController", gate3);
  assert.equal(d.expect, "success");
  assert.match(d.basis, /no gate3TxStatus entry/);
});

test("expectedOutcome refuses to guess an unrecognised recorded value", () => {
  const e = expectedOutcome("x", { x: "maybe" });
  assert.equal(e.expect, null);
  assert.equal(classifyStatus(e, "success").ok, false);
});

test("classifyStatus passes only when the receipt matches the expectation", () => {
  const ok = { expect: "success" as const, basis: "" };
  const no = { expect: "reverted" as const, basis: "" };
  assert.equal(classifyStatus(ok, "success").ok, true);
  assert.equal(classifyStatus(ok, "reverted").ok, false);
  assert.equal(classifyStatus(no, "reverted").ok, true);
  assert.equal(classifyStatus(no, "success").ok, false);
  assert.match(classifyStatus(no, "success").text, /expected reverted/);
});

test("every recorded label has a rule, and every gate3 label has a recognised outcome", () => {
  for (const label of Object.keys(deployments.txs)) {
    if (L1_LABELS.has(label)) continue;
    const p = expectedParties(label, known);
    assert.ok(p.from.length > 0 && p.to.length > 0, label);
    if (label.startsWith("gate3.")) assert.notEqual(expectedOutcome(label, gate3).expect, null, label);
  }
  for (const label of Object.keys(gate3)) assert.ok(label in deployments.txs, `${label} has a status but no hash`);
});

test("expectedParties pins the parties we can know", () => {
  const orig = expectedParties("gate3.b01-originate.originate", known);
  assert.deepEqual(orig.from, [lc(deployments.roles.lender)]);
  assert.deepEqual(orig.to, [lc(deployments.contracts.CreditFacility)]);
  const depl = expectedParties("gate2_deployController", known);
  assert.deepEqual(depl.to, [null]);
  assert.equal(depl.creates, lc(deployments.contracts.Controller));
  // a-labels target account A, b-labels account B
  assert.deepEqual(expectedParties("gate3.a03-escape-request.updateBroadcasterRequest", known).to, [lc(deployments.accounts.borrowerA.basicAccount)]);
  assert.deepEqual(expectedParties("gate3.b12-release-request.updateBroadcasterRequest", known).to, [lc(deployments.accounts.borrowerB.basicAccount)]);
  assert.deepEqual(expectedParties("gate2_accountB_roleConfig", known).to, [lc(deployments.accounts.borrowerB.basicAccount)]);
  // a refusal attempt may only hit the Controller, the facility or its own account
  const refusal = expectedParties("gate3.b02-unknown-recipient", known);
  assert.ok(!refusal.to.includes(lc(deployments.contracts.TestToken)));
  assert.ok(refusal.to.includes(lc(deployments.contracts.Controller)));
});

test("expectedEvents follows the function in the label", () => {
  assert.deepEqual(expectedEvents("gate3.b01-originate.originate"), [{ source: "CreditFacility", name: "LoanOriginated" }]);
  const repay = expectedEvents("gate3.b11-repay.relayPayment").map((e) => e.name);
  assert.ok(repay.includes("Repaid") && repay.includes("PaymentRelayed"));
  assert.ok(!expectedEvents("gate3.b05-pay-supplier.relayPayment").some((e) => e.name === "Repaid"));
  assert.equal(expectedEvents("gate3.b08-sensitive-cancel.cancelTimeLockExecution")[0]?.status, 4);
  assert.deepEqual(expectedEvents("gate3.b02-unknown-recipient"), []);
  assert.deepEqual(expectedEvents("fundOwner"), []);
});

test("stateReachable allows only forward moves", () => {
  assert.equal(stateReachable(3, 3), true);
  assert.equal(stateReachable(3, 4), true); // DEFAULTED -> CLOSED
  assert.equal(stateReachable(1, 2), true);
  assert.equal(stateReachable(2, 3), false); // REPAID never becomes DEFAULTED
  assert.equal(stateReachable(3, 1), false);
  assert.equal(stateReachable(4, 2), false);
  assert.equal(loanStateName(3), "DEFAULTED");
  assert.equal(loanStateName(9), "UNKNOWN(9)");
});

test("loanInvariants: a healthy loan passes, and over-collection is caught", () => {
  const good = { state: 3, principal: 100n, totalDue: 110n, repaid: 0n, collected: 40n, outstanding: 70n };
  assert.ok(loanInvariants(good).every((c) => c.ok));
  const over = { ...good, collected: 100n, repaid: 20n, outstanding: 0n }; // 120 > 110
  const failed = loanInvariants(over).filter((c) => !c.ok).map((c) => c.id);
  assert.ok(failed.includes("collected+repaid<=totalDue"));
  assert.ok(failed.includes("outstanding=totalDue-repaid-collected"));
  // REPAID with debt left is inconsistent
  assert.equal(loanInvariants({ state: 2, principal: 100n, totalDue: 110n, repaid: 50n, collected: 0n, outstanding: 60n }).some((c) => !c.ok), true);
  // exactly paid is fine
  assert.ok(loanInvariants({ state: 2, principal: 100n, totalDue: 110n, repaid: 110n, collected: 0n, outstanding: 0n }).every((c) => c.ok));
});

test("tally and renderText count lines and end with the summary", () => {
  const sections = [
    { title: "a", lines: [{ tag: "[receipt]", ok: true, text: "one" }, { tag: "[receipt]", ok: false, text: "two", details: ["why"] }] },
    { title: "b", lines: [{ tag: "[live read @block 7]", ok: true, text: "three" }] },
  ];
  assert.deepEqual(tally(sections), { passed: 2, failed: 1 });
  const text = renderText(["head"], sections);
  assert.match(text, /\[receipt\] FAIL {2}two/);
  assert.match(text, /\[live read @block 7\] PASS {2}three/);
  assert.ok(text.endsWith("2 passed, 1 failed"));
});

test("makeLimiter spaces calls to the rate and does not delay the first", async () => {
  let t = 1000;
  const slept: number[] = [];
  const wait = makeLimiter(10, () => t, async (ms) => { slept.push(ms); t += ms; });
  await wait();
  await wait();
  await wait();
  assert.deepEqual(slept, [100, 100]);
});

test("B's exit steps (gate3 b14..b20) are judged against B, from our role wallets", () => {
  const B = lc(deployments.accounts.borrowerB.basicAccount);
  for (const label of [
    "gate3.b14-unlock-approve.guardConfigBatchRequestAndApprove",
    "gate3.b14-unlock-approve.roleConfigBatchRequestAndApprove",
    "gate3.b15-approve-zero.requestAndApproveExecution",
    "gate3.b17-remove-creditor.roleConfigBatchRequestAndApprove",
  ]) {
    const p = expectedParties(label, known);
    assert.ok(p.to.includes(B), label);
    assert.ok(p.from.includes(lc(deployments.roles.setupBroadcaster)), label);
    assert.equal(expectedOutcome(label, {}).expect, "success", label);
  }
  // the optional cancel of B's spare recovery activations is sent by the owner
  const c = expectedParties("gate3.b19-cancel-recovery.cancelTimeLockExecution", known);
  assert.deepEqual(c.to, [B]);
  assert.ok(c.from.includes(lc(deployments.roles.owner)));
  assert.equal(expectedEvents("gate3.b19-cancel-recovery.cancelTimeLockExecution")[0]?.status, 4);
});
