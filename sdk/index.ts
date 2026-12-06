/**
 * @pinky-swear/sdk: the only door from an agent to money.
 *
 * Agents state WHAT they want to pay (a PaymentIntent). This module holds the keys, builds the
 * Bloxchain meta-transaction, and relays it through the pinky-swear Controller, which enforces
 * the loan's rules. Results mirror on-chain truth (docs/INTERFACES.md §2):
 *   COMPLETED       the Controller relayed it and the account's record is COMPLETED
 *   PENDING_REVIEW  a real time-locked request on the account that only the lender can approve/cancel
 *   REFUSED         the Controller or the account refused (decoded custom error); txHash if it was mined
 * Only a contract revert is REFUSED. An RPC/transport failure throws an Error saying the outcome is
 * unknown (see unknownOutcomeError); it never masquerades as a refusal.
 *
 * No generic "call any contract": the only writes are relayPayment, executeWithTimeLock (a token
 * transfer request on the borrower's own account) and registerSensitive.
 * Keys come from the environment (or createPinky options), never from the agent.
 *
 * Bloxchain side is @bloxchain/sdk 2.0.2: SecureOwnable / GuardController for the account,
 * MetaTransactionSigner + MetaTransactionBuilder for the borrower's signed payment,
 * txIdFromReceipt / assertInnerSuccess to read what the account actually did, explainError and
 * ALL_ERROR_ABI to name refusals.
 */
import { readFileSync } from "node:fs";
import {
  BaseError,
  ContractFunctionRevertedError,
  createPublicClient,
  createWalletClient,
  encodeAbiParameters,
  getAddress,
  http,
  isAddress,
  keccak256,
  parseEventLogs,
  toFunctionSelector,
  toHex,
  type Abi,
  type AbiFunction,
  type AbiParameter,
  type Address,
  type Hex,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { baseSepolia } from "viem/chains";
import {
  ALL_ERROR_ABI,
  GuardController,
  MetaTransactionBuilder,
  MetaTransactionSigner,
  SecureOwnable,
  TxAction,
  TxStatus,
  assertInnerSuccess,
  explainError,
  txIdFromReceipt,
  txStatusName,
  type PublicClient as BloxPublicClient,
} from "@bloxchain/sdk";
import accountAbiJson from "@bloxchain/contracts/abi/BasicAccount.abi.json" with { type: "json" };
import controllerAbiJson from "../deployments/abi/Controller.json" with { type: "json" };
import facilityAbiJson from "../deployments/abi/CreditFacility.json" with { type: "json" };
import tokenAbiJson from "../deployments/abi/TestToken.json" with { type: "json" };

// ------------------------------------------------------------------ types (INTERFACES.md §2)

export type PaymentIntent = {
  loanId: number;
  recipient: string;
  amount: string; // integer string, token base units (6 decimals)
  memo?: string;
  /** Additive to INTERFACES v0: true = file a time-locked request for the lender to review. */
  review?: boolean;
};

export type PaymentResult =
  | { status: "COMPLETED"; txHash: string; bloxTxId: number }
  | {
      status: "PENDING_REVIEW";
      txHash: string;
      bloxTxId: number;
      /**
       * Additive to INTERFACES v0. The time-locked request exists either way. `true` = the Controller
       * accepted registerSensitive (monitors/UI can list it); `false` = it did not (reverted, or the
       * outcome is unconfirmed), so the request is still PENDING on the account but not registered.
       */
      registered: boolean;
      /** Why `registered` is false. */
      registerError?: string;
    }
  | { status: "REFUSED"; reason: string; txHash?: string };

/** What a dry run (eth_call) of the live contracts said. Nothing is ever broadcast. */
export type SimulationResult = {
  verdict: "ALLOWED" | "REFUSED";
  /** "ErrorName(arg, arg)" decoded from the revert; set only when REFUSED. */
  reason?: string;
  /** The block the call was simulated against. */
  block: number;
};

export const LOAN_STATES = ["NONE", "ACTIVE", "REPAID", "DEFAULTED", "CLOSED"] as const;
export type LoanStateName = (typeof LOAN_STATES)[number];

export type LoanView = {
  loanId: number;
  account: Address;
  token: Address;
  state: LoanStateName;
  principal: bigint;
  totalDue: bigint;
  repaid: bigint;
  collected: bigint;
  outstanding: bigint;
  reserve: bigint;
  originatedAt: number;
  dueTime: number;
  signer: Address;
  routineCap: bigint;
  recoveryTxId: number;
  accountBalance: bigint;
  /** What the account can still pay out on the fast path: balance - reserve while ACTIVE, else 0. */
  spendable: bigint;
  /** Additive. Every field above was read at this one block, so they are mutually consistent. */
  block: bigint;
  /** Additive. Unix seconds, that block's timestamp. */
  blockTime: number;
};

export type Deployments = {
  chainId: number;
  contracts: { Controller: string; CreditFacility: string; TestToken: string };
  roles: { lender: string; deployer?: string };
};

export type PinkyOptions = {
  rpcUrl?: string;
  deployments?: Deployments;
  /** Borrower signer (PINKY_OPERATOR on the account). Default: env BORROWER_SIGNER_PRIVATE_KEY. */
  borrowerKey?: Hex;
  /** Pays gas to relay through the Controller (anyone may relay). Default: env RELAYER_PRIVATE_KEY, then DEPLOYER_PRIVATE_KEY. */
  relayerKey?: Hex;
};

// ------------------------------------------------------------------ constants

const accountAbi = accountAbiJson as Abi;
const controllerAbi = controllerAbiJson as Abi;
const facilityAbi = facilityAbiJson as Abi;
const tokenAbi = tokenAbiJson as Abi;

/** Every custom error any layer can revert with, so refusals decode by name. */
const errorsOnly = (abi: Abi) => abi.filter((x) => x.type === "error");
export const REFUSAL_ABI: Abi = [
  ...controllerAbi,
  ...errorsOnly(facilityAbi),
  ...errorsOnly(accountAbi),
  ...errorsOnly(ALL_ERROR_ABI as Abi),
  ...errorsOnly(tokenAbi),
];

const TRANSFER_SELECTOR = "0xa9059cbb" as const; // transfer(address,uint256)
const ERC20_TRANSFER_OP = keccak256(toHex("ERC20_TRANSFER"));
const META_DEADLINE_SEC = 3600n;
/** Signature lifetime for simulations: the signed payload reaches the RPC provider, so keep it short. */
const SIMULATE_DEADLINE_SEC = 120n;
const REQUEST_AND_APPROVE_SELECTOR = toFunctionSelector(
  accountAbi.find((x) => x.type === "function" && x.name === "requestAndApproveExecution") as AbiFunction,
);

// ------------------------------------------------------------------ helpers

export function loadDeployments(): Deployments {
  return JSON.parse(readFileSync(new URL("../deployments/base-sepolia.json", import.meta.url), "utf8"));
}

/** Validates an intent's shape. Throws on malformed input (a programming error, not a refusal). */
export function checkIntent(intent: PaymentIntent): { loanId: bigint; recipient: Address; amount: bigint } {
  if (!Number.isSafeInteger(intent.loanId) || intent.loanId <= 0) throw new Error("loanId must be a positive integer");
  if (typeof intent.recipient !== "string" || !isAddress(intent.recipient, { strict: false })) {
    throw new Error("recipient must be an address");
  }
  if (typeof intent.amount !== "string" || !/^[1-9]\d*$/.test(intent.amount)) {
    throw new Error("amount must be a positive integer string in base units");
  }
  return { loanId: BigInt(intent.loanId), recipient: getAddress(intent.recipient), amount: BigInt(intent.amount) };
}

/** "ErrorName(arg, arg)" for a contract revert; the raw message otherwise. */
export function refusalReason(err: unknown): string {
  if (err instanceof BaseError) {
    const rev = err.walk((e) => e instanceof ContractFunctionRevertedError);
    if (rev instanceof ContractFunctionRevertedError) {
      if (rev.data?.errorName) {
        const args = (rev.data.args ?? []).map((a) => (typeof a === "bigint" ? a.toString() : String(a)));
        return `${rev.data.errorName}(${args.join(", ")})`;
      }
      if (rev.reason) return rev.reason;
    }
  }
  // Errors that reach us wrapped (e.g. from @bloxchain/sdk's pre-flight simulation): let the SDK dig out the revert.
  const ex = explainError(err, { abi: REFUSAL_ABI });
  if (ex.kind === "revert" && ex.errorName) {
    return `${ex.errorName}(${Object.values(ex.args).map((a) => (typeof a === "bigint" ? a.toString() : String(a))).join(", ")})`;
  }
  if (err instanceof BaseError) return err.shortMessage;
  return err instanceof Error ? err.message : String(err);
}

/**
 * True only when the chain itself refused: a contract revert (custom error, Error(string), or a bare
 * revert). Transport and RPC failures, signer failures and anything unrecognised are NOT reverts.
 */
export function isContractRevert(err: unknown): boolean {
  // @bloxchain/sdk throws a plain object that keeps the viem error as `originalError`.
  const inner = (err as { originalError?: unknown } | null)?.originalError ?? err;
  if (inner instanceof BaseError && inner.walk((e) => e instanceof ContractFunctionRevertedError) instanceof ContractFunctionRevertedError) {
    return true;
  }
  // Errors that reach us re-wrapped (e.g. from @bloxchain/sdk's pre-flight simulation).
  return explainError(err, { abi: REFUSAL_ABI }).kind === "revert";
}

/**
 * The error to throw when a call failed for a reason that is not a contract revert. It is explicit that
 * this is not a refusal: the caller must not treat it as "the rules said no".
 */
export function unknownOutcomeError(err: unknown, what: string, nothingSent = true): Error {
  const inner = (err as { originalError?: unknown } | null)?.originalError ?? err;
  const detail =
    inner instanceof BaseError ? inner.shortMessage
    : inner instanceof Error ? inner.message
    : typeof (inner as { message?: unknown } | null)?.message === "string" ? (inner as { message: string }).message
    : String(inner);
  return new Error(
    `${what}: outcome unknown, this is not a refusal (${detail}). ` +
      (nothingSent
        ? "Nothing was sent. Retry once the RPC is reachable."
        : "The request may or may not have been sent; check the account's pending requests before retrying."),
    { cause: err },
  );
}

/** An all-zero value for an ABI type (structs and arrays recursively): a structurally valid, unsigned argument. */
function zeroValue(p: AbiParameter): unknown {
  if (p.type.endsWith("]")) return [];
  if (p.type === "tuple") return Object.fromEntries(((p as unknown as { components: AbiParameter[] }).components).map((c) => [c.name, zeroValue(c)]));
  if (p.type === "address") return "0x0000000000000000000000000000000000000000";
  if (p.type === "bool") return false;
  if (p.type === "string") return "";
  if (p.type === "bytes") return "0x";
  if (p.type.startsWith("bytes")) return `0x${"00".repeat(Number(p.type.slice(5)))}`;
  return 0n; // (u)intN and enums
}

/** Controller.relayGovernance's meta-tx argument, structurally valid but UNSIGNED (no signature, no owner key involved). */
export function unsignedGovernanceMetaTx(account: Address): unknown {
  const fn = controllerAbi.find((x) => x.type === "function" && x.name === "relayGovernance") as AbiFunction;
  const meta = zeroValue(fn.inputs[1]) as { params: Record<string, unknown> };
  meta.params.handlerContract = account;
  meta.params.handlerSelector = toFunctionSelector(
    accountAbi.find((x) => x.type === "function" && x.name === "updateBroadcasterApprovalWithMetaTx") as AbiFunction,
  );
  return meta;
}

function envKey(...names: string[]): Hex {
  for (const n of names) {
    const v = process.env[n];
    if (v) return (v.startsWith("0x") ? v : `0x${v}`) as Hex;
  }
  throw new Error(`missing key: set ${names.join(" or ")}`);
}

// ------------------------------------------------------------------ client

export function createPinky(opts: PinkyOptions = {}) {
  const d = opts.deployments ?? loadDeployments();
  const rpcUrl = opts.rpcUrl ?? process.env.BASE_SEPOLIA_RPC_URL ?? "https://sepolia.base.org";
  const chain = { ...baseSepolia, id: d.chainId };
  const pub = createPublicClient({ chain, transport: http(rpcUrl) });
  // Same client for @bloxchain/sdk; its PublicClient type doesn't carry Base's OP-stack tx formatters.
  const bloxPub = pub as unknown as BloxPublicClient;
  const controller = getAddress(d.contracts.Controller);
  const facility = getAddress(d.contracts.CreditFacility);
  const token = getAddress(d.contracts.TestToken);
  const lender = getAddress(d.roles.lender);

  const borrowerKey = () => opts.borrowerKey ?? envKey("BORROWER_SIGNER_PRIVATE_KEY");
  const relayerKey = () => opts.relayerKey ?? envKey("RELAYER_PRIVATE_KEY", "DEPLOYER_PRIVATE_KEY");
  const wallet = (account: ReturnType<typeof privateKeyToAccount>) =>
    createWalletClient({ chain, transport: http(rpcUrl), account });

  async function readLoan(loanId: number): Promise<LoanView> {
    // A load-balanced public RPC can route the pinned reads to a node a block or two behind the one that
    // reported "latest", which answers "header not found". Retry a few times with a fresh block.
    for (let attempt = 0; ; attempt++) {
      try {
        return await readLoanOnce(loanId);
      } catch (e) {
        if (attempt >= 3 || !/header not found|unknown block|block not found|block .* not (found|available)/i.test(String((e as Error)?.message ?? e)))
          throw e;
        await new Promise((r) => setTimeout(r, 1000 * (attempt + 1)));
      }
    }
  }

  async function readLoanOnce(loanId: number): Promise<LoanView> {
    const id = BigInt(loanId);
    // One block for every read, so the snapshot is internally consistent (no tearing across blocks).
    const { number: blockNumber, timestamp } = await pub.getBlock();
    const [l, out, cov] = await Promise.all([
      pub.readContract({ address: facility, abi: facilityAbi, functionName: "loan", args: [id], blockNumber }) as Promise<{
        account: Address; token: Address; principal: bigint; totalDue: bigint; repaid: bigint; collected: bigint;
        reserve: bigint; originatedAt: bigint; dueTime: bigint; state: number;
      }>,
      pub.readContract({ address: facility, abi: facilityAbi, functionName: "outstanding", args: [id], blockNumber }) as Promise<bigint>,
      pub.readContract({ address: facility, abi: facilityAbi, functionName: "covenantOf", args: [id], blockNumber }) as Promise<
        readonly [Address, bigint, bigint]
      >,
    ]);
    if (l.state === 0) throw new Error(`loan ${loanId} does not exist`);
    const bal = (await pub.readContract({
      address: token, abi: tokenAbi, functionName: "balanceOf", args: [l.account], blockNumber,
    })) as bigint;
    return {
      loanId,
      account: l.account,
      token: l.token,
      state: LOAN_STATES[l.state],
      principal: l.principal,
      totalDue: l.totalDue,
      repaid: l.repaid,
      collected: l.collected,
      outstanding: out,
      reserve: l.reserve,
      originatedAt: Number(l.originatedAt),
      dueTime: Number(l.dueTime),
      signer: cov[0],
      routineCap: cov[1],
      recoveryTxId: Number(cov[2]),
      accountBalance: bal,
      spendable: l.state === 1 && bal > l.reserve ? bal - l.reserve : 0n, // fast path exists only while ACTIVE
      block: blockNumber,
      blockTime: Number(timestamp),
    };
  }

  async function isAllowedRecipient(loanId: number, recipient: string): Promise<boolean> {
    return (await pub.readContract({
      address: controller, abi: controllerAbi, functionName: "isAllowedRecipient", args: [BigInt(loanId), getAddress(recipient)],
    })) as boolean;
  }

  /** Account handle from @bloxchain/sdk. Role-gated reads go out as the lender (`readAs`). */
  const secure = (account: Address) => new SecureOwnable(bloxPub, undefined, account, chain, lender);

  /** Borrower-signed request-and-approve meta-tx for `token.transfer(recipient, amount)` from `account`. */
  async function signTransfer(account: Address, recipient: Address, amount: bigint, key: Hex, deadlineSec: bigint = META_DEADLINE_SEC) {
    const borrower = privateKeyToAccount(key);
    // The account fills chain id, nonce and an absolute deadline (now + duration) itself.
    const metaParams = await secure(account).createMetaTxParams(
      account, REQUEST_AND_APPROVE_SELECTOR, TxAction.SIGN_META_REQUEST_AND_APPROVE, deadlineSec, 0n, borrower.address,
    );
    const txParams = MetaTransactionBuilder.createTxParams(
      borrower.address, token, 0n, 0n, ERC20_TRANSFER_OP, TRANSFER_SELECTOR,
      encodeAbiParameters([{ type: "address" }, { type: "uint256" }], [recipient, amount]),
    );
    // Builds the record with the account's own generateUnsignedMetaTransactionForNew, signs its EIP-712
    // digest and checks the signature recovers to the borrower before returning.
    const signer = new MetaTransactionSigner(bloxPub, wallet(borrower), account, chain);
    return signer.createSignedMetaTransactionForNew(txParams, metaParams, borrower.address, key);
  }
  /** Fast path (routine payment or repayment): relay through the Controller. */
  async function relay(loanId: bigint, recipient: Address, amount: bigint): Promise<PaymentResult> {
    const relayer = privateKeyToAccount(relayerKey());
    const loan = await readLoan(Number(loanId));
    const meta = await signTransfer(loan.account, recipient, amount, borrowerKey());
    let request;
    try {
      ({ request } = await pub.simulateContract({
        address: controller, abi: REFUSAL_ABI, functionName: "relayPayment", args: [loanId, meta], account: relayer,
      }));
    } catch (err) {
      // Only a contract revert is a refusal. An RPC/network error says nothing about the rules.
      if (!isContractRevert(err)) throw unknownOutcomeError(err, "relayPayment simulation failed");
      return { status: "REFUSED", reason: refusalReason(err) };
    }
    const txHash = await wallet(relayer).writeContract(request);
    const rc = await pub.waitForTransactionReceipt({ hash: txHash });
    if (rc.status !== "success") return { status: "REFUSED", reason: "reverted on chain", txHash };
    // The account's own record of the transfer must be COMPLETED, not just the outer call successful.
    assertInnerSuccess(rc, { address: loan.account, abi: REFUSAL_ABI });
    const bloxTxId = txIdFromReceipt(rc, { address: loan.account });
    const [ev] = parseEventLogs({ abi: controllerAbi, logs: rc.logs, eventName: "PaymentRelayed" }) as unknown as {
      args: { bloxTxId: bigint };
    }[];
    if (!ev || bloxTxId === undefined || ev.args.bloxTxId !== bloxTxId) {
      throw new Error(`relayed ${txHash} but the account record and PaymentRelayed disagree`);
    }
    return { status: "COMPLETED", txHash, bloxTxId: Number(bloxTxId) };
  }

  /** Review path: a real time-locked transfer request on the account; only the lender can approve or cancel it. */
  async function requestReview(loanId: bigint, recipient: Address, amount: bigint): Promise<PaymentResult> {
    const borrower = privateKeyToAccount(borrowerKey());
    const relayer = privateKeyToAccount(relayerKey());
    const loan = await readLoan(Number(loanId));
    if (loan.state !== "ACTIVE") return { status: "REFUSED", reason: `WrongLoanState(${loanId})` };
    const params = encodeAbiParameters([{ type: "address" }, { type: "uint256" }], [recipient, amount]);
    // @bloxchain/sdk simulates first (strict) and only sends if the account would accept the request.
    const guard = new GuardController(bloxPub, wallet(borrower), loan.account, chain, lender);
    let res;
    try {
      res = await guard.executeWithTimeLock(token, 0n, TRANSFER_SELECTOR, params, 0n, ERC20_TRANSFER_OP, { from: borrower.address });
    } catch (err) {
      // The SDK simulates then sends in one call, so a non-revert failure may have come after the send.
      if (!isContractRevert(err)) throw unknownOutcomeError(err, "review request failed", false);
      return { status: "REFUSED", reason: refusalReason(err) };
    }
    const rc = await res.wait();
    const txHash = res.hash;
    if (rc.status !== "success") return { status: "REFUSED", reason: "reverted on chain", txHash };
    const id = txIdFromReceipt(rc, { address: loan.account });
    if (id === undefined) throw new Error(`request ${txHash} mined but created no account record`);
    // Check the record really is our pending transfer before telling anyone it is under review.
    const rec = (await secure(loan.account).getTransaction(id)) as unknown as {
      status: number; params: { target: Address; executionParams: Hex };
    };
    if (Number(rec.status) !== TxStatus.PENDING || getAddress(rec.params.target) !== token ||
        rec.params.executionParams.toLowerCase() !== params.toLowerCase()) {
      throw new Error(`record ${id} is ${txStatusName(rec.status)}, not our pending transfer`);
    }
    // Publish it for monitors/UI; the Controller re-reads and validates the stored record. The request
    // above is already PENDING on the account, so nothing here may lose it: report, don't throw.
    try {
      const { request: reg } = await pub.simulateContract({
        address: controller, abi: REFUSAL_ABI, functionName: "registerSensitive", args: [loanId, id], account: relayer,
      });
      const regRc = await pub.waitForTransactionReceipt({ hash: await wallet(relayer).writeContract(reg) });
      if (regRc.status !== "success") {
        return { status: "PENDING_REVIEW", txHash, bloxTxId: Number(id), registered: false, registerError: "registerSensitive reverted on chain" };
      }
    } catch (err) {
      return { status: "PENDING_REVIEW", txHash, bloxTxId: Number(id), registered: false, registerError: refusalReason(err) };
    }
    return { status: "PENDING_REVIEW", txHash, bloxTxId: Number(id), registered: true };
  }

  /** Pay per the intent. Never throws for a refusal: it returns REFUSED with the decoded reason. */
  async function pay(intent: PaymentIntent): Promise<PaymentResult> {
    const { loanId, recipient, amount } = checkIntent(intent);
    if (intent.review) {
      if (recipient === facility) return { status: "REFUSED", reason: "repayments go through the fast path" };
      return requestReview(loanId, recipient, amount);
    }
    return relay(loanId, recipient, amount);
  }

  // ---------------------------------------------------------------- simulation (eth_call only, never broadcasts)

  /** Run `call` against the latest block; a contract revert is a REFUSED verdict, anything else throws. */
  async function dryRun(call: (block: bigint) => Promise<unknown>): Promise<SimulationResult> {
    const block = await pub.getBlockNumber();
    try {
      await call(block);
      return { verdict: "ALLOWED", block: Number(block) };
    } catch (err) {
      if (!isContractRevert(err)) throw err;
      return { verdict: "REFUSED", reason: refusalReason(err), block: Number(block) };
    }
  }

  /**
   * Would `pay(intent)` be accepted right now? Signs the borrower meta-tx exactly as `pay` does, but with a
   * short deadline, and eth_calls Controller.relayPayment. Never sends a transaction and never returns the
   * signature or the meta-tx. Only contract reverts yield REFUSED; network errors throw.
   */
  async function simulate(intent: PaymentIntent): Promise<SimulationResult> {
    const { loanId, recipient, amount } = checkIntent(intent);
    const block = await pub.getBlockNumber();
    const fac = (await pub.readContract({ address: facility, abi: facilityAbi, functionName: "loan", args: [loanId], blockNumber: block })) as { account: Address };
    if (BigInt(fac.account) === 0n) return { verdict: "REFUSED", reason: `WrongLoanState(${loanId})`, block: Number(block) };
    const meta = await signTransfer(fac.account, recipient, amount, borrowerKey(), SIMULATE_DEADLINE_SEC);
    // Any address may relay, so the call goes out "from" a known address; no relayer key is needed.
    const from = getAddress(d.roles.deployer ?? d.roles.lender);
    return dryRun((b) => pub.simulateContract({ address: controller, abi: REFUSAL_ABI, functionName: "relayPayment", args: [loanId, meta], account: from, blockNumber: b }));
  }

  /** Would the lender's `CreditFacility.collect(loanId)` succeed right now? (eth_call from the lender.) */
  const simulateCollect = (loanId: number): Promise<SimulationResult> =>
    dryRun((b) => pub.simulateContract({ address: facility, abi: facilityAbi, functionName: "collect", args: [BigInt(loanId)], account: lender, blockNumber: b }));

  /** Would the Controller let the owner's governance meta-tx through to `account`? Unsigned: it must stop at CovenantActive. */
  const simulateEscape = (account: Address): Promise<SimulationResult> =>
    dryRun((b) => pub.simulateContract({
      address: controller, abi: REFUSAL_ABI, functionName: "relayGovernance",
      args: [getAddress(account), unsignedGovernanceMetaTx(getAddress(account))], account: lender, blockNumber: b,
    }));

  return { readLoan, isAllowedRecipient, pay, simulate, simulateCollect, simulateEscape, addresses: { controller, facility, token, lender } };
}

// ------------------------------------------------------------------ default instance

let defaultClient: ReturnType<typeof createPinky> | undefined;
const client = () => (defaultClient ??= createPinky());

/** INTERFACES.md: `pay(intent: PaymentIntent): Promise<PaymentResult>`. Keys from the environment. */
export const pay = (intent: PaymentIntent) => client().pay(intent);
export const readLoan = (loanId: number) => client().readLoan(loanId);
/** Dry run of `pay(intent)` against the live contracts. Never broadcasts. Keys from the environment. */
export const simulate = (intent: PaymentIntent) => client().simulate(intent);
