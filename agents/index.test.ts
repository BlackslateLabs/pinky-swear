import test from "node:test";
import assert from "node:assert/strict";
import { underwrite, select, payment } from "./index.ts";
const order = {
  balance: "30000000",
  cost: "100000000",
  revenue: "200000000",
  supplier: "supplier",
  token: "token",
};
const policy = {
  verified: true,
  facility: "fixture",
  token: "token",
  termSec: 60,
  routineCap: order.cost,
  allowedRecipients: ["supplier"],
  expiresAt: 10,
};
const offers = underwrite(order, policy, 0);
test("B funds the order, A wins with more cash, neither with less", () => {
  assert.equal(select(order, offers, 1)?.offerId, "B");
  assert.equal(
    select({ ...order, balance: "50000000" }, offers, 1)?.offerId,
    "A",
  );
  assert.equal(select({ ...order, balance: "29999999" }, offers, 1), null);
});
test("expiry, unverified configuration and wrong supplier fail closed", () => {
  assert.equal(select(order, offers, 10), null);
  assert.deepEqual(underwrite(order, { ...policy, verified: false }, 1), []);
  assert.equal(select({ ...order, supplier: "other" }, offers, 1), null);
});
test("funded intent checks current reserve and active status", () => {
  assert.deepEqual(payment(order, offers[1], 2, "130000000", true), {
    loanId: 2,
    recipient: "supplier",
    amount: order.cost,
  });
  assert.throws(() => payment(order, offers[1], 2, "129999999", true));
  assert.throws(() => payment(order, offers[1], 2, "130000000", false));
});

test("cash already covers the order after recovery", () => {
  assert.deepEqual(underwrite({ ...order, balance: "120000000" }, policy, 1), []);
});
