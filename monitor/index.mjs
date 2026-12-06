import {
  createPublicClient,
  http,
  keccak256,
  toHex,
  getAddress,
  encodeAbiParameters,
} from "viem";
import { baseSepolia } from "viem/chains";
import accountAbi from "@bloxchain/contracts/abi/BasicAccount.abi.json" with { type: "json" };
import facilityAbi from "../deployments/abi/CreditFacility.json" with { type: "json" };
import { readFile, mkdir, writeFile, rename } from "node:fs/promises";
import { setTimeout as delay } from "node:timers/promises";

const hash = (name) => keccak256(toHex(name));
const escapes = ["BROADCASTER_UPDATE", "OWNERSHIP_TRANSFER"].map(hash);
export function classify(r, id, at, cfg, manifest) {
  if (Number(r.status) !== 1) return;
  const p = r.params,
    release = Number(r.releaseTime);
  if (escapes.includes(p.operationType))
    return {
      kind: "ESCAPE_ATTEMPT",
      detail: "Pending governance change. Earliest execution " + release,
    };
  const req = [
    { ...cfg.recoveryRequest, loanId: cfg.loanId },
    ...cfg.spareRecoveryRequests,
  ].find((x) => x.txId === id);
  if (
    req &&
    at >= release &&
    p.operationType === hash("PINKY_RECOVERY_ACTIVATE") &&
    getAddress(p.target) === getAddress(manifest.contracts.RecoverySwitch) &&
    p.executionSelector === manifest.accessControl.activateSelector &&
    p.executionParams ===
      encodeAbiParameters([{ type: "uint256" }], [BigInt(req.loanId)])
  )
    return {
      kind: "RECOVERY_MATURED",
      loanId: req.loanId,
      detail: "Pending activation eligible since " + release,
    };
  if (
    p.executionSelector === "0xa9059cbb" &&
    manifest.contracts.TestToken &&
    getAddress(p.target) === getAddress(manifest.contracts.TestToken)
  )
    return {
      kind: "SENSITIVE_PENDING",
      detail: "Pending token transfer. Verify lender review status.",
    };
}

export async function snapshot(client, m, previous) {
  if ((await client.getChainId()) !== 84532 || m.chainId !== 84532)
    throw Error("Expected Base Sepolia");
  const { number: blockNumber, timestamp } = await client.getBlock();
  const at = Number(timestamp),
    events = [],
    facility = m.contracts.CreditFacility;
  const logs =
    facility && previous != null && previous < blockNumber
      ? await client.getLogs({
          address: facility,
          events: facilityAbi.filter((x) =>
            [
              "LoanOriginated",
              "Repaid",
              "Defaulted",
              "Collected",
              "Closed",
            ].includes(x.name),
          ),
          fromBlock: previous + 1n,
          toBlock: blockNumber,
        })
      : [];
  for (const cfg of Object.values(m.accounts)) {
    const account = getAddress(cfg.basicAccount);
    const add = (data) =>
      events.push({ at, account, source: "state-read", ...data });
    // Gated getters are read as the lender while it holds the creditor role. After an account's exit
    // the role is removed (hasRole then reverts), so they are read as the owner instead.
    let lenderIn;
    try {
      lenderIn = await client.readContract({
        address: account,
        abi: accountAbi,
        functionName: "hasRole",
        args: [m.accessControl.creditorRoleHash, m.roles.lender],
        blockNumber,
      });
    } catch (error) {
      if (!/revert|ResourceNotFound/i.test(String(error?.shortMessage ?? error))) throw error;
      lenderIn = false;
    }
    const read = (functionName, args = []) =>
      client.readContract({
        address: account,
        account: lenderIn ? m.roles.lender : m.roles.owner,
        abi: accountAbi,
        functionName,
        args,
        blockNumber,
      });
    for (const id of await read("getPendingTransactions")) {
      const alert = classify(
        await read("getTransaction", [id]),
        Number(id),
        at,
        cfg,
        m,
      );
      if (alert) add({ ...alert, bloxTxId: Number(id) });
    }
    if (!facility) continue;
    let settled = false;
    let encumbered = false;
    for (const loanId of [
      cfg.loanId,
      ...cfg.spareRecoveryRequests.map((x) => x.loanId),
    ]) {
      const loan = await client.readContract({
        address: facility,
        abi: facilityAbi,
        functionName: "loan",
        args: [BigInt(loanId)],
        blockNumber,
      });
      if (!loan.state) continue;
      if (getAddress(loan.account) !== account)
        throw Error("Loan account mismatch");
      if (loan.state === 2 || loan.state === 4) settled = true;
      else encumbered = true;
      const changes = logs
        .filter((x) => x.args.loanId === BigInt(loanId))
        .map((x) => x.eventName);
      add({
        kind: "LOAN_STATE",
        loanId,
        detail: [
          ["NONE", "ACTIVE", "REPAID", "DEFAULTED", "CLOSED"][loan.state],
          "outstanding " + (loan.totalDue - loan.repaid - loan.collected),
          "due " + loan.dueTime,
          ...changes,
        ].join(" | "),
      });
    }
    if (settled && !encumbered && m.contracts.Controller) {
      const broadcasters = await read("getBroadcasters");
      if (
        !broadcasters.some(
          (address) =>
            getAddress(address) === getAddress(m.contracts.Controller),
        )
      ) {
        add({
          kind: "ACCOUNT_RELEASED",
          detail: "Debt settled and controller removed from broadcasters",
        });
      }
    }
  }
  const transactions = logs.map((log) => ({
    block: String(log.blockNumber),
    hash: log.transactionHash,
    kind: log.eventName,
    loanId: Number(log.args.loanId),
    index: log.logIndex,
  }));
  return { events, blockNumber, at, transactions };
}

// Store full observations only on change. The checkpoint advances on every successful poll.
export function checkpoint(history, result) {
  const block = String(result.blockNumber);
  if (history.block && BigInt(history.block) > result.blockNumber)
    throw Error("RPC behind checkpoint");
  if (history.block === block) return history;
  const last = history.samples.at(-1);
  const comparable = (events) =>
    JSON.stringify(events.map(({ at, ...event }) => event));
  const changed =
    !last || comparable(last.events) !== comparable(result.events);
  const sample = {
    block,
    at: result.at,
    events: result.events,
    transactions: result.transactions,
  };
  const gap = history.at && result.at - history.at > 60;
  if (gap) sample.previousSuccessfulBlock = history.block;
  return {
    chainId: 84532,
    block,
    at: result.at,
    samples:
      changed || gap || result.transactions.length
        ? [...history.samples, sample]
        : history.samples,
  };
}

if (import.meta.main) {
  const client = createPublicClient({
    chain: baseSepolia,
    transport: http(process.env.BASE_SEPOLIA_RPC_URL, { retryDelay: 1100 }),
  });
  const out = new URL("./out/", import.meta.url);
  await mkdir(out, { recursive: true });
  const record = process.argv.includes("--record");
  const file = new URL("history.json", out);
  let history = { samples: [] };
  if (record) {
    try {
      history = JSON.parse(await readFile(file, "utf8"));
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
    }
  }
  let previous = history.block ? BigInt(history.block) : undefined;
  do {
    try {
      const m = JSON.parse(
        await readFile(
          new URL("../deployments/base-sepolia.json", import.meta.url),
          "utf8",
        ),
      );
      const result = await snapshot(client, m, previous);
      const tmp = new URL("events.tmp", out);
      await writeFile(tmp, JSON.stringify(result.events, null, 2));
      await rename(tmp, new URL("events.json", out));
      if (record) {
        const next = checkpoint(history, result);
        const temporary = new URL("history.tmp", out);
        await writeFile(temporary, JSON.stringify(next, null, 2));
        await rename(temporary, file);
        history = next;
      }
      previous = result.blockNumber;
      console.log(
        "Block",
        String(previous),
        "observations",
        result.events.length,
      );
    } catch (e) {
      console.error(e.shortMessage ?? e.message);
      if (process.argv.includes("--once")) process.exitCode = 1;
    }
    if (process.argv.includes("--once")) break;
    await delay(15000);
  } while (true);
}
