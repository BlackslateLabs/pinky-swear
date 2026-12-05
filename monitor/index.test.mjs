import test from "node:test";
import assert from "node:assert/strict";
import { keccak256, toHex } from "viem";
import { classify, snapshot } from "./index.mjs";
import m from "../deployments/base-sepolia.json" with { type: "json" };
const a = m.accounts.borrowerA;
const r = {
  status: 1,
  releaseTime: 100n,
  params: {
    operationType: keccak256(toHex("PINKY_RECOVERY_ACTIVATE")),
    target: m.contracts.RecoverySwitch,
    executionSelector: m.accessControl.activateSelector,
    executionParams: toHex(3n, { size: 32 }),
  },
};
test("spare recovery requires maturity, pending status and matching loan", () => {
  assert.equal(classify(r, 4, 99, a, m), undefined);
  assert.equal(classify(r, 4, 100, a, m).loanId, 3);
  assert.equal(classify({ ...r, status: 5 }, 4, 100, a, m), undefined);
  assert.equal(classify(r, 3, 100, a, m), undefined);
});
test("both governance changes expose the release time before maturity", () => {
  for (const op of ["BROADCASTER_UPDATE", "OWNERSHIP_TRANSFER"]) {
    const e = classify(
      { ...r, params: { operationType: keccak256(toHex(op)) } },
      7,
      50,
      a,
      m,
    );
    assert.equal(e.kind, "ESCAPE_ATTEMPT");
    assert.match(e.detail, /100/);
  }
});
test("gated reads use lender and loan events are checked at the same block", async () => {
  const client = {
    getChainId: async () => 84532,
    getBlock: async () => ({ number: 9n, timestamp: 100n }),
    getLogs: async () => [{ eventName: "Repaid", args: { loanId: 1n } }],
    readContract: async (q) => {
      assert.equal(q.blockNumber, 9n);
      if (q.functionName === "loan")
        return q.args[0] === 1n
          ? {
              state: 1,
              account: a.basicAccount,
              totalDue: 110n,
              repaid: 10n,
              collected: 0n,
              dueTime: 150n,
            }
          : { state: 0 };
      assert.equal(q.account, m.roles.lender);
      return [];
    },
  };
  const result = await snapshot(
    client,
    { ...m, contracts: { ...m.contracts, CreditFacility: a.basicAccount } },
    8n,
  );
  assert.match(result.events[0].detail, /outstanding 100.*Repaid/);
});
