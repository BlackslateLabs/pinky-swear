import accountAbi from "@bloxchain/contracts/abi/BasicAccount.abi.json" with { type: "json" };
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { createPublicClient, getAddress, http, toHex } from "viem";
import { createPinky } from "../sdk/index.ts";
import m from "../deployments/base-sepolia.json" with { type: "json" };
import { payment } from "./index.ts";

const [step = "status", mode = "fork"] = process.argv.slice(2);
if (
  !["status", "supplier", "refusal", "review", "repay"].includes(step) ||
  !["fork", "live"].includes(mode)
)
  throw Error(
    "Expected status, supplier, refusal, review or repay and fork or live",
  );
const rpcUrl =
  mode === "live" ? "https://sepolia.base.org" : "http://127.0.0.1:18546";
const client = createPublicClient({ transport: http(rpcUrl) });
if ((await client.getChainId()) !== 84532) throw Error("Wrong network");
if (
  mode === "fork" &&
  !String(await client.request({ method: "web3_clientVersion" }))
    .toLowerCase()
    .includes("anvil")
)
  throw Error("Expected Anvil");
// Refresh the local block clock before creating a time-limited signature on an idle fork.
if (mode === "fork" && step !== "status") {
  for (const address of [m.roles.borrowerSigner, m.roles.lender]) {
    if ((await client.getBalance({ address })) < 10n ** 17n) {
      await client.request({
        method: "anvil_setBalance",
        params: [address, toHex(10n ** 18n)],
      });
    }
  }
  await client.request({ method: "evm_mine" });
}
const sdk = createPinky({ rpcUrl });
const loan = await sdk.readLoan(3);
const account = getAddress(m.accounts.borrowerA.basicAccount);
const supplier = getAddress(m.fixtures.supplier),
  vendor = getAddress(m.fixtures.newVendor);
const dir = new URL("./out/" + mode + "/", import.meta.url);
const path = (name) => new URL(name + ".json", dir);
const saved = async (name) => JSON.parse(await readFile(path(name), "utf8"));
console.log(
  mode,
  "Loan 3",
  loan.state,
  "balance",
  String(loan.accountBalance),
  "outstanding",
  String(loan.outstanding),
);
if (step === "status") process.exit(0);
if (
  loan.account !== account ||
  loan.token !== sdk.addresses.token ||
  loan.state !== "ACTIVE" ||
  loan.principal !== 100000000n ||
  loan.totalDue !== 110000000n ||
  loan.reserve !== 30000000n ||
  loan.routineCap !== 100000000n ||
  !(await sdk.isAllowedRecipient(3, supplier)) ||
  (await sdk.isAllowedRecipient(3, vendor))
)
  throw Error("Unexpected loan or recipient policy");
const replay = JSON.parse(
  await readFile(new URL("./evidence/selection.json", import.meta.url), "utf8"),
);
const terms = replay.offers.find((o) => o.offerId === replay.selection.offerId);
if (
  replay.order.supplier !== supplier ||
  terms.token !== loan.token ||
  terms.facility !== sdk.addresses.facility ||
  replay.order.cost !== "100000000"
)
  throw Error("Replay fixture mismatch");
// Loan 3 uses a separate fixture from the historical Loan 2 selection.
const replacementCost = 80000000n;
const prior = { refusal: "supplier", review: "refusal", repay: "review" }[step];
if (prior) {
  const result = await saved(prior);
  if (!result.verified) throw Error("Check prior step before continuing");
  if (
    result.txHash &&
    (await client.getTransactionReceipt({ hash: result.txHash })).status !==
      "success"
  )
    throw Error("Prior transaction failed");
}
let intent;
if (step === "supplier") {
  const cost = BigInt(replay.order.cost) + replacementCost;
  const openingCash = loan.accountBalance - loan.principal;
  if (openingCash >= cost || loan.accountBalance - loan.reserve < cost)
    throw Error("Fixture no longer demonstrates a loan-funded order");
  console.log("Loan 3 demo fixture, base units", {
    openingCash: String(openingCash),
    cost: String(cost),
    fundedSpendable: String(loan.accountBalance - loan.reserve),
    modelDriven: false,
  });
  intent = payment(replay.order, terms, 3, String(loan.accountBalance), true);
} else if (step === "repay") {
  const review = await saved("review");
  const request = await client.readContract({
    address: account,
    account: m.roles.lender,
    abi: accountAbi,
    functionName: "getTransaction",
    args: [BigInt(review.bloxTxId)],
  });
  // BasicAccount records end in CANCELLED (4) or COMPLETED (5).
  const status = Number(request.status);
  if (status !== 4 && status !== 5)
    throw Error("Wait for confirmed lender approval or cancellation");
  if (loan.accountBalance < loan.outstanding)
    throw Error("Insufficient balance for repayment. Check the fixture top-up.");
  intent = {
    loanId: 3,
    recipient: sdk.addresses.facility,
    amount: String(loan.outstanding),
  };
} else
  intent = {
    loanId: 3,
    recipient: vendor,
    amount: String(replacementCost),
    review: step === "review",
  };
await mkdir(dir, { recursive: true });
// Reserve the step before signing. An interrupted run requires receipt reconciliation.
await writeFile(path(step), JSON.stringify({ intent, verified: false }), {
  flag: "wx",
});
let result;
try {
  result = await sdk.pay(intent);
} catch {
  // SDK exceptions can contain signed payloads. The reservation prevents replay.
  throw Error(
    "Payment outcome unknown. Check receipts and pending records before retrying.",
  );
}
if (result.status === "PENDING_REVIEW") {
  console.log("agent." + step, {
    status: result.status,
    txHash: result.txHash,
    bloxTxId: result.bloxTxId,
    registered: result.registered,
  });
  if (!result.registered)
    console.warn(
      "Review is pending on the account. Registration unconfirmed. Verify using the record ID.",
    );
} else {
  console.log("agent." + step, result);
}
const expected = {
  supplier: "COMPLETED",
  refusal: "REFUSED",
  review: "PENDING_REVIEW",
  repay: "COMPLETED",
}[step];
const record = {
  ...result,
  ...(result.status === "PENDING_REVIEW" ? { registerError: undefined } : {}),
  intent,
  balance: String(loan.accountBalance),
  verified: false,
};
await writeFile(path(step), JSON.stringify(record, null, 2));
if (
  result.status !== expected ||
  (step === "refusal" && !result.reason.includes("RecipientNotAllowed"))
)
  throw Error("Unexpected payment outcome");
if (step === "repay") {
  const after = await sdk.readLoan(3);
  if (after.state !== "REPAID" || after.outstanding !== 0n)
    throw Error("Repayment unconfirmed");
}
await writeFile(
  path(step),
  JSON.stringify({ ...record, verified: true }, null, 2),
);
