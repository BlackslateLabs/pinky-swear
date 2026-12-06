import {
  createPublicClient,
  decodeAbiParameters,
  erc20Abi,
  http,
  parseAbi,
  type Abi,
  type Address,
  type Hex,
} from 'viem'
import { baseSepolia } from 'viem/chains'
import basicAccountAbi from '@bloxchain/contracts/abi/BasicAccount.abi.json'
import basicFactoryAbi from '@bloxchain/contracts/abi/BasicFactory.abi.json'
import {
  ACCOUNTS,
  ACTIVATE_SELECTOR,
  CHAIN_ID,
  CONTRACTS,
  CREDITOR_ROLE_HASH,
  ESCAPE_OPS,
  LOANS,
  OP,
  READER,
  RPC_URL,
  TX_STATUS,
  TXS,
  type AccountCfg,
  type TxStatus,
} from './config'
import { errText } from './format'

if (baseSepolia.id !== CHAIN_ID) throw new Error(`deployments chainId ${CHAIN_ID} is not Base Sepolia`)

/**
 * Read-only client. The public endpoint allows ~25 calls/second per IP (batched calls
 * count one by one), so reads are batched, kept few, and retried after >1s on a 429.
 */
export const client = createPublicClient({
  chain: baseSepolia,
  transport: http(RPC_URL, { batch: { wait: 20 }, retryCount: 3, retryDelay: 1100 }),
})

const ACCOUNT_ABI = basicAccountAbi as Abi
const FACTORY_ABI = basicFactoryAbi as Abi

const SWITCH_ABI = parseAbi([
  'function isActive(address account, uint256 loanId) view returns (bool)',
  'function activatedAt(address account, uint256 loanId) view returns (uint256)',
])

/**
 * Facility read surface, exactly as fixed in docs/INTERFACES.md §1 (enum LoanState as uint8).
 * Renames there need a log entry first, so this stays valid when the address is filled in.
 */
const FACILITY_ABI: Abi = parseAbi([
  'struct Loan { address account; address token; uint256 principal; uint256 totalDue; uint256 repaid; uint256 collected; uint256 reserve; uint64 originatedAt; uint64 dueTime; uint8 state; }',
  'function loan(uint256 loanId) view returns (Loan)',
  'function outstanding(uint256 loanId) view returns (uint256)',
])

/** Bloxchain getters that revert for callers without a role are read "from" a role holder (default READER, the lender). */
function gated<T>(address: Address, functionName: string, args: readonly unknown[] = [], from: Address = READER): Promise<T> {
  return client.readContract({ address, abi: ACCOUNT_ABI, functionName, args, account: from }) as Promise<T>
}
function view<T>(address: Address, abi: Abi, functionName: string, args: readonly unknown[] = []): Promise<T> {
  return client.readContract({ address, abi, functionName, args }) as Promise<T>
}

// ---------------------------------------------------------------- account snapshot

export type BloxRecord = {
  txId: number
  releaseTime: number
  status: TxStatus
  requester: Address
  target: Address
  operationType: Hex
  selector: Hex
  /** Decoded `activate(loanId)` argument, when the record is a recovery request. */
  activateLoanId: number | null
  isEscape: boolean
}

export type AccountState = {
  cfg: AccountCfg
  owner: Address
  broadcasters: Address[]
  recovery: Address
  timelockSec: number
  protocolVersion: string
  isOfficialClone: boolean
  pendingIds: number[]
  records: BloxRecord[]
  /** hasRole(PINKY_CREDITOR, lender): false once the lender left the role (or the role was removed). */
  lenderIsCreditor: boolean
  /** pUSD allowance this account gave the CreditFacility; null while either is not deployed. */
  facilityAllowance: bigint | null
}

export type Snapshot = {
  blockNumber: bigint
  blockTime: number
  accounts: AccountState[]
}

type RawRecord = {
  txId: bigint
  releaseTime: bigint
  status: number
  params: {
    requester: Address
    target: Address
    operationType: Hex
    executionSelector: Hex
    executionParams: Hex
  }
}

function toRecord(r: RawRecord): BloxRecord {
  const operationType = r.params.operationType.toLowerCase() as Hex
  const selector = r.params.executionSelector.toLowerCase() as Hex
  const status = TX_STATUS[r.status] ?? 'UNDEFINED'
  let activateLoanId: number | null = null
  if (selector === ACTIVATE_SELECTOR && operationType === OP.recoveryActivate) {
    try {
      const [id] = decodeAbiParameters([{ type: 'uint256' }], r.params.executionParams)
      activateLoanId = Number(id)
    } catch {
      activateLoanId = null
    }
  }
  return {
    txId: Number(r.txId),
    releaseTime: Number(r.releaseTime),
    status,
    requester: r.params.requester,
    target: r.params.target,
    operationType,
    selector,
    activateLoanId,
    isEscape: status === 'PENDING' && ESCAPE_OPS.has(operationType),
  }
}

/** Facts that cannot change for a deployed clone: read once per page load. */
const staticFacts = new Map<Address, Promise<{ protocolVersion: string; isOfficialClone: boolean }>>()
function readStatic(a: Address) {
  let p = staticFacts.get(a)
  if (!p) {
    p = Promise.all([
      view<string>(a, ACCOUNT_ABI, 'protocolVersion'),
      view<boolean>(CONTRACTS.basicFactory, FACTORY_ABI, 'isClone', [a]),
    ]).then(([protocolVersion, isOfficialClone]) => ({ protocolVersion, isOfficialClone }))
    p.catch(() => staticFacts.delete(a))
    staticFacts.set(a, p)
  }
  return p
}

/**
 * Reads the account's live state. Records fetched: every request named in the
 * deployments file, plus every currently pending one (that is where an escape
 * attempt would show up).
 */
/** hasRole is ungated. It reverts when the role itself was removed: that is "not a member"; other errors are real. */
async function lenderHoldsCreditorRole(a: Address): Promise<boolean> {
  try {
    return await view<boolean>(a, ACCOUNT_ABI, 'hasRole', [CREDITOR_ROLE_HASH, READER])
  } catch (e) {
    if (/revert/i.test(errText(e))) return false
    throw e
  }
}

async function readFacilityAllowance(a: Address): Promise<bigint | null> {
  const token = CONTRACTS.testToken
  const fac = CONTRACTS.creditFacility
  if (!token || !fac) return null
  return client.readContract({ address: token, abi: erc20Abi, functionName: 'allowance', args: [a, fac] })
}

async function readAccount(cfg: AccountCfg): Promise<AccountState> {
  const a = cfg.address
  const [owner, broadcasters, recovery, facts, lenderIsCreditor, facilityAllowance] = await Promise.all([
    view<Address>(a, ACCOUNT_ABI, 'owner'),
    view<readonly Address[]>(a, ACCOUNT_ABI, 'getBroadcasters'),
    view<Address>(a, ACCOUNT_ABI, 'getRecovery'),
    readStatic(a),
    lenderHoldsCreditorRole(a),
    readFacilityAllowance(a),
  ])
  // The lender reads the gated getters while it holds PINKY_CREDITOR; after an exit it holds no role, so the owner does.
  const from = lenderIsCreditor ? READER : owner
  const [timelock, pending] = await Promise.all([
    gated<bigint>(a, 'getTimeLockPeriodSec', [], from),
    gated<readonly bigint[]>(a, 'getPendingTransactions', [], from),
  ])
  const pendingIds = pending.map(Number)
  const ids = [...new Set([cfg.recovery.txId, ...cfg.spares.map((s) => s.txId), ...pendingIds])].sort((x, y) => x - y)
  const raw = await Promise.all(ids.map((id) => gated<RawRecord>(a, 'getTransaction', [BigInt(id)], from)))
  return {
    cfg,
    owner,
    broadcasters: [...broadcasters],
    recovery,
    timelockSec: Number(timelock),
    ...facts,
    pendingIds,
    // A missing id reads back as an all-zero record.
    records: raw.filter((r) => r.txId !== 0n).map(toRecord),
    lenderIsCreditor,
    facilityAllowance,
  }
}

export async function readSnapshot(): Promise<Snapshot> {
  const [block, accounts] = await Promise.all([
    client.getBlock({ blockTag: 'latest' }),
    Promise.all(ACCOUNTS.map(readAccount)),
  ])
  return { blockNumber: block.number, blockTime: Number(block.timestamp), accounts }
}

// ---------------------------------------------------------------- loans

export type FacilityLoan = {
  account: Address
  token: Address
  principal: bigint
  totalDue: bigint
  repaid: bigint
  collected: bigint
  reserve: bigint
  originatedAt: number
  dueTime: number
  state: number
}

export type LoanRow = {
  loanId: number
  account: AccountCfg
  /** RecoverySwitch.activatedAt, 0 = not activated. */
  switchActivatedAt: number
  /** null while CreditFacility is not deployed. */
  facility: { loan: FacilityLoan; outstanding: bigint } | { error: string } | null
}

export type TokenState = {
  symbol: string
  decimals: number
  balances: Record<Address, bigint>
}

export type LoansSnapshot = { loans: LoanRow[]; token: TokenState | { error: string } | null }

async function readFacilityLoan(loanId: number): Promise<LoanRow['facility']> {
  const fac = CONTRACTS.creditFacility
  if (!fac) return null
  try {
    const id = BigInt(loanId)
    const [l, outstanding] = await Promise.all([
      view<Record<string, bigint | number | Address>>(fac, FACILITY_ABI, 'loan', [id]),
      view<bigint>(fac, FACILITY_ABI, 'outstanding', [id]),
    ])
    return {
      loan: {
        account: l.account as Address,
        token: l.token as Address,
        principal: BigInt(l.principal),
        totalDue: BigInt(l.totalDue),
        repaid: BigInt(l.repaid),
        collected: BigInt(l.collected),
        reserve: BigInt(l.reserve),
        originatedAt: Number(l.originatedAt),
        dueTime: Number(l.dueTime),
        state: Number(l.state),
      },
      outstanding,
    }
  } catch (e) {
    return { error: errText(e) }
  }
}

async function readToken(): Promise<LoansSnapshot['token']> {
  const t = CONTRACTS.testToken
  if (!t) return null
  try {
    const [symbol, decimals, ...bals] = await Promise.all([
      client.readContract({ address: t, abi: erc20Abi, functionName: 'symbol' }),
      client.readContract({ address: t, abi: erc20Abi, functionName: 'decimals' }),
      ...ACCOUNTS.map((a) =>
        client.readContract({ address: t, abi: erc20Abi, functionName: 'balanceOf', args: [a.address] }),
      ),
    ])
    const balances: Record<Address, bigint> = {}
    ACCOUNTS.forEach((a, i) => (balances[a.address] = bals[i] as bigint))
    return { symbol: symbol as string, decimals: Number(decimals), balances }
  } catch (e) {
    return { error: errText(e) }
  }
}

export async function readLoans(): Promise<LoansSnapshot> {
  const sw = CONTRACTS.recoverySwitch
  const [loans, token] = await Promise.all([
    Promise.all(
      LOANS.map(async ({ loanId, account }): Promise<LoanRow> => {
        const [activatedAt, facility] = await Promise.all([
          sw
            ? view<bigint>(sw, SWITCH_ABI, 'activatedAt', [account.address, BigInt(loanId)])
            : Promise.resolve(0n),
          readFacilityLoan(loanId),
        ])
        return { loanId, account, switchActivatedAt: Number(activatedAt), facility }
      }),
    ),
    readToken(),
  ])
  return { loans, token }
}

// ---------------------------------------------------------------- tx receipts

export type ReceiptStatus = 'success' | 'reverted' | 'l1' | 'unknown'

/** One-shot check that every Base Sepolia hash in the deployments file really landed. */
export async function readReceipts(): Promise<Record<Hex, ReceiptStatus>> {
  const out: Record<Hex, ReceiptStatus> = {}
  await Promise.all(
    TXS.map(async (t) => {
      if (t.l1) {
        out[t.hash] = 'l1'
        return
      }
      try {
        const r = await client.getTransactionReceipt({ hash: t.hash })
        out[t.hash] = r.status
      } catch {
        out[t.hash] = 'unknown'
      }
    }),
  )
  return out
}
