import test from "node:test";
import assert from "node:assert/strict";
import { chooseOffer } from "./offer-model.mjs";
import { eligibleOffers, select } from "./index.ts";
import { loan3Fixture, loan3Terms } from "./loan3.mjs";

const now = 1796557000;
const fixture = loan3Fixture(now);
const { order, offers, heldCost } = fixture;
const keys = { GEMINI_API_KEY: "mock-gemini", GROQ_API_KEY: "mock-groq" };
const geminiResponse = (offerId: string) => Response.json({ candidates: [{
  finishReason: "STOP",
  content: { parts: [{ text: JSON.stringify({ offerId, rationale: "More cash headroom." }) }] },
}] });

test("only the routine payment uses the cap and both purchases use the reserve", () => {
  assert.deepEqual(eligibleOffers(order, offers, now, heldCost).map((o) => o.offerId), ["A", "B"]);
  assert.equal(select(order, offers, now, heldCost)?.offerId, "A");
  assert.equal(select(order, offers, now, "88000000")?.offerId, "B");
  assert.equal(select(order, offers, now, "91000000"), null);
});

test("the model can choose the dearer eligible offer without seeing a wallet or a tool", async () => {
  const outcome = await chooseOffer(order, offers, now, heldCost, {
    env: keys,
    request: async (url: string, init: RequestInit) => {
      assert.match(url, /googleapis/);
      assert.doesNotMatch(String(init.body), /0x[\da-f]{40}|mock-gemini|mock-groq/i);
      assert.equal("tools" in JSON.parse(String(init.body)), false);
      return geminiResponse("B");
    },
  });
  assert.equal(outcome.offerId, "B");
  assert.equal(outcome.modelDriven, true);
  assert.equal(outcome.provider, "gemini");
});

test("invalid choice and missing credentials yield a labelled deterministic result", async () => {
  const invalid = await chooseOffer(order, offers, now, heldCost, {
    env: keys,
    request: async () => geminiResponse("outside-eligible-set"),
  });
  assert.equal(invalid.offerId, "A");
  assert.equal(invalid.modelDriven, false);
  assert.match(invalid.fallback, /invalid decision/);
  const missing = await chooseOffer(order, offers, now, heldCost, { env: {} });
  assert.equal(missing.modelDriven, false);
  assert.match(missing.fallback, /no key/);
});

test("a transient Gemini error permits one Groq request", async () => {
  const calls: string[] = [];
  const outcome = await chooseOffer(order, offers, now, heldCost, {
    env: keys,
    request: async (url: string) => {
      calls.push(url);
      if (calls.length === 1) return new Response(null, { status: 429 });
      return Response.json({ choices: [{
        finish_reason: "stop",
        message: { content: JSON.stringify({ offerId: "B", rationale: "More liquidity." }) },
      }] });
    },
  });
  assert.equal(calls.length, 2);
  assert.match(calls[1], /api\.groq\.com/);
  assert.equal(outcome.provider, "groq");
  assert.deepEqual(outcome.attempts, ["gemini: HTTP 429"]);
});

test("zero or one eligible offer needs no model call", async () => {
  const options = { env: keys, request: () => assert.fail("Unexpected provider call") };
  assert.equal(await chooseOffer(order, offers, now, "91000000", options), null);
  const onlyB = await chooseOffer(order, offers, now, "88000000", options);
  assert.equal(onlyB.offerId, "B");
  assert.equal(onlyB.modelDriven, false);
});

test("an offer must match the funded terms and be frozen by origination", () => {
  const decision = { ...fixture, selection: { offerId: "A" } };
  const loan = {
    account: fixture.account,
    token: order.token,
    originatedAt: now + 1,
    dueTime: fixture.dueTime,
    principal: 100000000n,
    totalDue: 105000000n,
    reserve: 40000000n,
    routineCap: 100000000n,
  };
  assert.equal(loan3Terms(decision, loan).offerId, "A");
  assert.throws(() => loan3Terms(decision, { ...loan, reserve: 30000000n }), /differ/);
  assert.throws(() => loan3Terms(decision, { ...loan, originatedAt: now - 1 }), /predate/);
});
