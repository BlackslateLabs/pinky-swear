import { test } from "node:test";
import assert from "node:assert/strict";
import { ContractFunctionRevertedError, encodeErrorResult, type Abi } from "viem";
import { checkIntent, REFUSAL_ABI, refusalReason } from "./index.ts";

const SUP = "0x84620722506349BBbc2dB18F1643f8c2fEfd8a0f";

test("checkIntent accepts a well-formed intent and checksums the recipient", () => {
  const r = checkIntent({ loanId: 3, recipient: SUP.toLowerCase(), amount: "100000000" });
  assert.equal(r.loanId, 3n);
  assert.equal(r.recipient, SUP);
  assert.equal(r.amount, 100_000_000n);
});

test("checkIntent rejects malformed intents", () => {
  const bad = [
    { loanId: 0, recipient: SUP, amount: "1" },
    { loanId: 1.5, recipient: SUP, amount: "1" },
    { loanId: 1, recipient: "0x1234", amount: "1" },
    { loanId: 1, recipient: SUP, amount: "0" },
    { loanId: 1, recipient: SUP, amount: "1.5" },
    { loanId: 1, recipient: SUP, amount: "-1" },
    { loanId: 1, recipient: SUP, amount: "01" },
  ];
  for (const i of bad) assert.throws(() => checkIntent(i), `should reject ${JSON.stringify(i)}`);
});

test("every covenant refusal the controller and facility can raise decodes by name", () => {
  const names = new Set((REFUSAL_ABI as Abi).filter((x) => x.type === "error").map((x) => (x as { name: string }).name));
  for (const n of [
    "RecipientNotAllowed", "OverRoutineCap", "ReserveViolation", "WrongLoanState", "ExceedsOutstanding",
    "CovenantActive", "BadMetaTx", "InnerNotCompleted", "BalanceDeltaMismatch",
  ]) assert.ok(names.has(n), `missing error ${n}`);
});

test("refusalReason renders the custom error and its arguments", () => {
  const data = encodeErrorResult({ abi: REFUSAL_ABI, errorName: "ReserveViolation", args: [29_000_000n, 30_000_000n] });
  const err = new ContractFunctionRevertedError({ abi: REFUSAL_ABI, data, functionName: "relayPayment" });
  assert.equal(refusalReason(err), "ReserveViolation(29000000, 30000000)");

  const d2 = encodeErrorResult({ abi: REFUSAL_ABI, errorName: "RecipientNotAllowed", args: [SUP] });
  assert.equal(
    refusalReason(new ContractFunctionRevertedError({ abi: REFUSAL_ABI, data: d2, functionName: "relayPayment" })),
    `RecipientNotAllowed(${SUP})`,
  );
});
