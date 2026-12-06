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
      if (q.functionName === "hasRole") return true;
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

test("after an exit removes the creditor role, gated reads use the owner", async () => {
  const seen = [];
  const client = {
    getChainId: async () => 84532,
    getBlock: async () => ({ number: 9n, timestamp: 100n }),
    getLogs: async () => [],
    readContract: async (q) => {
      if (q.functionName === "hasRole") throw Error("execution reverted: ResourceNotFound");
      if (q.functionName === "loan") return { state: 0 };
      seen.push(q.account);
      return [];
    },
  };
  await snapshot(client, m, 8n);
  assert.ok(seen.length > 0);
  for (const from of seen) assert.equal(from, m.roles.owner);
});

import { checkpoint } from "./index.mjs";
test("release requires settlement and controller removal", async () => {
  let state = 2,
    broadcasters = [];
  const client = {
    getChainId: async () => 84532,
    getBlock: async () => ({ number: 12n, timestamp: 100n }),
    readContract: async (q) => {
      if (q.functionName === "getBroadcasters") return broadcasters;
      if (q.functionName === "loan")
        return q.args[0] === 1n
          ? {
              account: a.basicAccount,
              state,
              totalDue: 110n,
              repaid: 110n,
              collected: 0n,
              dueTime: 90n,
            }
          : { state: 0 };
      return [];
    },
  };
  const released = async () =>
    (await snapshot(client, m)).events.some(
      (e) => e.kind === "ACCOUNT_RELEASED",
    );
  assert.equal(await released(), true);
  broadcasters = [m.contracts.Controller];
  assert.equal(await released(), false);
  broadcasters = [];
  state = 3;
  assert.equal(await released(), false);
});
test("history resumes, deduplicates polls, preserves disappearances and flags gaps", () => {
  const r = {
    blockNumber: 1n,
    at: 10,
    events: [{ at: 10, kind: "ESCAPE_ATTEMPT" }],
    transactions: [],
  };
  const h = checkpoint({ samples: [] }, r);
  assert.equal(checkpoint(h, r), h);
  const next = checkpoint(JSON.parse(JSON.stringify(h)), {
    ...r,
    blockNumber: 2n,
    at: 12,
    events: [{ ...r.events[0], at: 12 }],
  });
  assert.equal(next.samples.length, 1);
  const end = checkpoint(next, { ...r, blockNumber: 50n, at: 110, events: [] });
  assert.equal(end.samples[1].previousSuccessfulBlock, "2");
  assert.deepEqual(end.samples[1].events, []);
});
