// Bundles server/handler.ts (+ ../sdk, ../deployments, viem, @bloxchain/sdk) into server/dist/simulate.mjs,
// the file api/simulate.ts re-exports. Run by `npm run build`, and by the dev server (see vite.config.ts).
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const here = (p) => fileURLToPath(new URL(p, import.meta.url));

export async function buildApi() {
  await build({
    entryPoints: [here("../server/handler.ts")],
    outfile: here("../server/dist/simulate.mjs"),
    bundle: true,
    platform: "node",
    format: "esm",
    target: "node20",
    // The sdk lives outside web/ and has no node_modules on the host: resolve its imports from web's.
    nodePaths: [here("../node_modules")],
    // viem and the Bloxchain sdk are CommonJS/ESM mixes that call require(); give the ESM bundle one.
    banner: { js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);" },
    logLevel: "warning",
  });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await buildApi();
