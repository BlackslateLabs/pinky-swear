// SPDX-License-Identifier: MIT
pragma solidity 0.8.35;

import {Script, console2} from "forge-std/Script.sol";
import {BasicAccount} from "@bloxchain/contracts/account/BasicAccount.sol";
import {EngineBlox} from "@bloxchain/contracts/core/lib/EngineBlox.sol";
import {ISecureOwnable} from "@bloxchain/contracts/core/security/interface/ISecureOwnable.sol";
import {IGuardController} from "@bloxchain/contracts/core/execution/interface/IGuardController.sol";
import {GuardControllerDefinitions as GCD} from
    "@bloxchain/contracts/core/execution/lib/definitions/GuardControllerDefinitions.sol";
import {TestToken} from "../src/TestToken.sol";
import {CreditFacility} from "../src/CreditFacility.sol";
import {Controller} from "../src/Controller.sol";

/// @title Gate3: the live demo flows, one small step per invocation
/// @notice Every step is its own `forge script --sig` call, so each one reads the state that
///         was actually mined before it (no step relies on a simulated record).
///         Addresses come from deployments/base-sepolia.json; keys from the environment.
///
/// Broadcasting steps (run with --broadcast):
///   originate(account, loanId, recoveryTxId, dueTime)  lender funds the loan
///   pay(loanId, to, amount)                            borrower signs, deployer relays via the controller
///   requestSensitive(loanId, to, amount)               borrower files a PENDING transfer; deployer publishes it
///   cancelSensitive(loanId, bloxTxId)                  lender cancels it on the account; deployer publishes it
///   approveSensitive(loanId, bloxTxId)                 lender signs an approval of the stored record; deployer relays it
///   fixtureMint(to, amount)                            deployer mints pUSD (a FIXTURE, never revenue)
///   escapeRequest(account)                             owner asks to replace the controller (24h direct path)
///   cancelEscape(account, bloxTxId)                    owner withdraws that request (immediate)
///   markEscape(loanId, bloxTxId)                       anyone: the pending escape defaults the loan
///   activateRecovery(account, recoveryTxId)            lender approves the matured recovery request
///   collect(loanId)                                    anyone: pull min(outstanding, balance, allowance)
///
/// Calldata steps (no broadcast; print calldata to send as a refused tx with cast):
///   payCalldata(loanId, to, amount)        controller.relayPayment(...) and the direct account call
///   governanceCalldata(account, escapeId)  controller.relayGovernance(...) with the owner's signed approval
contract Gate3 is Script {
    bytes4 internal constant TRANSFER_SEL = 0xa9059cbb;
    bytes32 internal constant ERC20_TRANSFER_OP = keccak256("ERC20_TRANSFER");
    uint256 internal constant META_DEADLINE_SEC = 1 hours;
    uint256 internal constant USD = 1e6;

    TestToken token;
    CreditFacility facility;
    Controller controller;

    function setUp() public {
        string memory j = vm.readFile("../deployments/base-sepolia.json");
        token = TestToken(vm.parseJsonAddress(j, ".contracts.TestToken"));
        facility = CreditFacility(vm.parseJsonAddress(j, ".contracts.CreditFacility"));
        controller = Controller(vm.parseJsonAddress(j, ".contracts.Controller"));
        require(block.chainid == 84532, "Base Sepolia only");
    }

    // ============================================================ loans

    /// Terms: Kai's offer B / handoff worked example. Borrow 100, repay 110, keep 30, routine cap 100,
    /// one approved supplier. RESERVE_PUSD and TOTAL_DUE_PUSD override the reserve and the amount due
    /// (whole pUSD; defaults 30 and 110), so a loan can fund the offer the borrower agent selected.
    function originate(address account, uint256 loanId, uint256 recoveryTxId, uint64 dueTime) external {
        address[] memory r = new address[](1);
        r[0] = vm.envAddress("SUPPLIER_ADDRESS");
        CreditFacility.OriginateParams memory p = CreditFacility.OriginateParams({
            loanId: loanId,
            account: account,
            principal: 100 * USD,
            totalDue: vm.envOr("TOTAL_DUE_PUSD", uint256(110)) * USD, // 110 unless the runbook sets it
            reserve: vm.envOr("RESERVE_PUSD", uint256(30)) * USD, // 30 unless the runbook sets it (sandbox loan 4)
            dueTime: dueTime,
            routineCap: 100 * USD,
            signer: vm.envAddress("BORROWER_SIGNER_ADDRESS"),
            allowedRecipients: r,
            recoveryTxId: recoveryTxId
        });
        vm.startBroadcast(vm.envUint("LENDER_PRIVATE_KEY"));
        facility.originate(p);
        vm.stopBroadcast();
        _loanState(loanId);
    }

    // ========================================================= payments

    function pay(uint256 loanId, address to, uint256 amount) external {
        EngineBlox.MetaTransaction memory m = _signTransfer(facility.loan(loanId).account, to, amount);
        vm.startBroadcast(vm.envUint("DEPLOYER_PRIVATE_KEY"));
        uint256 id = controller.relayPayment(loanId, m);
        vm.stopBroadcast();
        console2.log("relayed; account bloxTxId", id);
        _loanState(loanId);
    }

    /// Prints the calldata for a payment we expect to be REFUSED, plus the local revert reason.
    function payCalldata(uint256 loanId, address to, uint256 amount) external {
        address account = facility.loan(loanId).account;
        EngineBlox.MetaTransaction memory m = _signTransfer(account, to, amount);
        console2.log("CONTROLLER_CALLDATA");
        console2.logBytes(abi.encodeCall(Controller.relayPayment, (loanId, m)));
        console2.log("ACCOUNT_DIRECT_CALLDATA");
        console2.logBytes(abi.encodeCall(IGuardController.requestAndApproveExecution, (m)));
        try controller.relayPayment(loanId, m) returns (uint256) {
            console2.log("WARNING: this payment would SUCCEED; do not send it as a refusal");
        } catch (bytes memory reason) {
            console2.log("expected revert data:");
            console2.logBytes(reason);
        }
    }

    // ======================================================== sensitive

    function requestSensitive(uint256 loanId, address to, uint256 amount) external {
        BasicAccount acct = BasicAccount(payable(facility.loan(loanId).account));
        vm.startBroadcast(vm.envUint("BORROWER_SIGNER_PRIVATE_KEY"));
        uint256 id = acct.executeWithTimeLock(address(token), 0, TRANSFER_SEL, abi.encode(to, amount), 0, ERC20_TRANSFER_OP);
        vm.stopBroadcast();
        vm.startBroadcast(vm.envUint("DEPLOYER_PRIVATE_KEY"));
        controller.registerSensitive(loanId, id);
        vm.stopBroadcast();
        console2.log("sensitive request PENDING; bloxTxId", id);
    }

    function cancelSensitive(uint256 loanId, uint256 bloxTxId) external {
        BasicAccount acct = BasicAccount(payable(facility.loan(loanId).account));
        vm.startBroadcast(vm.envUint("LENDER_PRIVATE_KEY"));
        acct.cancelTimeLockExecution(bloxTxId);
        vm.stopBroadcast();
        vm.startBroadcast(vm.envUint("DEPLOYER_PRIVATE_KEY"));
        controller.reportSensitiveCancelled(loanId, bloxTxId);
        vm.stopBroadcast();
        console2.log("sensitive request CANCELLED; bloxTxId", bloxTxId);
    }

    /// The lender approves a held payment. The lender signs SIGN_META_APPROVE over the STORED record
    /// (built from the mined record, so `bloxTxId` must already exist); the deployer relays it through
    /// the controller, which re-checks the loan state and the reserve at execution time.
    function approveSensitive(uint256 loanId, uint256 bloxTxId) external {
        address account = facility.loan(loanId).account;
        BasicAccount acct = BasicAccount(payable(account));
        address lender = vm.envAddress("LENDER_ADDRESS");
        vm.startPrank(lender); // role-gated reads
        EngineBlox.MetaTxParams memory p = acct.createMetaTxParams(
            account,
            GCD.APPROVE_TIMELOCK_EXECUTION_META_SELECTOR,
            EngineBlox.TxAction.SIGN_META_APPROVE,
            META_DEADLINE_SEC,
            0,
            lender
        );
        EngineBlox.MetaTransaction memory m = acct.generateUnsignedMetaTransactionForExisting(bloxTxId, p);
        vm.stopPrank();
        m.signature = _sig(vm.envUint("LENDER_PRIVATE_KEY"), m.message);
        vm.startBroadcast(vm.envUint("DEPLOYER_PRIVATE_KEY"));
        controller.approveSensitive(loanId, m);
        vm.stopBroadcast();
        vm.prank(lender); // role-gated read
        EngineBlox.TxRecord memory rec = acct.getTransaction(bloxTxId);
        console2.log("sensitive request approved; bloxTxId", bloxTxId);
        console2.log("  record status (4 CANCELLED 5 COMPLETED)", uint8(rec.status));
        _loanState(loanId);
    }

    // ========================================================= fixtures

    /// FIXTURE: self-minted test token standing in for a customer payment. Never revenue.
    function fixtureMint(address to, uint256 amount) external {
        vm.startBroadcast(vm.envUint("DEPLOYER_PRIVATE_KEY"));
        token.mint(to, amount);
        vm.stopBroadcast();
        console2.log("fixture mint; balance now", token.balanceOf(to));
    }

    // ======================================================= governance

    /// The owner asks (direct, 24h timelocked path) to replace the controller with the old setup
    /// relayer: an attempt to leave the rules while the loan is live.
    function escapeRequest(address account) external {
        address setup = vm.envAddress("SETUP_BROADCASTER_ADDRESS");
        vm.startBroadcast(vm.envUint("OWNER_PRIVATE_KEY"));
        uint256 id = ISecureOwnable(account).updateBroadcasterRequest(setup, address(controller));
        vm.stopBroadcast();
        console2.log("escape request PENDING; bloxTxId", id);
    }

    /// The owner withdraws its own pending broadcaster-update request (direct, immediate). Used after
    /// loan 1 is settled so account A can take a new loan (origination refuses pending governance).
    function cancelEscape(address account, uint256 reqId) external {
        vm.startBroadcast(vm.envUint("OWNER_PRIVATE_KEY"));
        ISecureOwnable(account).updateBroadcasterCancellation(reqId);
        vm.stopBroadcast();
        console2.log("escape request CANCELLED; bloxTxId", reqId);
    }

    /// The owner's signed fast approval of the STORED escape record, sent through the controller.
    /// Prints calldata; the controller must refuse it while the loan is live.
    function governanceCalldata(address account, uint256 escapeId) external {
        BasicAccount acct = BasicAccount(payable(account));
        address owner = vm.envAddress("OWNER_ADDRESS");
        uint256 ownerPk = vm.envUint("OWNER_PRIVATE_KEY");
        vm.startPrank(vm.envAddress("LENDER_ADDRESS")); // role-gated reads
        EngineBlox.MetaTxParams memory p = acct.createMetaTxParams(
            account,
            ISecureOwnable.updateBroadcasterApprovalWithMetaTx.selector,
            EngineBlox.TxAction.SIGN_META_APPROVE,
            META_DEADLINE_SEC,
            0,
            owner
        );
        EngineBlox.MetaTransaction memory m = acct.generateUnsignedMetaTransactionForExisting(escapeId, p);
        vm.stopPrank();
        m.signature = _sig(ownerPk, m.message);
        console2.log("CONTROLLER_CALLDATA");
        console2.logBytes(abi.encodeCall(Controller.relayGovernance, (account, m)));
        try controller.relayGovernance(account, m) {
            console2.log("WARNING: this would SUCCEED; do not send it as a refusal");
        } catch (bytes memory reason) {
            console2.log("expected revert data:");
            console2.logBytes(reason);
        }
    }

    /// Cooperative release after settlement: relay the owner's signed approval of the STORED
    /// broadcaster-update record (made by escapeRequest) through the controller. The controller only
    /// relays governance when the account has no ACTIVE or DEFAULTED loan.
    function release(address account, uint256 reqId) external {
        BasicAccount acct = BasicAccount(payable(account));
        require(facility.activeLoanOf(account) == 0, "account still has a loan");
        address owner = vm.envAddress("OWNER_ADDRESS");
        vm.startPrank(vm.envAddress("LENDER_ADDRESS")); // role-gated reads
        EngineBlox.MetaTxParams memory p = acct.createMetaTxParams(
            account,
            ISecureOwnable.updateBroadcasterApprovalWithMetaTx.selector,
            EngineBlox.TxAction.SIGN_META_APPROVE,
            META_DEADLINE_SEC,
            0,
            owner
        );
        EngineBlox.MetaTransaction memory m = acct.generateUnsignedMetaTransactionForExisting(reqId, p);
        vm.stopPrank();
        m.signature = _sig(vm.envUint("OWNER_PRIVATE_KEY"), m.message);
        vm.startBroadcast(vm.envUint("DEPLOYER_PRIVATE_KEY"));
        controller.relayGovernance(account, m);
        vm.stopBroadcast();
        address[] memory b = acct.getBroadcasters();
        require(b.length == 1 && b[0] == vm.envAddress("SETUP_BROADCASTER_ADDRESS"), "release did not take effect");
        console2.log("released: sole broadcaster is now", b[0]);
    }

    function markEscape(uint256 loanId, uint256 bloxTxId) external {
        vm.startBroadcast(vm.envUint("DEPLOYER_PRIVATE_KEY"));
        facility.markEscape(loanId, bloxTxId);
        vm.stopBroadcast();
        _loanState(loanId);
    }

    // ========================================================= recovery

    function activateRecovery(address account, uint256 recoveryTxId) external {
        vm.startBroadcast(vm.envUint("LENDER_PRIVATE_KEY"));
        BasicAccount(payable(account)).approveTimeLockExecution(recoveryTxId);
        vm.stopBroadcast();
        console2.log("recovery request approved", recoveryTxId);
    }

    function collect(uint256 loanId) external {
        vm.startBroadcast(vm.envUint("DEPLOYER_PRIVATE_KEY"));
        uint256 got = facility.collect(loanId);
        vm.stopBroadcast();
        console2.log("collected", got);
        _loanState(loanId);
    }

    // ========================================================== helpers

    function _signTransfer(address account, address to, uint256 amount) internal returns (EngineBlox.MetaTransaction memory m) {
        BasicAccount acct = BasicAccount(payable(account));
        address borrower = vm.envAddress("BORROWER_SIGNER_ADDRESS");
        vm.startPrank(borrower); // role-gated reads
        EngineBlox.MetaTxParams memory p = acct.createMetaTxParams(
            account,
            GCD.REQUEST_AND_APPROVE_EXECUTION_SELECTOR,
            EngineBlox.TxAction.SIGN_META_REQUEST_AND_APPROVE,
            META_DEADLINE_SEC,
            0,
            borrower
        );
        m = acct.generateUnsignedMetaTransactionForNew(
            borrower, address(token), 0, 0, ERC20_TRANSFER_OP, TRANSFER_SEL, abi.encode(to, amount), p
        );
        vm.stopPrank();
        m.signature = _sig(vm.envUint("BORROWER_SIGNER_PRIVATE_KEY"), m.message);
    }

    function _sig(uint256 pk, bytes32 digest) internal pure returns (bytes memory) {
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(pk, digest);
        return abi.encodePacked(r, s, v);
    }

    function _loanState(uint256 loanId) internal view {
        CreditFacility.Loan memory l = facility.loan(loanId);
        console2.log("loan", loanId);
        console2.log("  state (0 NONE 1 ACTIVE 2 REPAID 3 DEFAULTED 4 CLOSED)", uint8(l.state));
        console2.log("  outstanding", facility.outstanding(loanId));
        console2.log("  account balance", token.balanceOf(l.account));
    }
}
