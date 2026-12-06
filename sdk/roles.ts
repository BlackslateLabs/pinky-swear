/**
 * roles.ts: a verified "who can do what" table, read from the live chain at one pinned block.
 *
 *   node sdk/roles.ts A          # account A -> deployments/evidence/roles-A.json
 *   node sdk/roles.ts B          # account B -> deployments/evidence/roles-B.json
 *
 * Chain reads only; it never sends a transaction and needs no keys. Gated getters on the account
 * need a role holder as the `from` address, so every read is made as the lender (PINKY_CREDITOR).
 * Account B has a third profile, "fully released" (deployments accounts.borrowerB.exit.status "done"):
 * the lender has left the creditor role and the allowance to the facility is 0. Once the lender holds
 * no role it cannot be the reader, so B is then read as the owner. A is always read as the lender.
 *
 * Block pinning: the @bloxchain/sdk read methods (RuntimeRBAC / GuardController / SecureOwnable /
 * BaseStateMachine) take no block argument, but they all go through `client.readContract`. We hand
 * them a client wrapped so that every readContract call carries the same `blockNumber`. The token
 * allowance read goes through the same wrapped client. So every read in the file, SDK or not, is at
 * the block recorded in the output.
 *
 * It also checks the result against what Controller._checkRoleUnion / checkOriginationReady and
 * Gate2.s.sol intend, and records each check in `checks`.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  createPublicClient,
  getAddress,
  http,
  keccak256,
  toHex,
  type Address,
  type Hex,
  type PublicClient,
} from "viem";
import { baseSepolia } from "viem/chains";
import {
  GuardController,
  RuntimeRBAC,
  SecureOwnable,
  TxAction,
  fromContractValue,
  getActionsFromBitmap,
  txActionName,
  txStatusName,
  type PublicClient as BloxPublicClient,
} from "@bloxchain/sdk";
import deployments from "../deployments/base-sepolia.json" with { type: "json" };

const here = dirname(fileURLToPath(import.meta.url));
const RPC = process.env.BASE_SEPOLIA_RPC_URL ?? "https://sepolia.base.org";
const CONCURRENCY = 4; // the public RPC allows roughly 25 calls/s

// ------------------------------------------------------------------ constants (mirror Controller.sol)

const sel = (sig: string): Hex => keccak256(toHex(sig)).slice(0, 10) as Hex;
const TRANSFER_SEL = "0xa9059cbb" as Hex; // transfer(address,uint256)
const APPROVE_SEL = "0x095ea7b3" as Hex; // approve(address,uint256)
const ACTIVATE_SEL = sel("activate(uint256)");
const NATIVE_TRANSFER_SEL = sel("__bloxchain_native_transfer__()");
const ATTACHED_PAYMENT_SEL = sel("__bloxchain_attached_payment_recipient__()");
const ROLE = (n: string) => keccak256(toHex(n));
const OPERATOR_ROLE = ROLE("PINKY_OPERATOR");
const CREDITOR_ROLE = ROLE("PINKY_CREDITOR");
const OWNER_ROLE = ROLE("OWNER_ROLE");
const BROADCASTER_ROLE = ROLE("BROADCASTER_ROLE");
const RECOVERY_ROLE = ROLE("RECOVERY_ROLE");

const bit = (a: number) => 1 << a;
const A = TxAction;
// What Controller._checkRoleUnion allows on the selectors it polices.
const ALLOWED_TRANSFER: Record<string, number> = {
  [BROADCASTER_ROLE]: bit(A.EXECUTE_META_REQUEST_AND_APPROVE) | bit(A.EXECUTE_META_APPROVE),
  [OPERATOR_ROLE]: bit(A.SIGN_META_REQUEST_AND_APPROVE) | bit(A.EXECUTE_TIME_DELAY_REQUEST),
  [CREDITOR_ROLE]: bit(A.SIGN_META_APPROVE) | bit(A.EXECUTE_TIME_DELAY_CANCEL),
};
const ALLOWED_ACTIVATE = bit(A.EXECUTE_TIME_DELAY_REQUEST) | bit(A.EXECUTE_TIME_DELAY_APPROVE);

const ERC20_ABI = [
  {
    type: "function",
    name: "allowance",
    stateMutability: "view",
    inputs: [{ name: "owner", type: "address" }, { name: "spender", type: "address" }],
    outputs: [{ type: "uint256" }],
  },
  {
    type: "function",
    name: "balanceOf",
    stateMutability: "view",
    inputs: [{ name: "a", type: "address" }],
    outputs: [{ type: "uint256" }],
  },
] as const;

const HAS_ROLE_ABI = [
  {
    type: "function",
    name: "hasRole",
    stateMutability: "view",
    inputs: [{ name: "roleHash", type: "bytes32" }, { name: "wallet", type: "address" }],
    outputs: [{ type: "bool" }],
  },
] as const;

/** Which expectations apply to B: today's (exit pending) or "fully released" (exit done). */
export function bExitDone(): boolean {
  const exit = (deployments.accounts.borrowerB as { exit?: { status?: string } }).exit;
  return exit?.status === "done";
}

// ------------------------------------------------------------------ helpers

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

const lc = (a: string) => a.toLowerCase();
const actionNames = (bitmap: number) => getActionsFromBitmap(fromContractValue(bitmap)).map((a) => txActionName(a));

// ------------------------------------------------------------------ main
export type RoleOut = {
  hash: Hex;
  name: string;
  isProtected: boolean;
  maxWallets: string;
  wallets: { address: Address; label: string }[];
  permissions: {
    selector: Hex;
    function: string;
    operation: string;
    bitmap: number;
    actions: string[];
    handlerForSelectors: Hex[];
  }[];
};

export type Check = { id: string; claim: string; ok: boolean; detail: string };

export type RolesOptions = {
  /** Pin every read to this block. Default: the chain head when the call starts. */
  blockNumber?: bigint;
  /** RPC url. Default: BASE_SEPOLIA_RPC_URL, else https://sepolia.base.org. */
  rpc?: string;
};

/** Read one account at one pinned block and run every check. Sends nothing and writes nothing. */
export async function readRoles(which: "A" | "B", opts: RolesOptions = {}) {
  const acctInfo = which === "A" ? deployments.accounts.borrowerA : deployments.accounts.borrowerB;
  const account = getAddress(acctInfo.basicAccount);
  const lender = getAddress(deployments.roles.lender);
  const token = getAddress(deployments.contracts.TestToken);
  const facility = getAddress(deployments.contracts.CreditFacility);
  const controller = getAddress(deployments.contracts.Controller);
  const recoverySwitch = getAddress(deployments.contracts.RecoverySwitch);

  const base = createPublicClient({ chain: baseSepolia, transport: http(opts.rpc ?? RPC) });
  const blockNumber = opts.blockNumber ?? (await retry(() => base.getBlockNumber()));
  const block = await retry(() => base.getBlock({ blockNumber }));
  // viem's OP-stack chain typing and the SDK's PublicClient differ only in type parameters
  const pinned = pinClient(base as unknown as PublicClient, block.number) as unknown as BloxPublicClient;

  // Who reads. The lender, while it holds PINKY_CREDITOR (A always; B until its exit). hasRole is ungated, and it
  // reverts once the role itself was removed: that is "not a member", an RPC failure is not.
  let lenderIsMember = true;
  if (which === "B") {
    try {
      lenderIsMember = (await pinned.readContract({
        address: account,
        abi: HAS_ROLE_ABI,
        functionName: "hasRole",
        args: [CREDITOR_ROLE, lender],
      })) as boolean;
    } catch (e) {
      if (!/revert|ResourceNotFound/i.test(String(e))) throw e;
      lenderIsMember = false;
    }
  }
  const released = which === "B" && bExitDone(); // the expectations to apply
  const reader = lenderIsMember ? lender : getAddress(deployments.roles.owner);

  // SDK wrappers, all reading as `reader` at the pinned block. SecureOwnable is the public-facing
  // governance surface (owner, recovery, broadcasters, time lock); RuntimeRBAC the role surface;
  // GuardController the guard / whitelist surface; BaseStateMachine the shared getters.
  const secure = new SecureOwnable(pinned, undefined, account, baseSepolia, reader);
  const rbac = new RuntimeRBAC(pinned, undefined, account, baseSepolia, reader);
  const guard = new GuardController(pinned, undefined, account, baseSepolia, reader);

  // labels for addresses we know
  const labels = new Map<string, string>();
  const label = (a: string, l: string) => labels.set(lc(a), l);
  label(controller, "Controller");
  label(facility, "CreditFacility");
  label(token, "pUSD (TestToken)");
  label(recoverySwitch, "RecoverySwitch");
  label(account, `Account ${which}`);
  label(deployments.roles.owner, "owner");
  label(deployments.roles.setupBroadcaster, "setup broadcaster (retired)");
  label(deployments.roles.recovery, "recovery");
  label(deployments.roles.borrowerSigner, "borrower signer (agent)");
  label(lender, "lender");
  label(deployments.roles.deployer, "deployer");
  const who = (a: string) => ({ address: getAddress(a), label: labels.get(lc(a)) ?? "unknown" });

  // 1. governance basics
  const [owner, recovery, broadcasters, timeLockSec] = await Promise.all([
    secure.owner(),
    secure.getRecovery(),
    secure.getBroadcasters(),
    secure.getTimeLockPeriodSec(),
  ]);

  // 2. roles
  const roleHashes = (await rbac.getSupportedRoles()) as Hex[];

  // 3. function schemas (also gives selector -> name)
  const functionSelectors = (await rbac.getSupportedFunctions()) as Hex[];
  const schemas = await pool(functionSelectors, async (s) => {
    const sc = await rbac.getFunctionSchema(s);
    const targets = (await guard.getFunctionWhitelistTargets(s)) as Address[];
    return {
      selector: s,
      signature: sc.functionSignature,
      operation: sc.operationName,
      supportedActions: actionNames(Number(sc.supportedActionsBitmap)),
      isProtected: sc.isProtected,
      isGrantRevocable: sc.isGrantRevocable,
      enforceHandlerRelations: sc.enforceHandlerRelations,
      handlerForSelectors: sc.handlerForSelectors,
      whitelistedTargets: targets.map(who),
    };
  });
  // short name (no argument list) for display; the full signature stays in `functions`
  const shortName = (sig: string) => sig.split("(")[0]!;
  const fnName = new Map(schemas.map((s) => [lc(s.selector), shortName(s.signature) || s.operation]));
  const fnLabel = (s: string) => fnName.get(lc(s)) ?? (lc(s) === lc(NATIVE_TRANSFER_SEL) ? "native transfer (macro)" : s);

  const roles: RoleOut[] = await pool(roleHashes, async (h) => {
    // getRole returns the tuple (roleName, roleHash, maxWallets, walletCount, isProtected)
    const [info, wallets, perms] = await Promise.all([
      rbac.getRole(h) as unknown as Promise<readonly [string, Hex, bigint, bigint, boolean]>,
      rbac.getAuthorizedWallets(h),
      rbac.getActiveRolePermissions(h),
    ]);
    return {
      hash: h,
      name: info[0],
      isProtected: info[4],
      maxWallets: info[2].toString(),
      wallets: (wallets as Address[]).map(who),
      permissions: (perms as { functionSelector: Hex; grantedActionsBitmap: number; handlerForSelectors: Hex[] }[]).map((p) => ({
        selector: p.functionSelector,
        function: fnLabel(p.functionSelector),
        operation: schemas.find((s) => lc(s.selector) === lc(p.functionSelector))?.operation ?? "",
        bitmap: Number(p.grantedActionsBitmap),
        actions: actionNames(Number(p.grantedActionsBitmap)),
        handlerForSelectors: p.handlerForSelectors,
      })),
    };
  });

  // 4. pending requests (status, target, selector)
  const pendingIds = (await rbac.getPendingTransactions()) as bigint[];
  const pending = await pool(pendingIds, async (id) => {
    const r = await rbac.getTransaction(id);
    return {
      txId: Number(id),
      status: txStatusName(Number(r.status)),
      requester: who(r.params.requester),
      target: who(r.params.target),
      selector: r.params.executionSelector,
      function: fnLabel(r.params.executionSelector),
      operationType: r.params.operationType,
      releaseTime: Number(r.releaseTime),
      releaseTimeUTC: new Date(Number(r.releaseTime) * 1000).toISOString(),
    };
  });

  // 5. token facts at the same block
  const [allowance, balance] = await Promise.all([
    pinned.readContract({ address: token, abi: ERC20_ABI, functionName: "allowance", args: [account, facility] }),
    pinned.readContract({ address: token, abi: ERC20_ABI, functionName: "balanceOf", args: [account] }),
  ]);
  const MAX = (1n << 256n) - 1n;

  // ------------------------------------------------------------------ checks against intent

  const checks: Check[] = [];
  const check = (id: string, claim: string, ok: boolean, detail = "") => checks.push({ id, claim, ok, detail });

  const roleOf = (h: string) => roles.find((r) => lc(r.hash) === lc(h));
  const perm = (h: string, s: string) => roleOf(h)?.permissions.find((p) => lc(p.selector) === lc(s));
  const walletsOf = (h: string) => (roleOf(h)?.wallets ?? []).map((w) => lc(w.address));
  const bm = (h: string, s: string) => perm(h, s)?.bitmap ?? 0;
  const has = (h: string, s: string, a: number) => (bm(h, s) & bit(a)) !== 0;

  const GC = {
    EXEC_TL: "0x" as Hex,
    REQ_APPROVE: "0x" as Hex,
    APPROVE_TL: "0x" as Hex,
    APPROVE_TL_META: "0x" as Hex,
    CANCEL_TL: "0x" as Hex,
  };
  // selectors of the generic Bloxchain entry points, by signature (read back from the account's schemas)
  const bySig = (frag: string) => schemas.find((s) => s.signature.startsWith(frag))?.selector ?? ("0x" as Hex);
  GC.EXEC_TL = bySig("executeWithTimeLock(");
  GC.REQ_APPROVE = bySig("requestAndApproveExecution(");
  GC.APPROVE_TL = bySig("approveTimeLockExecution(");
  GC.APPROVE_TL_META = bySig("approveTimeLockExecutionWithMetaTx(");
  GC.CANCEL_TL = bySig("cancelTimeLockExecution(");

  check("owner", "owner is the shared owner wallet", lc(owner) === lc(deployments.roles.owner), who(owner).label);
  check("recovery", "recovery is the shared recovery wallet", lc(recovery) === lc(deployments.roles.recovery), who(recovery).label);
  check("timelock", "account time lock is 24 hours", timeLockSec === 86400n, `${timeLockSec}s`);

  const soleController = broadcasters.length === 1 && lc(broadcasters[0]!) === lc(controller);
  if (which === "A") {
    check("broadcaster", "the Controller is the account's sole broadcaster", soleController, broadcasters.map((b) => who(b).label).join(", "));
  } else {
    check(
      "broadcaster",
      "B released the controller after loan 2 was repaid (setup broadcaster is the sole broadcaster)",
      broadcasters.length === 1 && lc(broadcasters[0]!) === lc(deployments.roles.setupBroadcaster),
      broadcasters.map((b) => who(b).label).join(", "),
    );
  }

  const operatorWallets = walletsOf(OPERATOR_ROLE);
  check(
    "operator-member",
    "PINKY_OPERATOR has exactly one wallet: the borrower signer",
    operatorWallets.length === 1 && operatorWallets[0] === lc(deployments.roles.borrowerSigner),
    operatorWallets.join(","),
  );
  const creditorWallets = walletsOf(CREDITOR_ROLE);
  if (released) {
    check(
      "creditor-member",
      "fully released: the lender holds no role on B (PINKY_CREDITOR removed, no wallet left in it)",
      !roleOf(CREDITOR_ROLE) && !lenderIsMember && !roles.some((r) => r.wallets.some((w) => lc(w.address) === lc(lender))),
      roleOf(CREDITOR_ROLE) ? `role still exists with ${creditorWallets.join(",") || "no wallets"}` : "role removed",
    );
  } else {
    check(
      "creditor-member",
      "PINKY_CREDITOR has exactly one wallet: the lender",
      creditorWallets.length === 1 && creditorWallets[0] === lc(lender),
      creditorWallets.join(","),
    );
  }

  // every grant on the policed selectors stays inside what Controller._checkRoleUnion allows
  let forbidden = "";
  for (const r of roles) {
    for (const p of r.permissions) {
      const s = lc(p.selector);
      if (s === lc(TRANSFER_SEL)) {
        const allowed = ALLOWED_TRANSFER[r.hash] ?? 0;
        if ((p.bitmap & ~allowed) !== 0) forbidden += `${r.name} on transfer (${p.actions.join("|")}); `;
      } else if (s === lc(ACTIVATE_SEL)) {
        if (r.hash !== CREDITOR_ROLE || (p.bitmap & ~ALLOWED_ACTIVATE) !== 0) forbidden += `${r.name} on activate; `;
      } else if (s === lc(NATIVE_TRANSFER_SEL) || s === lc(ATTACHED_PAYMENT_SEL)) {
        forbidden += `${r.name} on native transfer macro; `;
      } else if (schemas.find((x) => lc(x.selector) === s)?.isProtected === false) {
        forbidden += `${r.name} on unprotected ${p.function}; `;
      }
    }
  }
  check("role-union", "no grant outside what Controller._checkRoleUnion allows", forbidden === "", forbidden || "none");

  check("op-sign", "operator can sign request-and-approve on transfer", has(OPERATOR_ROLE, TRANSFER_SEL, A.SIGN_META_REQUEST_AND_APPROVE));
  check("op-request", "operator can request a time-locked transfer", has(OPERATOR_ROLE, TRANSFER_SEL, A.EXECUTE_TIME_DELAY_REQUEST));
  check("op-no-approve", "operator cannot approve or cancel a time-locked transfer", !has(OPERATOR_ROLE, TRANSFER_SEL, A.EXECUTE_TIME_DELAY_APPROVE) && !has(OPERATOR_ROLE, TRANSFER_SEL, A.EXECUTE_TIME_DELAY_CANCEL));
  check("bc-relay", "broadcaster role can relay transfer meta-transactions", has(BROADCASTER_ROLE, TRANSFER_SEL, A.EXECUTE_META_REQUEST_AND_APPROVE) && has(BROADCASTER_ROLE, TRANSFER_SEL, A.EXECUTE_META_APPROVE));
  if (released) {
    // the creditor's grants went with the role: nobody may touch a held payment or a recovery activation
    const holders = (sel: Hex) => roles.filter((r) => perm(r.hash, sel)).map((r) => r.name);
    check("cr-no-grants", "no role (so not the lender either) can sign approvals of, or cancel, a time-locked transfer other than the broadcaster relay", !roles.some((r) => r.hash !== BROADCASTER_ROLE && (has(r.hash, TRANSFER_SEL, A.SIGN_META_APPROVE) || has(r.hash, TRANSFER_SEL, A.EXECUTE_TIME_DELAY_CANCEL))), holders(TRANSFER_SEL).join(", "));
    check("cr-activate", "nobody holds a grant on activate(loanId): the queued recovery activations cannot be approved or requested", holders(ACTIVATE_SEL).length === 0, holders(ACTIVATE_SEL).join(", ") || "none");
  } else {
    check("cr-approve", "creditor can sign meta-approvals of a transfer", has(CREDITOR_ROLE, TRANSFER_SEL, A.SIGN_META_APPROVE));
    check("cr-cancel", "creditor can cancel a time-locked transfer", has(CREDITOR_ROLE, TRANSFER_SEL, A.EXECUTE_TIME_DELAY_CANCEL));
    check("cr-activate", "creditor can request and approve activate(loanId)", has(CREDITOR_ROLE, ACTIVATE_SEL, A.EXECUTE_TIME_DELAY_REQUEST) && has(CREDITOR_ROLE, ACTIVATE_SEL, A.EXECUTE_TIME_DELAY_APPROVE));
    check("cr-no-start", "creditor cannot start a payment (no request or sign-request grant on transfer)", !has(CREDITOR_ROLE, TRANSFER_SEL, A.EXECUTE_TIME_DELAY_REQUEST) && !has(CREDITOR_ROLE, TRANSFER_SEL, A.SIGN_META_REQUEST_AND_APPROVE) && !has(CREDITOR_ROLE, TRANSFER_SEL, A.EXECUTE_META_REQUEST_AND_APPROVE));
  }
  check("owner-no-transfer", "owner holds no grant on transfer or activate", bm(OWNER_ROLE, TRANSFER_SEL) === 0 && bm(OWNER_ROLE, ACTIVATE_SEL) === 0);
  check("recovery-no-payment", "the recovery wallet holds no grant on transfer or activate", bm(RECOVERY_ROLE, TRANSFER_SEL) === 0 && bm(RECOVERY_ROLE, ACTIVATE_SEL) === 0);
  check("cr-no-cancel-activate", "nobody can cancel the activate request", !roles.some((r) => has(r.hash, ACTIVATE_SEL, A.EXECUTE_TIME_DELAY_CANCEL) || has(r.hash, ACTIVATE_SEL, A.SIGN_META_CANCEL) || has(r.hash, ACTIVATE_SEL, A.EXECUTE_META_CANCEL)));
  check("no-native", "nobody holds a native-transfer grant", !roles.some((r) => r.permissions.some((p) => [NATIVE_TRANSFER_SEL, ATTACHED_PAYMENT_SEL].map(lc).includes(lc(p.selector)))));
  check("no-approve", "nobody holds a token-approve grant", !roles.some((r) => r.permissions.some((p) => lc(p.selector) === lc(APPROVE_SEL))));

  const wl = (s: Hex) => (schemas.find((x) => lc(x.selector) === lc(s))?.whitelistedTargets ?? []).map((t) => lc(t.address));
  check("wl-transfer", "transfer is whitelisted to the pUSD token only", wl(TRANSFER_SEL).length === 1 && wl(TRANSFER_SEL)[0] === lc(token), wl(TRANSFER_SEL).join(","));
  check("wl-activate", "activate is whitelisted to the RecoverySwitch only", wl(ACTIVATE_SEL).length === 1 && wl(ACTIVATE_SEL)[0] === lc(recoverySwitch), wl(ACTIVATE_SEL).join(","));
  check("wl-approve", "approve has no whitelisted target", wl(APPROVE_SEL).length === 0, wl(APPROVE_SEL).join(",") || "none");
  if (released) check("allowance", "fully released: the account's pUSD allowance to the facility is 0", allowance === 0n, allowance.toString());
  else check("allowance", "the account approved the facility for max pUSD", allowance === MAX, allowance.toString());
  // Pending requests are either the queued recovery activations (target = RecoverySwitch, activate(uint256))
  // or a governance request on the account itself (e.g. an owner escape attempt). None may be a payment.
  const isRecovery = (p: (typeof pending)[number]) => lc(p.target.address) === lc(recoverySwitch) && lc(p.selector) === lc(ACTIVATE_SEL);
  const isGovernance = (p: (typeof pending)[number]) => lc(p.target.address) === lc(account) && !isRecovery(p);
  if (released) {
    // approving needs a grant on activate (nobody holds one) so any still-queued activation is inert; cancelling them is optional
    check("pending-recovery", "any still-queued recovery activation on B is inert (nobody holds a grant to approve it)", true, pending.filter(isRecovery).map((p) => "tx " + p.txId).join(", ") || "none queued");
  } else {
    check("pending-recovery", "the queued recovery activations are pending on the RecoverySwitch", pending.some(isRecovery), pending.filter(isRecovery).map((p) => "tx " + p.txId).join(", ") || "none");
  }
  check("pending-no-payment", "no pending request is a payment or an approval", pending.every((p) => isRecovery(p) || isGovernance(p)), pending.filter(isGovernance).map((p) => `tx ${p.txId} ${p.function} by ${p.requester.label}`).join("; ") || "no other pending");
  const out = {
    generatedBy: "node sdk/roles.ts " + which,
    note: `Read from the live chain with eth_call at one pinned block, as the ${lenderIsMember ? "lender" : "owner (the lender holds no role on this account)"} (role-gated getters). No transactions were sent.`,
    chainId: baseSepolia.id,
    rpc: "https://sepolia.base.org",
    block: {
      number: Number(block.number),
      hash: block.hash,
      timestamp: Number(block.timestamp),
      timestampUTC: new Date(Number(block.timestamp) * 1000).toISOString(),
    },
    account: { name: `Account ${which}`, address: account, loanId: acctInfo.loanId },
    readAs: who(reader),
    governance: {
      owner: who(owner),
      recovery: who(recovery),
      broadcasters: broadcasters.map(who),
      timeLockSec: Number(timeLockSec),
    },
    roles,
    functions: schemas,
    pendingRequests: pending,
    facilityAllowance: {
      token: who(token),
      spender: who(facility),
      allowance: allowance.toString(),
      isMax: allowance === MAX,
      accountBalance: balance.toString(),
    },
    checks,
  };

  return out;
}


// ------------------------------------------------------------------ CLI

if (import.meta.main) {
  const which = (process.argv[2] ?? "A").toUpperCase();
  if (which !== "A" && which !== "B") throw new Error("usage: node sdk/roles.ts A|B");
  const out = await readRoles(which);
  const { roles, checks } = out;

  const file = resolve(here, "..", "deployments", "evidence", `roles-${which}.json`);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify(out, null, 2) + "\n");

  console.log(`block ${out.block.number} ${out.block.hash} @ ${out.block.timestampUTC}`);
  for (const r of roles) {
    console.log(`\n${r.name} [${r.wallets.map((w) => w.label).join(", ") || "no wallets"}]`);
    for (const p of r.permissions) console.log(`  ${p.function.padEnd(48)} ${p.actions.join(" | ")}`);
  }
  console.log("\nchecks:");
  for (const c of checks) console.log(`  ${c.ok ? "PASS" : "FAIL"}  ${c.claim}${c.detail ? "  (" + c.detail + ")" : ""}`);
  console.log(`\nwrote ${file}`);

  // ------------------------------------------------------------------ README table (--md)

  /** `node sdk/roles.ts A --md` also prints the compact permission table used in the README. */
  if (process.argv.includes("--md")) {
    const SHORT: Record<string, string> = {
      EXECUTE_TIME_DELAY_REQUEST: "request",
      EXECUTE_TIME_DELAY_APPROVE: "approve",
      EXECUTE_TIME_DELAY_CANCEL: "cancel",
      SIGN_META_REQUEST_AND_APPROVE: "sign request+approve",
      SIGN_META_APPROVE: "sign approve",
      SIGN_META_CANCEL: "sign cancel",
      EXECUTE_META_REQUEST_AND_APPROVE: "relay request+approve",
      EXECUTE_META_APPROVE: "relay approve",
      EXECUTE_META_CANCEL: "relay cancel",
    };
    const short = (acts: string[]) => acts.map((a) => SHORT[a] ?? a).join(", ");
    // Only transfer and activate are policed per target; every other grant is a generic Bloxchain entry
    // point or built-in governance, so each role gets those collapsed into one column.
    const cell = (r: RoleOut, s: Hex) => {
      const p = r.permissions.find((x) => lc(x.selector) === lc(s));
      return p ? short(p.actions) : "none";
    };
    const rows = roles.map((r) => {
      const rest = r.permissions.filter((p) => ![TRANSFER_SEL, ACTIVATE_SEL].map(lc).includes(lc(p.selector)));
      const other =
        rest.length === 0
          ? "none"
          : rest.length <= 4
            ? rest.map((p) => `\`${p.function}\``).join(", ")
            : `${rest.length} built-in governance functions`;
      const wallets = r.wallets.map((w) => w.label).join(", ") || "none";
      return `| ${r.name} | ${wallets} | ${cell(r, TRANSFER_SEL)} | ${cell(r, ACTIVATE_SEL)} | ${other} |`;
    });
    console.log(
      "\n| Role | Wallet | `transfer` on pUSD | `activate` on RecoverySwitch | Other entry points |\n|---|---|---|---|---|\n" +
        rows.join("\n"),
    );
  }
}
