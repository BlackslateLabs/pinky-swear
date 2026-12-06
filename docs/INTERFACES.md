# Interfaces (v0, provisional)

This file is the contract between the three workstreams: contracts (Suparno), `sdk/` + `web/` (Suparno) and `agents/` + `monitor/` (Kai). Build against it. The contracts side may *add* functions or fields. **Renaming or removing anything here needs a log entry first** that says what changed.

Addresses live in `deployments/base-sepolia.json`. ABIs will be exported to `deployments/abi/<Contract>.json` once the contracts are deployed.

## 1. On-chain read surface

```solidity
interface IPinkyFacility {
    enum LoanState { NONE, ACTIVE, REPAID, DEFAULTED, CLOSED }

    struct Loan {
        address account;      // borrower's Bloxchain BasicAccount
        address token;        // settlement ERC-20 (test token, 6 decimals)
        uint256 principal;
        uint256 totalDue;     // principal + fixed fee
        uint256 repaid;       // voluntary repayments received
        uint256 collected;    // amounts recovered after default
        uint256 reserve;      // minimum balance the account must keep while ACTIVE
        uint64  originatedAt;
        uint64  dueTime;
        LoanState state;
    }

    function loan(uint256 loanId) external view returns (Loan memory);
    function outstanding(uint256 loanId) external view returns (uint256); // totalDue - repaid - collected

    event LoanOriginated(uint256 indexed loanId, address indexed account, uint256 principal, uint256 totalDue, uint64 dueTime);
    event Repaid(uint256 indexed loanId, uint256 amount, uint256 outstanding);
    event Defaulted(uint256 indexed loanId, uint8 reason); // 1 = overdue, 2 = governance escape attempt
    event Collected(uint256 indexed loanId, uint256 amount, uint256 outstanding);
    event Closed(uint256 indexed loanId);
}

interface IPinkyController {
    function isAllowedRecipient(uint256 loanId, address recipient) external view returns (bool);

    event PaymentRelayed(uint256 indexed loanId, address indexed account, address indexed recipient, uint256 amount, uint256 bloxTxId);
    event SensitiveRequested(uint256 indexed loanId, address indexed account, uint256 bloxTxId, address recipient, uint256 amount);
    event SensitiveResolved(uint256 indexed loanId, uint256 bloxTxId, bool approved);
}
```

Loan IDs are tied to the time-locked recovery requests that were queued live. See `accounts.*.recoveryRequest` in the deployments file.

| Loan ID | Account | Use |
|---|---|---|
| 1 | A | Default + recovery demo |
| 2 | B | Repayment demo |
| 3, 4 | A | Rehearsals |
| 5 | B | Rehearsal |

### Reading the Bloxchain account

Only some account getters are role-gated. In `contracts/core/base/BaseStateMachine.sol` (commit `a7fd898`) these call `_validateAnyRole()` and **revert unless the caller holds a role** on that account: `getTransaction`, `getTransactionHistory`, `getPendingTransactions`, `getRole`, `getWalletRoles`, `getAuthorizedWallets`, `getSignerNonce`, `getHooks`, `getFunctionSchema`, `getActiveRolePermissions`, `getSupportedOperationTypes`, `getSupportedRoles`, `getSupportedFunctions` and `getFunctionWhitelistTargets`. Plain reads such as `owner`, `getBroadcasters`, `getRecovery`, `hasRole`, `getTimeLockPeriodSec` and `initialized` are open to anyone.

For the gated ones, make the read call with `from` set to the **lender address**. It holds the `PINKY_CREDITOR` role permanently, unlike the setup broadcaster, which loses its role when the controller is adopted. The `@bloxchain/sdk` account classes take a `readAs` address (constructor argument, or per call) and send it as `from` on every read; `sdk/index.ts` passes the lender.

Bloxchain `TxStatus`: `0 UNDEFINED, 1 PENDING, 2 EXECUTING, 3 PROCESSING_PAYMENT, 4 CANCELLED, 5 COMPLETED, 6 FAILED`.

Operation types to watch, as `TxRecord.params.operationType`:

| Hash | Meaning |
|---|---|
| `keccak256("BROADCASTER_UPDATE")` | Borrower is trying to replace or add a relayer: **escape attempt** |
| `keccak256("OWNERSHIP_TRANSFER")` | Ownership moving to the recovery address: **escape attempt** |
| `keccak256("PINKY_RECOVERY_ACTIVATE")` = `0xde3c58c1…ca986c` | Our recovery request |

## 2. Off-chain messages (agents ↔ sdk)

All amounts are integer strings in token base units (6 decimals). All addresses are checksummed.

```ts
// Underwriter agent -> borrower agent. Generated deterministically; the model never invents terms.
type Offer = {
  offerId: string;
  facility: string;            // CreditFacility address
  token: string;
  principal: string;
  totalDue: string;
  reserve: string;
  termSec: number;
  routineCap: string;          // max single routine payment without review
  allowedRecipients: string[]; // approved suppliers
  expiresAt: number;           // unix seconds
};

// Borrower agent's decision. The UI shows `modelDriven` so the demo stays honest.
type Selection = { offerId: string; rationale: string; modelDriven: boolean };

// Borrower agent -> sdk. The agent states *what* it wants to pay; it never builds calldata.
type PaymentIntent = {
  loanId: number;
  recipient: string;
  amount: string;
  memo?: string;
  review?: boolean;            // added 5 Dec: true = file a time-locked request for the lender (PENDING_REVIEW)
};

// sdk -> agent. Mirrors on-chain truth, not optimism.
type PaymentResult =
  | { status: "COMPLETED"; txHash: string; bloxTxId: number }
  | { status: "PENDING_REVIEW"; txHash: string; bloxTxId: number;        // sensitive payment awaiting the lender
      registered: boolean; registerError?: string }                        // added 6 Dec, additive: did registerSensitive land?
  | { status: "REFUSED"; reason: string; txHash?: string };                  // controller or account refused
```

`registered` (added 6 Dec, additive) reports the follow-up `registerSensitive` call on the Controller. The time-locked request already exists and is PENDING on the account before that call is made, so if it reverts or its outcome cannot be confirmed, `pay` still returns `PENDING_REVIEW` with `registered: false` and the reason in `registerError`. A request that is not registered is still real and still cancellable by the lender; monitors should reconcile against the account's pending list, not only against `SensitiveRequested`.

`pay` returns `REFUSED` only when a contract reverted (the Controller or the account). If the RPC or network fails, `pay` **throws** an `Error` whose message says the outcome is unknown and that it is not a refusal; callers must not map that to "the rules said no".

`readLoan(loanId)` returns the loan fields above plus the derived `accountBalance` and `spendable`. Every read behind one `readLoan` call is made at a single block, reported as the additive fields `block` (bigint) and `blockTime` (unix seconds, that block's timestamp).

Implemented by `sdk/` (`import { pay, readLoan } from "../sdk/index.ts"`); see `sdk/README.md`.

## 3. Monitor output (Kai → dashboard)

```ts
type MonitorEvent = {
  at: number;                  // unix seconds
  account: string;
  kind: "ESCAPE_ATTEMPT" | "RECOVERY_MATURED" | "LOAN_STATE" | "SENSITIVE_PENDING" | "ACCOUNT_RELEASED";
  bloxTxId?: number;
  loanId?: number;
  detail: string;
  source: "event" | "state-read"; // the monitor must confirm events with a direct state read
};
```

Serve it as `GET /events?since=<unix>` returning `MonitorEvent[]`, or write it to `monitor/out/events.json`. Either works; say which in the log.
