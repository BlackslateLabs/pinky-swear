// Vercel function entry. The real handler is server/handler.ts, bundled with the sdk and viem into
// server/dist/simulate.mjs by `npm run build` (scripts/build-api.mjs). A bundle is needed because the
// handler imports ../../sdk and ../../deployments, which sit outside this project's root directory.
export { default } from "../server/dist/simulate.mjs";
