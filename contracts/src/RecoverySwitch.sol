// SPDX-License-Identifier: MIT
pragma solidity 0.8.35;

/// @title RecoverySwitch
/// @notice Immutable, ownerless latch that a Bloxchain account flips for itself.
///
/// The borrower's account reaches `activate(loanId)` only by executing a time-locked
/// Bloxchain request that was queued before the loan was funded, and only after that
/// request's release time. `msg.sender` is therefore the account itself, so a switch can
/// only ever be flipped for the caller's own address.
///
/// The switch is deliberately dumb: it records *that* and *when* activation happened, and
/// nothing else. It is one precondition for default collection, never the only one. The
/// credit facility separately checks the objective default trigger (overdue, unpaid debt)
/// and caps collection at the outstanding debt.
///
/// Kept tiny and immutable on purpose: the queued request targets this address, so the
/// facility and controller can be redeployed without restarting the 24h clock.
contract RecoverySwitch {
    /// @notice Emitted the first time `account` activates recovery for `loanId`.
    event Activated(address indexed account, uint256 indexed loanId, uint256 activatedAt);

    /// @notice Timestamp of first activation, or 0 if never activated.
    mapping(address account => mapping(uint256 loanId => uint256 activatedAt)) public activatedAt;

    /// @notice Flip the caller's own switch for `loanId`. Idempotent: never reverts, so the
    ///         Bloxchain execution cannot end in FAILED because of a repeat call.
    function activate(uint256 loanId) external {
        if (activatedAt[msg.sender][loanId] == 0) {
            activatedAt[msg.sender][loanId] = block.timestamp;
            emit Activated(msg.sender, loanId, block.timestamp);
        }
    }

    /// @notice Whether `account` has activated recovery for `loanId`.
    function isActive(address account, uint256 loanId) external view returns (bool) {
        return activatedAt[account][loanId] != 0;
    }
}
