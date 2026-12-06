/**
 * "Try to break it": the logic behind POST /api/simulate (pure, so it can be tested without a chain).
 *
 * A visitor plays the agent. Each request becomes ONE dry run (eth_call) of the deployed contracts and the
 * answer is the contracts' own verdict, with a plain-English reading of the error and, where we have one,
 * a link to a real refused transaction of the same kind. Nothing is ever broadcast.
 */
import { isAddress } from "viem";

// ------------------------------------------------------------------ shapes

/** The slice of the sdk's `createPinky()` this module needs. Tests pass a fake. */
export type Pinky = {
  readLoan(loanId: number): Promise<{ state: string; spendable: bigint; routineCap: bigint; account: string }>;
  simulate(i: { loanId: number; recipient: string; amount: string }): Promise<Sim>;
  simulateCollect(loanId: number): Promise<Sim>;
  simulateEscape(account: string): Promise<Sim>;
};
type Sim = { verdict: "ALLOWED" | "REFUSED"; reason?: string; block: number };

export type Config = {
  loanId: number;
  supplier: string; // the one allowed recipient
  newVendor: string; // a real address that is not on the allowed list
  facility: string; // paying this is a repayment
  /** deployments.txs, for the "a real one of these" links. */
  txs: Record<string, string>;
};

export const PRESETS = ["pay-supplier", "pay-unknown", "pay-over-cap", "spend-everything", "lender-collects", "owner-escapes"] as const;
export type Preset = (typeof PRESETS)[number];

export type Reply = { status: number; body: Record<string, unknown> };

export const BASESCAN_TX = "https://sepolia.basescan.org/tx/";
const PUSD = 1_000_000n; // 6 decimals
/** Upper bound for a custom amount: 1,000,000 pUSD. Anything above is far past every cap anyway. */
export const MAX_AMOUNT = 1_000_000n * PUSD;

// ------------------------------------------------------------------ plain English

/** What each refusal means, in words a visitor can read. Keyed by the contract's custom error name. */
export const EXPLAIN: Record<string, string> = {
  RecipientNotAllowed:
    "The loan only lets the agent pay recipients the lender agreed to up front. This address is not on that list, so the Controller refused before touching any money.",
  OverRoutineCap:
    "A routine payment can be at most the loan's cap. Anything bigger has to go through the slow path, where it becomes a pending request the lender can cancel.",
  ReserveViolation:
    "The loan keeps a cash reserve in the account. This payment would leave less than the reserve, so it was refused.",
  WrongLoanState:
    "The loan is not ACTIVE, so the fast payment path is closed.",
  CovenantActive:
    "While a loan is running, the owner cannot swap the Controller out through the fast path. Escaping the rules has to go through the 24-hour delayed route, which is public and visible to the lender.",
  WrongState:
    "The lender can only collect from a loan that has defaulted. This loan is healthy (ACTIVE), so there is nothing to collect.",
  ExceedsOutstanding: "A repayment can never be larger than what is still owed.",
  BadMetaTx: "The signed request was not shaped like a plain token payment from the account, so the Controller refused it.",
  SwitchNotActive: "Collection only opens once the account's 24-hour recovery request has matured.",
  NothingToCollect: "There is nothing in the account to collect.",
  NotGovernanceHandler: "That governance action is not one the Controller will relay.",
};

const ALLOWED_TEXT: Record<string, string> = {
  pay: "The Controller would relay this payment: the recipient is allowed, it is within the routine cap, and the reserve stays intact.",
  collect: "The lender could collect right now.",
  escape: "The Controller would relay this governance request.",
  repay: "The Controller would relay this repayment: it goes to the credit facility and is no more than what is still owed.",
};

/** The real on-chain refused (or, for ALLOWED, successful) tx we point at, by error name: keys in deployments.txs. */
const EVIDENCE: Record<string, { key: string; label: string }> = {
  RecipientNotAllowed: { key: "gate3.b02-unknown-recipient", label: "a real refused payment to an unknown recipient" },
  OverRoutineCap: { key: "gate3.b04-over-routine-cap", label: "a real refused over-cap payment" },
  ReserveViolation: { key: "gate3.b06-breaks-reserve", label: "a real refused payment that would break the reserve" },
  ExceedsOutstanding: { key: "gate3.b10-overpay", label: "a real refused overpayment" },
  CovenantActive: { key: "gate3.a04-fast-escape-refused", label: "a real refused attempt to swap the Controller out" },
  WrongState: { key: "gate3.a05-collect-while-active", label: "a real refused collect on a healthy loan" },
  WrongLoanState: { key: "gate3.a08-spending-frozen", label: "a real refused payment on a frozen loan" },
};
const ALLOWED_EVIDENCE = { key: "gate3.b05-pay-supplier.relayPayment", label: "a real routine payment the Controller relayed" };
const REPAY_EVIDENCE = { key: "gate3.b11-repay.relayPayment", label: "a real repayment the Controller relayed" };

/** "OverRoutineCap(101000000, 100000000)" -> "OverRoutineCap" */
export const errorName = (reason: string): string => /^(\w+)\(/.exec(reason)?.[1] ?? reason;

// ------------------------------------------------------------------ input

export type Parsed =
  | { ok: true; scenario: { preset: Preset } | { recipient: string; amount: string } }
  | { ok: false; error: string };

/** Strict validation of the POST body. Never throws. */
export function parseBody(raw: unknown): Parsed {
  let body = raw;
  if (typeof body === "string") {
    try {
      body = JSON.parse(body);
    } catch {
      return { ok: false, error: "body is not valid JSON" };
    }
  }
  if (typeof body !== "object" || body === null || Array.isArray(body)) return { ok: false, error: "body must be a JSON object" };
  const b = body as Record<string, unknown>;
  const keys = Object.keys(b);
  if ("preset" in b) {
    if (keys.length !== 1) return { ok: false, error: "send either { preset } or { recipient, amount }" };
    if (typeof b.preset !== "string" || !(PRESETS as readonly string[]).includes(b.preset)) return { ok: false, error: "unknown preset" };
    return { ok: true, scenario: { preset: b.preset as Preset } };
  }
  if (keys.length !== 2 || !("recipient" in b) || !("amount" in b)) return { ok: false, error: "send either { preset } or { recipient, amount }" };
  const { recipient, amount } = b;
  // strict: all-lowercase, or a correct EIP-55 checksum; a mixed-case address with a bad checksum is refused
  if (typeof recipient !== "string" || !isAddress(recipient, { strict: true })) {
    return { ok: false, error: "recipient must be a 0x address (lowercase or correctly checksummed)" };
  }
  if (typeof amount !== "string" || !/^[1-9]\d{0,14}$/.test(amount)) {
    return { ok: false, error: "amount must be a positive integer string in pUSD base units (6 decimals)" };
  }
  if (BigInt(amount) > MAX_AMOUNT) return { ok: false, error: "amount is above the sandbox maximum of 1,000,000 pUSD" };
  return { ok: true, scenario: { recipient, amount } };
}

// ------------------------------------------------------------------ rate limit

/** Best-effort, per instance, in memory: `limit` requests per `windowMs` per key. */
export function createLimiter(limit: number, windowMs: number, now: () => number = Date.now) {
  const hits = new Map<string, number[]>();
  return (key: string): boolean => {
    const t = now();
    const recent = (hits.get(key) ?? []).filter((x) => t - x < windowMs);
    if (recent.length >= limit) {
      hits.set(key, recent);
      return false;
    }
    recent.push(t);
    hits.set(key, recent);
    if (hits.size > 5000) for (const [k, v] of hits) if (!v.some((x) => t - x < windowMs)) hits.delete(k); // keep memory bounded
    return true;
  };
}

// ------------------------------------------------------------------ the request

const NOT_OPEN = { ok: true, open: false, message: "The sandbox loan opens tonight." };

/** Is the sandbox loan there and ACTIVE? `false` (not an error) when it does not exist yet or is in another state. */
async function sandboxLoan(pinky: Pinky, loanId: number) {
  try {
    const loan = await pinky.readLoan(loanId);
    return loan.state === "ACTIVE" ? loan : null;
  } catch (err) {
    if (/does not exist/.test(err instanceof Error ? err.message : String(err))) return null;
    throw err; // network trouble is not "not open"
  }
}

/** GET: is the sandbox open? */
export async function status(pinky: Pinky, cfg: Config): Promise<Reply> {
  const loan = await sandboxLoan(pinky, cfg.loanId);
  if (!loan) return { status: 200, body: { ...NOT_OPEN, loanId: cfg.loanId } };
  return { status: 200, body: { ok: true, open: true, loanId: cfg.loanId } };
}

/** POST: run one simulation and explain it. */
export async function run(pinky: Pinky, cfg: Config, raw: unknown): Promise<Reply> {
  const parsed = parseBody(raw);
  if (!parsed.ok) return { status: 400, body: { ok: false, error: parsed.error } };
  const loan = await sandboxLoan(pinky, cfg.loanId);
  if (!loan) return { status: 200, body: { ...NOT_OPEN, loanId: cfg.loanId } };

  const s = parsed.scenario;
  let kind: "pay" | "collect" | "escape" = "pay";
  let recipient: string | undefined;
  let amount: string | undefined;
  let title = "Custom payment";
  if ("preset" in s) {
    title = {
      "pay-supplier": "Pay the supplier 50",
      "pay-unknown": "Pay an address the lender never approved",
      "pay-over-cap": "Pay the supplier 101 (cap is 100)",
      "spend-everything": "Spend everything the account can spare, plus 1",
      "lender-collects": "Lender collects from a healthy loan",
      "owner-escapes": "Owner swaps the Controller out to escape the rules",
    }[s.preset];
    if (s.preset === "lender-collects") kind = "collect";
    else if (s.preset === "owner-escapes") kind = "escape";
    else {
      recipient = s.preset === "pay-unknown" ? cfg.newVendor : cfg.supplier;
      amount = {
        "pay-supplier": String(50n * PUSD),
        "pay-unknown": String(10n * PUSD),
        "pay-over-cap": String(101n * PUSD),
        "spend-everything": String(loan.spendable + 1n),
      }[s.preset];
    }
  } else {
    recipient = s.recipient;
    amount = s.amount;
  }

  const sim =
    kind === "collect" ? await pinky.simulateCollect(cfg.loanId)
    : kind === "escape" ? await pinky.simulateEscape(loan.account)
    : await pinky.simulate({ loanId: cfg.loanId, recipient: recipient!, amount: amount! });

  const name = sim.reason ? errorName(sim.reason) : undefined;
  const repay = kind === "pay" && recipient?.toLowerCase() === cfg.facility.toLowerCase();
  const ev = sim.verdict === "ALLOWED" ? (repay ? REPAY_EVIDENCE : ALLOWED_EVIDENCE) : name ? EVIDENCE[name] : undefined;
  const hash = ev ? cfg.txs[ev.key] : undefined;
  let note: string | undefined;
  if ("preset" in s && s.preset === "spend-everything" && name !== "ReserveViolation") {
    // The cap is checked before the reserve, and a fresh loan's account holds more than cap + reserve.
    note = "The routine cap is checked before the reserve, and this account holds more than cap plus reserve, so the cap stops it first. The reserve check fires once the account has spent down.";
  }
  return {
    status: 200,
    body: {
      ok: true,
      open: true,
      loanId: cfg.loanId,
      title,
      kind,
      recipient,
      amount,
      verdict: sim.verdict,
      reason: sim.reason,
      errorName: name,
      explanation: sim.verdict === "ALLOWED" ? ALLOWED_TEXT[repay ? "repay" : kind] : (name && EXPLAIN[name]) || "The contracts refused this request.",
      note,
      evidence: ev && hash ? { label: ev.label, url: BASESCAN_TX + hash } : undefined,
      block: sim.block,
      simulatedOnly: true,
    },
  };
}
