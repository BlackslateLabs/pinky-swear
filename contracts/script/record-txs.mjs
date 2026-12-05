#!/usr/bin/env node
/**
 * Records live transactions into deployments/, after checking each one on Base Sepolia itself.
 *
 *   node script/record-txs.mjs [--expect success|reverted] [--dry-run] <label> <hash> [<label> <hash> ...]
 *   node script/record-txs.mjs --broadcast <forge broadcast json> --step <name> [--prefix gate3] [--dry-run]
 *
 * For every hash it fetches the transaction and receipt from the PUBLIC chain (CHAIN_RPC, else
 * BASE_SEPOLIA_RPC_URL, else https://sepolia.base.org; never localhost), checks the chain id is 84532
 * and the receipt status is what was expected, and only then writes:
 *   - deployments/base-sepolia.json             txs[label] = hash, gate3TxStatus[label] = outcome
 *   - deployments/evidence/gate3-onchain/transactions.json   the tx + receipt, as fetched
 * A fork-only transaction doesn't exist on the public chain, so it can't be recorded by mistake.
 * All or nothing: if any hash fails a check, nothing is written. An existing label with the same hash
 * is skipped; an existing label with a different hash is an error (never overwritten).
 *
 * Labels: <prefix>.<step>[.<function>], e.g. gate3.a10-collect-capped-at-balance.collect, or
 * agent.c03-pay-supplier for the agent scene. --broadcast derives one label per transaction in a
 * forge broadcast file: <prefix>.<step>.<function name>.
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const DEPLOYMENTS = resolve(ROOT, 'deployments/base-sepolia.json')
const EVIDENCE = resolve(ROOT, 'deployments/evidence/gate3-onchain/transactions.json')
const CHAIN_ID = 84532
const OUTCOME = { success: 'success', reverted: 'reverted (refused, expected)' }

function fail(msg) {
  console.error(`record-txs: ${msg}`)
  process.exit(1)
}

// ------------------------------------------------------------------ arguments
const argv = process.argv.slice(2)
const opt = { expect: 'success', dryRun: false, prefix: 'gate3', broadcast: null, step: null }
const pairs = []
for (let i = 0; i < argv.length; i++) {
  const a = argv[i]
  if (a === '--expect') opt.expect = argv[++i]
  else if (a === '--dry-run') opt.dryRun = true
  else if (a === '--prefix') opt.prefix = argv[++i]
  else if (a === '--broadcast') opt.broadcast = argv[++i]
  else if (a === '--step') opt.step = argv[++i]
  else if (a.startsWith('--')) fail(`unknown option ${a}`)
  else pairs.push(a)
}
if (!(opt.expect in OUTCOME)) fail('--expect must be success or reverted')

/** @type {{label: string, hash: string}[]} */
let wanted = []
if (opt.broadcast) {
  if (!opt.step) fail('--broadcast needs --step <name>')
  const b = JSON.parse(readFileSync(opt.broadcast, 'utf8'))
  const seen = new Map()
  for (const t of b.transactions ?? []) {
    const fn = (t.function ?? 'tx').split('(')[0]
    const n = (seen.get(fn) ?? 0) + 1
    seen.set(fn, n)
    wanted.push({ label: `${opt.prefix}.${opt.step}.${fn}${n > 1 ? `-${n}` : ''}`, hash: t.hash })
  }
  if (!wanted.length) fail(`no transactions in ${opt.broadcast}`)
} else {
  if (!pairs.length || pairs.length % 2) fail('give <label> <hash> pairs (see the header of this script)')
  for (let i = 0; i < pairs.length; i += 2) wanted.push({ label: pairs[i], hash: pairs[i + 1] })
}
for (const w of wanted) {
  if (!/^[a-z0-9]+\.[a-z0-9-]+(\.[A-Za-z0-9_-]+)?$/.test(w.label)) fail(`bad label ${w.label}`)
  if (!/^0x[0-9a-fA-F]{64}$/.test(w.hash)) fail(`bad hash for ${w.label}: ${w.hash}`)
  w.hash = w.hash.toLowerCase()
}

// ------------------------------------------------------------------ chain
const rpcUrl = process.env.CHAIN_RPC || process.env.BASE_SEPOLIA_RPC_URL || 'https://sepolia.base.org'
if (/\/\/(127\.0\.0\.1|localhost|0\.0\.0\.0)[:/]/.test(rpcUrl)) fail(`refusing to verify against ${rpcUrl}: fork transactions are never recorded`)

let rpcId = 0
async function rpc(method, params) {
  for (let attempt = 0; ; attempt++) {
    try {
      const res = await fetch(rpcUrl, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: ++rpcId, method, params }),
      })
      const body = await res.json()
      if (body.error) throw new Error(`${method}: ${body.error.message}`)
      return body.result
    } catch (e) {
      if (attempt >= 4) throw e
      await new Promise((r) => setTimeout(r, 1000 * (attempt + 1)))
    }
  }
}

/** Receipt from the public chain, waiting up to ~40 s for it to show up there. */
async function receiptOf(hash) {
  for (let i = 0; i < 20; i++) {
    const r = await rpc('eth_getTransactionReceipt', [hash])
    if (r) return r
    await new Promise((res) => setTimeout(res, 2000))
  }
  return null
}

const chainId = Number(await rpc('eth_chainId', []))
if (chainId !== CHAIN_ID) fail(`${rpcUrl} is chain ${chainId}, not Base Sepolia (${CHAIN_ID})`)

// ------------------------------------------------------------------ files
function readJson(path) {
  const raw = readFileSync(path, 'utf8')
  return { crlf: raw.includes('\r\n'), newline: /\n$/.test(raw), data: JSON.parse(raw) }
}
function writeJson(path, f, indent) {
  let s = JSON.stringify(f.data, null, indent) + (f.newline ? '\n' : '')
  if (f.crlf) s = s.replace(/\n/g, '\r\n')
  writeFileSync(path, s)
}
const dep = readJson(DEPLOYMENTS)
const ev = readJson(EVIDENCE)
if (dep.data.chainId !== CHAIN_ID) fail(`${DEPLOYMENTS} is not for chain ${CHAIN_ID}`)
dep.data.txs ??= {}
dep.data.gate3TxStatus ??= {}

// ------------------------------------------------------------------ verify everything, then write
const toWrite = []
for (const w of wanted) {
  const have = dep.data.txs[w.label]
  if (have && have.toLowerCase() === w.hash) {
    console.log(`skip    ${w.label} (already recorded)`)
    continue
  }
  if (have) fail(`${w.label} is already recorded as ${have}; not overwriting with ${w.hash}`)
  const dupe = Object.entries(dep.data.txs).find(([, h]) => typeof h === 'string' && h.toLowerCase() === w.hash)
  if (dupe) fail(`${w.hash} is already recorded as ${dupe[0]}`)
  const [tx, rc] = [await rpc('eth_getTransactionByHash', [w.hash]), await receiptOf(w.hash)]
  if (!tx || !rc) fail(`${w.label}: ${w.hash} not found on Base Sepolia (a fork transaction?); nothing written`)
  const status = Number(rc.status)
  const got = status === 1 ? 'success' : 'reverted'
  if (got !== opt.expect) fail(`${w.label}: ${w.hash} ${got} on chain, expected ${opt.expect}; nothing written`)
  toWrite.push({
    ...w,
    outcome: OUTCOME[got],
    evidence: {
      hash: w.hash,
      from: tx.from,
      to: tx.to,
      input: tx.input,
      blockNumber: Number(rc.blockNumber),
      status,
      gasUsed: Number(rc.gasUsed),
      logs: rc.logs,
    },
  })
  console.log(`${opt.dryRun ? 'would  ' : 'record '} ${w.label} ${w.hash} ${got} block ${Number(rc.blockNumber)}`)
}

if (opt.dryRun || !toWrite.length) {
  console.log(opt.dryRun ? 'dry run: nothing written' : 'nothing new to record')
  process.exit(0)
}
for (const t of toWrite) {
  dep.data.txs[t.label] = t.hash
  dep.data.gate3TxStatus[t.label] = t.outcome
  ev.data[t.label] = t.evidence
}
writeJson(DEPLOYMENTS, dep, 2)
writeJson(EVIDENCE, ev, 1)
console.log(`recorded ${toWrite.length} tx(s) in deployments/base-sepolia.json and deployments/evidence/gate3-onchain/transactions.json`)
