import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { keccak256, toHex } from "viem";
import deployments from "../deployments/base-sepolia.json" with { type: "json" };
import {
  addressLabels,
  eip1167Code,
  evaluate,
  officialImplFor,
  parseArgs,
  parseProfile,
  renderLines,
  resolvePlaceholder,
  tally,
  toPendingMatcher,
  toSelector,
  type Profile,
  type Reads,
} from "./verify-account.ts";

const here = dirname(fileURLToPath(import.meta.url));
const profilesDir = resolve(here, "profiles");
const loadProfile = (file: string) => parseProfile(JSON.parse(readFileSync(resolve(profilesDir, file), "utf8")));
const labels = addressLabels();
const run = (profile: Profile, reads: Reads) => evaluate(profile, reads, labels);
const failed = (lines: ReturnType<typeof evaluate>) => lines.filter((l) => l.ok === false);

// ------------------------------------------------------------------ canned reads (no network)

const d = deployments;
const T = toSelector("transfer(address,uint256)");
const ACT = toSelector("activate(uint256)");
const APPROVE = toSelector("approve(address,uint256)");
const RECOVERY_OP = keccak256(toHex("PINKY_RECOVERY_ACTIVATE"));
const ROLE_HASH = (n: string) => keccak256(toHex(n));
const MAX = ((1n << 256n) - 1n).toString();

/** What account A reads like under an active loan (the same shape as deployments/evidence/roles-A.json). */
function financedReads(): Reads {
  const role = (name: string, members: string[], grants: Record<string, string[]>) => ({ name, hash: ROLE_HASH(name), members, grants });
  return {
    chainId: 84532,
    block: { number: 1, hash: "0x01", timestamp: 1 },
    account: d.accounts.borrowerA.basicAccount,
    readAs: d.roles.owner,
    owner: d.roles.owner,
    recovery: d.roles.recovery,
    broadcasters: [d.contracts.Controller],
    timeLockSec: 86400,
    roles: [
      role("OWNER_ROLE", [d.roles.owner], {}),
      role("BROADCASTER_ROLE", [d.contracts.Controller], { [T]: ["EXECUTE_META_REQUEST_AND_APPROVE", "EXECUTE_META_APPROVE"] }),
      role("RECOVERY_ROLE", [d.roles.recovery], {}),
      role("PINKY_CREDITOR", [d.roles.lender], {
        [ACT]: ["EXECUTE_TIME_DELAY_REQUEST", "EXECUTE_TIME_DELAY_APPROVE"],
        [T]: ["SIGN_META_APPROVE", "EXECUTE_TIME_DELAY_CANCEL"],
      }),
      role("PINKY_OPERATOR", [d.roles.borrowerSigner], { [T]: ["EXECUTE_TIME_DELAY_REQUEST", "SIGN_META_REQUEST_AND_APPROVE"] }),
    ],
    functions: [
      { selector: T, signature: "transfer(address,uint256)", whitelist: [d.contracts.TestToken] },
      { selector: ACT, signature: "activate(uint256)", whitelist: [d.contracts.RecoverySwitch] },
      { selector: APPROVE, signature: "approve(address,uint256)", whitelist: [] },
    ],
    pending: [
      { txId: 3, status: "PENDING", target: d.contracts.RecoverySwitch, selector: ACT, operationType: RECOVERY_OP },
      { txId: 4, status: "PENDING", target: d.contracts.RecoverySwitch, selector: ACT, operationType: RECOVERY_OP },
    ],
    allowances: [{ token: d.contracts.TestToken, spender: d.contracts.CreditFacility, owner: d.accounts.borrowerA.basicAccount, value: MAX }],
    code: eip1167Code(d.bloxchainOfficial.BasicAccountImpl),
    official: { impl: d.bloxchainOfficial.BasicAccountImpl, note: "catalog createx-v1.1.0" },
  };
}

/** What account B reads like today: released, with the residual creditor member and allowance. */
function releasedReads(): Reads {
  const r = financedReads();
  return {
    ...r,
    account: d.accounts.borrowerB.basicAccount,
    broadcasters: [d.roles.setupBroadcaster],
    roles: r.roles.map((x) => (x.name === "BROADCASTER_ROLE" ? { ...x, members: [d.roles.setupBroadcaster] } : x)),
    allowances: [{ ...r.allowances[0]!, owner: d.accounts.borrowerB.basicAccount }],
  };
}

// ------------------------------------------------------------------ profile parsing and placeholders

test("toSelector accepts a signature or a 4-byte selector and rejects anything else", () => {
  assert.equal(toSelector("transfer(address,uint256)"), "0xa9059cbb");
  assert.equal(toSelector("approve(address,uint256)"), "0x095ea7b3");
  assert.equal(toSelector("0xA9059CBB"), "0xa9059cbb");
  assert.throws(() => toSelector("transfer"), /full signature/);
  assert.throws(() => toSelector("0x1234"), /full signature/);
});

test("resolvePlaceholder reads a path from the deployments file and refuses a missing one", () => {
  assert.equal(resolvePlaceholder("$deployments.contracts.Controller", deployments), d.contracts.Controller);
  assert.equal(resolvePlaceholder("$deployments.accounts.borrowerA.basicAccount", deployments), d.accounts.borrowerA.basicAccount);
  assert.equal(resolvePlaceholder("0xabc", deployments), "0xabc"); // not a placeholder: untouched
  assert.throws(() => resolvePlaceholder("$deployments.contracts.Nope", deployments), /does not resolve/);
  assert.throws(() => resolvePlaceholder("$deployments.contracts", deployments), /does not resolve/); // an object, not a string
  assert.throws(() => resolvePlaceholder("$deployments.a.b", { a: { b: null } }), /does not resolve/); // a null (undeployed) entry
});

test("parseProfile resolves placeholders everywhere and keeps literal addresses", () => {
  const literal = "0x0000000000000000000000000000000000000001";
  const p = parseProfile({
    owner: "$deployments.roles.owner",
    broadcasters: ["$deployments.contracts.Controller", literal],
    roles: { PINKY_CREDITOR: { members: ["$deployments.roles.lender"], grants: { "transfer(address,uint256)": ["SIGN_META_APPROVE"] } } },
    whitelists: { "0xa9059cbb": ["$deployments.contracts.TestToken"] },
    allowances: [{ token: "$deployments.contracts.TestToken", spender: "$deployments.contracts.CreditFacility", max: true }],
  });
  assert.equal(p.owner, d.roles.owner);
  assert.deepEqual(p.broadcasters, [d.contracts.Controller, literal]);
  assert.deepEqual(p.roles!.PINKY_CREDITOR!.members, [d.roles.lender]);
  assert.deepEqual(p.whitelists!["0xa9059cbb"], [d.contracts.TestToken]);
  assert.equal(p.allowances![0]!.spender, d.contracts.CreditFacility);
});

test("parseProfile rejects typos and malformed fields instead of skipping the check", () => {
  assert.throws(() => parseProfile({ broadcaster: [] }), /unknown field "broadcaster"/);
  assert.throws(() => parseProfile({ owner: "not an address" }), /not an address/);
  assert.throws(() => parseProfile({ broadcasters: ["$deployments.contracts.Missing"] }), /does not resolve/);
  assert.throws(() => parseProfile({ roles: { X: { member: [] } } }), /unknown field "member"/);
  assert.throws(() => parseProfile({ roles: { X: { grants: { "transfer(address,uint256)": ["SIGN_APPROVE"] } } } }), /not a TxAction name/);
  assert.throws(() => parseProfile({ roles: { X: { grants: { transfer: [] } } } }), /full signature/);
  assert.throws(() => parseProfile({ allowances: [{ token: d.contracts.TestToken, spender: d.contracts.CreditFacility }] }), /exactly one of/);
  assert.throws(() => parseProfile({ allowances: [{ token: d.contracts.TestToken, spender: d.contracts.CreditFacility, equals: "0", max: true }] }), /exactly one of/);
  assert.throws(() => parseProfile({ allowances: [{ token: d.contracts.TestToken, spender: d.contracts.CreditFacility, equals: "-1" }] }), /whole number/);
  assert.throws(() => parseProfile({ timelockSec: "86400" }), /non-negative integer/);
  assert.throws(() => parseProfile({ noPendingExcept: [{}] }), /at least one of/);
  assert.throws(() => parseProfile([]), /JSON object/);
});

test("toPendingMatcher reads an operation name, a hash, a selector or an object", () => {
  assert.equal(toPendingMatcher("PINKY_RECOVERY_ACTIVATE").opType, RECOVERY_OP);
  assert.equal(toPendingMatcher(RECOVERY_OP).opType, RECOVERY_OP);
  assert.equal(toPendingMatcher("activate(uint256)").selector, ACT);
  const m = toPendingMatcher({ operation: "PINKY_RECOVERY_ACTIVATE", target: d.contracts.RecoverySwitch });
  assert.equal(m.target, d.contracts.RecoverySwitch.toLowerCase());
});

test("every shipped profile parses, with every placeholder resolved", () => {
  const files = readdirSync(profilesDir).filter((f) => f.endsWith(".json"));
  assert.deepEqual(files.sort(), ["financed.json", "fully-released.json", "released.json", "wrong-financed.json"]);
  for (const f of files) {
    const p = loadProfile(f);
    assert.ok(!JSON.stringify(p).includes("$deployments"), f);
    assert.ok((p.name ?? "").length > 0, f);
  }
});

// ------------------------------------------------------------------ evaluation on canned reads

test("the financed profile passes on a financed account, and every line says what it read", () => {
  const lines = run(loadProfile("financed.json"), financedReads());
  assert.deepEqual(failed(lines), []);
  assert.ok(lines.length >= 25, `only ${lines.length} checks`);
  assert.deepEqual(tally(lines), { passed: lines.length, failed: 0, skipped: 0 });
  assert.ok(lines.every((l) => l.read.length > 0));
});

test("the deliberately wrong profile is rejected by a financed account", () => {
  const lines = run(loadProfile("wrong-financed.json"), financedReads());
  const bad = failed(lines).map((l) => l.claim);
  assert.equal(bad.length, 4);
  assert.deepEqual(bad.slice(0, 3), ["broadcasters are exactly", "PINKY_CREDITOR members are exactly", "transfer is whitelisted to exactly"]);
  assert.match(bad[3]!, /^allowance of /);
  const broadcaster = lines.find((l) => l.claim === "broadcasters are exactly")!;
  assert.match(broadcaster.expected!, /setupBroadcaster/);
  assert.match(broadcaster.read, /Controller/);
  assert.equal(tally(lines).passed, 0);
});

test("a changed account is caught, one check at a time", () => {
  const p = loadProfile("financed.json");
  const only = (reads: Reads) => failed(run(p, reads)).map((l) => l.claim);

  // an extra creditor member
  const extra = financedReads();
  extra.roles = extra.roles.map((r) => (r.name === "PINKY_CREDITOR" ? { ...r, members: [...r.members, d.roles.deployer] } : r));
  assert.deepEqual(only(extra), ["PINKY_CREDITOR members are exactly"]);

  // the creditor can start a payment
  const wide = financedReads();
  wide.roles = wide.roles.map((r) => (r.name === "PINKY_CREDITOR" ? { ...r, grants: { ...r.grants, [T]: [...r.grants[T]!, "EXECUTE_TIME_DELAY_REQUEST"] } } : r));
  assert.deepEqual(only(wide), ["PINKY_CREDITOR grants on transfer"]);

  // someone is granted token approve
  const approve = financedReads();
  approve.roles = approve.roles.map((r) => (r.name === "OWNER_ROLE" ? { ...r, grants: { [APPROVE]: ["SIGN_META_REQUEST_AND_APPROVE"] } } : r));
  assert.deepEqual(only(approve), ["no role holds a grant on approve"]);

  // a role the profile does not know
  const extraRole = financedReads();
  extraRole.roles.push({ name: "SNEAKY", hash: ROLE_HASH("SNEAKY"), members: [d.roles.deployer], grants: {} });
  assert.deepEqual(only(extraRole), ["no role outside the profile exists"]);

  // a role the profile expects is gone
  const noRole = financedReads();
  noRole.roles = noRole.roles.filter((r) => r.name !== "PINKY_OPERATOR");
  assert.ok(only(noRole).includes("role PINKY_OPERATOR exists"));

  // whitelist widened
  const wl = financedReads();
  wl.functions[0]!.whitelist.push(d.roles.deployer);
  assert.deepEqual(only(wl), ["transfer is whitelisted to exactly"]);

  // a pending escape request
  const escape = financedReads();
  escape.pending.push({ txId: 9, status: "PENDING", target: d.accounts.borrowerA.basicAccount, selector: toSelector("updateBroadcasterRequest(address,address)"), operationType: keccak256(toHex("BROADCASTER_UPDATE")) });
  const stray = failed(run(p, escape));
  assert.deepEqual(stray.map((l) => l.claim), ["no pending request except the allowed kinds"]);
  assert.match(stray[0]!.read, /tx 9/);

  // a recovery activation aimed somewhere else
  const wrongTarget = financedReads();
  wrongTarget.pending[0]!.target = d.roles.deployer;
  assert.deepEqual(only(wrongTarget), ["no pending request except the allowed kinds"]);

  // allowance revoked
  const revoked = financedReads();
  revoked.allowances[0]!.value = "0";
  assert.equal(only(revoked).length, 1);

  // not the official bytecode
  const fake = financedReads();
  fake.code = "0x6080";
  assert.equal(only(fake).length, 1);
  assert.match(failed(run(p, fake))[0]!.claim, /EIP-1167 clone/);

  // wrong time lock, owner, recovery
  const gov = financedReads();
  gov.timeLockSec = 60;
  gov.owner = d.roles.deployer;
  gov.recovery = d.roles.deployer;
  assert.deepEqual(only(gov), ["owner", "recovery", "time lock"]);
});

test("released.json passes on a released account and fails on a financed one", () => {
  const p = loadProfile("released.json");
  assert.deepEqual(failed(run(p, releasedReads())), []);
  const onFinanced = failed(run(p, financedReads())).map((l) => l.claim);
  assert.ok(onFinanced.includes("broadcasters are exactly"));
  assert.ok(onFinanced.includes("BROADCASTER_ROLE members are exactly"));
});

test("fully-released.json fails on today's released account only for the creditor member and the allowance", () => {
  const lines = run(loadProfile("fully-released.json"), releasedReads());
  assert.deepEqual(failed(lines).map((l) => l.claim.split(" ")[0]), ["PINKY_CREDITOR", "allowance"]);
  // after the exit: no creditor member, allowance 0
  const exited = releasedReads();
  exited.roles = exited.roles.map((r) => (r.name === "PINKY_CREDITOR" ? { ...r, members: [] } : r));
  exited.allowances[0]!.value = "0";
  assert.deepEqual(failed(run(loadProfile("fully-released.json"), exited)), []);
});

test("membersWithin allows fewer members but not an outsider", () => {
  const p: Profile = { roles: { PINKY_CREDITOR: { membersWithin: [d.roles.lender] } } };
  assert.deepEqual(failed(run(p, financedReads())), []);
  const none = financedReads();
  none.roles = none.roles.map((r) => (r.name === "PINKY_CREDITOR" ? { ...r, members: [] } : r));
  assert.deepEqual(failed(run(p, none)), []);
  const outsider = financedReads();
  outsider.roles = outsider.roles.map((r) => (r.name === "PINKY_CREDITOR" ? { ...r, members: [d.roles.deployer] } : r));
  assert.equal(failed(run(p, outsider)).length, 1);
});

test("requirePending needs a matching request; an unregistered whitelist function reads as no targets", () => {
  const need: Profile = { requirePending: [{ operation: "PINKY_RECOVERY_ACTIVATE", target: d.contracts.RecoverySwitch }] };
  assert.deepEqual(failed(run(need, financedReads())), []);
  const none = financedReads();
  none.pending = [];
  assert.equal(failed(run(need, none)).length, 1);

  const wl: Profile = { whitelists: { "foo(uint256)": [] } };
  assert.deepEqual(failed(run(wl, financedReads())), []);
  assert.equal(failed(run({ whitelists: { "foo(uint256)": [d.roles.deployer] } }, financedReads())).length, 1);
});

test("officialClone is skipped, and says so, when the catalog does not cover the chain", () => {
  const reads = financedReads();
  reads.chainId = 999999;
  reads.official = officialImplFor(999999);
  const lines = run({ officialClone: true }, reads);
  assert.equal(lines.length, 1);
  assert.equal(lines[0]!.ok, null);
  assert.match(lines[0]!.read, /skipped: chain 999999 is not in the official catalog/);
  assert.deepEqual(tally(lines), { passed: 0, failed: 0, skipped: 1 });
  assert.match(renderLines(lines), /0 passed, 0 failed, 1 skipped$/);
});

test("officialImplFor takes the implementation from the catalog, and it is the one we deployed against", () => {
  const o = officialImplFor(84532);
  assert.equal(o.impl?.toLowerCase(), d.bloxchainOfficial.BasicAccountImpl.toLowerCase());
  assert.equal(officialImplFor(1).impl !== null, true); // mainnet is in the catalog too
  assert.equal(officialImplFor(12345).impl, null);
  const impl = "0xAbCd000000000000000000000000000000000001";
  const code = eip1167Code(impl);
  assert.ok(code.startsWith("0x363d3d373d3d3d363d73abcd") && code.endsWith("5af43d82803e903d91602b57fd5bf3"));
  assert.equal(code.length, 2 + 45 * 2); // a 45-byte EIP-1167 runtime
});

// ------------------------------------------------------------------ output and arguments

test("renderLines prints a tick or a cross per check and ends with the summary", () => {
  const text = renderLines([
    { ok: true, claim: "owner", read: "owner 0x4344…F207" },
    { ok: false, claim: "broadcasters are exactly", expected: "[A]", read: "[B]" },
  ]);
  const rows = text.split("\n");
  assert.equal(rows[0], "✔ owner: owner 0x4344…F207");
  assert.equal(rows[1], "✗ broadcasters are exactly: expected [A], read [B]");
  assert.equal(rows.at(-1), "1 passed, 1 failed");
});

test("parseArgs takes one account and the four options, and rejects the rest", () => {
  const a = parseArgs([d.accounts.borrowerA.basicAccount, "--profile", "p.json", "--rpc", "http://x", "--block", "123", "--as", d.roles.lender]);
  assert.deepEqual(a, { account: d.accounts.borrowerA.basicAccount, profile: "p.json", rpc: "http://x", block: 123n, readAs: d.roles.lender });
  assert.deepEqual(parseArgs([d.accounts.borrowerA.basicAccount]), { account: d.accounts.borrowerA.basicAccount });
  assert.throws(() => parseArgs([]), /usage/);
  assert.throws(() => parseArgs(["nope"]), /not an address/);
  assert.throws(() => parseArgs([d.accounts.borrowerA.basicAccount, "--bogus", "1"]), /unknown option/);
  assert.throws(() => parseArgs([d.accounts.borrowerA.basicAccount, "--block", "latest"]), /not a block number/);
  assert.throws(() => parseArgs([d.accounts.borrowerA.basicAccount, "--profile"]), /needs a value/);
});
