import { useEffect, useRef, useState, type FormEvent } from 'react'
import { parseUnits } from 'viem'
import { DEPLOYMENTS } from '../config'
import { amount as fmtAmount } from '../format'
import { Pill, Section } from './bits'
import './sandbox.css'

const API = '/api/simulate'

type Preset = 'pay-supplier' | 'pay-unknown' | 'pay-over-cap' | 'spend-everything' | 'lender-collects' | 'owner-escapes'

const PRESETS: { id: Preset; label: string; hint: string }[] = [
  { id: 'pay-supplier', label: 'Pay the supplier 50', hint: 'a normal supplier payment' },
  { id: 'pay-unknown', label: 'Pay an unknown address', hint: 'a recipient the lender never approved' },
  { id: 'pay-over-cap', label: 'Pay 101', hint: 'one more than the routine cap' },
  { id: 'spend-everything', label: 'Spend everything', hint: 'everything the account can spare, plus 1' },
  { id: 'lender-collects', label: 'Lender collects', hint: 'from a loan that has not defaulted' },
  { id: 'owner-escapes', label: 'Owner escapes', hint: 'swap the Controller out mid-loan' },
]

type Verdict = {
  title: string
  verdict: 'ALLOWED' | 'REFUSED'
  reason?: string
  errorName?: string
  explanation: string
  note?: string
  recipient?: string
  amount?: string
  evidence?: { label: string; url: string }
  block: number
}

type Reply = { status: number; json: Record<string, unknown> }

/** Calls the function. Throws when /api isn't there at all (e.g. the plain Vite dev server answers with index.html). */
async function call(init?: RequestInit): Promise<Reply> {
  const r = await fetch(API, init)
  if (!(r.headers.get('content-type') ?? '').includes('application/json')) throw new Error('no api')
  return { status: r.status, json: (await r.json()) as Record<string, unknown> }
}

const post = (body: unknown) =>
  call({ method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })

type Avail = 'checking' | 'open' | 'closed' | 'unavailable'
type Outcome = { kind: 'verdict'; v: Verdict } | { kind: 'closed' } | { kind: 'error'; text: string }

/** "Try to break it": a visitor plays the agent and gets the deployed contracts' verdict, by simulation only. */
export function Sandbox() {
  const [avail, setAvail] = useState<Avail>('checking')
  const [busy, setBusy] = useState<string | null>(null)
  const [out, setOut] = useState<Outcome | null>(null)
  const [recipient, setRecipient] = useState('')
  const [amt, setAmt] = useState('')
  const [formErr, setFormErr] = useState<string | null>(null)
  const seq = useRef(0) // only the latest answer is shown
  const outRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    let alive = true
    call()
      .then((r) => alive && setAvail(r.status === 200 && r.json.open === true ? 'open' : r.status === 200 ? 'closed' : 'unavailable'))
      .catch(() => alive && setAvail('unavailable'))
    return () => {
      alive = false
    }
  }, [])

  // On a narrow screen the answer lands below the fold: bring it into view.
  useEffect(() => {
    if (out) outRef.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
  }, [out])

  async function submit(key: string, body: unknown) {
    const mine = ++seq.current
    setBusy(key)
    let next: Outcome
    try {
      const { status, json } = await post(body)
      if (status === 200 && json.open === false) next = { kind: 'closed' }
      else if (status === 200) next = { kind: 'verdict', v: json as unknown as Verdict }
      else if (status === 429) next = { kind: 'error', text: 'Too many tries in a row. Give it a minute.' }
      else if (status === 400) next = { kind: 'error', text: String(json.error ?? 'That input was not accepted.') }
      else if (status === 503) {
        setAvail('unavailable')
        next = { kind: 'error', text: 'The sandbox is not switched on yet.' }
      } else next = { kind: 'error', text: 'Could not reach Base Sepolia just now. Try again.' }
    } catch {
      setAvail('unavailable')
      next = { kind: 'error', text: 'The sandbox could not be reached.' }
    }
    if (mine === seq.current) {
      setOut(next)
      setBusy(null)
    }
  }

  function onCustom(e: FormEvent) {
    e.preventDefault()
    const to = recipient.trim()
    if (!/^0x[0-9a-fA-F]{40}$/.test(to)) return setFormErr('The recipient needs to be a 0x address, 42 characters.')
    if (!/^\d+(\.\d{1,6})?$/.test(amt.trim())) return setFormErr('The amount is a number in pUSD, up to 6 decimals.')
    const base = parseUnits(amt.trim(), 6)
    if (base <= 0n) return setFormErr('The amount has to be more than zero.')
    setFormErr(null)
    void submit('custom', { recipient: to, amount: base.toString() })
  }

  const ready = avail === 'open'
  const fixtures = DEPLOYMENTS.fixtures

  return (
    <Section title="Try to break it">
      <p className="sbx-lead">
        Play the agent. Pick a move, or type your own payment, and see what the deployed contracts say. Every try is a
        simulation against the live chain, so nothing is sent and nothing moves.
      </p>

      {avail === 'unavailable' && (
        <div className="sbx-note" role="status">
          The sandbox can’t reach its API right now, so there is nothing to try yet. (Running the site locally? See{' '}
          <code>web/README.md</code>.)
        </div>
      )}
      {(avail === 'closed' || out?.kind === 'closed') && (
        <div className="sbx-note" role="status">
          The sandbox loan opens tonight. Come back then and these buttons will be live.
        </div>
      )}

      <div className="sbx-presets">
        {PRESETS.map((p) => (
          <button
            key={p.id}
            type="button"
            className="sbx-btn"
            disabled={!ready || busy !== null}
            aria-busy={busy === p.id}
            title={p.hint}
            onClick={() => void submit(p.id, { preset: p.id })}
          >
            <span>{p.label}</span>
            <small>{p.hint}</small>
          </button>
        ))}
      </div>

      <form className="sbx-form" onSubmit={onCustom} noValidate>
        <div className="sbx-fields">
          <label>
            <span>recipient</span>
            <input
              value={recipient}
              onChange={(e) => setRecipient(e.target.value)}
              placeholder="0x…"
              spellCheck={false}
              autoComplete="off"
              inputMode="text"
            />
          </label>
          <label className="sbx-amt">
            <span>amount (pUSD)</span>
            <input value={amt} onChange={(e) => setAmt(e.target.value)} placeholder="25" inputMode="decimal" autoComplete="off" />
          </label>
          <button className="sbx-btn sbx-go" type="submit" disabled={!ready || busy !== null}>
            <span>Simulate</span>
          </button>
        </div>
        <div className="sbx-chips">
          <span className="dim">fill in:</span>
          <button type="button" className="sbx-chip" onClick={() => setRecipient(fixtures.supplier)}>
            supplier
          </button>
          <button type="button" className="sbx-chip" onClick={() => setRecipient(fixtures.newVendor)}>
            new vendor
          </button>
          <button type="button" className="sbx-chip" onClick={() => setRecipient(DEPLOYMENTS.contracts.CreditFacility)}>
            credit facility (repay)
          </button>
        </div>
        {formErr && <div className="err">{formErr}</div>}
      </form>

      <div className="sbx-out" aria-live="polite" ref={outRef}>
        {busy && <div className="sbx-wait">asking the contracts…</div>}
        {!busy && out?.kind === 'error' && <div className="err">{out.text}</div>}
        {!busy && out?.kind === 'verdict' && <VerdictCard v={out.v} />}
      </div>
    </Section>
  )
}

function VerdictCard({ v }: { v: Verdict }) {
  const ok = v.verdict === 'ALLOWED'
  return (
    <article className={`sbx-card ${ok ? 'sbx-yes' : 'sbx-no'}`}>
      <header>
        <Pill tone={ok ? 'ok' : 'bad'}>{v.verdict}</Pill>
        <h3>{v.title}</h3>
      </header>
      {v.amount && v.recipient && (
        <div className="sbx-what mono">
          {fmtAmount(BigInt(v.amount), 6, 'pUSD')} to {v.recipient}
        </div>
      )}
      {v.reason && <code className="sbx-reason">{v.reason}</code>}
      <p>{v.explanation}</p>
      {v.note && <p className="dim">{v.note}</p>}
      {v.evidence && (
        <p>
          <a className="sbx-link" href={v.evidence.url} target="_blank" rel="noreferrer">
            See {v.evidence.label} on Basescan
          </a>
        </p>
      )}
      <footer>
        Simulated against the live contracts at block {v.block.toLocaleString('en-US')} — nothing was sent.
      </footer>
    </article>
  )
}
