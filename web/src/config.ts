import { getAddress, keccak256, toBytes, type Address, type Hex } from 'viem'
import deployments from '../../deployments/base-sepolia.json'

/**
 * Everything the site knows about addresses comes from the committed deployments
 * file. Live state comes from the chain. Nothing here is hardcoded or guessed.
 */
export const DEPLOYMENTS = deployments

export const CHAIN_ID = deployments.chainId
export const RPC_URL = 'https://sepolia.base.org'
export const POLL_MS = 15_000
export const BASESCAN = 'https://sepolia.basescan.org'
export const ETHERSCAN_SEPOLIA = 'https://sepolia.etherscan.io'
export const REPO_URL = 'https://github.com/BlackslateLabs/pinky-swear'

const addr = (a: string | null | undefined): Address | null => (a ? getAddress(a) : null)

export const CONTRACTS = {
  recoverySwitch: addr(deployments.contracts.RecoverySwitch),
  controller: addr(deployments.contracts.Controller),
  creditFacility: addr(deployments.contracts.CreditFacility),
  testToken: addr(deployments.contracts.TestToken),
  basicFactory: getAddress(deployments.bloxchainOfficial.BasicFactory),
}

export const CONTRACT_ROWS: { label: string; address: Address | null }[] = [
  { label: 'RecoverySwitch', address: CONTRACTS.recoverySwitch },
  { label: 'Controller', address: CONTRACTS.controller },
  { label: 'CreditFacility', address: CONTRACTS.creditFacility },
  { label: 'TestToken', address: CONTRACTS.testToken },
  { label: 'BasicFactory', address: CONTRACTS.basicFactory },
]

const ROLE_LABEL: Record<string, string> = {
  owner: 'owner',
  setupBroadcaster: 'setup broadcaster',
  recovery: 'recovery',
  borrowerSigner: 'borrower signer',
  lender: 'lender',
  deployer: 'deployer',
}

export const ROLES: { key: string; label: string; address: Address }[] = Object.entries(
  deployments.roles as Record<string, string>,
).map(([key, a]) => ({ key, label: ROLE_LABEL[key] ?? key, address: getAddress(a) }))

const roleAddress = (key: string): Address => {
  const r = ROLES.find((x) => x.key === key)
  if (!r) throw new Error(`deployments/base-sepolia.json has no roles.${key}`)
  return r.address
}

/**
 * Role-gated BasicAccount getters revert unless `from` holds a role on the account.
 * The lender holds PINKY_CREDITOR permanently (see accessControl.note in the
 * deployments file), so gated reads are eth_call'ed "from" the lender.
 * No signature and no transaction: it is a plain read.
 */
export const READER: Address = roleAddress('lender')

/**
 * Once an account's exit is done the lender holds no role on it, so gated reads on that account
 * come "from" the owner instead (chain.ts picks per account, from the chain: is the lender still a member?).
 */
export const OWNER_READER: Address = roleAddress('owner')

/** The creditor role (PINKY_CREDITOR) hash, as recorded in the deployments file. */
export const CREDITOR_ROLE_HASH = deployments.accessControl.creditorRoleHash as Hex

// ---------------------------------------------------------------- accounts

export type RequestCfg = { loanId: number; txId: number }

export type AccountCfg = {
  key: string
  /** "A", "B", … */
  letter: string
  address: Address
  purpose: string
  loanId: number
  recovery: RequestCfg
  spares: RequestCfg[]
}

type RawRequest = { loanId?: number; txId: number }
type RawAccount = {
  basicAccount: string
  loanId: number
  purpose: string
  recoveryRequest: RawRequest
  spareRecoveryRequests?: (RawRequest & { loanId: number })[]
}

export const ACCOUNTS: AccountCfg[] = Object.entries(deployments.accounts as Record<string, RawAccount>).map(
  ([key, a]) => ({
    key,
    letter: key.replace(/^borrower/, ''),
    address: getAddress(a.basicAccount),
    purpose: a.purpose,
    loanId: a.loanId,
    recovery: { loanId: a.loanId, txId: a.recoveryRequest.txId },
    spares: (a.spareRecoveryRequests ?? []).map((s) => ({ loanId: s.loanId, txId: s.txId })),
  }),
)

/** Every loan id bound to a live time-locked recovery request, with its account. */
export const LOANS: { loanId: number; account: AccountCfg }[] = ACCOUNTS.flatMap((account) =>
  [account.recovery, ...account.spares].map((r) => ({ loanId: r.loanId, account })),
).sort((a, b) => a.loanId - b.loanId)

// ---------------------------------------------------------------- tx evidence

/** Hashes in `txs` that live on Ethereum Sepolia (L1), not Base Sepolia. */
const L1_TXS = new Set(['bridgeDepositSepolia'])

export type TxRow = { label: string; hash: Hex; l1: boolean; url: string }

export const TXS: TxRow[] = Object.entries(deployments.txs as Record<string, string>).map(([label, hash]) => {
  const l1 = L1_TXS.has(label)
  return { label, hash: hash as Hex, l1, url: `${l1 ? ETHERSCAN_SEPOLIA : BASESCAN}/tx/${hash}` }
})

// ---------------------------------------------------------------- decoding tables

export const TX_STATUS = [
  'UNDEFINED',
  'PENDING',
  'EXECUTING',
  'PROCESSING_PAYMENT',
  'CANCELLED',
  'COMPLETED',
  'FAILED',
] as const
export type TxStatus = (typeof TX_STATUS)[number]

export const LOAN_STATE = ['NONE', 'ACTIVE', 'REPAID', 'DEFAULTED', 'CLOSED'] as const

const op = (name: string) => keccak256(toBytes(name)).toLowerCase() as Hex

export const OP = {
  recoveryActivate: getHex(deployments.accessControl.activateOperationType),
  broadcasterUpdate: op('BROADCASTER_UPDATE'),
  ownershipTransfer: op('OWNERSHIP_TRANSFER'),
}
export const ACTIVATE_SELECTOR = getHex(deployments.accessControl.activateSelector)

/** Operation types that mean "the borrower is trying to leave the agreement" (docs/INTERFACES.md). */
export const ESCAPE_OPS = new Set<Hex>([OP.broadcasterUpdate, OP.ownershipTransfer])

function getHex(h: string): Hex {
  return h.toLowerCase() as Hex
}

/** Test wallets the demo pays (receive-only fixtures; see deployments `fixtures`). */
const FIXTURES: { label: string; address: Address }[] = Object.entries(
  ((deployments as { fixtures?: Record<string, string> }).fixtures ?? {}) as Record<string, string>,
)
  .filter(([k, v]) => k !== 'note' && /^0x[0-9a-fA-F]{40}$/.test(v))
  .map(([k, v]) => ({ label: k === 'newVendor' ? 'new vendor' : k, address: getAddress(v) }))

/** Human name for an address we know about, else null. */
export function nameFor(a: string): string | null {
  const x = a.toLowerCase()
  for (const f of FIXTURES) if (f.address.toLowerCase() === x) return f.label
  for (const c of CONTRACT_ROWS) if (c.address && c.address.toLowerCase() === x) return c.label
  for (const r of ROLES) if (r.address.toLowerCase() === x) return r.label
  for (const acc of ACCOUNTS) if (acc.address.toLowerCase() === x) return `account ${acc.letter}`
  return null
}
