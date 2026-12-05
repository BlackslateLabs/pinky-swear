// SPDX-License-Identifier: MIT
pragma solidity 0.8.35;

import {Test} from "forge-std/Test.sol";
import {BasicAccount} from "@bloxchain/contracts/account/BasicAccount.sol";
import {BasicFactory} from "@bloxchain/contracts/factory/BasicFactory.sol";
import {EngineBlox} from "@bloxchain/contracts/core/lib/EngineBlox.sol";
import {Gate1} from "../script/Gate1.s.sol";
import {RecoverySwitch} from "../src/RecoverySwitch.sol";

/// Fork test against live Base Sepolia: real official BasicFactory + BasicAccount bytecode.
/// Time is warped here, so this is FORK evidence, not live elapsed-time evidence.
contract Gate1ForkTest is Test {
    // Official createx-v1.1.0 catalog (official-deployed-addresses.json, @bloxchain/contracts 2.0.0)
    BasicFactory constant FACTORY = BasicFactory(0xd0B7fb73518a6F02A06213c909EcB9F410C48Da8);

    uint256 deployerPk = 0xD1;
    uint256 ownerPk = 0x0A;
    uint256 setupPk = 0x5E;
    uint256 recoveryPk = 0xEC;
    uint256 lenderPk = 0x1E;

    address owner = vm.addr(ownerPk);
    address setup = vm.addr(setupPk);
    address recovery = vm.addr(recoveryPk);
    address lender = vm.addr(lenderPk);
    address stranger = address(0xBAD);

    BasicAccount acct;
    Gate1 gate;
    Gate1.Result r;

    function setUp() public {
        vm.createSelectFork(vm.rpcUrl("base_sepolia"));
        vm.deal(vm.addr(deployerPk), 1 ether);
        vm.deal(setup, 1 ether);
        vm.deal(lender, 1 ether);

        // BasicFactory only lets an owner mint its own account (RestrictedOwner otherwise).
        vm.deal(owner, 1 ether);
        vm.prank(owner);
        acct =BasicAccount(payable(FACTORY.cloneBlox(owner, setup, recovery, 1 days)));

        gate = new Gate1();
        r = gate.execute(
            Gate1.Cfg({
                account: address(acct),
                recoverySwitch: address(0),
                loanId: 1,
                deployerPk: deployerPk,
                ownerPk: ownerPk,
                setupBroadcasterPk: setupPk,
                lenderPk: lenderPk
            })
        );
    }

    function _status(uint256 txId) internal returns (EngineBlox.TxStatus) {
        vm.prank(setup);
        return acct.getTransaction(txId).status;
    }

    function test_RequestIsPendingWithOneDayRelease() public {
        assertEq(uint8(_status(r.recoveryTxId)), uint8(EngineBlox.TxStatus.PENDING));
        assertEq(r.releaseTime, block.timestamp + 1 days);
        assertFalse(RecoverySwitch(r.recoverySwitch).isActive(address(acct), 1));
    }

    function test_LenderCannotApproveBeforeRelease() public {
        vm.prank(lender);
        vm.expectRevert();
        acct.approveTimeLockExecution(r.recoveryTxId);
    }

    function test_NoBorrowerSideActorCanCancel() public {
        address[4] memory who = [owner, recovery, setup, stranger];
        for (uint256 i; i < who.length; i++) {
            vm.prank(who[i]);
            vm.expectRevert();
            acct.cancelTimeLockExecution(r.recoveryTxId);
        }
        // the lender holds no cancel grant either
        vm.prank(lender);
        vm.expectRevert();
        acct.cancelTimeLockExecution(r.recoveryTxId);
        assertEq(uint8(_status(r.recoveryTxId)), uint8(EngineBlox.TxStatus.PENDING));
    }

    function test_OnlyCreditorCanApproveAfterRelease() public {
        vm.warp(r.releaseTime + 1);
        address[4] memory who = [owner, recovery, setup, stranger];
        for (uint256 i; i < who.length; i++) {
            vm.prank(who[i]);
            vm.expectRevert();
            acct.approveTimeLockExecution(r.recoveryTxId);
        }

        vm.prank(lender);
        acct.approveTimeLockExecution(r.recoveryTxId);
        assertEq(uint8(_status(r.recoveryTxId)), uint8(EngineBlox.TxStatus.COMPLETED));
        assertTrue(RecoverySwitch(r.recoverySwitch).isActive(address(acct), 1));
        assertFalse(RecoverySwitch(r.recoverySwitch).isActive(address(acct), 2));
    }

    function test_StrangerCannotQueueOrUseSwitchForAccount() public {
        bytes4 sel = gate.ACTIVATE_SELECTOR();
        bytes32 op = gate.ACTIVATE_OP_TYPE();
        vm.prank(stranger);
        vm.expectRevert();
        acct.executeWithTimeLock(r.recoverySwitch, 0, sel, abi.encode(uint256(1)), 150_000, op);

        // The borrower's owner cannot queue a competing/duplicate activation either.
        vm.prank(owner);
        vm.expectRevert();
        acct.executeWithTimeLock(r.recoverySwitch, 0, sel, abi.encode(uint256(1)), 150_000, op);

        // Calling the switch directly only flips the caller's own entry.
        vm.prank(stranger);
        RecoverySwitch(r.recoverySwitch).activate(1);
        assertFalse(RecoverySwitch(r.recoverySwitch).isActive(address(acct), 1));
    }
}
