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

test("readLoan reads everything at one block and reports it", async () => {
  const d = loadDeployments();
  const account = "0x6ed239a73eb39b294fc3f1d4ce40e26945538f36";
  const calls: { method: string; block?: unknown }[] = [];
  const server = createServer((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      const one = (rq: { id: number; method: string; params: unknown[] }) => {
        if (rq.method === "eth_chainId") return { id: rq.id, result: "0x14a34" };
        if (rq.method === "eth_getBlockByNumber") {
          calls.push({ method: rq.method, block: rq.params[0] });
          return { id: rq.id, result: { number: "0x64", timestamp: "0x6563b2c0", hash: "0x" + "11".repeat(32), parentHash: "0x" + "00".repeat(32), transactions: [] } };
        }
        if (rq.method === "eth_call") {
          const call = rq.params[0] as { to: string; data: string };
          calls.push({ method: rq.method, block: rq.params[1] });
          const sel = call.data.slice(0, 10);
          const fac = facilityAbi as Abi;
          const loan = {
            account, token: d.contracts.TestToken, principal: 1000n, totalDue: 1100n, repaid: 0n, collected: 0n,
            reserve: 30n, originatedAt: 1n, dueTime: 2n, state: 1,
          };
          let result: string;
          if (call.to.toLowerCase() === d.contracts.TestToken.toLowerCase()) {
            result = encodeFunctionResult({ abi: tokenAbi as Abi, functionName: "balanceOf", result: 500n });
          } else {
            const names = ["loan", "outstanding", "covenantOf"] as const;
            const hit = names.find((n) => {
              const f = (fac as { type: string; name: string; inputs: { type: string }[] }[]).find((x) => x.type === "function" && x.name === n)!;
              return sel === toFunctionSelector(`${n}(${f.inputs.map((i) => i.type).join(",")})`);
            });
            const vals = { loan, outstanding: 1100n, covenantOf: ["0x84fbf160d0b763c93229f9fC1950a4c492A615DA", 100n, 7n] } as const;
            result = encodeFunctionResult({ abi: fac, functionName: hit!, result: vals[hit!] as never });
          }
          return { id: rq.id, result };
        }
        return { id: rq.id, error: { code: -32601, message: `unexpected ${rq.method}` } };
      };
      const parsed = JSON.parse(body);
      if (Array.isArray(parsed)) res.end(JSON.stringify(parsed.map(one)));
      else res.end(JSON.stringify({ jsonrpc: "2.0", ...one(parsed) }));
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  try {
    const { port } = server.address() as AddressInfo;
    const p = createPinky({ rpcUrl: `http://127.0.0.1:${port}`, deployments: d as never });
    const v = await p.readLoan(3);
    assert.equal(v.block, 100n);
    assert.equal(v.blockTime, 0x6563b2c0);
    assert.equal(v.accountBalance, 500n);
    assert.equal(v.spendable, 470n);
    const reads = calls.filter((c) => c.method === "eth_call");
    assert.equal(reads.length, 4, "loan, outstanding, covenantOf, balanceOf");
    for (const c of reads) assert.equal(c.block, "0x64", "every eth_call is pinned to the same block");
    assert.equal(calls.filter((c) => c.method === "eth_getBlockByNumber").length, 1, "the block is fetched once");
  } finally {
    server.close();
  }
});

test("the unsigned governance meta-tx is structurally valid and carries no signature", async () => {
  const { unsignedGovernanceMetaTx } = await import("./index.ts");
  const { encodeFunctionData, decodeFunctionData } = await import("viem");
  const account = "0x6ed239a73eb39b294fc3f1d4ce40e26945538f36";
  const meta = unsignedGovernanceMetaTx(account) as { signature: string; params: { handlerContract: string; signer: string } };
  assert.equal(meta.signature, "0x");
  assert.equal(meta.params.signer, "0x0000000000000000000000000000000000000000");
  const data = encodeFunctionData({ abi: REFUSAL_ABI, functionName: "relayGovernance", args: [account, meta] });
  const back = decodeFunctionData({ abi: REFUSAL_ABI, data });
  assert.equal(back.functionName, "relayGovernance");
  assert.equal(((back.args as unknown[])[0] as string).toLowerCase(), account);
});

test("simulate rejects a malformed intent and a dead RPC; it does not report either as REFUSED", async () => {
  const { createPinky } = await import("./index.ts");
  const dep = {
    chainId: 84532,
    contracts: {
      Controller: "0x5111a84662C6671E3DDA0B915B66085765AaFAFe",
      CreditFacility: "0x6392F37CeA059e05C60B2d3cFc88A5EeE6719B4f",
      TestToken: "0xf4c3064B16294b8783623406EF8e35b6A9257488",
    },
    roles: { lender: "0xfd686C3fc77B0eCA1db70e929a9C4ed4ae949f33" },
  };
  // A well-known throwaway test key (hardhat #0); the RPC below never answers, so nothing is signed or sent.
  const borrowerKey = "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80" as const;
  const p = createPinky({ rpcUrl: "http://127.0.0.1:1", deployments: dep, borrowerKey });
  await assert.rejects(p.simulate({ loanId: 3, recipient: "nope", amount: "1" }), /recipient must be an address/);
  await assert.rejects(p.simulate({ loanId: 3, recipient: SUP, amount: "50000000" }));
  await assert.rejects(p.simulateCollect(3));
});
