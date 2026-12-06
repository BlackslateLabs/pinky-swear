/**
 * POST /api/simulate: the "Try to break it" sandbox. GET /api/simulate: is the sandbox loan open?
 *
 * Security notes (read before changing anything here):
 *  - SIMULATION ONLY. Every request ends in an eth_call. No transaction is ever built for broadcast, and no
 *    relayer key exists on this server.
 *  - The borrower signature is made in memory, used for one eth_call and dropped. It is never returned,
 *    logged or stored, and the response carries no meta-tx.
 *  - The eth_call payload (which contains that signature) does reach the RPC provider. So the signature's
 *    deadline is short (120 s, see the sdk's SIMULATE_DEADLINE_SEC). Worst case, someone who captured it
 *    relays one ALLOWED payment to the team's own supplier fixture, within the loan's caps and reserve, and
 *    that only works while the signature is fresh and the loan's account nonce has not moved.
 *  - Only the BORROWER test key is on the server (BORROWER_SIGNER_PRIVATE_KEY). The owner and lender keys
 *    are never used here: the owner-escape and lender-collect presets are unsigned/permissionless calls.
 *  - Inputs are validated strictly (server/sandbox.ts) and requests are rate limited per IP, best effort and
 *    in memory (each serverless instance keeps its own count).
 *
 * Env: BORROWER_SIGNER_PRIVATE_KEY (required), SANDBOX_LOAN_ID (default 4), BASE_SEPOLIA_RPC_URL (optional).
 */
import type { IncomingMessage, ServerResponse } from "node:http";
import { createPinky } from "../../sdk/index.ts";
import deployments from "../../deployments/base-sepolia.json" with { type: "json" };
import { createLimiter, run, status, type Config, type Pinky, type Reply } from "../server/sandbox.ts";

type Req = IncomingMessage & { body?: unknown };

const postLimit = createLimiter(20, 60_000);
const getLimit = createLimiter(60, 60_000);

function config(): Config {
  const loanId = Number(process.env.SANDBOX_LOAN_ID ?? "4");
  if (!Number.isSafeInteger(loanId) || loanId <= 0) throw new Error("SANDBOX_LOAN_ID must be a positive integer");
  return {
    loanId,
    supplier: deployments.fixtures.supplier,
    newVendor: deployments.fixtures.newVendor,
    facility: deployments.contracts.CreditFacility,
    txs: deployments.txs,
  };
}

let client: Pinky | undefined;
function pinky(): Pinky {
  // Addresses are passed explicitly: the sdk's own file loader does not survive bundling.
  return (client ??= createPinky({ deployments }) as unknown as Pinky);
}

function send(res: ServerResponse, r: Reply, headers: Record<string, string> = {}) {
  res.statusCode = r.status;
  res.setHeader("content-type", "application/json; charset=utf-8");
  res.setHeader("cache-control", "no-store");
  for (const [k, v] of Object.entries(headers)) res.setHeader(k, v);
  res.end(JSON.stringify(r.body));
}

const fail = (status: number, error: string): Reply => ({ status, body: { ok: false, error } });

/** Vercel parses JSON bodies for us; the local dev middleware does not, so read the stream (capped) when needed. */
async function readBody(req: Req): Promise<unknown> {
  if (req.body !== undefined) return req.body;
  let size = 0;
  const chunks: Buffer[] = [];
  for await (const c of req) {
    size += (c as Buffer).length;
    if (size > 4096) throw new Error("body too large");
    chunks.push(c as Buffer);
  }
  return Buffer.concat(chunks).toString("utf8");
}

function clientIp(req: Req): string {
  const fwd = req.headers["x-forwarded-for"];
  const first = (Array.isArray(fwd) ? fwd[0] : fwd)?.split(",")[0]?.trim();
  return first || (req.headers["x-real-ip"] as string | undefined) || req.socket?.remoteAddress || "unknown";
}

export default async function handler(req: Req, res: ServerResponse): Promise<void> {
  try {
    if (req.method !== "GET" && req.method !== "POST") return send(res, fail(405, "use GET or POST"), { allow: "GET, POST" });
    if (!process.env.BORROWER_SIGNER_PRIVATE_KEY) return send(res, fail(503, "the sandbox is not configured yet"));
    if (!(req.method === "GET" ? getLimit : postLimit)(clientIp(req))) {
      return send(res, fail(429, "too many tries, wait a minute"), { "retry-after": "60" });
    }
    const cfg = config();
    if (req.method === "GET") return send(res, await status(pinky(), cfg));
    let body: unknown;
    try {
      body = await readBody(req);
    } catch {
      return send(res, fail(400, "could not read the request body"));
    }
    return send(res, await run(pinky(), cfg, body));
  } catch (err) {
    // Network trouble or an unexpected failure. Say nothing about internals (and never log keys or signatures).
    console.error("simulate failed:", err instanceof Error ? err.message.slice(0, 300) : "unknown error");
    return send(res, fail(502, "could not reach Base Sepolia just now, try again"));
  }
}
