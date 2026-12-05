import { CONTRACTS } from '../config'
import { Pill, Section } from './bits'

/**
 * Reserved slot for the payment "traffic" view: payments allowed, held for the
 * lender, or refused, drawn in the story's visual language.
 *
 * Not built yet on purpose. It needs real payment data, which starts with the
 * controller's PaymentRelayed / SensitiveRequested / SensitiveResolved events
 * (docs/INTERFACES.md §1) once the controller is deployed and adopted.
 * Until then this shows only an honest empty state; never fill it with fake traffic.
 */
export function Traffic() {
  return (
    <Section title="payments">
      <Pill>{CONTRACTS.controller ? 'payment feed not built yet' : 'waiting for the controller'}</Pill>
    </Section>
  )
}
