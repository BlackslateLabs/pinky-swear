import decision from '../../../agents/evidence/loan3-decision.json'
import type { LoansSnapshot } from '../chain'
import { Pill, Row, Section } from './bits'

/**
 * The borrower agent's frozen choice for loan 3 (agents/evidence/loan3-decision.json, written by
 * agents/choose.mjs before funding). The deterministic filter decides which offers are safe; the
 * model only picks among them. The pill compares the chosen terms with loan 3 as read on chain.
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
      <div className="facts">
        <Row k="the order">
          cash {pusd(decision.order.balance)} · supplier {pusd(decision.order.cost)} · new vendor {pusd(decision.heldCost)} (held for the lender) · expected
          revenue {pusd(decision.order.revenue)} pUSD
        </Row>
        {decision.offers.map((o) => (
          <Row key={o.offerId} k={`offer ${o.offerId}`}>
            borrow {pusd(o.principal)}, repay {pusd(o.totalDue)}, reserve {pusd(o.reserve)}, routine cap {pusd(o.routineCap)}, supplier only{' '}
            {o.offerId === sel.offerId && <Pill tone="hot">chosen</Pill>}
          </Row>
        ))}
        <Row k="who chose">
          {sel.modelDriven ? `${sel.model} (${sel.provider}), among the offers the deterministic filter passed` : 'deterministic fallback (no model)'}
        </Row>
        <Row k="why">“{sel.rationale}”</Row>
        <Row k="check">{check}</Row>
      </div>
      <div className="dim">
        The model picks a deal. It never signs, never builds calldata and never sees a key: the contracts decide every payment.{' '}
        <a href="https://github.com/BlackslateLabs/pinky-swear/blob/main/agents/evidence/loan3-decision.json">decision file</a>
      </div>
    </Section>
  )
}
