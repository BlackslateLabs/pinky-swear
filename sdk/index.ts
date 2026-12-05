/**
 * @pinky-swear/sdk: the only door from an agent to money.
 *
 * Agents state WHAT they want to pay (a PaymentIntent). This module holds the keys, builds the
 * Bloxchain meta-transaction, and relays it through the pinky-swear Controller, which enforces
 * the loan's rules. Results mirror on-chain truth (docs/INTERFACES.md §2):
 *   COMPLETED       the Controller relayed it and the account's record is COMPLETED
 *   PENDING_REVIEW  a real time-locked request on the account that only the lender can approve/cancel
 *   REFUSED         the Controller or the account refused (decoded custom error); txHash if it was mined
 *
 * No generic "call any contract": the only writes are relayPayment, executeWithTimeLock (a token
 * transfer request on the borrower's own account) and registerSensitive.
 * Keys come from the environment (or createPinky options), never from the agent.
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
  type Address,
  type Hex,
} from "viem";
import { privateKeyToAccount, sign } from "viem/accounts";
import { baseSepolia } from "viem/chains";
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
  | { status: "PENDING_REVIEW"; txHash: string; bloxTxId: number }
  | { status: "REFUSED"; reason: string; txHash?: string };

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
};

export type Deployments = {
  chainId: number;
  contracts: { Controller: string; CreditFacility: string; TestToken: string };
  roles: { lender: string };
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
  ...errorsOnly(tokenAbi),
];

const TRANSFER_SELECTOR = "0xa9059cbb" as const; // transfer(address,uint256)
const ERC20_TRANSFER_OP = keccak256(toHex("ERC20_TRANSFER"));
const SIGN_META_REQUEST_AND_APPROVE = 3; // EngineBlox.TxAction
const META_DEADLINE_SEC = 3600n;
const TX_STATUS_PENDING = 1;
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
      if (rev.signature) return `unknown error ${rev.signature}`;
    }
    return err.shortMessage;
  }
  return err instanceof Error ? err.message : String(err);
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
  const controller = getAddress(d.contracts.Controller);
  const facility = getAddress(d.contracts.CreditFacility);
  const token = getAddress(d.contracts.TestToken);
  const lender = getAddress(d.roles.lender);

  const borrowerKey = () => opts.borrowerKey ?? envKey("BORROWER_SIGNER_PRIVATE_KEY");
  const relayerKey = () => opts.relayerKey ?? envKey("RELAYER_PRIVATE_KEY", "DEPLOYER_PRIVATE_KEY");
  const wallet = (account: ReturnType<typeof privateKeyToAccount>) =>
    createWalletClient({ chain, transport: http(rpcUrl), account });

  async function readLoan(loanId: number): Promise<LoanView> {
    const id = BigInt(loanId);
    const [l, out, cov] = await Promise.all([
      pub.readContract({ address: facility, abi: facilityAbi, functionName: "loan", args: [id] }) as Promise<{
        account: Address; token: Address; principal: bigint; totalDue: bigint; repaid: bigint; collected: bigint;
        reserve: bigint; originatedAt: bigint; dueTime: bigint; state: number;
      }>,
      pub.readContract({ address: facility, abi: facilityAbi, functionName: "outstanding", args: [id] }) as Promise<bigint>,
      pub.readContract({ address: facility, abi: facilityAbi, functionName: "covenantOf", args: [id] }) as Promise<
        readonly [Address, bigint, bigint]
      >,
    ]);
    if (l.state === 0) throw new Error(`loan ${loanId} does not exist`);
    const bal = (await pub.readContract({ address: token, abi: tokenAbi, functionName: "balanceOf", args: [l.account] })) as bigint;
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
    };
  }

  async function isAllowedRecipient(loanId: number, recipient: string): Promise<boolean> {
    return (await pub.readContract({
      address: controller, abi: controllerAbi, functionName: "isAllowedRecipient", args: [BigInt(loanId), getAddress(recipient)],
    })) as boolean;
  }

  /** Borrower-signed request-and-approve meta-tx for `token.transfer(recipient, amount)` from `account`. */
  async function signTransfer(account: Address, recipient: Address, amount: bigint, key: Hex) {
    const borrower = privateKeyToAccount(key);
    const params = await pub.readContract({
      address: account, abi: accountAbi, functionName: "createMetaTxParams", account: borrower.address,
      args: [account, REQUEST_AND_APPROVE_SELECTOR, SIGN_META_REQUEST_AND_APPROVE, META_DEADLINE_SEC, 0n, borrower.address],
    });
    const meta = (await pub.readContract({
      address: account, abi: accountAbi, functionName: "generateUnsignedMetaTransactionForNew", account: borrower.address,
      args: [borrower.address, token, 0n, 0n, ERC20_TRANSFER_OP, TRANSFER_SELECTOR,
        encodeAbiParameters([{ type: "address" }, { type: "uint256" }], [recipient, amount]), params],
    })) as { message: Hex; signature: Hex } & Record<string, unknown>;
    const signature = await sign({ hash: meta.message, privateKey: key, to: "hex" });
    return { ...meta, signature };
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
      return { status: "REFUSED", reason: refusalReason(err) };
    }
    const txHash = await wallet(relayer).writeContract(request);
    const rc = await pub.waitForTransactionReceipt({ hash: txHash });
    if (rc.status !== "success") return { status: "REFUSED", reason: "reverted on chain", txHash };
    const [ev] = parseEventLogs({ abi: controllerAbi, logs: rc.logs, eventName: "PaymentRelayed" }) as unknown as {
      args: { bloxTxId: bigint };
    }[];
    if (!ev) throw new Error(`relayed ${txHash} but no PaymentRelayed event`);
    return { status: "COMPLETED", txHash, bloxTxId: Number(ev.args.bloxTxId) };
  }

  /** Review path: a real time-locked transfer request on the account; only the lender can approve or cancel it. */
  async function requestReview(loanId: bigint, recipient: Address, amount: bigint): Promise<PaymentResult> {
    const borrower = privateKeyToAccount(borrowerKey());
    const relayer = privateKeyToAccount(relayerKey());
    const loan = await readLoan(Number(loanId));
    if (loan.state !== "ACTIVE") return { status: "REFUSED", reason: `WrongLoanState(${loanId})` };
    const params = encodeAbiParameters([{ type: "address" }, { type: "uint256" }], [recipient, amount]);
    let request, expectedId: bigint;
    try {
      const sim = await pub.simulateContract({
        address: loan.account, abi: [...accountAbi, ...errorsOnly(REFUSAL_ABI)], functionName: "executeWithTimeLock",
        args: [token, 0n, TRANSFER_SELECTOR, params, 0n, ERC20_TRANSFER_OP], account: borrower,
      });
      request = sim.request;
      expectedId = sim.result as bigint;
    } catch (err) {
      return { status: "REFUSED", reason: refusalReason(err) };
    }
    const txHash = await wallet(borrower).writeContract(request);
    const rc = await pub.waitForTransactionReceipt({ hash: txHash });
    if (rc.status !== "success") return { status: "REFUSED", reason: "reverted on chain", txHash };
    const id = await findPendingTransfer(loan.account, expectedId, recipient, amount, rc.blockNumber);
    // Publish it for monitors/UI; the Controller re-reads and validates the stored record.
    const { request: reg } = await pub.simulateContract({
      address: controller, abi: REFUSAL_ABI, functionName: "registerSensitive", args: [loanId, id], account: relayer,
    });
    await pub.waitForTransactionReceipt({ hash: await wallet(relayer).writeContract(reg) });
    return { status: "PENDING_REVIEW", txHash, bloxTxId: Number(id) };
  }

  /** The record our request created: the simulated id if it matches, else the matching pending one. */
  async function findPendingTransfer(account: Address, expected: bigint, recipient: Address, amount: bigint, block: bigint) {
    const want = encodeAbiParameters([{ type: "address" }, { type: "uint256" }], [recipient, amount]).toLowerCase();
    const read = (id: bigint) =>
      pub.readContract({
        address: account, abi: accountAbi, functionName: "getTransaction", args: [id], account: lender, blockNumber: block,
      }) as Promise<{ status: number; params: { target: Address; executionParams: Hex } }>;
    const ok = (r: Awaited<ReturnType<typeof read>>) =>
      r.status === TX_STATUS_PENDING && getAddress(r.params.target) === token && r.params.executionParams.toLowerCase() === want;
    if (ok(await read(expected))) return expected;
    const pending = (await pub.readContract({
      address: account, abi: accountAbi, functionName: "getPendingTransactions", account: lender, blockNumber: block,
    })) as bigint[];
    for (const id of [...pending].reverse()) if (ok(await read(id))) return id;
    throw new Error("request mined but no matching PENDING record found");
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

  return { readLoan, isAllowedRecipient, pay, addresses: { controller, facility, token, lender } };
}

// ------------------------------------------------------------------ default instance

let defaultClient: ReturnType<typeof createPinky> | undefined;
const client = () => (defaultClient ??= createPinky());

/** INTERFACES.md: `pay(intent: PaymentIntent): Promise<PaymentResult>`. Keys from the environment. */
export const pay = (intent: PaymentIntent) => client().pay(intent);
export const readLoan = (loanId: number) => client().readLoan(loanId);
