import { mkdir, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { chooseOffer } from "./offer-model.mjs";
import { loan3DecisionPath, loan3Fixture } from "./loan3.mjs";

const [output] = process.argv.slice(2);
const path = output ? resolve(output) : fileURLToPath(loan3DecisionPath);
const fixture = loan3Fixture(Math.floor(Date.now() / 1000));
const selection = await chooseOffer(
  fixture.order, fixture.offers, fixture.decisionTime, fixture.heldCost,
);
if (!selection) throw Error("No eligible offer for the planned Loan 3 fixture");
const selected = fixture.offers.find((offer) => offer.offerId === selection.offerId);
await mkdir(dirname(path), { recursive: true });
await writeFile(path, JSON.stringify({ ...fixture, selection }, null, 2) + "\n", {
  flag: "wx",
});
console.log("Saved planned Loan 3 decision", {
  offerId: selection.offerId,
  modelDriven: selection.modelDriven,
  provider: selection.provider,
  model: selection.model,
  fallback: selection.fallback,
  attempts: selection.attempts,
  totalDue: selected.totalDue,
  reserve: selected.reserve,
});
