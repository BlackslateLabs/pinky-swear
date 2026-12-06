import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import {
  ContractFunctionExecutionError,
  ContractFunctionRevertedError,
  HttpRequestError,
  TimeoutError,
  encodeErrorResult,
  encodeFunctionResult,
  toFunctionSelector,
  type Abi,
} from "viem";
import facilityAbi from "../deployments/abi/CreditFacility.json" with { type: "json" };
import tokenAbi from "../deployments/abi/TestToken.json" with { type: "json" };
import {
  checkIntent,
  createPinky,
  isContractRevert,
  loadDeployments,
  REFUSAL_ABI,
  refusalReason,
  unknownOutcomeError,
} from "./index.ts";

const NOARGS = [{ type: "function", name: "relayPayment", inputs: [], outputs: [], stateMutability: "nonpayable" }] as const;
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

test("isContractRevert: only a contract revert counts as a refusal", () => {
  const data = encodeErrorResult({ abi: REFUSAL_ABI, errorName: "ReserveViolation", args: [1n, 2n] });
  const custom = new ContractFunctionRevertedError({ abi: REFUSAL_ABI, data, functionName: "relayPayment" });
  assert.equal(isContractRevert(custom), true);

  // viem wraps the revert in an execution error; the walk must still find it.
  const wrapped = new ContractFunctionExecutionError(custom, { abi: NOARGS, functionName: "relayPayment" });
  assert.equal(isContractRevert(wrapped), true);

  // A bare revert with no data is still a revert.
  const bare = new ContractFunctionRevertedError({ abi: NOARGS, functionName: "relayPayment" });
  assert.equal(isContractRevert(bare), true);

  // @bloxchain/sdk rethrows a plain object holding the viem error as originalError.
  assert.equal(isContractRevert({ kind: "unknown", message: "x", originalError: wrapped }), true);
  assert.equal(isContractRevert({ kind: "revert", errorName: "ReserveViolation", args: {}, message: "x", cause: undefined, raw: data }), true);
});

test("isContractRevert: transport and unknown failures are not refusals", () => {
  const http = new HttpRequestError({ url: "http://127.0.0.1:1", status: 503 });
  assert.equal(isContractRevert(http), false);
  assert.equal(isContractRevert(new ContractFunctionExecutionError(http, { abi: NOARGS, functionName: "relayPayment" })), false);
  assert.equal(isContractRevert(new TimeoutError({ body: {}, url: "http://127.0.0.1:1" })), false);
  assert.equal(isContractRevert(new TypeError("fetch failed")), false);
  assert.equal(isContractRevert({ originalError: new TypeError("fetch failed") }), false);
  assert.equal(isContractRevert("boom"), false);
  assert.equal(isContractRevert(undefined), false);
});

test("unknownOutcomeError says the outcome is unknown, not refused", () => {
  const e = unknownOutcomeError(new HttpRequestError({ url: "http://127.0.0.1:1", status: 503 }), "relayPayment simulation failed");
  assert.match(e.message, /outcome unknown/);
  assert.match(e.message, /not a refusal/);
  assert.match(e.message, /Nothing was sent/);
  assert.doesNotMatch(e.message, /REFUSED/);
  const maybeSent = unknownOutcomeError({ message: "socket hang up" }, "review request failed", false);
  assert.match(maybeSent.message, /socket hang up/);
  assert.match(maybeSent.message, /may or may not have been sent/);
});
