import type { ReactNode } from 'react'
import rolesA from '../../../deployments/evidence/roles-A.json'
import { BASESCAN, DEPLOYMENTS, REPO_URL } from '../config'
import { short } from '../format'
import { Pill, Section } from './bits'
import './roles.css'

/**
 * "Who can do what", per actor, in everyday words. The lines are written by hand; every claim that
 * the chain can confirm names the checks in roles-A.json it rests on (sdk/roles.ts reads the account
 * at one pinned block and records them). A line whose checks fail shows a "differs on chain" pill.
 * Each refusal links to the real failed transaction from deployments/base-sepolia.json.
 */

type TxLink = [label: string, key: string]
type Line = { can: boolean; text: ReactNode; checks?: string[]; txs?: TxLink[] }
type Actor = { name: string; sub: string; lines: Line[] }

const GATE3 = {
  unknownRecipient: 'gate3.b02-unknown-recipient',
  notBroadcaster: 'gate3.b03-direct-to-account-not-broadcaster',
  overCap: 'gate3.b04-over-routine-cap',
  breaksReserve: 'gate3.b06-breaks-reserve',
  overpay: 'gate3.b10-overpay',
  escapeRequest: 'gate3.a03-escape-request.updateBroadcasterRequest',
  fastEscape: 'gate3.a04-fast-escape-refused',
  collectActive: 'gate3.a05-collect-while-active',
  collectEarly: 'gate3.a07-collect-before-recovery',
  frozen: 'gate3.a08-spending-frozen',
  releaseRequest: 'gate3.b12-release-request.updateBroadcasterRequest',
  releaseApproved: 'gate3.b13-release-approved.relayGovernance',
}

const refused = (key: string): TxLink => ['refused', key]

const ACTORS: Actor[] = [
  {
    name: 'Agent',
    sub: 'borrower signer',
    lines: [
      { can: true, text: 'Sign a routine payment to an approved supplier, for the Controller to relay.', checks: ['op-sign'] },
      { can: true, text: 'File a held payment (a new vendor) for the lender to approve or cancel.', checks: ['op-request'] },
      { can: false, text: 'Pay a recipient the loan never approved.', txs: [refused(GATE3.unknownRecipient)] },
      { can: false, text: 'Pay over the routine cap.', txs: [refused(GATE3.overCap)] },
      { can: false, text: 'Pay anything that breaks the cash reserve.', txs: [refused(GATE3.breaksReserve)] },
      { can: false, text: 'Repay more than is owed.', txs: [refused(GATE3.overpay)] },
      { can: false, text: 'Spend after the loan has defaulted.', txs: [refused(GATE3.frozen)] },
      {
        can: false,
        text: 'Approve its own held payment, send ETH, or approve a token allowance: no such grant exists.',
        checks: ['op-no-approve', 'no-native', 'no-approve'],
      },
    ],
  },
  {
    name: 'Lender',
    sub: 'PINKY_CREDITOR',
    lines: [
      { can: true, text: 'Approve, or cancel, a payment the agent has requested.', checks: ['cr-approve', 'cr-cancel'] },
      {
        can: true,
        text: 'Queue and approve the recovery switch: activate(loanId) on the RecoverySwitch, nothing else.',
        checks: ['cr-activate', 'wl-activate'],
      },
      { can: true, text: 'Collect on default, up to what is owed (min of debt, balance and allowance).' },
      { can: false, text: 'Start a payment itself: no such grant exists.', checks: ['cr-no-start'] },
      { can: false, text: 'Collect while the loan is active.', txs: [refused(GATE3.collectActive)] },
      { can: false, text: 'Collect before recovery has matured.', txs: [refused(GATE3.collectEarly)] },
      { can: false, text: 'Collect more than is owed: capped in the contract, fork-tested, no live transaction yet.' },
      { can: false, text: 'Cancel the recovery request: nobody holds that grant.', checks: ['cr-no-cancel-activate'] },
    ],
  },
  {
    name: 'Owner',
    sub: 'the account’s owner wallet',
    lines: [
      {
        can: true,
        text: 'Ask to swap out the Controller: a visible 24-hour request, which defaults the loan.',
        txs: [['request', GATE3.escapeRequest]],
      },
      {
        can: true,
        text: 'Take the rules off once the loan is repaid.',
        txs: [
          ['request', GATE3.releaseRequest],
          ['approval', GATE3.releaseApproved],
        ],
      },
      {
        can: false,
        text: 'Swap the Controller out fast, or change roles and guards, while a loan is active: the Controller will not relay it.',
        txs: [refused(GATE3.fastEscape)],
      },
      { can: false, text: 'Move the account’s funds: the owner holds no transfer grant.', checks: ['owner-no-transfer'] },
    ],
  },
  {
    name: 'Controller',
    sub: 'the account’s sole broadcaster',
    lines: [
      {
        can: true,
        text: 'Relay a signed payment, and the lender’s signed approvals, once its checks pass.',
        checks: ['broadcaster', 'bc-relay'],
      },
      {
        can: false,
        text: 'Relay an unapproved recipient, an over-cap payment, or one that breaks the reserve.',
        txs: [
          ['recipient', GATE3.unknownRecipient],
          ['cap', GATE3.overCap],
          ['reserve', GATE3.breaksReserve],
        ],
      },
      { can: false, text: 'Relay owner governance during a loan.', txs: [refused(GATE3.fastEscape)] },
    ],
  },
  {
    name: 'Anyone else',
    sub: 'including the retired setup relayer',
    lines: [
      { can: true, text: 'Hand the Controller a payment the agent signed. They cannot change it.' },
      {
        can: true,
        text: 'The shared recovery wallet can start a 24-hour ownership transfer; it holds no payment grant.',
        checks: ['recovery-no-payment'],
      },
      {
        can: false,
        text: 'Push a signed payment straight at the account, skipping the Controller: not a broadcaster.',
        txs: [refused(GATE3.notBroadcaster)],
      },
    ],
  },
]

const txUrl = (key: string): string | null => {
  const h = (DEPLOYMENTS.txs as Record<string, string>)[key]
  return h ? `${BASESCAN}/tx/${h}` : null
}

export function Roles() {
  const { block, checks } = rolesA
  const passed = new Map(checks.map((c) => [c.id, c.ok]))
  const failing = checks.filter((c) => !c.ok)

  return (
    <Section title="who can do what">
      <div className="roles-head">
        <a className="roles-block" href={`${BASESCAN}/block/${block.number}`} target="_blank" rel="noreferrer" title={block.hash}>
          read at block {block.number.toLocaleString('en-US')} · {short(block.hash, 5)}
        </a>
        <Pill tone={failing.length ? 'bad' : 'ok'}>
          {checks.length - failing.length}/{checks.length} checks pass
        </Pill>
        <a className="roles-json" href={`${REPO_URL}/blob/main/deployments/evidence/roles-A.json`}>
          account A · roles-A.json
        </a>
      </div>
      <p className="roles-note">
        Read from the chain, not from our docs. Each ✘ links to the refused transaction where we have one; a ✘ without a link is a grant that
        simply does not exist on the account.
      </p>

      <div className="roles-grid">
        {ACTORS.map((a) => (
          <article className="roles-card" key={a.name}>
            <header>
              <h3>{a.name}</h3>
              <span>{a.sub}</span>
            </header>
            <ul>
              {a.lines.map((l, i) => {
                const bad = (l.checks ?? []).some((c) => passed.get(c) !== true)
                return (
                  <li key={i} className={l.can ? 'can' : 'cannot'}>
                    <b aria-label={l.can ? 'can' : 'cannot'}>{l.can ? '✔' : '✘'}</b>
                    <span>
                      {l.text}
                      {bad && <Pill tone="bad">differs on chain</Pill>}
                      {(l.txs ?? []).map(([label, key]) => {
                        const url = txUrl(key)
                        return url ? (
                          <a className="roles-tx" key={key} href={url} target="_blank" rel="noreferrer">
                            {label} ↗
                          </a>
                        ) : null
                      })}
                    </span>
                  </li>
                )
              })}
            </ul>
          </article>
        ))}
      </div>
    </Section>
  )
}
