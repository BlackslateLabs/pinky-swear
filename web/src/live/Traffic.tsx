import { useEffect, useRef, useState } from 'react'
import { BASESCAN, CONTRACTS, POLL_MS } from '../config'
import { readHistory, readTail, STEP_TEXT, type FeedEvent, type FeedItem } from '../feed'
import { amount, ist, short } from '../format'
import { usePoll } from '../hooks'
import { Addr, Pill, Section } from './bits'

const usd = (v: unknown) => amount(BigInt(v as bigint), 6, 'pUSD')
const ZERO = '0x0000000000000000000000000000000000000000'

/** One decoded event as a plain sentence; null for events that only repeat another line. */
function eventLine(e: FeedEvent) {
  const a = e.args
  switch (e.name) {
    case 'LoanOriginated':
      return (
        <>
          loan {String(a.loanId)}: {usd(a.principal)} to <Addr a={a.account as string} />, {usd(a.totalDue)} due {ist(Number(a.dueTime))}
        </>
      )
    case 'PaymentRelayed':
      return (
        <>
          paid {usd(a.amount)} to <Addr a={a.recipient as string} /> · account record #{String(a.bloxTxId)}
        </>
      )
    case 'SensitiveRequested':
      return (
        <>
          held for the lender: {usd(a.amount)} to <Addr a={a.recipient as string} /> · record #{String(a.bloxTxId)}
        </>
      )
    case 'SensitiveResolved':
      return (
        <>
          {a.approved ? 'lender approved' : 'lender cancelled'} record #{String(a.bloxTxId)}
        </>
      )
    case 'Repaid':
      return (
        <>
          repaid {usd(a.amount)} · {usd(a.outstanding)} still owed
        </>
      )
    case 'Collected':
      return (
        <>
          collected {usd(a.amount)} · {usd(a.outstanding)} still owed
        </>
      )
    case 'Defaulted':
      return (
        <>
          loan {String(a.loanId)} defaulted: {Number(a.reason) === 2 ? 'escape attempt' : 'overdue'}
        </>
      )
    case 'Closed':
      return <>loan {String(a.loanId)} closed</>
    case 'Transfer':
      return String(a.from).toLowerCase() === ZERO ? (
        <>
          minted {usd(a.value)} to <Addr a={a.to as string} />
        </>
      ) : null
    default:
      return null
  }
}

/** Title for activity the tail picked up live (not a recorded runbook step). */
function liveTitle(it: FeedItem): string {
  const names = new Set(it.events.map((e) => e.name))
  if (names.has('LoanOriginated')) return 'New loan funded'
  if (names.has('Repaid')) return 'Repayment'
  if (names.has('PaymentRelayed')) return 'Payment relayed through the controller'
  if (names.has('SensitiveRequested')) return 'Payment held for the lender'
  if (names.has('SensitiveResolved')) return 'Lender resolved a held payment'
  if (names.has('Collected')) return 'Lender collected'
  if (names.has('Defaulted')) return 'Loan defaulted'
  return 'Activity on the loan contracts'
}

function Item({ it }: { it: FeedItem }) {
  const text = it.step ? STEP_TEXT[it.step] : undefined
  const refused = it.status === 'reverted'
  const held = !refused && it.events.some((e) => e.name === 'SensitiveRequested')
  const lines = it.events.map(eventLine).filter(Boolean)
  return (
    <li className={`feed-item${refused ? ' is-refused' : ''}${it.step ? '' : ' is-live'}`}>
      <div className="feed-head">
        {refused ? <Pill tone="bad">refused</Pill> : held ? <Pill tone="hot">held</Pill> : <Pill tone="ok">done</Pill>}
        <span className="feed-title">{text?.title ?? liveTitle(it)}</span>
        {!it.step && <Pill>live</Pill>}
      </div>
      <div className="feed-body">
        {refused && (
          <div>
            reverted on chain{text?.refusal ? `: ${text.refusal}` : ''}
            <span className="dim"> (reason checked with eth_call before sending)</span>
          </div>
        )}
        {lines.map((l, i) => (
          <div key={i}>{l}</div>
        ))}
        {!refused && lines.length === 0 && <div className="dim">governance on the account; no payment events</div>}
        <div className="feed-meta dim">
          {it.time ? ist(it.time) : `block ${it.block}`} ·{' '}
          {it.hashes.map((h, i) => (
            <a key={h} href={`${BASESCAN}/tx/${h}`} target="_blank" rel="noreferrer">
              {i > 0 ? ' + ' : ''}
              {short(h, 6)}
            </a>
          ))}
        </div>
      </div>
    </li>
  )
}

/** Live activity on our contracts since the page opened (eth_getLogs, 200-block windows). */
function useTail(known: Set<string>) {
  const [items, setItems] = useState<FeedItem[]>([])
  const next = useRef<bigint | null>(null)
  useEffect(() => {
    if (!CONTRACTS.controller) return
    let alive = true
    const tick = async () => {
      try {
        const r = await readTail(next.current)
        next.current = r.next
        if (alive && r.items.length) setItems((xs) => [...r.items, ...xs])
      } catch {
        // keep the cursor; the next poll retries the same window
      }
    }
    void tick()
    const t = setInterval(tick, POLL_MS)
    return () => {
      alive = false
      clearInterval(t)
    }
  }, [])
  return items.filter((it) => !it.hashes.some((h) => known.has(h.toLowerCase())))
}

/** Every demo step and live payment, newest first: done, held for the lender, or refused. */
export function Traffic() {
  const history = usePoll(readHistory, null, 2000)
  const known = new Set((history.data ?? []).flatMap((i) => i.hashes.map((h) => h.toLowerCase())))
  const tail = useTail(known)
  if (!CONTRACTS.controller) return null
  const all = [...tail, ...(history.data ?? [])].sort((a, b) => (a.block === b.block ? 0 : a.block < b.block ? 1 : -1))
  const refused = all.filter((i) => i.status === 'reverted').length
  return (
    <Section title="payments">
      {history.error && !history.data && <Pill tone="bad">couldn’t read the demo transactions: {history.error}</Pill>}
      {!history.data && !history.error && <div className="dim">reading the demo transactions…</div>}
      {history.data && (
        <>
          <div className="dim feed-sum">
            {all.length} steps on Base Sepolia · {refused} refused by the contracts · newest first
          </div>
          <ol className="feed">
            {all.map((it) => (
              <Item key={it.key} it={it} />
            ))}
          </ol>
        </>
      )}
    </Section>
  )
}
