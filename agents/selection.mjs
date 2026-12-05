import { createPublicClient, getAddress, http } from "viem";
import { mkdir, writeFile } from "node:fs/promises";
import manifest from "../deployments/base-sepolia.json" with { type: "json" };
import abi from "../deployments/abi/CreditFacility.json" with { type: "json" };
import { underwrite, select } from "./index.ts";

const client = createPublicClient({
  transport: http("https://sepolia.base.org"),
});
if ((await client.getChainId()) !== 84532) throw Error("Expected Base Sepolia");
const block = await client.getBlock(
  process.argv[2] ? { blockNumber: BigInt(process.argv[2]) } : {},
);
const facility = getAddress(manifest.contracts.CreditFacility);
const supplier = getAddress(manifest.fixtures.supplier);
const token = getAddress(manifest.contracts.TestToken);
const read = (functionName, args = [2n]) =>
  client.readContract({
    address: facility,
    abi,
    functionName,
    args,
    blockNumber: block.number,
  });
const loan = await read("loan");
const [, cap] = await read("covenantOf");
if (
  getAddress(loan.account) !==
    getAddress(manifest.accounts.borrowerB.basicAccount) ||
  getAddress(loan.token) !== token ||
  !(await read("isAllowedRecipient", [2n, supplier]))
)
  throw Error("Loan 2 configuration mismatch");
const order = {
  revenue: "200000000",
  balance: "30000000",
  cost: "100000000",
  supplier,
  token,
};
const now = Number(loan.originatedAt);
const offers = underwrite(
  order,
  {
    verified: true,
    facility,
    token,
    allowedRecipients: [supplier],
    routineCap: String(cap),
    termSec: Number(loan.dueTime) - now,
    expiresAt: Number(loan.dueTime),
  },
  now,
);
const selection = select(order, offers, now);
const chosen = offers.find((o) => o.offerId === selection?.offerId);
if (
  chosen?.offerId !== "B" ||
  ["principal", "totalDue", "reserve"].some(
    (k) => BigInt(chosen[k]) !== loan[k],
  )
)
  throw Error("Selection differs from funded terms");
const evidence = {
  description:
    "Loan 2 replay. Order, starting cash and pricing are demo fixtures. Replay uses origination time and assumes offers expire at maturity. Supplier permission, cap and funded terms checked at the recorded block.",
  chainId: 84532,
  block: String(block.number),
  blockHash: block.hash,
  loanId: 2,
  decisionTime: now,
  order,
  offers,
  selection,
};
await mkdir(new URL("./evidence/", import.meta.url), { recursive: true });
await writeFile(
  new URL("./evidence/selection.json", import.meta.url),
  JSON.stringify(evidence, null, 2) + "\n",
);
console.log(evidence.block, selection);
