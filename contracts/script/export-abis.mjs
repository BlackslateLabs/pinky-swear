// Writes deployments/abi/<Contract>.json from forge's out/ (run `forge build` first).
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const out = join(here, "..", "out");
const dest = join(here, "..", "..", "deployments", "abi");
mkdirSync(dest, { recursive: true });
for (const name of ["TestToken", "CreditFacility", "Controller", "RecoverySwitch"]) {
  const artifact = JSON.parse(readFileSync(join(out, `${name}.sol`, `${name}.json`), "utf8"));
  writeFileSync(join(dest, `${name}.json`), JSON.stringify(artifact.abi, null, 2) + "\n");
  console.log(`${name}: ${artifact.abi.length} entries`);
}
