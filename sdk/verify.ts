/**
 * verify.ts: check our claims against Base Sepolia. One keyless, read-only command.
 *
 *   node sdk/verify.ts            # readable pass/fail report, exit code 1 on any failure
 *   node sdk/verify.ts --json     # the same report as JSON on stdout (progress goes to stderr)
 *
 * It sends nothing and needs no keys. RPC: BASE_SEPOLIA_RPC_URL, else https://sepolia.base.org.
 * The one Ethereum Sepolia transaction (the bridge deposit that funded the deployer) is checked on
 * ETHEREUM_SEPOLIA_RPC_URL, else https://ethereum-sepolia-rpc.publicnode.com.
 *
 * Four sections, each line tagged with where its evidence came from:
 *   [receipt]               every hash in deployments/base-sepolia.json `txs`, fetched from the public chain:
 *                           chain id, status against the expected outcome, from/to against deployments/,
 *                           the key events decoded with deployments/abi/ and @bloxchain/sdk's
 *                           ENGINE_BLOX_EVENTS_ABI, and the account's own record status (an outer
 *                           "success" can hide an inner FAILED).
 *   [live read @block N]    CreditFacility loans (every id until state NONE), balances, broadcasters and
 *                           the contract wiring, all read at ONE pinned block.
 *   [role read @block N]    the 26 checks of sdk/roles.ts for each account, at the same block.
 *
 * Expected outcome of a recorded tx: `gate3TxStatus[label]` when present ("success" or "reverted ...").
 * Earlier-gate labels (deploys, config batches, funding) have none; they are expected to succeed,
 * because each is an action the rest of deployments/ depends on and none is a refusal demo. That
 * default is printed on every such line, so it is never silent.
 * No claim is adjusted to pass: if a line fails, it says so and the exit code is 1.
 */
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  createPublicClient,
  decodeEventLog,
  formatUnits,
  getAddress,
  http,
  keccak256,
  toHex,
  type Abi,
  type Address,
  type Hex,
  type PublicClient,
} from "viem";
import { baseSepolia, sepolia } from "viem/chains";
import { ENGINE_BLOX_EVENTS_ABI, readInnerOutcomes, txStatusName } from "@bloxchain/sdk";
import accountAbiJson from "@bloxchain/contracts/abi/BasicAccount.abi.json" with { type: "json" };
import controllerAbiJson from "../deployments/abi/Controller.json" with { type: "json" };
import facilityAbiJson from "../deployments/abi/CreditFacility.json" with { type: "json" };
import switchAbiJson from "../deployments/abi/RecoverySwitch.json" with { type: "json" };
import tokenAbiJson from "../deployments/abi/TestToken.json" with { type: "json" };
import { bExitDone, readRoles } from "./roles.ts";

const here = dirname(fileURLToPath(import.meta.url));
const EVIDENCE_FILE = resolve(here, "..", "deployments", "evidence", "gate3-onchain", "transactions.json");

// ------------------------------------------------------------------ pure parts (unit tested)

export type Outcome = "success" | "reverted";
export type ExpectedOutcome = { expect: Outcome | null; basis: string };

/** Labels whose transaction is on Ethereum Sepolia (L1), not Base Sepolia. */
export const L1_LABELS = new Set(["bridgeDepositSepolia"]);

/**
 * What a recorded transaction is expected to do. `gate3TxStatus[label]` decides when present;
 * otherwise the label is an earlier-gate action (deploy, config, funding) and is expected to succeed.
 * An unrecognised recorded string gives `expect: null`, which fails the line instead of guessing.
 */
export function expectedOutcome(label: string, gate3TxStatus: Record<string, string>): ExpectedOutcome {
  const recorded = gate3TxStatus[label];
  if (recorded === undefined) {
    return { expect: "success", basis: "no gate3TxStatus entry: earlier-gate action, expected success by default" };
  }
  if (recorded === "success") return { expect: "success", basis: "gate3TxStatus: success" };
  if (/^reverted\b/.test(recorded)) return { expect: "reverted", basis: `gate3TxStatus: ${recorded}` };
  return { expect: null, basis: `gate3TxStatus has an unrecognised value: "${recorded}"` };
}

/** Compare the chain's receipt status with the expectation. */
export function classifyStatus(expected: ExpectedOutcome, actual: Outcome): { ok: boolean; text: string } {
  if (expected.expect === null) return { ok: false, text: `cannot judge: ${expected.basis}` };
  const ok = expected.expect === actual;
  return { ok, text: ok ? `${actual}, as expected` : `${actual}, but expected ${expected.expect}` };
}

/** Does this recorded label name a transaction we have a status-independent expectation about? */
export type Known = {
  contracts: Record<string, string>;
  accounts: Record<string, { basicAccount: string }>;
  roles: Record<string, string>;
  bloxchainOfficial: { BasicFactory: string };
};

export type Parties = {
  /** Acceptable `from` addresses (lower case). */
  from: string[];
  /** Acceptable `to` addresses (lower case). null in the list means "contract creation". */
  to: (string | null)[];
  /** For a deployment: the address the receipt must show as created. */
  creates?: string;
  /** Why we expect this. */
  why: string;
};

const lc = (a: string) => a.toLowerCase();

/** The addresses a recorded label's transaction must be from / to, where that is knowable from deployments/. */
export function expectedParties(label: string, k: Known): Parties {
  const c = (n: string) => lc(k.contracts[n]!);
  const acct = (l: string) => lc(k.accounts[`borrower${l.toUpperCase()}`]!.basicAccount);
  const r = (n: string) => lc(k.roles[n]!);
  const allRoles = Object.values(k.roles).map(lc);
  const known = [...Object.values(k.contracts), ...Object.values(k.accounts).map((a) => a.basicAccount), k.bloxchainOfficial.BasicFactory].map(lc);
  const generic: Parties = { from: allRoles, to: known, why: "sent by one of our role wallets to one of our contracts or accounts" };

  // contract creation
  const deploy: Record<string, string> = {
    deployRecoverySwitch: "RecoverySwitch",
    gate2_deployTestToken: "TestToken",
    gate2_deployCreditFacility: "CreditFacility",
    gate2_deployController: "Controller",
  };
  if (deploy[label]) return { from: [r("deployer")], to: [null], creates: c(deploy[label]), why: `deployer creates ${deploy[label]}` };

  // plain ETH funding
  if (label === "fundOwner") return { from: [r("deployer")], to: [r("owner")], why: "deployer funds the owner" };
  if (label === "fundSetupBroadcaster") return { from: [r("deployer")], to: [r("setupBroadcaster")], why: "deployer funds the setup broadcaster" };
  if (label === "fundLender") return { from: [r("deployer")], to: [r("lender")], why: "deployer funds the lender" };
  if (label.startsWith("fund_borrowerSignerEth")) return { from: [r("deployer")], to: [r("borrowerSigner")], why: "deployer funds the borrower signer" };

  // official factory mints the accounts
  if (/^mintAccount[AB]$/.test(label)) return { from: allRoles, to: [lc(k.bloxchainOfficial.BasicFactory)], why: "mint through the official BasicFactory" };

  // pUSD token calls
  if (label.startsWith("fund_mint")) return { from: [r("deployer")], to: [c("TestToken")], why: "deployer mints test pUSD" };
  if (label === "fund_lenderApproveFacility_max") return { from: [r("lender")], to: [c("TestToken")], why: "lender approves the facility on pUSD" };

  // the facility's own setup
  if (label === "gate2_setController") return { from: allRoles, to: [c("CreditFacility")], why: "controller set on the facility" };

  // configuration sent to an account
  const setup = /^(?:gate2_)?account([AB])_/.exec(label);
  if (setup) return { from: allRoles, to: [acct(setup[1]!)], why: `configuration of account ${setup[1]}` };

  // gate 3, by the function in the label suffix
  const g3 = /^gate3\.([ab])\d+-[a-z0-9-]+(?:\.([A-Za-z0-9_]+))?$/.exec(label);
  if (g3) {
    const a = acct(g3[1]!);
    switch (g3[2]) {
      case "originate":
        return { from: [r("lender")], to: [c("CreditFacility")], why: "lender originates on the facility" };
      case "relayPayment":
      case "relayGovernance":
      case "registerSensitive":
      case "reportSensitiveCancelled":
        return { from: allRoles, to: [c("Controller")], why: `${g3[2]} goes through the Controller` };
      case "markEscape":
        return { from: allRoles, to: [c("CreditFacility")], why: "markEscape is a facility call" };
      case "mint":
        return { from: [r("deployer")], to: [c("TestToken")], why: "fixture mint on the test token" };
      case "executeWithTimeLock":
        return { from: [r("borrowerSigner")], to: [a], why: "the borrower signer files a request on its own account" };
      case "cancelTimeLockExecution":
        // the lender cancels a held payment; the owner cancels B's spare recovery activations (PHASE=exitb-cancel)
        return { from: [r("lender"), r("owner")], to: [a], why: "the lender (held payment) or the owner (B's exit) cancels on the account" };
      case "updateBroadcasterRequest":
        return { from: [r("owner")], to: [a], why: "the owner asks the account to change broadcaster" };
      default:
        // refusal demos have no function suffix; they hit the Controller, the facility or the account
        return { from: allRoles, to: [c("Controller"), c("CreditFacility"), a], why: `a refusal attempt aimed at the Controller, the facility or account ${g3[1]!.toUpperCase()}` };
    }
  }
  return generic;
}

/** Events a successful recorded transaction must have emitted, judged from its label's function suffix. */
export type EventExpect = { source: string; name: string; status?: number };

export function expectedEvents(label: string): EventExpect[] {
  const m = /^gate3\.[ab]\d+-([a-z0-9-]+)(?:\.([A-Za-z0-9_]+))?$/.exec(label);
  if (!m) return [];
  const [, step, fn] = m;
  const COMPLETED = 5;
  const CANCELLED = 4;
  const PENDING = 1;
  switch (fn) {
    case "originate":
      return [{ source: "CreditFacility", name: "LoanOriginated" }];
    case "relayPayment": {
      const base: EventExpect[] = [
        { source: "Controller", name: "PaymentRelayed" },
        { source: "Account", name: "TransactionEvent", status: COMPLETED },
      ];
      return step!.includes("repay") ? [...base, { source: "CreditFacility", name: "Repaid" }] : base;
    }
    case "relayGovernance":
      return [{ source: "Account", name: "TransactionEvent", status: COMPLETED }];
    case "registerSensitive":
      return [{ source: "Controller", name: "SensitiveRequested" }];
    case "reportSensitiveCancelled":
      return [{ source: "Controller", name: "SensitiveResolved" }];
    case "executeWithTimeLock":
    case "updateBroadcasterRequest":
      return [{ source: "Account", name: "TransactionEvent", status: PENDING }];
    case "cancelTimeLockExecution":
      return [{ source: "Account", name: "TransactionEvent", status: CANCELLED }];
    case "markEscape":
      return [{ source: "CreditFacility", name: "Defaulted" }];
    case "mint":
      return [{ source: "TestToken", name: "Transfer" }];
    default:
      return [];
  }
}

export const LOAN_STATES = ["NONE", "ACTIVE", "REPAID", "DEFAULTED", "CLOSED"] as const;
export const loanStateName = (n: number) => LOAN_STATES[n] ?? `UNKNOWN(${n})`;

/** The state a loan can legitimately have moved to since a recorded snapshot. */
export function stateReachable(from: number, to: number): boolean {
  if (from === to) return true;
  const next: Record<number, number[]> = { 1: [2, 3, 4], 2: [4], 3: [4], 4: [] };
  const seen = new Set<number>();
  const walk = (s: number): boolean => {
    if (s === to) return true;
    if (seen.has(s)) return false;
    seen.add(s);
    return (next[s] ?? []).some(walk);
  };
  return walk(from);
}

export type LoanRead = {
  state: number;
  principal: bigint;
  totalDue: bigint;
  repaid: bigint;
  collected: bigint;
  outstanding: bigint;
};

/** The facility's accounting invariants for one loan. */
export function loanInvariants(l: LoanRead): { id: string; claim: string; ok: boolean; detail: string }[] {
  const paid = l.collected + l.repaid;
  const out = [
    {
      id: "collected+repaid<=totalDue",
      claim: "collected + repaid <= totalDue (the lender can never recover more than the debt)",
      ok: paid <= l.totalDue,
      detail: `${l.collected} + ${l.repaid} = ${paid} vs totalDue ${l.totalDue}`,
    },
    {
      id: "outstanding=totalDue-repaid-collected",
      claim: "outstanding() equals totalDue - repaid - collected",
      ok: paid <= l.totalDue && l.outstanding === l.totalDue - paid,
      detail: `outstanding ${l.outstanding}, derived ${l.totalDue - paid}`,
    },
    {
      id: "state-vs-outstanding",
      claim: l.state === 2 ? "a REPAID loan has nothing outstanding" : "an open loan has a state consistent with what is outstanding",
      ok: l.state === 2 ? l.outstanding === 0n : l.state === 1 || l.state === 3 ? l.outstanding > 0n : true,
      detail: `${loanStateName(l.state)}, outstanding ${l.outstanding}`,
    },
  ];
  return out;
}

export const pusd = (x: bigint) => `${formatUnits(x, 6)} pUSD`;
export const short = (a: string) => `${a.slice(0, 6)}…${a.slice(-4)}`;
export const shortHash = (h: string) => `${h.slice(0, 6)}…${h.slice(-4)}`;

export type Line = { tag: string; ok: boolean; text: string; details?: string[] };
export type Section = { title: string; lines: Line[] };
export const tally = (sections: Section[]) => {
  const all = sections.flatMap((s) => s.lines);
  const failed = all.filter((l) => !l.ok).length;
  return { passed: all.length - failed, failed };
};

export function renderText(head: string[], sections: Section[]): string {
  const out = [...head, ""];
  for (const s of sections) {
    out.push(`== ${s.title} ==`);
    for (const l of s.lines) {
      out.push(`${l.tag} ${l.ok ? "PASS" : "FAIL"}  ${l.text}`);
      for (const d of l.details ?? []) out.push(`        ${d}`);
    }
    out.push("");
  }
  const t = tally(sections);
  out.push(`${t.passed} passed, ${t.failed} failed`);
  return out.join("\n");
}

/** A tiny rate limiter: at most `perSecond` calls start per second. */
export function makeLimiter(perSecond: number, now: () => number = Date.now, sleep: (ms: number) => Promise<void> = (ms) => new Promise((r) => setTimeout(r, ms))) {
  const gap = 1000 / perSecond;
  let next = 0;
  return async () => {
    const t = now();
    const at = Math.max(t, next);
    next = at + gap;
    if (at > t) await sleep(at - t);
  };
}

// ------------------------------------------------------------------ main

const abis: Record<string, Abi> = {
  Controller: controllerAbiJson as Abi,
  CreditFacility: facilityAbiJson as Abi,
  RecoverySwitch: switchAbiJson as Abi,
  TestToken: tokenAbiJson as Abi,
  Account: ENGINE_BLOX_EVENTS_ABI as unknown as Abi,
};

type Decoded = { source: string; address: string; name: string; args: Record<string, unknown> };

async function main() {
  const asJson = process.argv.includes("--json");
  const log = (m: string) => {
    if (process.stderr.isTTY || asJson) process.stderr.write(m + "\n");
  };
  const deployments = JSON.parse(readFileSync(resolve(here, "..", "deployments", "base-sepolia.json"), "utf8"));
  const evidence: Record<string, { hash: string; from: string; to: string | null; blockNumber: number; status: number; gasUsed: number }> = JSON.parse(
    readFileSync(EVIDENCE_FILE, "utf8"),
  );
  const BASE_RPC = process.env.BASE_SEPOLIA_RPC_URL ?? "https://sepolia.base.org";
  const L1_RPC = process.env.ETHEREUM_SEPOLIA_RPC_URL ?? "https://ethereum-sepolia-rpc.publicnode.com";
  const limiter = makeLimiter(12); // the public RPC allows about 25 calls/s; stay well under
  const l1Limiter = makeLimiter(5);
  const transport = (url: string, lim: () => Promise<void>) =>
    http(url, {
      retryCount: 6,
      retryDelay: 400,
      fetchFn: async (input, init) => {
        await lim();
        return fetch(input, init);
      },
    });
  const client = createPublicClient({ chain: baseSepolia, transport: transport(BASE_RPC, limiter) });
  const l1Client = createPublicClient({ chain: sepolia, transport: transport(L1_RPC, l1Limiter) });

  const known: Known = {
    contracts: deployments.contracts,
    accounts: deployments.accounts,
    roles: deployments.roles,
    bloxchainOfficial: deployments.bloxchainOfficial,
  };
  const names = new Map<string, string>();
  const nameOf = (a: string) => names.get(lc(a)) ?? short(a);
  for (const [n, a] of Object.entries<string>(deployments.contracts)) names.set(lc(a), n);
  names.set(lc(deployments.accounts.borrowerA.basicAccount), "Account A");
  names.set(lc(deployments.accounts.borrowerB.basicAccount), "Account B");
  for (const [n, a] of Object.entries<string>(deployments.roles)) names.set(lc(a), n);
  names.set(lc(deployments.bloxchainOfficial.BasicFactory), "BasicFactory");
  const abiFor = (address: string): { source: string; abi: Abi } | undefined => {
    const n = names.get(lc(address));
    if (!n) return undefined;
    if (n === "Account A" || n === "Account B") return { source: "Account", abi: abis.Account! };
    return abis[n] ? { source: n, abi: abis[n]! } : undefined;
  };

  // ---- the one pinned block for everything that reads state
  const chainId = await client.getChainId();
  const head = await client.getBlockNumber();
  const block = await client.getBlock({ blockNumber: head });
  const N = block.number;
  const blockTag = `@block ${N}`;
  log(`pinned block ${N}`);

  // ------------------------------------------------------------ 1. recorded transactions
  const txs = deployments.txs as Record<string, string>;
  const gate3 = deployments.gate3TxStatus as Record<string, string>;
  const receiptLines: Line[] = [];
  const labels = Object.keys(txs);

  const fmtArg = (name: string, v: unknown): string => {
    if (typeof v === "bigint" && v === 2n ** 256n - 1n) return `${name}=max uint256`;
    if (typeof v === "bigint") return /amount|principal|totalDue|outstanding|value/i.test(name) ? `${name}=${formatUnits(v, 6)} pUSD` : `${name}=${v}`;
    if (typeof v === "string" && /^0x[0-9a-fA-F]{40}$/.test(v)) return `${name}=${nameOf(v)}`;
    if (typeof v === "string" && v.length > 20) return `${name}=${shortHash(v)}`;
    return `${name}=${String(v)}`;
  };

  let done = 0;
  for (const label of labels) {
    const hash = txs[label]! as Hex;
    const isL1 = L1_LABELS.has(label);
    const c: PublicClient = (isL1 ? l1Client : client) as unknown as PublicClient;
    const wantChain = isL1 ? sepolia.id : baseSepolia.id;
    const tag = "[receipt]";
    const problems: string[] = [];
    const notes: string[] = [];
    const details: string[] = [];
    let summary = "";
    try {
      const [tx, rc] = await Promise.all([c.getTransaction({ hash }), c.getTransactionReceipt({ hash })]);
      const txChain = tx.chainId ?? wantChain;
      if (txChain !== wantChain) problems.push(`chainId ${txChain}, expected ${wantChain}`);
      else notes.push(`chain ${wantChain}${isL1 ? " (Ethereum Sepolia, L1)" : ""}`);
      if (tx.hash.toLowerCase() !== hash.toLowerCase() || rc.transactionHash.toLowerCase() !== hash.toLowerCase()) problems.push("hash mismatch");
      if (!isL1 && rc.blockNumber > N) problems.push(`mined after the pinned block (${rc.blockNumber})`);

      const expected = expectedOutcome(label, gate3);
      const verdict = classifyStatus(expected, rc.status);
      if (!verdict.ok) problems.push(verdict.text);
      notes.push(expected.basis.startsWith("no gate3TxStatus") ? `${verdict.text} (default: no gate3TxStatus entry)` : verdict.text);

      // from / to
      if (!isL1) {
        const p = expectedParties(label, known);
        if (!p.from.includes(lc(tx.from))) problems.push(`from ${tx.from} is not ${p.why}`);
        const toNorm = tx.to ? lc(tx.to) : null;
        if (!p.to.includes(toNorm)) problems.push(`to ${tx.to ?? "(creation)"} is not as expected: ${p.why}`);
        if (p.creates && lc(rc.contractAddress ?? "") !== p.creates) problems.push(`created ${rc.contractAddress}, expected ${p.creates}`);
        details.push(`from ${nameOf(tx.from)} to ${tx.to ? nameOf(tx.to) : `(creates ${nameOf(rc.contractAddress ?? "")})`}  [${p.why}]`);
      } else {
        details.push(`from ${short(tx.from)} to ${tx.to ? short(tx.to) : "(creation)"}  [L1 deposit; no deployments/ address to compare]`);
      }

      // the evidence file, when this label is in it
      const ev = evidence[label];
      if (ev) {
        const same =
          lc(ev.hash) === lc(hash) &&
          ev.blockNumber === Number(rc.blockNumber) &&
          ev.status === (rc.status === "success" ? 1 : 0) &&
          lc(ev.from) === lc(tx.from) &&
          lc(ev.to ?? "") === lc(tx.to ?? "") &&
          ev.gasUsed === Number(rc.gasUsed);
        if (!same) problems.push("deployments/evidence/gate3-onchain/transactions.json differs from the chain");
        else notes.push("evidence file matches");
      }

      // events (only a successful tx has meaningful ones)
      if (rc.status === "success" && !isL1) {
        const decoded: Decoded[] = [];
        for (const l of rc.logs) {
          const a = abiFor(l.address);
          if (!a) continue;
          try {
            const ev = decodeEventLog({ abi: a.abi, data: l.data, topics: l.topics as [Hex, ...Hex[]], strict: false });
            decoded.push({ source: a.source, address: l.address, name: String(ev.eventName), args: (ev.args ?? {}) as Record<string, unknown> });
          } catch {
            // an event we hold no ABI for (the account's other built-in events); not needed for any claim
          }
        }
        for (const d of decoded) {
          const args = Object.entries(d.args)
            .filter(([k]) => Number.isNaN(Number(k)))
            .map(([k, v]) =>
              d.name === "TransactionEvent" && k === "status" ? `status=${txStatusName(Number(v))}` : fmtArg(k, v),
            )
            .join(", ");
          details.push(`${d.source === "Account" ? nameOf(d.address) : d.source}.${d.name}(${args})`);
        }
        for (const want of expectedEvents(label)) {
          const hit = decoded.some(
            (d) => d.source === want.source && d.name === want.name && (want.status === undefined || Number(d.args.status) === want.status),
          );
          const nm = `${want.source}.${want.name}${want.status !== undefined ? `[${txStatusName(want.status)}]` : ""}`;
          if (!hit) problems.push(`missing event ${nm}`);
          else notes.push(`emits ${nm}`);
        }
        // an outer success can hide an inner FAILED record on the account (EngineBlox swallows the revert)
        const inner = readInnerOutcomes({ logs: rc.logs as never });
        const failed = inner.filter((o) => o.statusName === "FAILED");
        if (failed.length) problems.push(`inner Bloxchain record FAILED (tx ${failed.map((f) => f.txId).join(",")}) inside an outer success`);
        else if (inner.length) notes.push(`${inner.length} account record(s) ${inner.map((o) => o.statusName).join("/")}`);
      }
      summary = `block ${rc.blockNumber}  ${notes.join("; ")}`;
    } catch (e) {
      problems.push(`could not fetch from the chain: ${String(e instanceof Error ? e.message : e).split("\n")[0]}`);
    }
    receiptLines.push({
      tag,
      ok: problems.length === 0,
      text: `${label}  ${shortHash(hash)}  ${problems.length ? "PROBLEM: " + problems.join(" | ") : summary}`,
      details,
    });
    log(`receipts ${++done}/${labels.length}`);
  }

  // ------------------------------------------------------------ 2. live state at the pinned block
  const liveTag = `[live read ${blockTag}]`;
  const live: Line[] = [];
  const add = (ok: boolean, text: string, details?: string[]) => live.push({ tag: liveTag, ok, text, details });
  const read = <T>(address: Address, abi: Abi, functionName: string, args: unknown[] = [], account?: Address) =>
    client.readContract({ address, abi, functionName, args, blockNumber: N, ...(account ? { account } : {}) }) as Promise<T>;

  const A = getAddress(deployments.accounts.borrowerA.basicAccount);
  const B = getAddress(deployments.accounts.borrowerB.basicAccount);
  const facility = getAddress(deployments.contracts.CreditFacility);
  const controller = getAddress(deployments.contracts.Controller);
  const token = getAddress(deployments.contracts.TestToken);
  const recoverySwitch = getAddress(deployments.contracts.RecoverySwitch);
  const lender = getAddress(deployments.roles.lender);

  add(chainId === 84532, `the RPC reports chain id ${chainId} (expected 84532)`);

  // contracts exist at this block
  for (const [n, a] of [["Controller", controller], ["CreditFacility", facility], ["RecoverySwitch", recoverySwitch], ["TestToken", token], ["Account A", A], ["Account B", B]] as const) {
    const code = await client.getCode({ address: a, blockNumber: N });
    add(!!code && code !== "0x", `${n} has contract code at ${a}`, [`${((code?.length ?? 2) - 2) / 2} bytes`]);
  }

  // the accounts are EIP-1167 clones of the official BasicAccount implementation (what `isClone` shows on the dashboard)
  const impl = deployments.bloxchainOfficial.BasicAccountImpl as string;
  const cloneCode = `0x363d3d373d3d3d363d73${impl.slice(2).toLowerCase()}5af43d82803e903d91602b57fd5bf3`;
  for (const [n, a] of [["Account A", A], ["Account B", B]] as const) {
    const code = await client.getCode({ address: a, blockNumber: N });
    add(code?.toLowerCase() === cloneCode, `${n} is an EIP-1167 clone of the official BasicAccount implementation ${short(impl)}`, [code ?? "no code"]);
  }

  // wiring
  const facilityController = await read<Address>(facility, abis.CreditFacility!, "controller");
  add(lc(facilityController) === lc(controller), "CreditFacility.controller() is the deployed Controller", [facilityController]);
  const facilityToken = await read<Address>(facility, abis.CreditFacility!, "token");
  add(lc(facilityToken) === lc(token), "CreditFacility.token() is pUSD", [facilityToken]);
  const facilityLender = await read<Address>(facility, abis.CreditFacility!, "lender");
  add(lc(facilityLender) === lc(lender), "CreditFacility.lender() is the lender wallet", [facilityLender]);
  const facilitySwitch = await read<Address>(facility, abis.CreditFacility!, "recoverySwitch");
  add(lc(facilitySwitch) === lc(recoverySwitch), "CreditFacility.recoverySwitch() is the deployed RecoverySwitch", [facilitySwitch]);
  const controllerFacility = await read<Address>(controller, abis.Controller!, "facility");
  add(lc(controllerFacility) === lc(facility), "Controller.facility() is the deployed CreditFacility", [controllerFacility]);

  // loans: every id until NONE
  type LoanTuple = { account: Address; token: Address; principal: bigint; totalDue: bigint; repaid: bigint; collected: bigint; reserve: bigint; originatedAt: bigint; dueTime: bigint; state: number };
  const claimed = (deployments.loans ?? {}) as Record<string, { account: string; terms: Record<string, string | number>; stateAfterGate3Today?: string }>;
  const seenIds: number[] = [];
  for (let id = 1; ; id++) {
    const l = await read<LoanTuple>(facility, abis.CreditFacility!, "loan", [BigInt(id)]);
    if (Number(l.state) === 0) {
      add(true, `loan ${id}: state NONE, so loan ids end at ${id - 1}`);
      break;
    }
    seenIds.push(id);
    const outstanding = await read<bigint>(facility, abis.CreditFacility!, "outstanding", [BigInt(id)]);
    const view: LoanRead = { state: Number(l.state), principal: l.principal, totalDue: l.totalDue, repaid: l.repaid, collected: l.collected, outstanding };
    add(true, `loan ${id}: ${loanStateName(view.state)}  account ${nameOf(l.account)}`, [
      `principal ${pusd(l.principal)}, totalDue ${pusd(l.totalDue)}, repaid ${pusd(l.repaid)}, collected ${pusd(l.collected)}, outstanding ${pusd(outstanding)}`,
      `reserve ${pusd(l.reserve)}, originated ${new Date(Number(l.originatedAt) * 1000).toISOString()}, due ${new Date(Number(l.dueTime) * 1000).toISOString()}`,
    ]);
    for (const inv of loanInvariants(view)) add(inv.ok, `loan ${id}: ${inv.claim}`, [inv.detail]);

    const c = claimed[String(id)];
    if (c) {
      const acct = deployments.accounts[c.account]?.basicAccount as string | undefined;
      add(!!acct && lc(l.account) === lc(acct), `loan ${id}: lives on ${c.account} as deployments/ says`, [l.account]);
      const t = c.terms;
      const termsOk =
        l.principal.toString() === String(t.principal) &&
        l.totalDue.toString() === String(t.totalDue) &&
        l.reserve.toString() === String(t.reserve) &&
        Number(l.dueTime) === Number(t.dueTime);
      add(termsOk, `loan ${id}: principal, totalDue, reserve and dueTime match deployments/ loans.${id}.terms`, [
        `chain: ${l.principal}/${l.totalDue}/${l.reserve}/${l.dueTime}  recorded: ${t.principal}/${t.totalDue}/${t.reserve}/${t.dueTime}`,
      ]);
      const snap = /\((\d)\)/.exec(c.stateAfterGate3Today ?? "");
      if (snap) {
        const was = Number(snap[1]);
        add(stateReachable(was, view.state), `loan ${id}: recorded state ${loanStateName(was)} after Gate 3; now ${loanStateName(view.state)} is reachable from it`, [
          c.stateAfterGate3Today ?? "",
        ]);
      }
    } else {
      add(false, `loan ${id} exists on chain but deployments/ records no loan ${id}`);
    }
  }
  // every loan deployments/ describes must exist on chain
  for (const id of Object.keys(claimed).map(Number)) {
    add(seenIds.includes(id), `deployments/ loan ${id} exists on chain`);
  }

  // accounts: balance, broadcaster, active loan
  for (const [name, addr, key] of [["Account A", A, "borrowerA"], ["Account B", B, "borrowerB"]] as const) {
    const bal = await read<bigint>(token, abis.TestToken!, "balanceOf", [addr]);
    add(true, `${name} holds ${pusd(bal)} (pUSD balanceOf, ${addr})`);
    const active = await read<bigint>(facility, abis.CreditFacility!, "activeLoanOf", [addr]);
    add(true, `${name}: activeLoanOf = ${active}`);
    const bcs = await read<Address[]>(addr, accountAbiJson as Abi, "getBroadcasters", [], lender);
    const want = (deployments.accounts[key].broadcasters as string[]).map(lc);
    const got = bcs.map(lc);
    add(want.length === got.length && want.every((w, i) => w === got[i]), `${name}: broadcaster(s) ${bcs.map(nameOf).join(", ")} match deployments/ accounts.${key}.broadcasters`, bcs);
  }
  // B's recorded claim: repaid, no active loan, controller released
  const activeB = await read<bigint>(facility, abis.CreditFacility!, "activeLoanOf", [B]);
  add(activeB === 0n, "Account B has no active loan (deployments/ loans.2.release says activeLoanOf(B) = 0)", [`activeLoanOf(B) = ${activeB}`]);

  // B's exit profile, from deployments accounts.borrowerB.exit.status. "pending": the lender is still a creditor
  // member and the allowance to the facility is still max (today's state). "done": fully released, so the lender
  // holds no role, the allowance is 0, and every recorded exit tx is a recorded, checked transaction.
  const exitInfo = (deployments.accounts.borrowerB as { exit?: { status?: string; txs?: string[] } }).exit;
  const exitDone = bExitDone();
  add(exitInfo?.status === "pending" || exitInfo?.status === "done", `deployments/ accounts.borrowerB.exit.status is "pending" or "done"`, [`status = ${exitInfo?.status ?? "missing"}`]);
  const allowanceB = await read<bigint>(token, abis.TestToken!, "allowance", [B, facility]);
  let lenderCreditorB = true; // hasRole reverts once PINKY_CREDITOR was removed: that is "not a member"
  try {
    lenderCreditorB = await read<boolean>(B, accountAbiJson as Abi, "hasRole", [keccak256(toHex("PINKY_CREDITOR")), lender]);
  } catch (e) {
    if (!/revert|ResourceNotFound/i.test(String(e))) throw e;
    lenderCreditorB = false;
  }
  if (exitDone) {
    add(allowanceB === 0n, "Account B exit is done: its pUSD allowance to the facility is 0", [`allowance(B, facility) = ${allowanceB}`]);
    add(!lenderCreditorB, "Account B exit is done: the lender is no longer a PINKY_CREDITOR member", [`hasRole(PINKY_CREDITOR, lender) = ${lenderCreditorB}`]);
    for (const label of exitInfo?.txs ?? []) {
      add(label in deployments.txs, `Account B exit tx ${label} is recorded in deployments/ txs`, [(deployments.txs as Record<string, string>)[label] ?? "missing"]);
    }
  } else {
    add(allowanceB === (1n << 256n) - 1n, "Account B exit is pending: its pUSD allowance to the facility is still max (what deployments/ allowanceToFacility says)", [`allowance(B, facility) = ${allowanceB}`]);
    add(lenderCreditorB, "Account B exit is pending: the lender is still a PINKY_CREDITOR member", [`hasRole(PINKY_CREDITOR, lender) = ${lenderCreditorB}`]);
  }

  // ------------------------------------------------------------ 3. roles at the same block
  const roleSections: Section[] = [];
  for (const which of ["A", "B"] as const) {
    log(`role read ${which} @ ${N}`);
    const out = await readRoles(which, { blockNumber: N, rpc: BASE_RPC });
    const tag = `[role read @block ${out.block.number}]`;
    roleSections.push({
      title: `Roles, account ${which} (sdk/roles.ts, ${out.checks.length} checks)`,
      lines: out.checks.map((c) => ({ tag, ok: c.ok, text: c.claim, details: c.detail ? [c.detail] : undefined })),
    });
  }

  const sections: Section[] = [
    { title: `Recorded transactions (${labels.length}; ${labels.filter((l) => !(l in gate3)).length} without a gate3TxStatus are expected to succeed)`, lines: receiptLines },
    { title: `Live state at one pinned block (${N})`, lines: live },
    ...roleSections,
  ];
  const t = tally(sections);
  if (asJson) {
    process.stdout.write(
      JSON.stringify(
        {
          chainId: 84532,
          rpc: process.env.BASE_SEPOLIA_RPC_URL ? "BASE_SEPOLIA_RPC_URL" : "https://sepolia.base.org",
          pinnedBlock: { number: Number(N), hash: block.hash, timestamp: Number(block.timestamp), timestampUTC: new Date(Number(block.timestamp) * 1000).toISOString() },
          sections,
          summary: t,
        },
        null,
        2,
      ) + "\n",
    );
  } else {
    console.log(
      renderText(
        [`pinky-swear verify: Base Sepolia (84532), read-only, no keys`, `pinned block ${N} ${block.hash} @ ${new Date(Number(block.timestamp) * 1000).toISOString()}`],
        sections,
      ),
    );
  }
  process.exitCode = t.failed ? 1 : 0;
}

if (import.meta.main) await main();
