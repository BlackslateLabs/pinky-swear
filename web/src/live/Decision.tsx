import decision from '../../../agents/evidence/loan3-decision.json'
import type { LoansSnapshot } from '../chain'
import { Pill, Section } from './bits'

/**
 * The borrower agent's frozen choice for loan 3 (agents/evidence/loan3-decision.json, written by
 * agents/choose.mjs before funding). The deterministic filter decides which offers are safe; the
 * model only picks among them. The check compares the chosen terms with loan 3 as read on chain.
 */
const pusd = (v: string) => `${Number(BigInt(v)) / 1e6}`

export function Decision({ loans }: { loans: LoansSnapshot | undefined }) {
  const sel = decision.selection
  const chosen = decision.offers.find((o) => o.offerId === sel.offerId)
  const row = loans?.loans.find((l) => l.loanId === decision.loanId)
  const onChain = row?.facility && 'loan' in row.facility ? row.facility.loan : null

  let check
  if (!chosen) check = <Pill tone="bad">chosen offer missing from the offer set</Pill>
  else if (!onChain || onChain.state === 0) check = <Pill>loan {decision.loanId} not funded yet</Pill>
  else if (onChain.totalDue === BigInt(chosen.totalDue) && onChain.reserve === BigInt(chosen.reserve) && onChain.principal === BigInt(chosen.principal))
    check = <Pill tone="ok">loan {decision.loanId} on chain matches the chosen terms</Pill>
  else check = <Pill tone="bad">loan {decision.loanId} on chain differs from the chosen terms</Pill>

  return (
    <Section title={`the agent's choice · loan ${decision.loanId}`}>
      <div className="dc-order">
        <span className="dim">the order</span>
        <span>
          cash <b>{pusd(decision.order.balance)}</b> · supplier <b>{pusd(decision.order.cost)}</b> · new vendor <b>{pusd(decision.heldCost)}</b>{' '}
          <span className="dim">(held for the lender)</span> · expected revenue <b>{pusd(decision.order.revenue)}</b> pUSD
        </span>
      </div>

      <div className="dc-offers">
        {decision.offers.map((o) => {
          const pick = o.offerId === sel.offerId
          return (
            <article key={o.offerId} className={`dc-offer${pick ? ' is-chosen' : ''}`}>
              <header>
                <span className="dc-id">offer {o.offerId}</span>
                {pick && <Pill tone="hot">chosen</Pill>}
              </header>
              <dl>
                <dt>borrow</dt>
                <dd>{pusd(o.principal)}</dd>
                <dt>repay</dt>
                <dd>{pusd(o.totalDue)}</dd>
                <dt>reserve</dt>
                <dd>{pusd(o.reserve)}</dd>
                <dt>routine cap</dt>
                <dd>{pusd(o.routineCap)}</dd>
              </dl>
              <span className="dim dc-small">pUSD · pays the approved supplier only</span>
            </article>
          )
        })}
      </div>

      <figure className="dc-why">
        <figcaption>
          {sel.modelDriven ? (
            <>
              <b>{sel.model}</b> <span className="dim">({sel.provider}) chose among the offers the deterministic filter passed</span>
            </>
          ) : (
            <b>deterministic fallback (no model)</b>
          )}
        </figcaption>
        <blockquote>“{sel.rationale}”</blockquote>
      </figure>

      <div className="dc-check">
        <span className="dim">check</span>
        {check}
      </div>

      <div className="dim dc-small">
        The model picks a deal. It never signs, never builds calldata and never sees a key: the contracts decide every payment.{' '}
        <a href="https://github.com/BlackslateLabs/pinky-swear/blob/main/agents/evidence/loan3-decision.json">decision file</a>
      </div>
    </Section>
  )
}
