// SPDX-License-Identifier: MIT
pragma solidity 0.8.35;

import {Test} from "forge-std/Test.sol";
import {BasicAccount} from "@bloxchain/contracts/account/BasicAccount.sol";
import {EngineBlox} from "@bloxchain/contracts/core/lib/EngineBlox.sol";
import {IRuntimeRBAC} from "@bloxchain/contracts/core/access/interface/IRuntimeRBAC.sol";
import {ISecureOwnable} from "@bloxchain/contracts/core/security/interface/ISecureOwnable.sol";
import {GuardControllerDefinitions as GCD} from
    "@bloxchain/contracts/core/execution/lib/definitions/GuardControllerDefinitions.sol";
import {RuntimeRBACDefinitions as RRD} from
    "@bloxchain/contracts/core/access/lib/definitions/RuntimeRBACDefinitions.sol";
import {SharedValidation} from "@bloxchain/contracts/core/lib/utils/SharedValidation.sol";
import {Gate2} from "../script/Gate2.s.sol";
import {RecoverySwitch} from "../src/RecoverySwitch.sol";
import {TestToken} from "../src/TestToken.sol";
import {CreditFacility} from "../src/CreditFacility.sol";
import {Controller} from "../src/Controller.sol";
import {IPinkyFacility} from "../src/interfaces/IPinky.sol";

/// FORK EVIDENCE (time-warped) against the LIVE Base Sepolia accounts A and B created in Gate 1,
/// using the real role keys (exported from the main checkout's .env at runtime; never stored).
/// Run: set -a; source D:/Programming/pinky-swear/.env; set +a; forge test --match-path test/Gate2.fork.t.sol
contract Gate2ForkTest is Test {
    address constant A = 0x6ed239A73eb39b294Fc3f1d4CE40E26945538F36;
    address constant B = 0xbE4Ca2CFB1006c291FE21eF3c9B44852E6E425F5;
    RecoverySwitch constant SW = RecoverySwitch(0xac86765ee9aB9eC3ae5bD6d507a0Dc006300Bd9A);
    uint256 constant A_LOAN1_RECOVERY_TX = 3;
    uint256 constant B_LOAN2_RECOVERY_TX = 3;
    uint256 constant USD = 1e6;

    Gate2 gate;
    Gate2.Keys k;
    Gate2.Deployed d;

    uint256 borrowerPk;
    uint256 recoveryPk;
    address owner;
    address setup;
    address lender;
    address borrower;
    address recovery;
    address deployer;
    address supplier = makeAddr("supplier");
    address stranger = makeAddr("stranger");
    address customer = makeAddr("customer");

    function setUp() public {
        vm.createSelectFork(vm.rpcUrl("base_sepolia"));
        k = Gate2.Keys({
            deployerPk: vm.envUint("DEPLOYER_PRIVATE_KEY"),
            ownerPk: vm.envUint("OWNER_PRIVATE_KEY"),
            setupPk: vm.envUint("SETUP_BROADCASTER_PRIVATE_KEY"),
            lenderPk: vm.envUint("LENDER_PRIVATE_KEY"),
            borrowerSigner: vm.envAddress("BORROWER_SIGNER_ADDRESS")
        });
        borrowerPk = vm.envUint("BORROWER_SIGNER_PRIVATE_KEY");
        recoveryPk = vm.envUint("RECOVERY_PRIVATE_KEY");
        owner = vm.addr(k.ownerPk);
        setup = vm.addr(k.setupPk);
        lender = vm.addr(k.lenderPk);
        borrower = vm.addr(borrowerPk);
        recovery = vm.addr(recoveryPk);
        deployer = vm.addr(k.deployerPk);
        assertEq(borrower, k.borrowerSigner);
        vm.deal(owner, 1 ether);
        vm.deal(setup, 1 ether);
        vm.deal(lender, 1 ether);
        vm.deal(borrower, 1 ether);
        vm.deal(deployer, 1 ether);
        vm.deal(recovery, 1 ether);

        gate = new Gate2();
        d = gate.deploy(k, SW);
        _adoptTwoRuns(A);

        // Deterministic clock: the earliest moment loans on A (tx 3) and B (tx 3) may be originated,
        // i.e. recovery matures exactly RECOVERY_MARGIN before an escape started now could complete.
        // (Live, that is 5 Dec ~18:17 IST; before it, origination is correctly refused.)
        vm.startPrank(lender);
        uint256 relB = BasicAccount(payable(B)).getTransaction(B_LOAN2_RECOVERY_TX).releaseTime;
        uint256 t = BasicAccount(payable(A)).getTimeLockPeriodSec();
        vm.stopPrank();
        uint256 earliest = relB + d.controller.RECOVERY_MARGIN() - t;
        if (block.timestamp < earliest) vm.warp(earliest);

        // fixtures: $30 starting equity in the business, lender capital
        vm.startPrank(deployer);
        d.token.mint(A, 30 * USD);
        d.token.mint(B, 30 * USD);
        d.token.mint(lender, 1_000 * USD);
        vm.stopPrank();
        vm.prank(lender);
        d.token.approve(address(d.facility), type(uint256).max);
    }

    // ================================================================ helpers

    /// Mirrors the live procedure: run() mines the request, finish() runs later in a new block
    /// at a later timestamp and must read the stored record from chain.
    function _adoptTwoRuns(address account) internal returns (uint256 reqId) {
        reqId = gate.adopt(k, d, account);
        vm.roll(block.number + 5);
        vm.warp(block.timestamp + 47);
        assertEq(gate.finishAdoption(k, d.controller, account), reqId);
    }

    function _releaseA() internal returns (uint256) {
        vm.prank(lender);
        return BasicAccount(payable(A)).getTransaction(A_LOAN1_RECOVERY_TX).releaseTime;
    }

    function _params(uint256 loanId, address account, uint256 recoveryTx, uint64 due)
        internal
        view
        returns (CreditFacility.OriginateParams memory p)
    {
        address[] memory r = new address[](1);
        r[0] = supplier;
        p = CreditFacility.OriginateParams({
            loanId: loanId,
            account: account,
            principal: 100 * USD,
            totalDue: 110 * USD,
            reserve: 30 * USD,
            dueTime: due,
            routineCap: 100 * USD,
            signer: borrower,
            allowedRecipients: r,
            recoveryTxId: recoveryTx
        });
    }

    function _originateA() internal returns (uint64 due) {
        due = uint64(_releaseA() + 1 hours);
        vm.prank(lender);
        d.facility.originate(_params(1, A, A_LOAN1_RECOVERY_TX, due));
    }

    function _signTransfer(address account, address to, uint256 amount) internal returns (EngineBlox.MetaTransaction memory m) {
        BasicAccount acct = BasicAccount(payable(account));
        vm.startPrank(borrower);
        EngineBlox.MetaTxParams memory p = acct.createMetaTxParams(
            account, GCD.REQUEST_AND_APPROVE_EXECUTION_SELECTOR, EngineBlox.TxAction.SIGN_META_REQUEST_AND_APPROVE, 1 hours, 0, borrower
        );
        m = acct.generateUnsignedMetaTransactionForNew(
            borrower, address(d.token), 0, 0, keccak256("ERC20_TRANSFER"), 0xa9059cbb, abi.encode(to, amount), p
        );
        vm.stopPrank();
        m.signature = _sig(borrowerPk, m.message);
    }

    function _sig(uint256 pk, bytes32 digest) internal pure returns (bytes memory) {
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(pk, digest);
        return abi.encodePacked(r, s, v);
    }

    function _status(address account, uint256 id) internal returns (EngineBlox.TxStatus) {
        vm.prank(lender);
        return BasicAccount(payable(account)).getTransaction(id).status;
    }

    function _requestSensitive(address to, uint256 amount) internal returns (uint256 id) {
        vm.prank(borrower);
        id = BasicAccount(payable(A)).executeWithTimeLock(
            address(d.token), 0, 0xa9059cbb, abi.encode(to, amount), 0, keccak256("ERC20_TRANSFER")
        );
    }

    function _lenderApproveMeta(address account, uint256 id) internal returns (EngineBlox.MetaTransaction memory m) {
        BasicAccount acct = BasicAccount(payable(account));
        vm.startPrank(lender);
        EngineBlox.MetaTxParams memory p = acct.createMetaTxParams(
            account, GCD.APPROVE_TIMELOCK_EXECUTION_META_SELECTOR, EngineBlox.TxAction.SIGN_META_APPROVE, 1 hours, 0, lender
        );
        m = acct.generateUnsignedMetaTransactionForExisting(id, p);
        vm.stopPrank();
        m.signature = _sig(k.lenderPk, m.message);
    }

    function _ownerBroadcasterApprovalMeta(address account, uint256 id) internal returns (EngineBlox.MetaTransaction memory m) {
        BasicAccount acct = BasicAccount(payable(account));
        vm.startPrank(lender);
        EngineBlox.MetaTxParams memory p = acct.createMetaTxParams(
            account, ISecureOwnable.updateBroadcasterApprovalWithMetaTx.selector, EngineBlox.TxAction.SIGN_META_APPROVE, 1 hours, 0, owner
        );
        m = acct.generateUnsignedMetaTransactionForExisting(id, p);
        vm.stopPrank();
        m.signature = _sig(k.ownerPk, m.message);
    }

    function _ownerRoleBatchMeta(address account, IRuntimeRBAC.RoleConfigAction[] memory a)
        internal
        returns (EngineBlox.MetaTransaction memory m)
    {
        BasicAccount acct = BasicAccount(payable(account));
        vm.startPrank(lender);
        EngineBlox.MetaTxParams memory p = acct.createMetaTxParams(
            account, RRD.ROLE_CONFIG_BATCH_META_SELECTOR, EngineBlox.TxAction.SIGN_META_REQUEST_AND_APPROVE, 1 hours, 0, owner
        );
        m = acct.generateUnsignedMetaTransactionForNew(
            owner, account, 0, 0, RRD.ROLE_CONFIG_BATCH, RRD.ROLE_CONFIG_BATCH_EXECUTE_SELECTOR, abi.encode(a), p
        );
        vm.stopPrank();
        m.signature = _sig(k.ownerPk, m.message);
    }

    // ============================================================ adoption

    function test_Adoption_PostState() public {
        BasicAccount acct = BasicAccount(payable(A));
        address[] memory b = acct.getBroadcasters();
        assertEq(b.length, 1);
        assertEq(b[0], address(d.controller));
        assertFalse(acct.hasRole(EngineBlox.BROADCASTER_ROLE, setup), "setup relayer must be gone");
        assertEq(d.token.allowance(A, address(d.facility)), type(uint256).max);
        vm.prank(lender);
        uint256[] memory pending = acct.getPendingTransactions();
        assertEq(pending.length, 3, "Gate-1 recovery requests 3,4,5 still pending");
        // full readiness check, including the role-union scan
        d.controller.checkOriginationReady(A, 1, A_LOAN1_RECOVERY_TX, uint64(_releaseA() + 1 hours), borrower);
    }

    function test_Adoption_BothLiveAccounts() public {
        _adoptTwoRuns(B);
        vm.prank(lender);
        uint256 rel = BasicAccount(payable(B)).getTransaction(B_LOAN2_RECOVERY_TX).releaseTime;
        d.controller.checkOriginationReady(B, 2, B_LOAN2_RECOVERY_TX, uint64(rel + 1 hours), borrower);
    }

    /// Regression for the live-RPC simulation failure (5 Dec 18:30 IST): a meta approval built
    /// from a record created at one timestamp is rejected once the real request is mined at a
    /// different one; finishAdoption() (reading the stored record) succeeds.
    function test_Adoption_StaleRecordRejected_FinishReadsStoredRecord() public {
        BasicAccount acct = BasicAccount(payable(B));
        uint256 snap = vm.snapshotState();
        // "script pre-run": request at T0, approval built + signed from that local record
        uint256 reqId = gate.adopt(k, d, B);
        EngineBlox.MetaTransaction memory stale = _ownerBroadcasterApprovalMeta(B, reqId);
        vm.prank(lender);
        uint256 staleRelease = acct.getTransaction(reqId).releaseTime;
        // "real chain": the same request is mined a few blocks / seconds later
        vm.revertToState(snap);
        vm.roll(block.number + 3);
        vm.warp(block.timestamp + 12);
        assertEq(gate.adopt(k, d, B), reqId);
        vm.prank(lender);
        assertEq(acct.getTransaction(reqId).releaseTime, staleRelease + 12);

        vm.prank(setup);
        vm.expectRevert(abi.encodeWithSelector(SharedValidation.MetaTxRecordMismatchStoredTx.selector, reqId));
        acct.updateBroadcasterApprovalWithMetaTx(stale);

        vm.roll(block.number + 2);
        vm.warp(block.timestamp + 30);
        assertEq(gate.finishAdoption(k, d.controller, B), reqId);
        address[] memory b = acct.getBroadcasters();
        assertEq(b.length, 1);
        assertEq(b[0], address(d.controller));
    }

    function test_PendingRecoveryRequest_StillApprovableAfterAdoption() public {
        vm.warp(_releaseA() + 1);
        vm.prank(lender);
        BasicAccount(payable(A)).approveTimeLockExecution(A_LOAN1_RECOVERY_TX);
        assertEq(uint8(_status(A, A_LOAN1_RECOVERY_TX)), uint8(EngineBlox.TxStatus.COMPLETED));
        assertTrue(SW.isActive(A, 1));
    }

    function test_RecoveryRequest_NotCancellableByBorrowerSide() public {
        address[4] memory who = [owner, recovery, borrower, stranger];
        for (uint256 i; i < who.length; i++) {
            vm.prank(who[i]);
            vm.expectRevert();
            BasicAccount(payable(A)).cancelTimeLockExecution(A_LOAN1_RECOVERY_TX);
        }
    }

    // ========================================================= origination

    function test_Originate_FundsAccount() public {
        uint64 due = _originateA();
        IPinkyFacility.Loan memory l = d.facility.loan(1);
        assertEq(uint8(l.state), uint8(IPinkyFacility.LoanState.ACTIVE));
        assertEq(l.dueTime, due);
        assertEq(d.token.balanceOf(A), 130 * USD);
        assertEq(d.facility.outstanding(1), 110 * USD);
        assertEq(d.facility.activeLoanOf(A), 1);
    }

    function test_Originate_RefusedWithConflictingPendingGovernance() public {
        vm.prank(owner);
        BasicAccount(payable(A)).updateBroadcasterRequest(stranger, address(0)); // try to add a 2nd relayer
        CreditFacility.OriginateParams memory p = _params(1, A, A_LOAN1_RECOVERY_TX, uint64(_releaseA() + 1 hours));
        vm.prank(lender);
        vm.expectRevert(); // ConflictingPending
        d.facility.originate(p);
    }

    function test_Originate_RefusedWithUnrestrictedGrant() public {
        // Before origination the controller relays owner governance (no covenant yet).
        // Owner grants itself raw transfer signing -> the union scan must refuse to fund.
        bytes4[] memory h = new bytes4[](1);
        h[0] = 0xa9059cbb;
        IRuntimeRBAC.RoleConfigAction[] memory a = new IRuntimeRBAC.RoleConfigAction[](1);
        a[0] = IRuntimeRBAC.RoleConfigAction({
            actionType: IRuntimeRBAC.RoleConfigActionType.ADD_FUNCTION_TO_ROLE,
            data: abi.encode(
                EngineBlox.OWNER_ROLE,
                EngineBlox.FunctionPermission({functionSelector: 0xa9059cbb, grantedActionsBitmap: uint16(1 << 3), handlerForSelectors: h})
            )
        });
        d.controller.relayGovernance(A, _ownerRoleBatchMeta(A, a));
        CreditFacility.OriginateParams memory p = _params(1, A, A_LOAN1_RECOVERY_TX, uint64(_releaseA() + 1 hours));
        vm.prank(lender);
        vm.expectRevert(abi.encodeWithSelector(Controller.ForbiddenGrant.selector, EngineBlox.OWNER_ROLE, bytes4(0xa9059cbb), uint16(1 << 3)));
        d.facility.originate(p);
    }

    function test_Originate_RefusedWrongRecoveryRequestOrDueBeforeMaturity() public {
        uint256 rel = _releaseA();
        CreditFacility.OriginateParams memory wrongReq = _params(1, A, 4, uint64(rel + 1 hours));
        CreditFacility.OriginateParams memory early = _params(1, A, A_LOAN1_RECOVERY_TX, uint64(rel - 1));
        vm.startPrank(lender);
        vm.expectRevert(); // tx 4 is loan 3's request, not loan 1's
        d.facility.originate(wrongReq);
        vm.expectRevert(); // due before the recovery request matures
        d.facility.originate(early);
        vm.stopPrank();
    }

    function test_Originate_RecoveryMustMatureBeforeEscapeCouldComplete() public {
        uint256 rel = _releaseA();
        vm.prank(lender);
        uint256 t = BasicAccount(payable(A)).getTimeLockPeriodSec();
        assertEq(t, 1 days);
        uint256 margin = d.controller.RECOVERY_MARGIN();
        uint256 boundary = rel + margin - t; // first second at which rel <= now + T - margin
        CreditFacility.OriginateParams memory p = _params(1, A, A_LOAN1_RECOVERY_TX, uint64(rel + 1 hours));

        // one second too early: an escape requested now would complete less than `margin` after recovery matures
        vm.warp(boundary - 1);
        vm.prank(lender);
        vm.expectRevert(
            abi.encodeWithSelector(Controller.RecoveryMaturesAfterEscape.selector, A_LOAN1_RECOVERY_TX, rel, rel - 1)
        );
        d.facility.originate(p);

        // exactly at the bound: accepted
        vm.warp(boundary);
        vm.prank(lender);
        d.facility.originate(p);
        assertEq(uint8(d.facility.loan(1).state), uint8(IPinkyFacility.LoanState.ACTIVE));
    }

    function test_Originate_OnlyLender_NoDuplicate() public {
        CreditFacility.OriginateParams memory p = _params(1, A, A_LOAN1_RECOVERY_TX, uint64(_releaseA() + 1 hours));
        vm.prank(stranger);
        vm.expectRevert(CreditFacility.NotLender.selector);
        d.facility.originate(p);
        _originateA();
        CreditFacility.OriginateParams memory second = _params(3, A, 4, uint64(_releaseA() + 1 hours));
        vm.prank(lender);
        vm.expectRevert(abi.encodeWithSelector(CreditFacility.AccountHasActiveLoan.selector, A, uint256(1)));
        d.facility.originate(second); // one active loan per account
    }

    // ============================================================ payments

    function test_RoutinePayment_PermissionlessRelay_Completes() public {
        _originateA();
        EngineBlox.MetaTransaction memory m = _signTransfer(A, supplier, 100 * USD);
        vm.prank(stranger); // anyone may relay; the signature is the authority
        uint256 id = d.controller.relayPayment(1, m);
        assertEq(uint8(_status(A, id)), uint8(EngineBlox.TxStatus.COMPLETED));
        assertEq(d.token.balanceOf(supplier), 100 * USD);
        assertEq(d.token.balanceOf(A), 30 * USD);
    }

    function test_RoutinePayment_Refusals() public {
        _originateA();
        EngineBlox.MetaTransaction memory badTo = _signTransfer(A, stranger, 10 * USD);
        vm.expectRevert(abi.encodeWithSelector(Controller.RecipientNotAllowed.selector, stranger));
        d.controller.relayPayment(1, badTo);

        EngineBlox.MetaTransaction memory overCap = _signTransfer(A, supplier, 101 * USD);
        vm.expectRevert(abi.encodeWithSelector(Controller.OverRoutineCap.selector, 101 * USD, 100 * USD));
        d.controller.relayPayment(1, overCap);

        d.controller.relayPayment(1, _signTransfer(A, supplier, 100 * USD)); // leaves exactly the reserve
        EngineBlox.MetaTransaction memory breaksReserve = _signTransfer(A, supplier, 1 * USD);
        vm.expectRevert(abi.encodeWithSelector(Controller.ReserveViolation.selector, 29 * USD, 30 * USD));
        d.controller.relayPayment(1, breaksReserve);
    }

    function test_RoutinePayment_TamperReplayAndWrongSigner() public {
        _originateA();
        EngineBlox.MetaTransaction memory m = _signTransfer(A, supplier, 10 * USD);
        EngineBlox.MetaTransaction memory t = abi.decode(abi.encode(m), (EngineBlox.MetaTransaction)); // deep copy
        t.txRecord.params.executionParams = abi.encode(supplier, 90 * USD); // altered amount, same signature
        vm.expectRevert();
        d.controller.relayPayment(1, t);

        d.controller.relayPayment(1, m);
        vm.expectRevert(); // nonce consumed
        d.controller.relayPayment(1, m);

        // a meta signed by the owner (not the covenant's borrower signer) is refused
        EngineBlox.MetaTransaction memory o = _signTransfer(A, supplier, 10 * USD);
        o.params.signer = owner;
        vm.expectRevert(abi.encodeWithSelector(Controller.BadMetaTx.selector, "signer"));
        d.controller.relayPayment(1, o);
    }

    function test_DirectUnauthorizedTransfers_RefusedByAccount() public {
        _originateA();
        BasicAccount acct = BasicAccount(payable(A));
        EngineBlox.MetaTransaction memory m = _signTransfer(A, stranger, 50 * USD);
        // borrower's own signed transfer to a non-approved recipient, submitted directly (not via controller)
        address[3] memory who = [borrower, owner, setup];
        for (uint256 i; i < who.length; i++) {
            vm.prank(who[i]);
            vm.expectRevert();
            acct.requestAndApproveExecution(m);
        }
        // owner cannot time-lock a transfer itself
        vm.prank(owner);
        vm.expectRevert();
        acct.executeWithTimeLock(address(d.token), 0, 0xa9059cbb, abi.encode(owner, 1), 0, keccak256("ERC20_TRANSFER"));
        // and nobody can execute approve any more
        vm.prank(borrower);
        vm.expectRevert();
        acct.executeWithTimeLock(address(d.token), 0, 0x095ea7b3, abi.encode(stranger, 1), 0, keccak256("PINKY_ALLOWANCE"));
        assertEq(d.token.balanceOf(A), 130 * USD);
    }

    // ============================================================ sensitive

    function test_Sensitive_PendingThenCancelledByLender() public {
        _originateA();
        uint256 id = _requestSensitive(stranger, 50 * USD); // new vendor, needs review
        assertEq(uint8(_status(A, id)), uint8(EngineBlox.TxStatus.PENDING));
        d.controller.registerSensitive(1, id);

        // borrower side cannot cancel or self-approve, even after the timelock
        vm.prank(borrower);
        vm.expectRevert();
        BasicAccount(payable(A)).cancelTimeLockExecution(id);
        vm.warp(block.timestamp + 2 days);
        address[2] memory who = [borrower, owner];
        for (uint256 i; i < who.length; i++) {
            vm.prank(who[i]);
            vm.expectRevert();
            BasicAccount(payable(A)).approveTimeLockExecution(id);
        }

        vm.prank(lender);
        BasicAccount(payable(A)).cancelTimeLockExecution(id);
        assertEq(uint8(_status(A, id)), uint8(EngineBlox.TxStatus.CANCELLED));
        d.controller.reportSensitiveCancelled(1, id);
        assertEq(d.token.balanceOf(stranger), 0);
    }

    function test_Sensitive_LenderApproval_ReserveRecheckedAtExecution() public {
        _originateA();
        uint256 id = _requestSensitive(stranger, 60 * USD);
        uint256 id2 = _requestSensitive(stranger, 60 * USD); // two pending: aggregate would break reserve
        d.controller.approveSensitive(1, _lenderApproveMeta(A, id));
        assertEq(uint8(_status(A, id)), uint8(EngineBlox.TxStatus.COMPLETED));
        assertEq(d.token.balanceOf(stranger), 60 * USD);

        EngineBlox.MetaTransaction memory m2 = _lenderApproveMeta(A, id2);
        vm.expectRevert(abi.encodeWithSelector(Controller.ReserveViolation.selector, 10 * USD, 30 * USD));
        d.controller.approveSensitive(1, m2);
        assertEq(uint8(_status(A, id2)), uint8(EngineBlox.TxStatus.PENDING));
    }

    function test_Sensitive_OnlyLenderSignatureAccepted() public {
        _originateA();
        uint256 id = _requestSensitive(stranger, 10 * USD);
        EngineBlox.MetaTransaction memory m = _lenderApproveMeta(A, id);
        m.params.signer = owner;
        vm.expectRevert(abi.encodeWithSelector(Controller.BadMetaTx.selector, "signer"));
        d.controller.approveSensitive(1, m);
    }

    // =========================================================== governance

    function test_Governance_FastReplacementRefused_DirectEarlyReplacementRejected() public {
        _originateA();
        BasicAccount acct = BasicAccount(payable(A));
        vm.prank(owner);
        uint256 id = acct.updateBroadcasterRequest(stranger, address(d.controller));
        EngineBlox.MetaTransaction memory m = _ownerBroadcasterApprovalMeta(A, id);

        vm.expectRevert(abi.encodeWithSelector(Controller.CovenantActive.selector, A, uint256(1)));
        d.controller.relayGovernance(A, m);
        vm.prank(setup); // the old setup relayer no longer has the broadcaster role
        vm.expectRevert();
        acct.updateBroadcasterApprovalWithMetaTx(m);
        vm.prank(owner); // direct path enforces the 1-day timelock
        vm.expectRevert();
        acct.updateBroadcasterDelayedApproval(id);

        address[] memory b = acct.getBroadcasters();
        assertEq(b.length, 1);
        assertEq(b[0], address(d.controller));
    }

    function test_Governance_NonGovernanceHandlerRefused() public {
        EngineBlox.MetaTransaction memory m = _signTransfer(A, supplier, 1);
        vm.expectRevert(abi.encodeWithSelector(Controller.NotGovernanceHandler.selector, GCD.REQUEST_AND_APPROVE_EXECUTION_SELECTOR));
        d.controller.relayGovernance(A, m);
    }

    // ============================================================= recovery

    function test_PrematureCollection_Refused() public {
        _originateA();
        vm.expectRevert();
        d.facility.collect(1); // ACTIVE, not defaulted
        vm.expectRevert(abi.encodeWithSelector(CreditFacility.NotOverdue.selector, uint256(1)));
        d.facility.markOverdue(1);

        // even with the switch flipped (lender may approve the matured request any time),
        // an ACTIVE loan cannot be collected
        vm.warp(_releaseA() + 1);
        vm.prank(lender);
        BasicAccount(payable(A)).approveTimeLockExecution(A_LOAN1_RECOVERY_TX);
        vm.expectRevert();
        d.facility.collect(1);
    }

    function test_EscapeAttempt_Default_MatureRecovery_CappedCollection_EventualExit() public {
        _originateA();
        d.controller.relayPayment(1, _signTransfer(A, supplier, 100 * USD)); // spend on the order; 30 left
        BasicAccount acct = BasicAccount(payable(A));

        // borrower tries to leave early: delayed broadcaster replacement request
        vm.prank(owner);
        uint256 escapeId = acct.updateBroadcasterRequest(stranger, address(d.controller));
        vm.expectRevert(); // not an escape record
        d.facility.markEscape(1, A_LOAN1_RECOVERY_TX);
        d.facility.markEscape(1, escapeId);
        assertEq(uint8(d.facility.loan(1).state), uint8(IPinkyFacility.LoanState.DEFAULTED));

        // spending is frozen once defaulted
        EngineBlox.MetaTransaction memory late = _signTransfer(A, supplier, 1 * USD);
        vm.expectRevert(abi.encodeWithSelector(Controller.WrongLoanState.selector, uint256(1)));
        d.controller.relayPayment(1, late);

        // switch not yet active -> no collection
        vm.expectRevert(abi.encodeWithSelector(CreditFacility.SwitchNotActive.selector, A, uint256(1)));
        d.facility.collect(1);

        // the pre-queued recovery request matures (before the escape request can)
        vm.warp(_releaseA() + 1);
        vm.prank(lender);
        acct.approveTimeLockExecution(A_LOAN1_RECOVERY_TX);

        // partial collection: capped at the account's balance
        assertEq(d.facility.collect(1), 30 * USD);
        assertEq(d.facility.outstanding(1), 80 * USD);
        assertEq(d.token.balanceOf(A), 0);

        // customer pays the business $200; collection is capped at the remaining debt
        vm.prank(deployer);
        d.token.mint(A, 200 * USD);
        assertEq(d.facility.collect(1), 80 * USD);
        assertEq(d.token.balanceOf(A), 120 * USD);
        assertEq(uint8(d.facility.loan(1).state), uint8(IPinkyFacility.LoanState.CLOSED));
        vm.expectRevert();
        d.facility.collect(1); // nothing more after debt is zero
        assertEq(d.token.balanceOf(A), 120 * USD);

        // eventual exit: after its own 1-day timelock the owner completes the replacement
        vm.prank(lender);
        uint256 rel = acct.getTransaction(escapeId).releaseTime;
        vm.warp(rel + 1);
        vm.prank(owner);
        acct.updateBroadcasterDelayedApproval(escapeId);
        address[] memory b = acct.getBroadcasters();
        assertEq(b[0], stranger);
    }

    function test_OverdueDefault_CollectionCappedAndDebtReducedOnce() public {
        uint64 due = _originateA();
        d.controller.relayPayment(1, _signTransfer(A, supplier, 100 * USD));
        // partial voluntary repayment of 20 (leaves reserve 10? no: reserve is not checked on repayment)
        d.controller.relayPayment(1, _signTransfer(A, address(d.facility), 20 * USD));
        assertEq(d.facility.outstanding(1), 90 * USD);

        vm.warp(due + 1);
        d.facility.markOverdue(1);
        vm.prank(lender);
        BasicAccount(payable(A)).approveTimeLockExecution(A_LOAN1_RECOVERY_TX);
        assertEq(d.facility.collect(1), 10 * USD);
        IPinkyFacility.Loan memory l = d.facility.loan(1);
        assertEq(l.repaid, 20 * USD);
        assertEq(l.collected, 10 * USD);
        assertEq(d.facility.outstanding(1), 80 * USD);
        vm.expectRevert(abi.encodeWithSelector(CreditFacility.NothingToCollect.selector, uint256(1)));
        d.facility.collect(1);
    }

    // ===================================================== repay + release

    function test_Repayment_ThenCooperativeRelease() public {
        _originateA();
        d.controller.relayPayment(1, _signTransfer(A, supplier, 100 * USD));
        vm.prank(deployer);
        d.token.mint(A, 200 * USD); // customer paid (fixture)

        EngineBlox.MetaTransaction memory over = _signTransfer(A, address(d.facility), 111 * USD);
        vm.expectRevert(abi.encodeWithSelector(Controller.ExceedsOutstanding.selector, 111 * USD, 110 * USD));
        d.controller.relayPayment(1, over);

        d.controller.relayPayment(1, _signTransfer(A, address(d.facility), 110 * USD));
        assertEq(uint8(d.facility.loan(1).state), uint8(IPinkyFacility.LoanState.REPAID));
        assertEq(d.facility.outstanding(1), 0);
        assertEq(d.facility.activeLoanOf(A), 0);
        assertEq(d.token.balanceOf(A), 120 * USD); // $90 profit on $30 equity
        assertEq(d.token.balanceOf(address(d.facility)), 110 * USD);
        vm.expectRevert();
        d.facility.collect(1);

        // cooperative release: owner replaces the controller, controller relays now
        BasicAccount acct = BasicAccount(payable(A));
        vm.prank(owner);
        uint256 id = acct.updateBroadcasterRequest(stranger, address(d.controller));
        d.controller.relayGovernance(A, _ownerBroadcasterApprovalMeta(A, id));
        address[] memory b = acct.getBroadcasters();
        assertEq(b.length, 1);
        assertEq(b[0], stranger);
    }

    function test_LenderWithdraw_OnlyLender() public {
        vm.prank(stranger);
        vm.expectRevert(CreditFacility.NotLender.selector);
        d.facility.withdraw(stranger, 1);
    }
}
