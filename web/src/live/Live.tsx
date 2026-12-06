import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { readLoans, readReceipts, readSnapshot, type AccountState, type LoansSnapshot } from '../chain'
import { ACCOUNTS, CONTRACTS, POLL_MS, CONTRACT_ROWS, LOAN_STATE, REPO_URL, ROLES, TXS } from '../config'
import { ago, amount, countdown, ist, short } from '../format'
import { useHash, useNow, usePoll } from '../hooks'
import { Addr, LockThread, Pill, Row, Section } from './bits'
import { Roles } from './Roles'
import { Sandbox } from './Sandbox'
import { Traffic } from './Traffic'
import { Decision } from './Decision'

type Tone = 'hot' | 'ok' | 'dim' | 'bad'

/** What to show for a Bloxchain request, from its on-chain status and release time. */
function lockLabel(status: string, releaseTime: number, now: number): { big: string; tone: Tone } {
  if (status === 'PENDING') {
    const c = countdown(releaseTime - now)
    return c ? { big: c, tone: 'hot' } : { big: 'matured', tone: 'ok' }
  }
  if (status === 'COMPLETED') return { big: 'executed', tone: 'ok' }
  if (status === 'CANCELLED' || status === 'FAILED') return { big: status.toLowerCase(), tone: 'bad' }
  return { big: status.toLowerCase(), tone: 'dim' }
}

function RecoveryRequest({ st, txId, loanId, now, main }: { st: AccountState; txId: number; loanId: number; now: number; main: boolean }) {
  const rec = st.records.find((r) => r.txId === txId)
  if (!rec)
    return (
      <div className={main ? 'req main' : 'req'}>
        <Pill tone="bad">request #{txId} not on chain</Pill>
      </div>
    )
  const sw = CONTRACTS.recoverySwitch?.toLowerCase()
  const matches = rec.activateLoanId === loanId && rec.target.toLowerCase() === sw
  const { big, tone } = lockLabel(rec.status, rec.releaseTime, now)
  const meta = (
    <span className="meta">
      loan {loanId} · #{txId} · {rec.status}
      {!matches && <Pill tone="bad">differs from deployments file</Pill>}
    </span>
  )
  if (!main)
    return (
      <div className="req">
        {meta}
        <span className={`t-${tone} mono`}>{big}</span>
      </div>
    )
  return (
    <div className="req main">
      <div className={`big t-${tone}`}>{big}</div>
      <LockThread start={rec.releaseTime - st.timelockSec} end={rec.releaseTime} now={now} />
      {meta}
      <span className="meta">unlocks {ist(rec.releaseTime)}</span>
    </div>
  )
}

/** Facility loan states (LOAN_STATE indices) for one account's loans. */
function loanStatesOf(st: AccountState, loans: LoansSnapshot | undefined): number[] {
  return (loans?.loans ?? [])
    .filter((l) => l.account.address === st.cfg.address && l.facility && !('error' in l.facility))
    .map((l) => (l.facility as { loan: { state: number } }).loan.state)
}

function Relayer({ st, loans }: { st: AccountState; loans: LoansSnapshot | undefined }) {
  const ctl = CONTRACTS.controller
  const names = st.broadcasters.map((b) => <Addr key={b} a={b} />)
  if (!ctl) return <>{names}</>
  const soleController = st.broadcasters.length === 1 && st.broadcasters[0].toLowerCase() === ctl.toLowerCase()
  if (soleController)
    return (
      <>
        {names}
        <Pill tone="ok">controller only</Pill>
      </>
    )
  // Without the controller: fine once every loan on the account is settled (REPAID 2 / CLOSED 4).
  const states = loanStatesOf(st, loans)
  const live = states.some((s) => s === 1 || s === 3)
  const settled = states.some((s) => s === 2 || s === 4)
  return (
    <>
      {names}
      {settled && !live ? (
        // Read from the chain: the lender left the creditor role AND the allowance to the facility is 0.
        st.facilityAllowance === 0n && !st.lenderIsCreditor ? (
          <Pill tone="ok">fully released · no lender access</Pill>
        ) : (
          <>
            <Pill tone="ok">controller removed · loan repaid</Pill>
            <span className="dim" title="Checked against the contracts: collect needs a defaulted loan, and a new loan needs the owner to re-adopt the controller.">
              the lender's role and allowance remain, but can't reach funds without the owner
            </span>
          </>
        )
      ) : (
        <Pill tone="hot">{live ? 'controller missing during a loan' : 'controller not adopted'}</Pill>
      )}
    </>
  )
}

function AccountCard({ st, now, loans }: { st: AccountState; now: number; loans: LoansSnapshot | undefined }) {
  const { cfg } = st
  const escapes = st.records.filter((r) => r.isEscape)
  return (
    <article className="card">
      <header>
        <span className="letter">{cfg.letter}</span>
        <div>
          <Addr a={cfg.address} name={null} />
          <div className="dim">{cfg.purpose}</div>
        </div>
      </header>

      {escapes.map((r) => (
        <Pill key={r.txId} tone="bad">
          escape attempt · #{r.txId} ·{' '}
          {countdown(r.releaseTime - now) ? `could complete in ${countdown(r.releaseTime - now)}` : 'could complete now'}
        </Pill>
      ))}

      <RecoveryRequest st={st} txId={cfg.recovery.txId} loanId={cfg.recovery.loanId} now={now} main />
      {cfg.spares.length > 0 && (
        <div className="spares">
          {cfg.spares.map((s) => (
            <RecoveryRequest key={s.txId} st={st} txId={s.txId} loanId={s.loanId} now={now} main={false} />
          ))}
        </div>
      )}

      <div className="facts">
        <Row k="relayer">
          <Relayer st={st} loans={loans} />
        </Row>
        <Row k="owner">
          <Addr a={st.owner} />
        </Row>
        <Row k="recovery">
          <Addr a={st.recovery} />
        </Row>
        <Row k="time lock">{st.timelockSec % 3600 === 0 ? `${st.timelockSec / 3600}h` : `${st.timelockSec}s`}</Row>
        <Row k="pending">{st.pendingIds.length ? st.pendingIds.map((i) => `#${i}`).join(' ') : 'none'}</Row>
        <Row k="factory">
          {st.isOfficialClone ? <Pill tone="ok">official clone</Pill> : <Pill tone="bad">not a factory clone</Pill>}
          <span className="dim">v{st.protocolVersion}</span>
        </Row>
      </div>
    </article>
  )
}

function Loans({ data, now }: { data: LoansSnapshot; now: number }) {
  const tok = data.token && !('error' in data.token) ? data.token : null
  const fmt = (v: bigint) => (tok ? amount(v, tok.decimals, tok.symbol) : v.toString())
  return (
    <>
      {!CONTRACTS.creditFacility && <Pill>CreditFacility not deployed yet</Pill>}
      <div className="table" role="table">
        <div className="tr th" role="row">
          <span role="columnheader">loan</span>
          <span role="columnheader">acct</span>
          <span role="columnheader">switch</span>
          <span role="columnheader">state</span>
          <span role="columnheader">owes</span>
        </div>
        {data.loans.map((l) => {
          const f = l.facility
          let state: ReactNode = <span className="dim">—</span>
          let owes: ReactNode = <span className="dim">—</span>
          if (f && 'error' in f) state = <Pill tone="bad">read failed</Pill>
          else if (f) {
            const name = f.loan.state === 0 ? 'not funded yet' : (LOAN_STATE[f.loan.state] ?? `state ${f.loan.state}`)
            state = (
              <span className={f.loan.state === 0 ? 'dim' : undefined}>
                {name.toLowerCase()}
                {f.loan.state === 1 && f.loan.dueTime > 0 && (
                  <span className="dim"> · due {countdown(f.loan.dueTime - now) ?? 'now'}</span>
                )}
              </span>
            )
            owes = fmt(f.outstanding)
          }
          return (
            <div className="tr" role="row" key={l.loanId}>
              <span role="cell">{l.loanId}</span>
              <span role="cell">{l.account.letter}</span>
              <span role="cell">
                {l.switchActivatedAt ? <Pill tone="hot">on · {ist(l.switchActivatedAt)}</Pill> : <span className="dim">off</span>}
              </span>
              <span role="cell">{state}</span>
              <span role="cell">{owes}</span>
            </div>
          )
        })}
      </div>
      {data.token && 'error' in data.token && <Pill tone="bad">TestToken read failed</Pill>}
      {tok && (
        <div className="facts">
          {ACCOUNTS.map((a) => (
            <Row key={a.key} k={`balance ${a.letter}`}>
              {fmt(tok.balances[a.address] ?? 0n)}
            </Row>
          ))}
        </div>
      )}
    </>
  )
}

const RECEIPT: Record<string, { tone: Tone; text: string }> = {
  success: { tone: 'ok', text: 'landed' },
  reverted: { tone: 'bad', text: 'reverted' },
  l1: { tone: 'dim', text: 'Sepolia L1' },
  unknown: { tone: 'dim', text: '?' },
}

type PageId = '' | 'agent' | 'payments' | 'loans' | 'sandbox' | 'rules' | 'evidence'

/** The live site's pages, in story order. `''` is the accounts overview at #live. */
const PAGES: { id: PageId; tab: string; title: string; lede?: string; single?: boolean }[] = [
  { id: '', tab: 'accounts', title: 'live.' },
  {
    id: 'agent',
    tab: 'agent’s choice',
    title: 'The agent’s choice',
    lede: 'Before loan 3 was funded, the borrower agent compared the offers. A deterministic filter decides which offers are safe; a model picks among them, and never touches a key. The check below compares the funded loan with the choice.',
    single: true,
  },
  {
    id: 'payments',
    tab: 'payments',
    title: 'Payments',
    lede: 'Every step of the demo, newest first, decoded from Base Sepolia receipts: done, held for the lender, or refused by the contracts. New activity appears here live while the page is open.',
    single: true,
  },
  {
    id: 'loans',
    tab: 'loans',
    title: 'Loans',
    lede: 'Each loan as the CreditFacility reports it right now: its state, whether the lender’s recovery switch is on, and what is still owed.',
    single: true,
  },
  { id: 'sandbox', tab: 'try to break it', title: 'Try to break it', single: true },
  { id: 'rules', tab: 'who can do what', title: 'Who can do what', single: true },
  {
    id: 'evidence',
    tab: 'evidence',
    title: 'Evidence',
    lede: 'Every transaction the README cites, with its receipt checked live, plus the contracts and role wallets from deployments/base-sepolia.json.',
  },
]

/** Where each overview tile leads, with one line on what is there. */
const TOUR: { id: PageId; text: string }[] = [
  { id: 'agent', text: 'Two loan offers, the one a model picked, and why.' },
  { id: 'payments', text: 'Every payment and refusal, decoded from the chain.' },
  { id: 'loans', text: 'Each loan’s state and what is still owed.' },
  { id: 'sandbox', text: 'Sign a payment as the agent and see what the Controller says.' },
  { id: 'rules', text: 'Every role and grant on account A, read at a pinned block.' },
  { id: 'evidence', text: 'Each cited transaction, its receipt checked live.' },
]

const href = (id: PageId) => (id ? `#live/${id}` : '#live')

/** Tab bar with a sliding underline under the active tab. */
function Tabs({ page }: { page: PageId }) {
  const nav = useRef<HTMLElement>(null)
  const [bar, setBar] = useState<{ left: number; width: number } | null>(null)
  useLayoutEffect(() => {
    const measure = () => {
      const el = nav.current?.querySelector<HTMLElement>('a[aria-current="page"]')
      if (!el) return
      setBar({ left: el.offsetLeft, width: el.offsetWidth })
      el.scrollIntoView({ block: 'nearest', inline: 'nearest' })
    }
    measure()
    window.addEventListener('resize', measure)
    void document.fonts?.ready.then(measure)
    return () => window.removeEventListener('resize', measure)
  }, [page])
  return (
    <nav className="tabs" ref={nav} aria-label="live pages">
      {PAGES.map((p) => (
        <a key={p.id || 'accounts'} href={href(p.id)} aria-current={p.id === page ? 'page' : undefined}>
          {p.tab}
        </a>
      ))}
      {bar && <i className="tabs-bar" style={{ transform: `translateX(${bar.left}px)`, width: bar.width }} />}
    </nav>
  )
}

export default function Live() {
  const hash = useHash()
  const sub = hash.split('/')[1] ?? ''
  const page: PageId = PAGES.some((p) => p.id === sub) ? (sub as PageId) : ''

  // Every read lives here, so switching pages never restarts a poll or drops the live payment feed.
  const snap = usePoll(readSnapshot)
  const loans = usePoll(readLoans, POLL_MS, 1500)
  const receipts = usePoll(readReceipts, null, 3000)
  const now = useNow()

  useEffect(() => {
    window.scrollTo(0, 0)
  }, [page])

  const ok = snap.data && !snap.error
  let status: string
  if (snap.data) status = `block ${snap.data.blockNumber.toString()} · read ${ago(now * 1000 - (snap.updatedAt ?? 0))}`
  else status = snap.error ? 'can’t reach Base Sepolia, retrying' : 'reading Base Sepolia…'

  const idx = PAGES.findIndex((p) => p.id === page)
  const next = PAGES[idx + 1]

  // All pages stay mounted and only the active one is shown: state (sandbox verdicts, the live feed) survives a tab switch.
  const show = (id: PageId, body: ReactNode) => {
    const p = PAGES.find((x) => x.id === id)!
    return (
      <div className={`page${p.single ? ' single' : ''}${id === page ? ' on' : ''}`} key={id || 'accounts'} hidden={id !== page}>
        {id !== '' && (
          <div className="page-head">
            <h1>{p.title}</h1>
            {p.lede && <p className="lede">{p.lede}</p>}
          </div>
        )}
        {body}
      </div>
    )
  }

  return (
    <div className="live">
      <header className="bar">
        <a className="mark" href="#">
          pinky<b>-</b>swear
        </a>
        <Tabs page={page} />
        <span className={`bar-status ${ok ? 'ok' : snap.error ? 'bad' : ''}`} title={status}>
          <i />
          {snap.data ? `#${snap.data.blockNumber.toString()}` : '…'}
        </span>
        <a className="bar-home" href="#">
          home
        </a>
      </header>

      <main>
        {show(
          '',
          <>
            <div className="hero">
              <h1>
                live<b>.</b>
              </h1>
              <div className={`status ${ok ? 'ok' : snap.error ? 'bad' : ''}`} aria-live="polite">
                <i />
                {status}
              </div>
              {snap.error && snap.data && <div className="err">RPC error, showing last read: {snap.error}</div>}
              {snap.error && !snap.data && <div className="err">{snap.error}</div>}
            </div>

            <div className="cards">
              {snap.data
                ? snap.data.accounts.map((st) => <AccountCard key={st.cfg.key} st={st} now={now} loans={loans.data} />)
                : ACCOUNTS.map((a) => (
                    <article className="card ghost" key={a.key}>
                      <header>
                        <span className="letter">{a.letter}</span>
                        <Addr a={a.address} name={null} />
                      </header>
                    </article>
                  ))}
            </div>

            <Section title="explore">
              <div className="tour">
                {TOUR.map((t) => (
                  <a key={t.id} href={href(t.id)} className="tour-tile">
                    <b>{PAGES.find((p) => p.id === t.id)!.tab}</b>
                    <span>{t.text}</span>
                    <i aria-hidden>→</i>
                  </a>
                ))}
              </div>
            </Section>
          </>,
        )}

        {show('agent', <Decision loans={loans.data} />)}

        {show('payments', <Traffic />)}

        {show(
          'loans',
          <Section title="loans">
            {loans.data ? <Loans data={loans.data} now={now} /> : <div className="dim">{loans.error ?? 'reading…'}</div>}
          </Section>,
        )}

        {show('sandbox', <Sandbox />)}

        {show('rules', <Roles />)}

        {show(
          'evidence',
          <>
            <Section title="transactions">
              <div className="facts">
                {TXS.map((t) => {
                  const r = receipts.data?.[t.hash]
                  return (
                    <Row key={t.label} k={t.label}>
                      <a className="addr" href={t.url} target="_blank" rel="noreferrer" title={t.hash}>
                        <code>{short(t.hash, 6)}</code>
                      </a>
                      {r && <Pill tone={RECEIPT[r].tone}>{RECEIPT[r].text}</Pill>}
                    </Row>
                  )
                })}
              </div>
            </Section>

            <Section title="contracts">
              <div className="facts">
                {CONTRACT_ROWS.map((c) => (
                  <Row key={c.label} k={c.label}>
                    {c.address ? <Addr a={c.address} name={null} /> : <Pill>not deployed yet</Pill>}
                  </Row>
                ))}
              </div>
            </Section>

            <Section title="roles">
              <div className="facts">
                {ROLES.map((r) => (
                  <Row key={r.key} k={r.label}>
                    <Addr a={r.address} name={null} />
                  </Row>
                ))}
              </div>
            </Section>
          </>,
        )}

        {next && (
          <a className="next" href={href(next.id)} key={`next-${page}`}>
            <span className="dim">next</span>
            <b>{next.tab}</b>
            <i aria-hidden>→</i>
          </a>
        )}
      </main>

      <footer className="foot">
        <span>read-only · Base Sepolia · addresses from deployments/base-sepolia.json</span>
        <a href={REPO_URL}>code</a>
      </footer>
    </div>
  )
}
