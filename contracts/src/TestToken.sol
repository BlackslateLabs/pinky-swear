// SPDX-License-Identifier: MIT
pragma solidity 0.8.35;

import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";

/// @title TestToken — "Pinky Test USD" (pUSD)
/// @notice TEST TOKEN. No value. Plain OpenZeppelin ERC-20 with 6 decimals and standard
///         transfer semantics (reverts on failure, no fees, no hooks, no rebasing), so the
///         facility's balance-delta accounting stays exact. Only `minter` can mint.
contract TestToken is ERC20 {
    address public immutable minter;

    error NotMinter();

    constructor(address minter_) ERC20("Pinky Test USD", "pUSD") {
        minter = minter_;
    }

    function decimals() public pure override returns (uint8) {
        return 6;
    }

    function mint(address to, uint256 amount) external {
        if (msg.sender != minter) revert NotMinter();
        _mint(to, amount);
    }
}
