import { getAddress } from "viem";
import { isDeepStrictEqual } from "node:util";
import { eligibleOffers, underwrite } from "./index.ts";
import manifest from "../deployments/base-sepolia.json" with { type: "json" };

export const loan3DueTime = 1796625000;
export const loan3HeldCost = "80000000";
export const loan3Account = getAddress(manifest.accounts.borrowerA.basicAccount);
export const loan3Vendor = getAddress(manifest.fixtures.newVendor);
export const loan3DecisionPath = new URL("./out/loan3-decision.json", import.meta.url);

export function loan3Fixture(decisionTime) {
  const order = {
    balance: "120000000",
    cost: "100000000",
    revenue: "200000000",
    supplier: getAddress(manifest.fixtures.supplier),
    token: getAddress(manifest.contracts.TestToken),
  };
  const fixture = {
    chainId: manifest.chainId,
    loanId: 3,
    account: loan3Account,
    heldRecipient: loan3Vendor,
    heldCost: loan3HeldCost,
    dueTime: loan3DueTime,
    decisionTime,
    order,
  };
  const totalCost = String(BigInt(order.cost) + BigInt(loan3HeldCost));
  const offers = underwrite({ ...order, cost: totalCost }, {
    // Planned policy. The runner verifies the funded loan against it before spending.
    verified: true,
    facility: getAddress(manifest.contracts.CreditFacility),
    token: order.token,
    allowedRecipients: [order.supplier],
    routineCap: order.cost,
    termSec: loan3DueTime - decisionTime,
    expiresAt: loan3DueTime,
  }, decisionTime).map((offer) =>
    offer.offerId === "A" ? { ...offer, reserve: "40000000" } : offer,
  );
  return { ...fixture, offers };
}

export function loan3Terms(decision, loan) {
  const time = decision?.decisionTime;
  if (!Number.isSafeInteger(time) || time <= 0 || time > loan.originatedAt) {
    throw Error("Decision must predate Loan 3 funding");
  }
  const fixture = loan3Fixture(time);
  const { selection, ...recorded } = decision;
  const terms = eligibleOffers(fixture.order, fixture.offers, time, fixture.heldCost)
    .find((offer) => offer.offerId === selection?.offerId);
  if (
    !terms ||
    !isDeepStrictEqual(recorded, fixture) ||
    loan.account !== fixture.account ||
    loan.token !== terms.token ||
    loan.dueTime !== fixture.dueTime ||
    ["principal", "totalDue", "reserve", "routineCap"].some(
      (field) => loan[field] !== BigInt(terms[field]),
    )
  ) throw Error("Funded Loan 3 terms differ from the selected offer");
  return terms;
}
