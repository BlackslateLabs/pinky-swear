import { parseEventLogs, type Abi, type Address, type Hex, type Log } from 'viem'
import controllerAbi from '../../deployments/abi/Controller.json'
import facilityAbi from '../../deployments/abi/CreditFacility.json'
import tokenAbi from '../../deployments/abi/TestToken.json'
import { client } from './chain'
import { CONTRACTS, TXS } from './config'

/**
 * The payments feed: what each demo step did, straight from the chain.
 *
 * History comes from the hashes recorded in deployments/base-sepolia.json (`txs.gate3.*` for the runbook, `txs.agent.*` for the agent scene): each
 * receipt is fetched and its Controller / CreditFacility / TestToken events decoded. New activity
 * (e.g. an agent paying through the sdk) is picked up by tailing those contracts' logs while the
 * page is open. The public RPC allows eth_getLogs over 200 blocks at most, so history can't
 * come from a log scan.
 *
 * Titles for known steps are written here; amounts, recipients and record ids are always decoded
 * from the receipt, so the feed never claims what the chain doesn't show.
 */

const EVENTS_ABI = [...controllerAbi, ...facilityAbi, ...tokenAbi] as Abi

export type FeedEvent = {
  name: string
  args: Record<string, unknown>
  address: Address
}

export type FeedItem = {
  key: string
  /** Runbook step, e.g. "b05-pay-supplier"; null for activity seen live by the tail. */
  step: string | null
  hashes: Hex[]
  block: bigint
  time: number | null
  /** reverted = refused on chain. */
  status: 'success' | 'reverted'
  events: FeedEvent[]
}

/** What each runbook step was for. Refusals name the error the runbook checked before sending. */
export const STEP_TEXT: Record<string, { title: string; refusal?: string }> = {
  'b01-originate': { title: 'Lender funds loan 2 for account B' },
  'b02-unknown-recipient': {
    title: 'B tries to pay a recipient the loan never approved',
    refusal: 'RecipientNotAllowed',
  },
  'b03-direct-to-account-not-broadcaster': {
    title: "The old setup relayer tries to push B's payment straight to the account",
    refusal: 'account refused: not a broadcaster',
  },
  'b04-over-routine-cap': {
    title: 'B tries to pay 101, over the 100 routine cap',
    refusal: 'OverRoutineCap',
  },
  'b05-pay-supplier': { title: 'B pays the supplier 100' },
  'b06-breaks-reserve': {
    title: 'B tries to pay 1 more, which would break the 30 reserve',
    refusal: 'ReserveViolation',
  },
  'b07-sensitive-request': {
    title: 'B asks to pay a new vendor 25: held for the lender',
  },
  'b08-sensitive-cancel': { title: 'Lender cancels the held payment' },
  'b09-fixture-customer-pays': {
    title: 'Test customer pays B 200 (fixture, self-minted)',
  },
  'b10-overpay': {
    title: 'B tries to repay 111, more than it owes',
    refusal: 'ExceedsOutstanding',
  },
  'b11-repay': { title: 'B repays 110: loan 2 closed' },
  'b12-release-request': { title: "B's owner asks to remove the controller" },
  'b13-release-approved': {
    title: 'Controller removed from B straight away: loan repaid, rules off',
  },
  'a01-originate': { title: 'Lender funds loan 1 for account A' },
  'a02-pay-supplier': { title: 'A pays the supplier 100' },
  'a03-escape-request': {
    title: "A's owner asks to remove the controller: 24-hour wait",
  },
  'a04-fast-escape-refused': {
    title: 'A tries the fast way out through the controller',
    refusal: 'CovenantActive',
  },
  'a05-collect-while-active': {
    title: 'Collecting while loan 1 is still active',
    refusal: 'WrongState',
  },
  'a06-mark-escape': {
    title: 'Loan 1 defaults: the escape attempt is the trigger',
  },
  'a07-collect-before-recovery': {
    title: 'Collecting before the recovery request matures',
    refusal: 'SwitchNotActive',
  },
  'a08-spending-frozen': {
    title: 'A tries to spend after the default',
    refusal: 'WrongLoanState',
  },
  'a09-activate-recovery': {
    title: 'Recovery request matured: lender switches recovery on',
  },
  'a10-collect-capped-at-balance': { title: 'Lender collects what A has' },
  'a11-fixture-customer-pays': {
    title: 'Test customer pays A 200 (fixture, self-minted)',
  },
  'a12-collect-capped-at-debt': {
    title: 'Lender collects only what is still owed',
  },
  'a13-collect-after-close': {
    title: 'Collecting again after the debt is paid',
    refusal: 'WrongState',
  },
  'l3-supplier': { title: 'Agent pays the supplier 100 (loan 3)' },
  'l3-held-vendor': { title: 'Agent pays a new vendor 80: held for the lender' },
  'l3-repay': { title: 'Agent repays loan 3 in full: 110' },
  'a14-cancel-escape': { title: "A's owner withdraws the escape request" },
  'a15-originate-loan3': { title: 'Lender funds loan 3 for account A' },
  'a16-approve-held-payment': { title: 'Lender approves the held payment: it goes through' },
  'a17-cancel-held-payment': { title: 'Lender cancels the held payment' },
  'a18-fixture-customer-pays': {
    title: 'Test customer pays A 200 (fixture, self-minted)',
  },
  'a19-originate-sandbox-loan4': {
    title: 'Lender opens loan 4 on A: a sandbox loan for visitors to test payments against',
  },
  'a20-approved-vendor-still-not-routine': {
    title: 'A pays the vendor it just got approved for as a routine payment: still refused',
    refusal: 'RecipientNotAllowed',
  },
}

const watched = [CONTRACTS.controller, CONTRACTS.creditFacility, CONTRACTS.testToken].filter(Boolean) as Address[]

function decode(logs: Log[]): FeedEvent[] {
  const ours = logs.filter((l) => watched.some((w) => w.toLowerCase() === l.address.toLowerCase()))
  return parseEventLogs({ abi: EVENTS_ABI, logs: ours, strict: false }).map((e) => ({
    name: e.eventName as string,
    args: (e.args ?? {}) as Record<string, unknown>,
    address: e.address,
  }))
}

const blockTimes = new Map<bigint, Promise<number>>()
function blockTime(n: bigint): Promise<number> {
  let p = blockTimes.get(n)
  if (!p) {
    p = client.getBlock({ blockNumber: n }).then((b) => Number(b.timestamp))
    p.catch(() => blockTimes.delete(n))
    blockTimes.set(n, p)
  }
  return p
}

/** Recorded demo steps, grouped by runbook step (a step can be two transactions). */
export async function readHistory(): Promise<FeedItem[]> {
  const rows = TXS.filter((t) => /^(gate3|agent)\./.test(t.label)).map((t) => ({
    ...t,
    group: t.label.split('.').slice(0, 2).join('.'), // e.g. gate3.b07-sensitive-request
    step: t.label.split('.')[1],
  }))
  const receipts = await Promise.all(rows.map((r) => client.getTransactionReceipt({ hash: r.hash })))
  const byStep = new Map<string, FeedItem>()
  rows.forEach((r, i) => {
    const rc = receipts[i]
    const item = byStep.get(r.group) ?? {
      key: r.group,
      step: r.step,
      hashes: [],
      block: rc.blockNumber,
      time: null,
      status: 'success' as const,
      events: [],
    }
    item.hashes.push(r.hash)
    item.block = rc.blockNumber > item.block ? rc.blockNumber : item.block
    if (rc.status === 'reverted') item.status = 'reverted'
    item.events.push(...decode(rc.logs))
    byStep.set(r.group, item)
  })
  const items = [...byStep.values()]
  await Promise.all(items.map(async (it) => (it.time = await blockTime(it.block))))
  return items
}

const TAIL_MAX = 200n // public RPC eth_getLogs range limit

/**
 * New activity on our contracts since `from` (inclusive), up to the latest block.
 * Returns the items and the next block to read from. Only looks back TAIL_MAX blocks at most.
 */
export async function readTail(from: bigint | null): Promise<{ items: FeedItem[]; next: bigint }> {
  const latest = await client.getBlockNumber()
  let start = from ?? latest
  if (latest - start >= TAIL_MAX) start = latest - TAIL_MAX + 1n
  if (start > latest) return { items: [], next: start }
  const logs = await client.getLogs({
    address: watched,
    fromBlock: start,
    toBlock: latest,
  })
  const byTx = new Map<Hex, Log[]>()
  for (const l of logs) if (l.transactionHash) byTx.set(l.transactionHash, [...(byTx.get(l.transactionHash) ?? []), l])
  const items: FeedItem[] = []
  for (const [hash, ls] of byTx) {
    const block = ls[0].blockNumber ?? latest
    items.push({
      key: hash,
      step: null,
      hashes: [hash],
      block,
      time: await blockTime(block),
      status: 'success',
      events: decode(ls),
    })
  }
  return { items, next: latest + 1n }
}
