// SPDX-License-Identifier: MIT
pragma solidity 0.8.35;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {BasicAccount} from "@bloxchain/contracts/account/BasicAccount.sol";
import {EngineBlox} from "@bloxchain/contracts/core/lib/EngineBlox.sol";
import {ISecureOwnable} from "@bloxchain/contracts/core/security/interface/ISecureOwnable.sol";
import {IRuntimeRBAC} from "@bloxchain/contracts/core/access/interface/IRuntimeRBAC.sol";
import {GuardControllerDefinitions as GCD} from
    "@bloxchain/contracts/core/execution/lib/definitions/GuardControllerDefinitions.sol";
import {IPinkyController, IPinkyFacility} from "./interfaces/IPinky.sol";
import {CreditFacility} from "./CreditFacility.sol";

/// @title Controller — the pinky-swear covenant relayer
/// @notice Installed as the **sole broadcaster** of each borrower's official Bloxchain
///         BasicAccount. Every meta-transaction the account accepts must be submitted by a
///         broadcaster, so every fast path runs through the checks below.
///
/// What it does:
/// - Routine payments: relays a borrower-signer-signed `transfer` meta-tx only after exact
///   checks (token, recipient on the agreed list, amount <= routine cap, reserve kept,
///   loan ACTIVE), then verifies the stored record COMPLETED and the actual balance deltas.
/// - Repayments: relays a borrower-signed `transfer` to the facility and credits only the
///   measured amount received.
/// - Sensitive payments: the borrower signer creates a real time-locked PENDING request
///   directly on its account. Only the lender can approve it (lender-signed meta-approve,
///   relayed here with the reserve re-checked at execution) or cancel it (direct, on the
///   account). Nobody holds direct time-delay approval for transfers, so it cannot be
///   self-approved after the timelock either.
/// - Governance: refuses to relay any owner-signed governance meta-tx (broadcaster,
///   ownership, recovery, timelock, role or guard changes) while the account has a loan
///   that is ACTIVE or DEFAULTED. The delayed direct paths still exist (that is the
///   borrower's eventual exit) and are visible as PENDING records the facility treats as a
///   default trigger.
/// - Role-bearing reads for the facility: origination readiness and escape detection.
///
/// It never forwards arbitrary calls.
contract Controller is IPinkyController, ReentrancyGuard {
    bytes4 internal constant TRANSFER_SEL = 0xa9059cbb; // transfer(address,uint256)
    bytes4 internal constant ACTIVATE_SEL = bytes4(keccak256("activate(uint256)"));
    bytes32 internal constant ACTIVATE_OP = keccak256("PINKY_RECOVERY_ACTIVATE");
    bytes32 internal constant BROADCASTER_UPDATE_OP = keccak256("BROADCASTER_UPDATE");
    bytes32 internal constant OWNERSHIP_TRANSFER_OP = keccak256("OWNERSHIP_TRANSFER");
    bytes32 public constant OPERATOR_ROLE = keccak256("PINKY_OPERATOR");
    bytes32 public constant CREDITOR_ROLE = keccak256("PINKY_CREDITOR");
    /// @notice Time the lender keeps between recovery maturing and the earliest moment an
    ///         escape request made at origination could complete (to approve + collect).
    uint256 public constant RECOVERY_MARGIN = 1 hours;

    // TxAction bits
    uint16 internal constant TD_REQUEST = 1 << 0;
    uint16 internal constant TD_APPROVE = 1 << 1;
    uint16 internal constant TD_CANCEL = 1 << 2;
    uint16 internal constant SIGN_RAA = 1 << 3;
    uint16 internal constant SIGN_APPROVE = 1 << 4;
    uint16 internal constant EXEC_RAA = 1 << 6;
    uint16 internal constant EXEC_APPROVE = 1 << 7;

    CreditFacility public immutable facility;
    IERC20 public immutable token;
    address public immutable recoverySwitch;
    address public immutable lender;

    error WrongLoanState(uint256 loanId);
    error RecoveryMaturesAfterEscape(uint256 bloxTxId, uint256 releaseTime, uint256 latestAllowed);
    error BadMetaTx(string what);
    error RecipientNotAllowed(address recipient);
    error OverRoutineCap(uint256 amount, uint256 cap);
    error ReserveViolation(uint256 balanceAfter, uint256 reserve);
    error ExceedsOutstanding(uint256 amount, uint256 outstanding);
    error InnerNotCompleted(uint256 bloxTxId, uint8 status);
    error BalanceDeltaMismatch();
    error CovenantActive(address account, uint256 loanId);
    error NotGovernanceHandler(bytes4 handler);
    error NotPendingTransfer(uint256 bloxTxId);
    // origination readiness
    error NotSoleBroadcaster(address account);
    error BadRecoveryRequest(uint256 bloxTxId, string what);
    error ConflictingPending(uint256 bloxTxId, bytes32 operationType);
    error ForbiddenGrant(bytes32 role, bytes4 selector, uint16 bitmap);
    error MissingGrant(bytes32 role, bytes4 selector);
    error UnexpectedRoleMembers(bytes32 role);
    error UnexpectedWhitelist(bytes4 selector);

    constructor(CreditFacility facility_) {
        facility = facility_;
        token = facility_.token();
        recoverySwitch = address(facility_.recoverySwitch());
        lender = facility_.lender();
    }

    // =========================================================== payments

    /// @notice Relay a borrower-signed routine payment or repayment. Permissionless: the
    ///         borrower signer's EIP-712 signature (checked by Bloxchain) is the authority.
    function relayPayment(uint256 loanId, EngineBlox.MetaTransaction calldata metaTx)
        external
        nonReentrant
        returns (uint256 bloxTxId)
    {
        IPinkyFacility.Loan memory l = facility.loan(loanId);
        BasicAccount acct = BasicAccount(payable(l.account));
        (address signer,,) = facility.covenantOf(loanId);

        // ---- the signed meta-tx must be exactly a token transfer from this account
        if (metaTx.params.handlerContract != l.account) revert BadMetaTx("handlerContract");
        if (metaTx.params.handlerSelector != GCD.REQUEST_AND_APPROVE_EXECUTION_SELECTOR) revert BadMetaTx("handler");
        if (metaTx.params.action != EngineBlox.TxAction.SIGN_META_REQUEST_AND_APPROVE) revert BadMetaTx("action");
        if (metaTx.params.signer != signer) revert BadMetaTx("signer");
        if (metaTx.params.chainId != block.chainid) revert BadMetaTx("chainId");
        if (metaTx.txRecord.txId != 0) revert BadMetaTx("txId");
        (address recipient, uint256 amount) = _decodeTransfer(metaTx.txRecord.params);
        _requireNoPayment(metaTx.txRecord.payment);

        // ---- covenant checks
        bool isRepayment = recipient == address(facility);
        if (isRepayment) {
            if (l.state != IPinkyFacility.LoanState.ACTIVE && l.state != IPinkyFacility.LoanState.DEFAULTED) {
                revert WrongLoanState(loanId);
            }
            uint256 out = facility.outstanding(loanId);
            if (amount > out) revert ExceedsOutstanding(amount, out);
        } else {
            if (l.state != IPinkyFacility.LoanState.ACTIVE) revert WrongLoanState(loanId);
            if (!facility.isAllowedRecipient(loanId, recipient)) revert RecipientNotAllowed(recipient);
            (, uint256 cap,) = facility.covenantOf(loanId);
            if (amount > cap) revert OverRoutineCap(amount, cap);
            _requireReserveAfter(l.account, amount, l.reserve);
        }

        // ---- execute and verify actual effects
        uint256 accBefore = token.balanceOf(l.account);
        uint256 rcvBefore = token.balanceOf(recipient);
        bloxTxId = acct.requestAndApproveExecution(metaTx);
        _requireCompleted(acct, bloxTxId);
        if (accBefore - token.balanceOf(l.account) != amount || token.balanceOf(recipient) - rcvBefore != amount) {
            revert BalanceDeltaMismatch();
        }

        if (isRepayment) facility.creditRepayment(loanId, amount);
        emit PaymentRelayed(loanId, l.account, recipient, amount, bloxTxId);
    }

    /// @notice Publish a borrower's PENDING sensitive transfer request for monitors/UI.
    ///         Permissionless; reads and validates the stored record.
    function registerSensitive(uint256 loanId, uint256 bloxTxId) external {
        IPinkyFacility.Loan memory l = facility.loan(loanId);
        EngineBlox.TxRecord memory rec = BasicAccount(payable(l.account)).getTransaction(bloxTxId);
        if (rec.status != EngineBlox.TxStatus.PENDING) revert NotPendingTransfer(bloxTxId);
        (address recipient, uint256 amount) = _decodeTransfer(rec.params);
        emit SensitiveRequested(loanId, l.account, bloxTxId, recipient, amount);
    }

    /// @notice Relay the lender's signed approval of a borrower's PENDING sensitive transfer.
    ///         Re-checks loan state and the reserve against the balance at execution time.
    function approveSensitive(uint256 loanId, EngineBlox.MetaTransaction calldata metaTx)
        external
        nonReentrant
        returns (uint256 bloxTxId)
    {
        IPinkyFacility.Loan memory l = facility.loan(loanId);
        if (l.state != IPinkyFacility.LoanState.ACTIVE) revert WrongLoanState(loanId);
        BasicAccount acct = BasicAccount(payable(l.account));

        if (metaTx.params.handlerContract != l.account) revert BadMetaTx("handlerContract");
        if (metaTx.params.handlerSelector != GCD.APPROVE_TIMELOCK_EXECUTION_META_SELECTOR) {
            revert BadMetaTx("handler");
        }
        if (metaTx.params.action != EngineBlox.TxAction.SIGN_META_APPROVE) revert BadMetaTx("action");
        if (metaTx.params.signer != lender) revert BadMetaTx("signer");

        bloxTxId = metaTx.txRecord.txId;
        EngineBlox.TxRecord memory rec = acct.getTransaction(bloxTxId);
        if (rec.status != EngineBlox.TxStatus.PENDING) revert NotPendingTransfer(bloxTxId);
        (address recipient, uint256 amount) = _decodeTransfer(rec.params); // stored intent, not caller input
        _requireNoPayment(rec.payment);
        if (recipient == address(facility)) revert RecipientNotAllowed(recipient); // repay via relayPayment
        _requireReserveAfter(l.account, amount, l.reserve);

        uint256 accBefore = token.balanceOf(l.account);
        uint256 rcvBefore = token.balanceOf(recipient);
        acct.approveTimeLockExecutionWithMetaTx(metaTx);
        _requireCompleted(acct, bloxTxId);
        if (accBefore - token.balanceOf(l.account) != amount || token.balanceOf(recipient) - rcvBefore != amount) {
            revert BalanceDeltaMismatch();
        }
        emit SensitiveResolved(loanId, bloxTxId, true);
    }

    /// @notice Publish that a sensitive request was cancelled (the lender cancels directly on
    ///         the account). Permissionless; verifies the stored CANCELLED status.
    function reportSensitiveCancelled(uint256 loanId, uint256 bloxTxId) external {
        IPinkyFacility.Loan memory l = facility.loan(loanId);
        EngineBlox.TxRecord memory rec = BasicAccount(payable(l.account)).getTransaction(bloxTxId);
        if (rec.status != EngineBlox.TxStatus.CANCELLED) revert BadMetaTx("not cancelled");
        _decodeTransfer(rec.params);
        emit SensitiveResolved(loanId, bloxTxId, false);
    }

    // ========================================================= governance

    /// @notice Relay an owner-signed governance meta-tx, but only when the account has no
    ///         ACTIVE or DEFAULTED loan (i.e. before origination or after settlement). This is
    ///         the cooperative release path. During a loan it always reverts.
    function relayGovernance(address account, EngineBlox.MetaTransaction calldata metaTx) external nonReentrant {
        uint256 active = facility.activeLoanOf(account);
        if (active != 0) revert CovenantActive(account, active);
        bytes4 h = metaTx.params.handlerSelector;
        if (
            h != ISecureOwnable.updateBroadcasterApprovalWithMetaTx.selector
                && h != ISecureOwnable.updateBroadcasterCancellationWithMetaTx.selector
                && h != ISecureOwnable.transferOwnershipApprovalWithMetaTx.selector
                && h != ISecureOwnable.transferOwnershipCancellationWithMetaTx.selector
                && h != ISecureOwnable.updateRecoveryRequestAndApprove.selector
                && h != ISecureOwnable.updateTimeLockRequestAndApprove.selector
                && h != IRuntimeRBAC.roleConfigBatchRequestAndApprove.selector
                && h != GCD.GUARD_CONFIG_BATCH_META_SELECTOR
        ) revert NotGovernanceHandler(h);
        if (metaTx.params.handlerContract != account) revert BadMetaTx("handlerContract");
        (bool ok, bytes memory ret) = account.call(abi.encodeWithSelector(h, metaTx));
        if (!ok) {
            assembly {
                revert(add(ret, 32), mload(ret))
            }
        }
    }

    // ============================================== role-bearing reads (views)

    function isAllowedRecipient(uint256 loanId, address recipient) external view returns (bool) {
        return facility.isAllowedRecipient(loanId, recipient);
    }

    /// @notice True iff the account's stored record `bloxTxId` is a PENDING broadcaster-update
    ///         or ownership-transfer request.
    function isEscapeRequest(address account, uint256 bloxTxId) external view returns (bool) {
        EngineBlox.TxRecord memory rec = BasicAccount(payable(account)).getTransaction(bloxTxId);
        return rec.status == EngineBlox.TxStatus.PENDING
            && (rec.params.operationType == BROADCASTER_UPDATE_OP || rec.params.operationType == OWNERSHIP_TRANSFER_OP);
    }

    /// @notice Reverts with a specific reason unless the account is in the supported covenant
    ///         configuration. Fails closed.
    function checkOriginationReady(address account, uint256 loanId, uint256 recoveryTxId, uint64 dueTime, address signer)
        external
        view
    {
        BasicAccount acct = BasicAccount(payable(account));

        // 1. this controller is the one and only broadcaster
        address[] memory b = acct.getBroadcasters();
        if (b.length != 1 || b[0] != address(this)) revert NotSoleBroadcaster(account);

        // 2. the pre-queued recovery request for this exact loan
        EngineBlox.TxRecord memory rec = acct.getTransaction(recoveryTxId);
        if (rec.params.target != recoverySwitch) revert BadRecoveryRequest(recoveryTxId, "target");
        if (rec.params.executionSelector != ACTIVATE_SEL) revert BadRecoveryRequest(recoveryTxId, "selector");
        if (rec.params.operationType != ACTIVATE_OP) revert BadRecoveryRequest(recoveryTxId, "opType");
        if (keccak256(rec.params.executionParams) != keccak256(abi.encode(loanId))) {
            revert BadRecoveryRequest(recoveryTxId, "loanId");
        }
        if (rec.status != EngineBlox.TxStatus.PENDING && rec.status != EngineBlox.TxStatus.COMPLETED) {
            revert BadRecoveryRequest(recoveryTxId, "status");
        }
        if (rec.releaseTime > dueTime) revert BadRecoveryRequest(recoveryTxId, "matures after due");
        // An escape request (broadcaster swap / ownership transfer) made right now completes after
        // the account's own timelock T. Recovery must mature at least RECOVERY_MARGIN before that,
        // or the borrower could leave with the funds before the lender can collect.
        uint256 latest = block.timestamp + acct.getTimeLockPeriodSec() - RECOVERY_MARGIN;
        if (rec.releaseTime > latest) revert RecoveryMaturesAfterEscape(recoveryTxId, rec.releaseTime, latest);

        // 3. no conflicting pending operations (only recovery activations may be pending)
        uint256[] memory pending = acct.getPendingTransactions();
        for (uint256 i; i < pending.length; i++) {
            EngineBlox.TxRecord memory p = acct.getTransaction(pending[i]);
            if (p.params.operationType != ACTIVATE_OP || p.params.target != recoverySwitch) {
                revert ConflictingPending(pending[i], p.params.operationType);
            }
        }

        // 4. whitelists: transfer only to the settlement token, activate only to the switch
        _requireOnlyTarget(acct, TRANSFER_SEL, address(token));
        _requireOnlyTarget(acct, ACTIVATE_SEL, recoverySwitch);

        // 5. role members
        _requireSoleMember(acct, OPERATOR_ROLE, signer);
        _requireSoleMember(acct, CREDITOR_ROLE, lender);

        // 6. effective permission union across every role
        _checkRoleUnion(acct);
    }

    // ============================================================ internal

    function _checkRoleUnion(BasicAccount acct) internal view {
        bytes32[] memory roles = acct.getSupportedRoles();
        bool creditorCanActivate;
        bool operatorCanSign;
        for (uint256 r; r < roles.length; r++) {
            EngineBlox.FunctionPermission[] memory perms = acct.getActiveRolePermissions(roles[r]);
            for (uint256 i; i < perms.length; i++) {
                bytes4 sel = perms[i].functionSelector;
                uint16 bm = perms[i].grantedActionsBitmap;
                if (sel == TRANSFER_SEL) {
                    uint16 allowed;
                    if (roles[r] == EngineBlox.BROADCASTER_ROLE) allowed = EXEC_RAA | EXEC_APPROVE;
                    else if (roles[r] == OPERATOR_ROLE) allowed = SIGN_RAA | TD_REQUEST;
                    else if (roles[r] == CREDITOR_ROLE) allowed = SIGN_APPROVE | TD_CANCEL;
                    if (bm & ~allowed != 0) revert ForbiddenGrant(roles[r], sel, bm);
                    if (roles[r] == OPERATOR_ROLE && bm & SIGN_RAA != 0) operatorCanSign = true;
                } else if (sel == ACTIVATE_SEL) {
                    if (roles[r] != CREDITOR_ROLE || bm & ~(TD_REQUEST | TD_APPROVE) != 0) {
                        revert ForbiddenGrant(roles[r], sel, bm);
                    }
                    if (bm & TD_APPROVE != 0) creditorCanActivate = true;
                } else if (sel == EngineBlox.NATIVE_TRANSFER_SELECTOR || sel == EngineBlox.ATTACHED_PAYMENT_RECIPIENT_SELECTOR) {
                    revert ForbiddenGrant(roles[r], sel, bm);
                } else if (!acct.getFunctionSchema(sel).isProtected) {
                    // any other runtime-registered execution selector (e.g. approve) must have no grants
                    revert ForbiddenGrant(roles[r], sel, bm);
                }
            }
        }
        if (!creditorCanActivate) revert MissingGrant(CREDITOR_ROLE, ACTIVATE_SEL);
        if (!operatorCanSign) revert MissingGrant(OPERATOR_ROLE, TRANSFER_SEL);
    }

    function _requireOnlyTarget(BasicAccount acct, bytes4 sel, address target) internal view {
        address[] memory t = acct.getFunctionWhitelistTargets(sel);
        if (t.length != 1 || t[0] != target) revert UnexpectedWhitelist(sel);
    }

    function _requireSoleMember(BasicAccount acct, bytes32 role, address who) internal view {
        address[] memory w = acct.getAuthorizedWallets(role);
        if (w.length != 1 || w[0] != who) revert UnexpectedRoleMembers(role);
    }

    function _decodeTransfer(EngineBlox.TxParams memory p) internal view returns (address recipient, uint256 amount) {
        if (p.target != address(token)) revert BadMetaTx("target");
        if (p.executionSelector != TRANSFER_SEL) revert BadMetaTx("selector");
        if (p.value != 0) revert BadMetaTx("value");
        if (p.executionParams.length != 64) revert BadMetaTx("params");
        (recipient, amount) = abi.decode(p.executionParams, (address, uint256));
        if (recipient == address(0) || amount == 0) revert BadMetaTx("recipient/amount");
    }

    function _requireNoPayment(EngineBlox.PaymentDetails memory pay) internal pure {
        if (
            pay.recipient != address(0) || pay.nativeTokenAmount != 0 || pay.erc20TokenAddress != address(0)
                || pay.erc20TokenAmount != 0
        ) revert BadMetaTx("payment");
    }

    function _requireReserveAfter(address account, uint256 amount, uint256 reserve) internal view {
        uint256 bal = token.balanceOf(account);
        uint256 after_ = bal >= amount ? bal - amount : 0;
        if (bal < amount || after_ < reserve) revert ReserveViolation(after_, reserve);
    }

    function _requireCompleted(BasicAccount acct, uint256 bloxTxId) internal view {
        EngineBlox.TxRecord memory rec = acct.getTransaction(bloxTxId);
        if (rec.status != EngineBlox.TxStatus.COMPLETED) revert InnerNotCompleted(bloxTxId, uint8(rec.status));
    }
}
