/**
 * verify-account.ts: check any Bloxchain BasicAccount against an expected-policy profile.
 *
 *   node sdk/verify-account.ts <account> [--profile <file.json>] [--rpc <url>] [--block <n>] [--as <address>]
 *
 * One line per check, a ✔ or ✗ with what was expected and what was read, then
 * "N passed, M failed". Exit code 1 on any failure. It needs no keys and sends nothing: every call is
 * an eth_call or eth_getCode at one pinned block, so the whole report describes a single state.
 *
 * Without --profile it only prints what it read (owner, recovery, broadcasters, role members), which
 * is a good starting point for writing a profile.
 *
 * A profile is JSON describing the configuration you expect (every field optional):
 *
 *   {
 *     "name": "...", "description": "...",
 *     "owner": "0x…", "recovery": "0x…", "timelockSec": 86400,
 *     "broadcasters": ["0x…"],                        // exact set
 *     "roles": {
 *       "<ROLE NAME>": {
 *         "members": ["0x…"],                         // exact set ([] = nobody)
 *         "membersWithin": ["0x…"],                   // members must all be in this list (may be fewer)
 *         "grants": { "transfer(address,uint256)": ["SIGN_META_APPROVE"] }   // exact actions per selector
 *       }
 *     },
 *     "closedRoles": true,                            // no role other than the ones listed above exists
 *     "noGrantsOn": ["approve(address,uint256)"],     // no role holds any action on these selectors
 *     "whitelists": { "transfer(address,uint256)": ["0x…"] },   // exact target set ([] = none)
 *     "allowances": [{ "token": "0x…", "spender": "0x…", "equals": "0" }],   // or "max": true
 *     "noPendingExcept": [{ "operation": "SOME_OP_TYPE", "target": "0x…" }], // every pending request must match one
 *     "requirePending":  [{ "operation": "SOME_OP_TYPE" }],                  // each must match at least one pending request
 *     "officialClone": true                           // bytecode is an EIP-1167 clone of the official BasicAccount
 *   }
 *
 * Selectors are written as a full signature ("transfer(address,uint256)") or a 4-byte hex selector.
 * Action names are the Bloxchain TxAction names (EXECUTE_TIME_DELAY_REQUEST, SIGN_META_APPROVE, ...).
 * A pending-request spec is an operation name ("PINKY_RECOVERY_ACTIVATE", hashed with keccak256) or a
 * 32-byte hex operation type, plus optional "selector" and "target"; every field given must match.
 * Any string may be a placeholder "$deployments.<path>" resolved from deployments/base-sepolia.json
 * (for example "$deployments.contracts.Controller"), so a profile does not repeat addresses; a literal
 * address works too.
 *
 * Pinning: the @bloxchain/sdk read methods take no block argument, but they all go through
 * `client.readContract`, so (like sdk/roles.ts) we hand them a client wrapped to add `blockNumber`.
 * Role-gated getters need a role holder as the `from` of the eth_call; by default that is the
 * account's own owner (a public getter). Use --as to read as someone else.
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  createPublicClient,
  defineChain,
  getAddress,
  http,
  isAddress,
  keccak256,
  toHex,
  type Address,
  type Hex,
  type PublicClient,
} from "viem";
import {
  GuardController,
  RuntimeRBAC,
  SecureOwnable,
  TxAction,
  fromContractValue,
  getActionsFromBitmap,
  txActionName,
  type PublicClient as BloxPublicClient,
} from "@bloxchain/sdk";
import official from "@bloxchain/contracts/official-deployed-addresses.json" with { type: "json" };
import deployments from "../deployments/base-sepolia.json" with { type: "json" };

const DEFAULT_RPC = process.env.BASE_SEPOLIA_RPC_URL ?? "https://sepolia.base.org";
const CONCURRENCY = 4; // the public RPC allows roughly 25 calls/s
const MAX_UINT = ((1n << 256n) - 1n).toString();

// ------------------------------------------------------------------ profile types

export type RoleSpec = { members?: string[]; membersWithin?: string[]; grants?: Record<string, string[]> };
export type AllowanceSpec = { token: string; spender: string; owner?: string; equals?: string; max?: boolean };
export type PendingSpec = string | { operation?: string; selector?: string; target?: string };
export type Profile = {
  name?: string;
  description?: string;
  owner?: string;
  recovery?: string;
  timelockSec?: number;
  broadcasters?: string[];
  roles?: Record<string, RoleSpec>;
  closedRoles?: boolean;
  noGrantsOn?: string[];
  whitelists?: Record<string, string[]>;
  allowances?: AllowanceSpec[];
  noPendingExcept?: PendingSpec[];
  requirePending?: PendingSpec[];
  officialClone?: boolean;
};

const PROFILE_KEYS = new Set([
  "name", "description", "owner", "recovery", "timelockSec", "broadcasters", "roles", "closedRoles",
  "noGrantsOn", "whitelists", "allowances", "noPendingExcept", "requirePending", "officialClone",
]);
const ROLE_KEYS = new Set(["members", "membersWithin", "grants"]);
const ALLOWANCE_KEYS = new Set(["token", "spender", "owner", "equals", "max"]);
const PENDING_KEYS = new Set(["operation", "selector", "target"]);
const ACTION_NAMES = new Set(Object.keys(TxAction).filter((k) => Number.isNaN(Number(k))));

const lc = (s: string) => s.toLowerCase();

// ------------------------------------------------------------------ pure parts (unit tested)

/** `$deployments.a.b.c` -> the string at that path in the deployments file. Throws when it is missing. */
export function resolvePlaceholder(value: string, known: unknown): string {
  const m = /^\$deployments\.(.+)$/.exec(value);
  if (!m) return value;
  let cur: unknown = known;
  for (const part of m[1]!.split(".")) {
    if (cur === null || typeof cur !== "object" || !(part in cur)) cur = undefined;
    else cur = (cur as Record<string, unknown>)[part];
    if (cur === undefined) break;
  }
  if (typeof cur !== "string") {
    throw new Error(`placeholder ${value} does not resolve to a string in deployments/base-sepolia.json`);
  }
  return cur;
}

/** Replace every `$deployments.…` string anywhere in a JSON value (object keys are left alone). */
export function resolveAll<T>(value: T, known: unknown): T {
  if (typeof value === "string") return resolvePlaceholder(value, known) as T;
  if (Array.isArray(value)) return value.map((v) => resolveAll(v, known)) as T;
  if (value !== null && typeof value === "object") {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, resolveAll(v, known)])) as T;
  }
  return value;
}

/** A full signature or a 4-byte hex selector -> a lowercase 4-byte selector. */
export function toSelector(key: string): Hex {
  if (/^0x[0-9a-fA-F]{8}$/.test(key)) return lc(key) as Hex;
  if (key.includes("(") && key.endsWith(")")) return keccak256(toHex(key)).slice(0, 10) as Hex;
  throw new Error(`"${key}" is neither a 4-byte selector nor a full signature such as transfer(address,uint256)`);
}

type PendingMatcher = { opType?: Hex; selector?: Hex; target?: string; text: string };

/** A pending-request spec -> something to match against a read request. */
export function toPendingMatcher(spec: PendingSpec): PendingMatcher {
  const opHash = (s: string): Hex => (/^0x[0-9a-fA-F]{64}$/.test(s) ? (lc(s) as Hex) : keccak256(toHex(s)));
  if (typeof spec === "string") {
    if (/^0x[0-9a-fA-F]{8}$/.test(spec) || spec.includes("(")) return { selector: toSelector(spec), text: spec };
    return { opType: opHash(spec), text: spec };
  }
  const m: PendingMatcher = { text: [spec.operation, spec.selector, spec.target].filter(Boolean).join(" ") };
  if (spec.operation) m.opType = opHash(spec.operation);
  if (spec.selector) m.selector = toSelector(spec.selector);
  if (spec.target) m.target = lc(spec.target);
  return m;
}

function expectKeys(obj: Record<string, unknown>, allowed: Set<string>, where: string) {
  for (const k of Object.keys(obj)) {
    if (!allowed.has(k)) throw new Error(`${where}: unknown field "${k}" (allowed: ${[...allowed].join(", ")})`);
  }
}

function expectAddress(v: unknown, where: string): string {
  if (typeof v !== "string" || !isAddress(v, { strict: false })) throw new Error(`${where}: "${String(v)}" is not an address`);
  return v;
}

function expectAddressList(v: unknown, where: string): string[] {
  if (!Array.isArray(v)) throw new Error(`${where}: expected a list of addresses`);
  return v.map((a, i) => expectAddress(a, `${where}[${i}]`));
}

/**
 * Parse a profile: resolve placeholders against `known` (the deployments file), then check every field.
 * A typo in a field name is an error rather than a check that silently does not run.
 */
export function parseProfile(raw: unknown, known: unknown = deployments): Profile {
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) throw new Error("profile: expected a JSON object");
  const p = resolveAll(raw as Record<string, unknown>, known);
  expectKeys(p, PROFILE_KEYS, "profile");
  const out: Profile = {};
  if (p.name !== undefined) out.name = String(p.name);
  if (p.description !== undefined) out.description = String(p.description);
  if (p.owner !== undefined) out.owner = expectAddress(p.owner, "owner");
  if (p.recovery !== undefined) out.recovery = expectAddress(p.recovery, "recovery");
  if (p.timelockSec !== undefined) {
    if (!Number.isInteger(p.timelockSec) || (p.timelockSec as number) < 0) throw new Error("timelockSec: expected a non-negative integer");
    out.timelockSec = p.timelockSec as number;
  }
  if (p.broadcasters !== undefined) out.broadcasters = expectAddressList(p.broadcasters, "broadcasters");
  if (p.closedRoles !== undefined) out.closedRoles = p.closedRoles === true;
  if (p.officialClone !== undefined) out.officialClone = p.officialClone === true;

  if (p.roles !== undefined) {
    if (p.roles === null || typeof p.roles !== "object" || Array.isArray(p.roles)) throw new Error("roles: expected an object keyed by role name");
    out.roles = {};
    for (const [role, specRaw] of Object.entries(p.roles as Record<string, unknown>)) {
      const where = `roles.${role}`;
      if (specRaw === null || typeof specRaw !== "object" || Array.isArray(specRaw)) throw new Error(`${where}: expected an object`);
      const s = specRaw as Record<string, unknown>;
      expectKeys(s, ROLE_KEYS, where);
      const spec: RoleSpec = {};
      if (s.members !== undefined) spec.members = expectAddressList(s.members, `${where}.members`);
      if (s.membersWithin !== undefined) spec.membersWithin = expectAddressList(s.membersWithin, `${where}.membersWithin`);
      if (s.grants !== undefined) {
        if (s.grants === null || typeof s.grants !== "object" || Array.isArray(s.grants)) throw new Error(`${where}.grants: expected an object`);
        spec.grants = {};
        for (const [fn, actions] of Object.entries(s.grants as Record<string, unknown>)) {
          toSelector(fn);
          if (!Array.isArray(actions)) throw new Error(`${where}.grants.${fn}: expected a list of action names`);
          for (const a of actions) {
            if (typeof a !== "string" || !ACTION_NAMES.has(a)) throw new Error(`${where}.grants.${fn}: "${String(a)}" is not a TxAction name`);
          }
          spec.grants[fn] = actions as string[];
        }
      }
      out.roles[role] = spec;
    }
  }

  if (p.noGrantsOn !== undefined) {
    if (!Array.isArray(p.noGrantsOn)) throw new Error("noGrantsOn: expected a list of selectors");
    out.noGrantsOn = (p.noGrantsOn as unknown[]).map((k) => {
      toSelector(String(k));
      return String(k);
    });
  }
  if (p.whitelists !== undefined) {
    if (p.whitelists === null || typeof p.whitelists !== "object" || Array.isArray(p.whitelists)) throw new Error("whitelists: expected an object keyed by selector");
    out.whitelists = {};
    for (const [fn, targets] of Object.entries(p.whitelists as Record<string, unknown>)) {
      toSelector(fn);
      out.whitelists[fn] = expectAddressList(targets, `whitelists.${fn}`);
    }
  }
  if (p.allowances !== undefined) {
    if (!Array.isArray(p.allowances)) throw new Error("allowances: expected a list");
    out.allowances = (p.allowances as unknown[]).map((aRaw, i) => {
      const where = `allowances[${i}]`;
      if (aRaw === null || typeof aRaw !== "object" || Array.isArray(aRaw)) throw new Error(`${where}: expected an object`);
      const a = aRaw as Record<string, unknown>;
      expectKeys(a, ALLOWANCE_KEYS, where);
      const spec: AllowanceSpec = { token: expectAddress(a.token, `${where}.token`), spender: expectAddress(a.spender, `${where}.spender`) };
      if (a.owner !== undefined) spec.owner = expectAddress(a.owner, `${where}.owner`);
      const hasEquals = a.equals !== undefined;
      const hasMax = a.max === true;
      if (hasEquals === hasMax) throw new Error(`${where}: give exactly one of "equals" (a whole number) or "max": true`);
      if (hasEquals) {
        if (!/^\d+$/.test(String(a.equals))) throw new Error(`${where}.equals: expected a whole number, got "${String(a.equals)}"`);
        spec.equals = String(a.equals);
      } else spec.max = true;
      return spec;
    });
  }
  for (const key of ["noPendingExcept", "requirePending"] as const) {
    if (p[key] === undefined) continue;
    if (!Array.isArray(p[key])) throw new Error(`${key}: expected a list`);
    out[key] = (p[key] as unknown[]).map((sRaw, i) => {
      const where = `${key}[${i}]`;
      if (typeof sRaw === "string") {
        toPendingMatcher(sRaw);
        return sRaw;
      }
      if (sRaw === null || typeof sRaw !== "object" || Array.isArray(sRaw)) throw new Error(`${where}: expected a string or an object`);
      const s = sRaw as Record<string, unknown>;
      expectKeys(s, PENDING_KEYS, where);
      if (s.operation === undefined && s.selector === undefined && s.target === undefined) throw new Error(`${where}: give at least one of operation, selector, target`);
      if (s.target !== undefined) expectAddress(s.target, `${where}.target`);
      const spec = s as { operation?: string; selector?: string; target?: string };
      toPendingMatcher(spec);
      return spec;
    });
  }
  return out;
}

// ------------------------------------------------------------------ what we read

/** Everything the checks look at. Plain JSON-safe data, so tests can supply it canned. */
export type Reads = {
  chainId: number;
  block: { number: number; hash: string; timestamp: number };
  account: string;
  readAs: string;
  owner: string;
  recovery: string;
  broadcasters: string[];
  timeLockSec: number;
  roles: { name: string; hash: string; members: string[]; grants: Record<string, string[]> }[]; // grants keyed by lowercase selector
  functions: { selector: string; signature: string; whitelist: string[] }[];
  pending: { txId: number; status: string; target: string; selector: string; operationType: string }[];
  allowances: { token: string; spender: string; owner: string; value: string }[];
  code: string | null;
  official: { impl: string | null; note: string };
};

export type Line = {
  /** true = passed, false = failed, null = skipped (not a pass and not a failure) */
  ok: boolean | null;
  claim: string;
  expected?: string;
  read: string;
};

/** Addresses we know a name for, from the deployments file; used only to make output readable. */
export function addressLabels(known: unknown = deployments): Map<string, string> {
  const labels = new Map<string, string>();
  const k = known as Record<string, Record<string, unknown>>;
  for (const group of ["contracts", "roles"]) {
    for (const [n, a] of Object.entries(k[group] ?? {})) if (typeof a === "string") labels.set(lc(a), n);
  }
  for (const [n, a] of Object.entries(k.accounts ?? {})) {
    const addr = (a as { basicAccount?: string }).basicAccount;
    if (addr) labels.set(lc(addr), n);
  }
  return labels;
}

const short = (a: string) => `${a.slice(0, 6)}…${a.slice(-4)}`;
const sameOf = (a: string[], b: string[]) => {
  const x = new Set(a);
  const y = new Set(b);
  return x.size === y.size && [...x].every((v) => y.has(v));
};
const sameSet = (a: string[], b: string[]) => sameOf(a.map(lc), b.map(lc));
const sameNames = sameOf;

/** EIP-1167 minimal proxy runtime code pointing at `impl`. */
export function eip1167Code(impl: string): string {
  return `0x363d3d373d3d3d363d73${lc(impl).slice(2)}5af43d82803e903d91602b57fd5bf3`;
}

/** Run every check the profile asks for against what was read. No network. */
export function evaluate(profile: Profile, reads: Reads, labels: Map<string, string> = new Map()): Line[] {
  const lines: Line[] = [];
  const add = (ok: boolean | null, claim: string, read: string, expected?: string) =>
    lines.push({ ok, claim, read, ...(expected === undefined ? {} : { expected }) });

  const addr = (a: string) => (labels.has(lc(a)) ? `${labels.get(lc(a))} ${short(a)}` : short(a));
  const addrs = (xs: string[]) => (xs.length ? `[${xs.map(addr).join(", ")}]` : "[]");
  const acts = (xs: string[]) => (xs.length ? xs.join("|") : "none");

  const fnByAnySelector = (sel: string) => reads.functions.find((f) => lc(f.selector) === lc(sel));
  const fnName = (sel: string) => {
    const f = fnByAnySelector(sel);
    return f ? f.signature.split("(")[0]! : sel;
  };

  if (profile.owner !== undefined) {
    add(lc(reads.owner) === lc(profile.owner), "owner", addr(reads.owner), addr(profile.owner));
  }
  if (profile.recovery !== undefined) {
    add(lc(reads.recovery) === lc(profile.recovery), "recovery", addr(reads.recovery), addr(profile.recovery));
  }
  if (profile.timelockSec !== undefined) {
    add(reads.timeLockSec === profile.timelockSec, "time lock", `${reads.timeLockSec}s`, `${profile.timelockSec}s`);
  }
  if (profile.broadcasters !== undefined) {
    add(sameSet(reads.broadcasters, profile.broadcasters), "broadcasters are exactly", addrs(reads.broadcasters), addrs(profile.broadcasters));
  }

  // roles
  const roleByName = (n: string) => reads.roles.find((r) => r.name === n || lc(r.hash) === lc(n));
  for (const [name, spec] of Object.entries(profile.roles ?? {})) {
    const role = roleByName(name);
    if (!role) {
      add(false, `role ${name} exists`, `roles on the account: ${reads.roles.map((r) => r.name).join(", ") || "none"}`, "present");
      continue;
    }
    if (spec.members !== undefined) {
      add(sameSet(role.members, spec.members), `${name} members are exactly`, addrs(role.members), addrs(spec.members));
    }
    if (spec.membersWithin !== undefined) {
      const outside = role.members.filter((m) => !spec.membersWithin!.map(lc).includes(lc(m)));
      add(outside.length === 0, `${name} members are within`, addrs(role.members), addrs(spec.membersWithin));
    }
    for (const [fn, want] of Object.entries(spec.grants ?? {})) {
      const sel = toSelector(fn);
      const got = role.grants[sel] ?? [];
      add(sameNames(got, want), `${name} grants on ${fn.split("(")[0]}`, acts(got), acts(want));
    }
  }
  if (profile.closedRoles && profile.roles) {
    const known = new Set(Object.keys(profile.roles));
    const extra = reads.roles.filter((r) => !known.has(r.name) && !known.has(r.hash));
    add(extra.length === 0, "no role outside the profile exists", extra.map((r) => r.name).join(", ") || "none", "none");
  }
  for (const fn of profile.noGrantsOn ?? []) {
    const sel = toSelector(fn);
    const holders = reads.roles.filter((r) => (r.grants[sel] ?? []).length > 0).map((r) => `${r.name} (${acts(r.grants[sel]!)})`);
    add(holders.length === 0, `no role holds a grant on ${fn.split("(")[0]}`, holders.join(", ") || "none", "none");
  }

  // whitelists
  for (const [fn, targets] of Object.entries(profile.whitelists ?? {})) {
    const f = fnByAnySelector(toSelector(fn));
    const got = f?.whitelist ?? [];
    add(sameSet(got, targets), `${fn.split("(")[0]} is whitelisted to exactly`, f ? addrs(got) : "function not registered on this account (no targets)", addrs(targets));
  }

  // allowances
  for (const a of profile.allowances ?? []) {
    const owner = a.owner ?? reads.account;
    const r = reads.allowances.find((x) => lc(x.token) === lc(a.token) && lc(x.spender) === lc(a.spender) && lc(x.owner) === lc(owner));
    const want = a.max ? MAX_UINT : a.equals!;
    const show = (v: string) => (v === MAX_UINT ? "max (2^256-1)" : v);
    add(r !== undefined && r.value === want, `allowance of ${addr(a.token)} from ${addr(owner)} to ${addr(a.spender)}`, r ? show(r.value) : "not read", show(want));
  }

  // pending requests
  const describe = (p: Reads["pending"][number]) => `tx ${p.txId} ${fnName(p.selector)} on ${addr(p.target)}`;
  const matches = (m: PendingMatcher, p: Reads["pending"][number]) =>
    (m.opType === undefined || lc(m.opType) === lc(p.operationType)) &&
    (m.selector === undefined || lc(m.selector) === lc(p.selector)) &&
    (m.target === undefined || m.target === lc(p.target));
  if (profile.noPendingExcept !== undefined) {
    const ms = profile.noPendingExcept.map(toPendingMatcher);
    const stray = reads.pending.filter((p) => !ms.some((m) => matches(m, p)));
    add(
      stray.length === 0,
      "no pending request except the allowed kinds",
      stray.length ? stray.map(describe).join("; ") : `${reads.pending.length} pending, all allowed`,
      `only: ${ms.map((m) => m.text).join("; ") || "nothing"}`,
    );
  }
  for (const spec of profile.requirePending ?? []) {
    const m = toPendingMatcher(spec);
    const found = reads.pending.filter((p) => matches(m, p));
    add(found.length > 0, `a pending request matches ${m.text}`, found.length ? found.map(describe).join("; ") : "none pending", "at least one");
  }

  // official clone
  if (profile.officialClone) {
    if (reads.official.impl === null) {
      add(null, "account is a clone of the official BasicAccount", `skipped: ${reads.official.note}`);
    } else {
      const want = eip1167Code(reads.official.impl);
      const ok = reads.code !== null && lc(reads.code) === want;
      add(ok, `account is an EIP-1167 clone of the official BasicAccount ${short(reads.official.impl)} (${reads.official.note})`, ok ? "matches" : reads.code === null || reads.code === "0x" ? "no code at this address" : `different code (${(reads.code.length - 2) / 2} bytes)`, "clone code");
    }
  }
  return lines;
}

export function tally(lines: Line[]): { passed: number; failed: number; skipped: number } {
  return {
    passed: lines.filter((l) => l.ok === true).length,
    failed: lines.filter((l) => l.ok === false).length,
    skipped: lines.filter((l) => l.ok === null).length,
  };
}

/** One line per check, then the summary. */
export function renderLines(lines: Line[]): string {
  const out = lines.map((l) => {
    if (l.ok === null) return `- ${l.claim}: ${l.read}`;
    if (l.ok) return `✔ ${l.claim}: ${l.read}`;
    return `✗ ${l.claim}: expected ${l.expected ?? "(see claim)"}, read ${l.read}`;
  });
  const t = tally(lines);
  out.push("", `${t.passed} passed, ${t.failed} failed${t.skipped ? `, ${t.skipped} skipped` : ""}`);
  return out.join("\n");
}

// ------------------------------------------------------------------ chain reads

/** Run async jobs with a small concurrency limit, keeping result order. */
async function pool<T, R>(items: T[], fn: (t: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i]!);
    }
  };
  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, items.length) }, worker));
  return out;
}

/** Retry reads that the public RPC rate-limits. */
async function retry<T>(fn: () => Promise<T>): Promise<T> {
  for (let i = 0; ; i++) {
    try {
      return await fn();
    } catch (e) {
      if (i >= 4 || !/429|rate|timeout|fetch failed/i.test(String(e))) throw e;
      await new Promise((r) => setTimeout(r, 400 * (i + 1)));
    }
  }
}

/** Wrap a viem client so every readContract is made at `blockNumber` (see header comment). */
function pinClient(client: PublicClient, blockNumber: bigint): PublicClient {
  return new Proxy(client, {
    get(target, prop, recv) {
      if (prop === "readContract") {
        return (args: Record<string, unknown>) =>
          retry(() => (target.readContract as (a: unknown) => Promise<unknown>)({ ...args, blockNumber }));
      }
      return Reflect.get(target, prop, recv);
    },
  });
}

const ERC20_ALLOWANCE_ABI = [
  {
    type: "function",
    name: "allowance",
    stateMutability: "view",
    inputs: [{ name: "owner", type: "address" }, { name: "spender", type: "address" }],
    outputs: [{ type: "uint256" }],
  },
] as const;

export type ReadOptions = {
  rpc?: string;
  /** Pin every read to this block. Default: the chain head when the call starts. */
  blockNumber?: bigint;
  /** The `from` of role-gated reads. Default: the account's owner. */
  readAs?: string;
};

/** Which official BasicAccount implementation applies on this chain, from the catalog in @bloxchain/contracts. */
export function officialImplFor(chainId: number): Reads["official"] {
  const cat = official as unknown as {
    catalog: { id: string; contracts: { BasicAccount?: { address?: string | null } } };
    networks: Record<string, { chainId: number; status: string; catalog: string }>;
  };
  const net = Object.values(cat.networks).find((n) => n.chainId === chainId);
  const impl = cat.catalog.contracts.BasicAccount?.address;
  if (!net) return { impl: null, note: `chain ${chainId} is not in the official catalog ${cat.catalog.id}` };
  if (net.status !== "official" || net.catalog !== cat.catalog.id) return { impl: null, note: `chain ${chainId} has status "${net.status}" for catalog ${net.catalog}, not official ${cat.catalog.id}` };
  if (!impl) return { impl: null, note: `the catalog ${cat.catalog.id} has no BasicAccount address yet` };
  return { impl: getAddress(impl), note: `catalog ${cat.catalog.id}` };
}

/** Read one account at one pinned block. Sends nothing. */
export async function readAccount(accountIn: string, profile: Profile, opts: ReadOptions = {}): Promise<Reads> {
  const account = getAddress(accountIn);
  const rpc = opts.rpc ?? DEFAULT_RPC;
  const probe = createPublicClient({ transport: http(rpc) });
  const chainId = await retry(() => probe.getChainId());
  const chain = defineChain({
    id: chainId,
    name: `chain ${chainId}`,
    nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
    rpcUrls: { default: { http: [rpc] } },
  });
  const base = createPublicClient({ chain, transport: http(rpc) });
  const blockNumber = opts.blockNumber ?? (await retry(() => base.getBlockNumber()));
  const block = await retry(() => base.getBlock({ blockNumber }));
  const pinned = pinClient(base as unknown as PublicClient, block.number) as unknown as BloxPublicClient;

  // owner() is a public getter, so it can be read with no `from`; the role-gated getters then read as it.
  const open = new SecureOwnable(pinned, undefined, account, chain);
  const owner = await open.owner();
  const readAs = opts.readAs ? getAddress(opts.readAs) : owner;
  const secure = new SecureOwnable(pinned, undefined, account, chain, readAs);
  const rbac = new RuntimeRBAC(pinned, undefined, account, chain, readAs);
  const guard = new GuardController(pinned, undefined, account, chain, readAs);

  const [recovery, broadcasters, timeLockSec] = await Promise.all([
    secure.getRecovery(),
    secure.getBroadcasters(),
    secure.getTimeLockPeriodSec(),
  ]);

  const functionSelectors = (await rbac.getSupportedFunctions()) as Hex[];
  const functions = await pool(functionSelectors, async (selector) => {
    const sc = await rbac.getFunctionSchema(selector);
    const targets = (await guard.getFunctionWhitelistTargets(selector)) as Address[];
    return { selector: lc(selector), signature: sc.functionSignature, whitelist: targets.map((t) => getAddress(t)) };
  });

  const roleHashes = (await rbac.getSupportedRoles()) as Hex[];
  const roles = await pool(roleHashes, async (h) => {
    // getRole returns the tuple (roleName, roleHash, maxWallets, walletCount, isProtected)
    const [info, wallets, perms] = await Promise.all([
      rbac.getRole(h) as unknown as Promise<readonly [string, Hex, bigint, bigint, boolean]>,
      rbac.getAuthorizedWallets(h),
      rbac.getActiveRolePermissions(h),
    ]);
    const grants: Record<string, string[]> = {};
    for (const p of perms as { functionSelector: Hex; grantedActionsBitmap: number }[]) {
      grants[lc(p.functionSelector)] = getActionsFromBitmap(fromContractValue(Number(p.grantedActionsBitmap))).map((a) => txActionName(a));
    }
    return { name: info[0], hash: h, members: (wallets as Address[]).map((w) => getAddress(w)), grants };
  });

  const pendingIds = (await rbac.getPendingTransactions()) as bigint[];
  const pending = await pool(pendingIds, async (id) => {
    const r = await rbac.getTransaction(id);
    return {
      txId: Number(id),
      status: "PENDING",
      target: getAddress(r.params.target),
      selector: lc(r.params.executionSelector),
      operationType: lc(r.params.operationType),
    };
  });

  const allowances = await pool(profile.allowances ?? [], async (a) => {
    const owner = getAddress(a.owner ?? account);
    const value = await pinned.readContract({
      address: getAddress(a.token),
      abi: ERC20_ALLOWANCE_ABI,
      functionName: "allowance",
      args: [owner, getAddress(a.spender)],
    });
    return { token: getAddress(a.token), spender: getAddress(a.spender), owner, value: value.toString() };
  });

  const code = profile.officialClone ? ((await retry(() => base.getCode({ address: account, blockNumber: block.number }))) ?? null) : null;

  return {
    chainId,
    block: { number: Number(block.number), hash: block.hash, timestamp: Number(block.timestamp) },
    account,
    readAs,
    owner,
    recovery,
    broadcasters: (broadcasters as Address[]).map((b) => getAddress(b)),
    timeLockSec: Number(timeLockSec),
    roles,
    functions,
    pending,
    allowances,
    code,
    official: officialImplFor(chainId),
  };
}

// ------------------------------------------------------------------ CLI

const USAGE = "usage: node sdk/verify-account.ts <account> [--profile <file.json>] [--rpc <url>] [--block <n>] [--as <address>]";

export type CliArgs = { account: string; profile?: string; rpc?: string; block?: bigint; readAs?: string };

export function parseArgs(argv: string[]): CliArgs {
  const flags = new Set(["--profile", "--rpc", "--block", "--as"]);
  const values: Record<string, string> = {};
  const positional: string[] = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    if (a.startsWith("--")) {
      if (!flags.has(a)) throw new Error(`unknown option ${a}\n${USAGE}`);
      const v = argv[++i];
      if (v === undefined || v.startsWith("--")) throw new Error(`${a} needs a value\n${USAGE}`);
      values[a] = v;
    } else positional.push(a);
  }
  if (positional.length !== 1) throw new Error(USAGE);
  const account = positional[0]!;
  if (!isAddress(account, { strict: false })) throw new Error(`"${account}" is not an address\n${USAGE}`);
  if (values["--as"] !== undefined && !isAddress(values["--as"], { strict: false })) throw new Error(`--as "${values["--as"]}" is not an address`);
  if (values["--block"] !== undefined && !/^\d+$/.test(values["--block"])) throw new Error(`--block "${values["--block"]}" is not a block number`);
  return {
    account,
    ...(values["--profile"] !== undefined ? { profile: values["--profile"] } : {}),
    ...(values["--rpc"] !== undefined ? { rpc: values["--rpc"] } : {}),
    ...(values["--block"] !== undefined ? { block: BigInt(values["--block"]) } : {}),
    ...(values["--as"] !== undefined ? { readAs: values["--as"] } : {}),
  };
}

/** The "no profile" output: what is on the account, to start a profile from. */
export function renderSnapshot(reads: Reads, labels: Map<string, string>): string {
  const addr = (a: string) => (labels.has(lc(a)) ? `${labels.get(lc(a))} ${short(a)}` : short(a));
  const out = [
    `owner         ${addr(reads.owner)}`,
    `recovery      ${addr(reads.recovery)}`,
    `time lock     ${reads.timeLockSec}s`,
    `broadcasters  ${reads.broadcasters.map(addr).join(", ") || "none"}`,
  ];
  for (const r of reads.roles) out.push(`role ${r.name}: ${r.members.map(addr).join(", ") || "no members"} (${Object.keys(r.grants).length} grants)`);
  for (const f of reads.functions.filter((x) => x.whitelist.length)) out.push(`whitelist ${f.signature.split("(")[0]} -> ${f.whitelist.map(addr).join(", ")}`);
  out.push(`pending       ${reads.pending.length} request(s)`);
  return out.join("\n");
}

if (import.meta.main) {
  let args: CliArgs;
  try {
    args = parseArgs(process.argv.slice(2));
  } catch (e) {
    console.error((e as Error).message);
    process.exit(2);
  }
  const labels = addressLabels();
  let profile: Profile = {};
  if (args.profile !== undefined) {
    try {
      profile = parseProfile(JSON.parse(readFileSync(resolve(args.profile), "utf8")));
    } catch (e) {
      console.error(`could not use profile ${args.profile}: ${(e as Error).message}`);
      process.exit(2);
    }
  }
  const reads = await readAccount(args.account, profile, {
    ...(args.rpc !== undefined ? { rpc: args.rpc } : {}),
    ...(args.block !== undefined ? { blockNumber: args.block } : {}),
    ...(args.readAs !== undefined ? { readAs: args.readAs } : {}),
  });
  console.log(`account ${reads.account} on chain ${reads.chainId}, block ${reads.block.number} (${new Date(reads.block.timestamp * 1000).toISOString()}), read as ${labels.get(lc(reads.readAs)) ?? short(reads.readAs)}`);
  if (args.profile === undefined) {
    console.log("no --profile given: showing what was read\n");
    console.log(renderSnapshot(reads, labels));
  } else {
    console.log(`profile ${profile.name ?? args.profile}${profile.description ? `: ${profile.description}` : ""}\n`);
    const lines = evaluate(profile, reads, labels);
    console.log(renderLines(lines));
    if (tally(lines).failed > 0) process.exitCode = 1;
  }
}
