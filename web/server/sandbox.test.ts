import { test } from "node:test";
import assert from "node:assert/strict";
import { createLimiter, errorName, parseBody, run, status, EXPLAIN, type Config, type Pinky } from "./sandbox.ts";

const SUP = "0x84620722506349BBbc2dB18F1643f8c2fEfd8a0f";
const VEN = "0x5eA7e2bCba32A83950a56Df93BAfFE613e736320";
const cfg: Config = { loanId: 4, supplier: SUP, newVendor: VEN, facility: "0x6392F37CeA059e05C60B2d3cFc88A5EeE6719B4f", txs: { "gate3.b11-repay.relayPayment": "0x111", "gate3.b04-over-routine-cap": "0xabc", "gate3.b05-pay-supplier.relayPayment": "0xdef" } };

function fake(over: Partial<Pinky> = {}): Pinky & { calls: unknown[] } {
  const calls: unknown[] = [];
  return {
    calls,
    readLoan: async () => ({ state: "ACTIVE", spendable: 190_000_000n, routineCap: 100_000_000n, account: "0x6ed239a73eb39b294fc3f1d4ce40e26945538f36" }),
    simulate: async (i) => (calls.push(i), { verdict: "ALLOWED", block: 7 }),
    simulateCollect: async () => ({ verdict: "REFUSED", reason: "WrongState(4, 1)", block: 7 }),
    simulateEscape: async () => ({ verdict: "REFUSED", reason: "CovenantActive(0x6ed239a73eb39b294fc3f1d4ce40e26945538f36, 4)", block: 7 }),
    ...over,
  };
}

test("parseBody accepts presets and well-formed custom payments", () => {
  assert.deepEqual(parseBody({ preset: "pay-supplier" }), { ok: true, scenario: { preset: "pay-supplier" } });
  assert.deepEqual(parseBody(JSON.stringify({ recipient: SUP, amount: "50000000" })), { ok: true, scenario: { recipient: SUP, amount: "50000000" } });
  assert.equal(parseBody({ recipient: SUP.toLowerCase(), amount: "1" }).ok, true);
});

test("parseBody rejects everything else", () => {
  const bad: unknown[] = [
    null, [], "x", 5, {}, { preset: "nope" }, { preset: 1 }, { preset: "pay-supplier", amount: "1" },
    { recipient: SUP }, { amount: "1" }, { recipient: SUP, amount: "1", extra: 1 },
    { recipient: "0x1234", amount: "1" }, { recipient: 5, amount: "1" },
    { recipient: SUP.replace("a", "A"), amount: "1" }, // mixed case, wrong checksum
    { recipient: SUP, amount: "0" }, { recipient: SUP, amount: "01" }, { recipient: SUP, amount: "1.5" },
    { recipient: SUP, amount: "-1" }, { recipient: SUP, amount: 5 }, { recipient: SUP, amount: "1e6" },
    { recipient: SUP, amount: "1000000000001" }, { recipient: SUP, amount: "9".repeat(40) },
  ];
  for (const b of bad) assert.equal(parseBody(b).ok, false, JSON.stringify(b));
  assert.equal(parseBody("{not json").ok, false);
});

test("presets map to the right simulations", async () => {
  const p = fake();
  const a = await run(p, cfg, { preset: "pay-supplier" });
  assert.equal(a.body.verdict, "ALLOWED");
  assert.deepEqual(p.calls[0], { loanId: 4, recipient: SUP, amount: "50000000" });
  await run(p, cfg, { preset: "pay-unknown" });
  assert.equal((p.calls[1] as { recipient: string }).recipient, VEN);
  await run(p, cfg, { preset: "pay-over-cap" });
  assert.equal((p.calls[2] as { amount: string }).amount, "101000000");
  await run(p, cfg, { preset: "spend-everything" });
  assert.equal((p.calls[3] as { amount: string }).amount, "190000001"); // spendable + 1
  const c = await run(p, cfg, { preset: "lender-collects" });
  assert.equal(c.body.errorName, "WrongState");
  const e = await run(p, cfg, { preset: "owner-escapes" });
  assert.equal(e.body.errorName, "CovenantActive");
  assert.equal(p.calls.length, 4);
});

test("a refusal comes back explained, with a real tx link when we have one, and the response holds no signature", async () => {
  const p = fake({ simulate: async () => ({ verdict: "REFUSED", reason: "OverRoutineCap(101000000, 100000000)", block: 9 }) });
  const r = await run(p, cfg, { preset: "pay-over-cap" });
  assert.equal(r.status, 200);
  assert.equal(r.body.verdict, "REFUSED");
  assert.equal(r.body.errorName, "OverRoutineCap");
  assert.equal(r.body.explanation, EXPLAIN.OverRoutineCap);
  assert.deepEqual(r.body.evidence, { label: "a real refused over-cap payment", url: "https://sepolia.basescan.org/tx/0xabc" });
  assert.equal(r.body.block, 9);
  assert.equal(r.body.simulatedOnly, true);
  assert.ok(!/signature|metaTx/i.test(JSON.stringify(r.body)));
});

test("spend-everything notes when the cap catches it before the reserve", async () => {
  const p = fake({ simulate: async () => ({ verdict: "REFUSED", reason: "OverRoutineCap(190000001, 100000000)", block: 1 }) });
  assert.match(String((await run(p, cfg, { preset: "spend-everything" })).body.note), /cap is checked before the reserve/);
  const q = fake({ simulate: async () => ({ verdict: "REFUSED", reason: "ReserveViolation(1, 30000000)", block: 1 }) });
  assert.equal((await run(q, cfg, { preset: "spend-everything" })).body.note, undefined);
});

test("a missing or non-ACTIVE sandbox loan says it is not open, and no simulation runs", async () => {
  for (const readLoan of [
    async () => { throw new Error("loan 4 does not exist"); },
    async () => ({ state: "REPAID", spendable: 0n, routineCap: 0n, account: "0x0" }),
  ]) {
    const p = fake({ readLoan });
    const r = await run(p, cfg, { preset: "pay-supplier" });
    assert.equal(r.body.open, false);
    assert.equal(p.calls.length, 0);
    assert.equal((await status(p, cfg)).body.open, false);
  }
});

test("network errors are not swallowed into a verdict or an 'opens tonight'", async () => {
  const p = fake({ readLoan: async () => { throw new Error("fetch failed"); } });
  await assert.rejects(run(p, cfg, { preset: "pay-supplier" }), /fetch failed/);
});

test("bad input is a 400 before any chain access", async () => {
  const p = fake({ readLoan: async () => { throw new Error("should not be called"); } });
  const r = await run(p, cfg, { recipient: "nope", amount: "1" });
  assert.equal(r.status, 400);
});

test("limiter allows `limit` per window per key, then recovers", () => {
  let t = 0;
  const ok = createLimiter(2, 1000, () => t);
  assert.equal(ok("a"), true);
  assert.equal(ok("a"), true);
  assert.equal(ok("a"), false);
  assert.equal(ok("b"), true);
  t = 1001;
  assert.equal(ok("a"), true);
});

test("errorName", () => {
  assert.equal(errorName("OverRoutineCap(1, 2)"), "OverRoutineCap");
  assert.equal(errorName("execution reverted"), "execution reverted");
});

test("an allowed repayment is described as a repayment", async () => {
  const r = await run(fake(), cfg, { recipient: cfg.facility.toLowerCase(), amount: "5000000" });
  assert.equal(r.body.verdict, "ALLOWED");
  assert.match(String(r.body.explanation), /repayment/);
  assert.deepEqual(r.body.evidence, { label: "a real repayment the Controller relayed", url: "https://sepolia.basescan.org/tx/0x111" });
});
