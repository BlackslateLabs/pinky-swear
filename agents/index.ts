export type Offer = {
  offerId: string;
  facility: string; // CreditFacility address
  token: string;
  principal: string;
  totalDue: string;
  reserve: string;
  termSec: number;
  routineCap: string; // max single routine payment without review
  allowedRecipients: string[]; // approved suppliers
  expiresAt: number; // unix seconds
};

// Borrower agent's decision. The UI shows `modelDriven` so the demo stays honest.
export type Selection = {
  offerId: string;
  rationale: string;
  modelDriven: boolean;
};

// Borrower agent -> sdk. The agent states *what* it wants to pay; it never builds calldata.
export type PaymentIntent = {
  review?: boolean;
  loanId: number;
  recipient: string;
  amount: string;
  memo?: string;
};

// sdk -> agent. Mirrors on-chain truth, not optimism.
export type PaymentResult =
  | { status: "COMPLETED"; txHash: string; bloxTxId: number }
  | { status: "PENDING_REVIEW"; txHash: string; bloxTxId: number } // sensitive payment awaiting the lender
  | { status: "REFUSED"; reason: string; txHash?: string }; // controller or account refused

export type Order = {
  revenue: string;
  balance: string;
  cost: string;
  supplier: string;
  token: string;
};
type Policy = Pick<
  Offer,
  | "facility"
  | "token"
  | "termSec"
  | "routineCap"
  | "allowedRecipients"
  | "expiresAt"
> & { verified: boolean };
function units(s: string) {
  if (typeof s !== "string" || !/^\d+$/.test(s))
    throw Error("Expected unsigned base units");
  return BigInt(s);
}
// Caller supplies verified account configuration. Pricing is fixed for the demo.
export function underwrite(order: Order, p: Policy, now: number): Offer[] {
  if (
    !p.verified ||
    p.token !== order.token ||
    p.expiresAt <= now ||
    p.termSec <= 0 ||
    !p.allowedRecipients.includes(order.supplier) ||
    units(order.balance) >= units(order.cost)
  )
    return [];
  const { verified, ...terms } = p;
  return [
    { offerId: "A", totalDue: "105000000", reserve: "50000000" },
    { offerId: "B", totalDue: "110000000", reserve: "30000000" },
  ]
    .filter((o) => units(order.revenue) >= units(o.totalDue))
    .map((o) => ({ ...terms, ...o, principal: "100000000" }));
}

export function select(
  order: Order,
  offers: Offer[],
  now: number,
  heldCost = "0",
): Selection | null {
  const evaluated = evaluate(order, offers, now, heldCost);
  const best = evaluated
    .filter((x) => x.ok)
    .sort((a, b) => Number(a.fee - b.fee))[0];
  if (!best) return null;
  return {
    offerId: best.o.offerId,
    modelDriven: false,
    rationale:
      "Supplier needs " +
      order.cost +
      " base units. " +
      evaluated.map((x) => x.detail).join(". ") +
      ". Lowest feasible fee is " +
      best.fee +
      ".",
  };
}

export function eligibleOffers(order: Order, offers: Offer[], now: number, heldCost = "0") {
  return evaluate(order, offers, now, heldCost).filter((x) => x.ok).map((x) => x.o);
}

function evaluate(order: Order, offers: Offer[], now: number, heldCost: string) {
  const cost = units(order.cost);
  const totalCost = cost + units(heldCost);
  return offers.map((o) => {
    const available =
      units(order.balance) + units(o.principal) - units(o.reserve);
    const fee = units(o.totalDue) - units(o.principal);
    const ok =
      cost > 0n &&
      fee >= 0n &&
      o.expiresAt > now &&
      o.termSec > 0 &&
      o.token === order.token &&
      o.allowedRecipients.includes(order.supplier) &&
      totalCost <= available &&
      cost <= units(o.routineCap) &&
      units(order.revenue) >= units(o.totalDue);
    return {
      o,
      fee,
      ok,
      detail:
        o.offerId +
        " permits " +
        available +
        " after reserve, " +
        (ok ? "eligible" : "ineligible"),
    };
  });
}

// Supply the actual funded terms and current account balance from the SDK.
export function payment(
  order: Order,
  funded: Offer,
  loanId: number,
  currentBalance: string,
  active: boolean,
): PaymentIntent {
  const amount = units(order.cost);
  if (
    !active ||
    !Number.isSafeInteger(loanId) ||
    loanId <= 0 ||
    amount === 0n ||
    funded.token !== order.token ||
    !funded.allowedRecipients.includes(order.supplier) ||
    amount > units(funded.routineCap) ||
    units(currentBalance) < amount + units(funded.reserve)
  )
    throw Error("No eligible funded routine payment");
  return { loanId, recipient: order.supplier, amount: order.cost };
}
