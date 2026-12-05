// SPDX-License-Identifier: MIT
pragma solidity 0.8.35;

/// @notice Read surface of the credit facility. Mirrors docs/INTERFACES.md §1 exactly.
interface IPinkyFacility {
    enum LoanState {
        NONE,
        ACTIVE,
        REPAID,
        DEFAULTED,
        CLOSED
    }

    struct Loan {
        address account;
        address token;
        uint256 principal;
        uint256 totalDue;
        uint256 repaid;
        uint256 collected;
        uint256 reserve;
        uint64 originatedAt;
        uint64 dueTime;
        LoanState state;
    }

    function loan(uint256 loanId) external view returns (Loan memory);
    function outstanding(uint256 loanId) external view returns (uint256);

    event LoanOriginated(uint256 indexed loanId, address indexed account, uint256 principal, uint256 totalDue, uint64 dueTime);
    event Repaid(uint256 indexed loanId, uint256 amount, uint256 outstanding);
    event Defaulted(uint256 indexed loanId, uint8 reason); // 1 = overdue, 2 = governance escape attempt
    event Collected(uint256 indexed loanId, uint256 amount, uint256 outstanding);
    event Closed(uint256 indexed loanId);
}

/// @notice Read surface of the controller. Mirrors docs/INTERFACES.md §1 exactly.
interface IPinkyController {
    function isAllowedRecipient(uint256 loanId, address recipient) external view returns (bool);

    event PaymentRelayed(uint256 indexed loanId, address indexed account, address indexed recipient, uint256 amount, uint256 bloxTxId);
    event SensitiveRequested(uint256 indexed loanId, address indexed account, uint256 bloxTxId, address recipient, uint256 amount);
    event SensitiveResolved(uint256 indexed loanId, uint256 bloxTxId, bool approved);
}
