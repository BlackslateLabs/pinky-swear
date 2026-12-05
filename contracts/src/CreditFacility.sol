// SPDX-License-Identifier: MIT
pragma solidity 0.8.35;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {IPinkyFacility} from "./interfaces/IPinky.sol";
import {RecoverySwitch} from "./RecoverySwitch.sol";

/// @notice What the facility needs from the controller (role-bearing reads on the borrower account).
interface IControllerForFacility {
    function checkOriginationReady(address account, uint256 loanId, uint256 recoveryTxId, uint64 dueTime, address signer)
        external
        view;
    function isEscapeRequest(address account, uint256 bloxTxId) external view returns (bool);
}

/// @title CreditFacility
/// @notice Fixed-term, fixed-fee working-capital loans to independently owned Bloxchain accounts.
///
/// Invariants:
/// - One lender, one settlement token, one ACTIVE (or DEFAULTED) loan per account.
/// - Terms are fixed at origination and never change.
/// - Debt only goes down by amounts the facility *actually received* (balance deltas).
/// - Collection needs (a) an objective default trigger, (b) the borrower account's own
///   RecoverySwitch activation for this loan (a pre-queued, 1-day time-locked Bloxchain request),
///   and is capped at min(outstanding, account balance, allowance). The beneficiary is fixed:
///   this contract.
/// - Default is final once validly triggered (a later cancellation of the triggering request
///   does not undo it).
contract CreditFacility is IPinkyFacility, ReentrancyGuard {
    using SafeERC20 for IERC20;

    uint8 public constant REASON_OVERDUE = 1;
    uint8 public constant REASON_ESCAPE = 2;

    address public immutable lender;
    IERC20 public immutable token;
    RecoverySwitch public immutable recoverySwitch;
    address public immutable admin; // may set the controller exactly once

    IControllerForFacility public controller;

    struct Covenant {
        address signer; // borrower signer allowed to sign routine payments
        uint256 routineCap; // max single routine payment
        uint256 recoveryTxId; // the account's pre-queued activate(loanId) request
    }

    struct OriginateParams {
        uint256 loanId;
        address account;
        uint256 principal;
        uint256 totalDue;
        uint256 reserve;
        uint64 dueTime;
        uint256 routineCap;
        address signer;
        address[] allowedRecipients;
        uint256 recoveryTxId;
    }

    mapping(uint256 loanId => Loan) internal _loans;
    mapping(uint256 loanId => Covenant) public covenantOf;
    mapping(uint256 loanId => mapping(address recipient => bool)) public isAllowedRecipient;
    mapping(address account => uint256 loanId) public activeLoanOf; // 0 = none (loan ids start at 1)

    event ControllerSet(address controller);
    event Withdrawn(address indexed to, uint256 amount);

    error NotLender();
    error NotAdmin();
    error NotController();
    error ControllerAlreadySet();
    error ControllerNotSet();
    error BadTerms();
    error LoanExists(uint256 loanId);
    error AccountHasActiveLoan(address account, uint256 loanId);
    error WrongState(uint256 loanId, LoanState state);
    error NotOverdue(uint256 loanId);
    error NotAnEscape(uint256 bloxTxId);
    error SwitchNotActive(address account, uint256 loanId);
    error NothingToCollect(uint256 loanId);
    error FundingMismatch(uint256 expected, uint256 received);
    error ReserveNotMet(uint256 balance, uint256 reserve);
    error ExceedsOutstanding(uint256 amount, uint256 outstanding);
    error ZeroAmount();
    error AllowanceTooLow(uint256 allowance, uint256 required);

    modifier onlyLender() {
        if (msg.sender != lender) revert NotLender();
        _;
    }

    modifier onlyController() {
        if (msg.sender != address(controller)) revert NotController();
        _;
    }

    constructor(address lender_, IERC20 token_, RecoverySwitch recoverySwitch_) {
        lender = lender_;
        token = token_;
        recoverySwitch = recoverySwitch_;
        admin = msg.sender;
    }

    function setController(address controller_) external {
        if (msg.sender != admin) revert NotAdmin();
        if (address(controller) != address(0)) revert ControllerAlreadySet();
        controller = IControllerForFacility(controller_);
        emit ControllerSet(controller_);
    }

    // ------------------------------------------------------------------ views

    function loan(uint256 loanId) external view returns (Loan memory) {
        return _loans[loanId];
    }

    function outstanding(uint256 loanId) public view returns (uint256) {
        Loan storage l = _loans[loanId];
        return l.totalDue - l.repaid - l.collected;
    }

    // ------------------------------------------------------------ origination

    /// @notice Fund a loan after the controller has verified the borrower account's live
    ///         configuration. Pulls `principal` from the lender and verifies the account
    ///         actually received it.
    function originate(OriginateParams calldata p) external onlyLender nonReentrant {
        if (address(controller) == address(0)) revert ControllerNotSet();
        if (
            p.loanId == 0 || p.account == address(0) || p.principal == 0 || p.totalDue < p.principal
                || p.dueTime <= block.timestamp || p.routineCap == 0 || p.signer == address(0)
                || p.allowedRecipients.length == 0
        ) revert BadTerms();
        if (_loans[p.loanId].state != LoanState.NONE) revert LoanExists(p.loanId);
        if (activeLoanOf[p.account] != 0) revert AccountHasActiveLoan(p.account, activeLoanOf[p.account]);

        // Reverts with a specific reason if anything about the account is not as agreed.
        controller.checkOriginationReady(p.account, p.loanId, p.recoveryTxId, p.dueTime, p.signer);
        // Recovery needs asset access: the account must already allow this facility to pull the debt.
        uint256 allow = token.allowance(p.account, address(this));
        if (allow < p.totalDue) revert AllowanceTooLow(allow, p.totalDue);

        _loans[p.loanId] = Loan({
            account: p.account,
            token: address(token),
            principal: p.principal,
            totalDue: p.totalDue,
            repaid: 0,
            collected: 0,
            reserve: p.reserve,
            originatedAt: uint64(block.timestamp),
            dueTime: p.dueTime,
            state: LoanState.ACTIVE
        });
        covenantOf[p.loanId] = Covenant({signer: p.signer, routineCap: p.routineCap, recoveryTxId: p.recoveryTxId});
        for (uint256 i; i < p.allowedRecipients.length; i++) {
            address r = p.allowedRecipients[i];
            if (r == address(0) || r == p.account) revert BadTerms();
            isAllowedRecipient[p.loanId][r] = true;
        }
        activeLoanOf[p.account] = p.loanId;

        uint256 before = token.balanceOf(p.account);
        token.safeTransferFrom(lender, p.account, p.principal);
        uint256 received = token.balanceOf(p.account) - before;
        if (received != p.principal) revert FundingMismatch(p.principal, received);
        if (token.balanceOf(p.account) < p.reserve) revert ReserveNotMet(token.balanceOf(p.account), p.reserve);

        emit LoanOriginated(p.loanId, p.account, p.principal, p.totalDue, p.dueTime);
    }

    // -------------------------------------------------------------- repayment

    /// @notice Called by the controller after it relayed a borrower-signed transfer to this
    ///         facility and measured the amount actually received.
    function creditRepayment(uint256 loanId, uint256 received) external onlyController nonReentrant {
        _credit(loanId, received, false);
    }

    /// @notice Anyone (e.g. a customer paying on the borrower's behalf) can repay by pulling
    ///         tokens from themselves. Credits the measured amount received.
    function repay(uint256 loanId, uint256 amount) external nonReentrant {
        LoanState s = _loans[loanId].state;
        if (s != LoanState.ACTIVE && s != LoanState.DEFAULTED) revert WrongState(loanId, s);
        if (amount == 0) revert ZeroAmount();
        uint256 out = outstanding(loanId);
        if (amount > out) revert ExceedsOutstanding(amount, out);
        uint256 before = token.balanceOf(address(this));
        token.safeTransferFrom(msg.sender, address(this), amount);
        _credit(loanId, token.balanceOf(address(this)) - before, false);
    }

    // ---------------------------------------------------------------- default

    /// @notice Objective trigger 1: past due with debt outstanding. Permissionless.
    function markOverdue(uint256 loanId) external {
        Loan storage l = _loans[loanId];
        if (l.state != LoanState.ACTIVE) revert WrongState(loanId, l.state);
        if (block.timestamp <= l.dueTime || outstanding(loanId) == 0) revert NotOverdue(loanId);
        l.state = LoanState.DEFAULTED;
        emit Defaulted(loanId, REASON_OVERDUE);
    }

    /// @notice Objective trigger 2: the borrower account has a PENDING broadcaster-update or
    ///         ownership-transfer request (an attempt to leave the covenant early). Read from
    ///         the account's stored record via the role-bearing controller. Permissionless.
    function markEscape(uint256 loanId, uint256 bloxTxId) external {
        Loan storage l = _loans[loanId];
        if (l.state != LoanState.ACTIVE) revert WrongState(loanId, l.state);
        if (!controller.isEscapeRequest(l.account, bloxTxId)) revert NotAnEscape(bloxTxId);
        l.state = LoanState.DEFAULTED;
        emit Defaulted(loanId, REASON_ESCAPE);
    }

    /// @notice Pull what is owed from the defaulted account, capped at
    ///         min(outstanding, account balance, allowance). Partial collection supported.
    ///         Permissionless crank; the beneficiary is always this facility.
    function collect(uint256 loanId) external nonReentrant returns (uint256 received) {
        Loan storage l = _loans[loanId];
        if (l.state != LoanState.DEFAULTED) revert WrongState(loanId, l.state);
        if (!recoverySwitch.isActive(l.account, loanId)) revert SwitchNotActive(l.account, loanId);

        uint256 amount = outstanding(loanId);
        uint256 bal = token.balanceOf(l.account);
        uint256 allow = token.allowance(l.account, address(this));
        if (bal < amount) amount = bal;
        if (allow < amount) amount = allow;
        if (amount == 0) revert NothingToCollect(loanId);

        uint256 before = token.balanceOf(address(this));
        token.safeTransferFrom(l.account, address(this), amount);
        received = token.balanceOf(address(this)) - before;
        _credit(loanId, received, true);
    }

    // ----------------------------------------------------------------- lender

    function withdraw(address to, uint256 amount) external onlyLender nonReentrant {
        token.safeTransfer(to, amount);
        emit Withdrawn(to, amount);
    }

    // --------------------------------------------------------------- internal

    function _credit(uint256 loanId, uint256 received, bool isCollection) internal {
        Loan storage l = _loans[loanId];
        if (l.state != LoanState.ACTIVE && l.state != LoanState.DEFAULTED) revert WrongState(loanId, l.state);
        if (received == 0) revert ZeroAmount();
        uint256 out = outstanding(loanId);
        if (received > out) revert ExceedsOutstanding(received, out);

        if (isCollection) {
            l.collected += received;
        } else {
            l.repaid += received;
        }
        uint256 remaining = out - received;
        if (isCollection) emit Collected(loanId, received, remaining);
        else emit Repaid(loanId, received, remaining);

        if (remaining == 0) {
            l.state = l.state == LoanState.ACTIVE ? LoanState.REPAID : LoanState.CLOSED;
            activeLoanOf[l.account] = 0;
            emit Closed(loanId);
        }
    }
}
