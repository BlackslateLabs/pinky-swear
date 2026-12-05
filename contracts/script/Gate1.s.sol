// SPDX-License-Identifier: MIT
pragma solidity 0.8.35;

import {Script, console2} from "forge-std/Script.sol";
import {BasicAccount} from "@bloxchain/contracts/account/BasicAccount.sol";
import {EngineBlox} from "@bloxchain/contracts/core/lib/EngineBlox.sol";
import {IGuardController} from "@bloxchain/contracts/core/execution/interface/IGuardController.sol";
import {IRuntimeRBAC} from "@bloxchain/contracts/core/access/interface/IRuntimeRBAC.sol";
import {GuardControllerDefinitions as GCD} from
    "@bloxchain/contracts/core/execution/lib/definitions/GuardControllerDefinitions.sol";
import {RuntimeRBACDefinitions as RRD} from
    "@bloxchain/contracts/core/access/lib/definitions/RuntimeRBACDefinitions.sol";
import {RecoverySwitch} from "../src/RecoverySwitch.sol";

/// @title Gate1
/// @notice Gate 1 of pinky-swear: start the 24h clock on the borrower's protected recovery request.
///
/// Preconditions: a fresh official BasicAccount minted by BasicFactory with
///   owner = OWNER, broadcaster = SETUP_BROADCASTER, recovery = RECOVERY, timelock = 1 day.
///
/// Steps (all on the borrower's own account):
///   1. Deploy the immutable RecoverySwitch (or reuse SWITCH if set).
///   2. Guard config (owner signs, setup broadcaster relays): register `activate(uint256)`
///      and whitelist the switch as its only target.
///   3. Role config (owner signs, setup broadcaster relays): create PINKY_CREDITOR, add the
///      lender, grant it time-delay REQUEST + APPROVE on `activate`, plus the matching
///      handler grants. Nobody is granted CANCEL, so the borrower cannot cancel it.
///   4. Lender queues `executeWithTimeLock(switch, activate(LOAN_ID))`. It can only be
///      approved after the account's 1 day timelock.
contract Gate1 is Script {
    string internal constant ACTIVATE_SIG = "activate(uint256)";
    string internal constant ACTIVATE_OP_NAME = "PINKY_RECOVERY_ACTIVATE";
    string internal constant CREDITOR_ROLE_NAME = "PINKY_CREDITOR";
    uint256 internal constant META_DEADLINE_SEC = 1 hours;
    uint256 internal constant ACTIVATE_GAS_LIMIT = 150_000;

    bytes4 public constant ACTIVATE_SELECTOR = bytes4(keccak256(bytes(ACTIVATE_SIG)));
    bytes32 public constant ACTIVATE_OP_TYPE = keccak256(bytes(ACTIVATE_OP_NAME));
    bytes32 public constant CREDITOR_ROLE = keccak256(bytes(CREDITOR_ROLE_NAME));

    struct Cfg {
        address account;
        address recoverySwitch; // zero => deploy a new one
        uint256 loanId;
        uint256 deployerPk;
        uint256 ownerPk;
        uint256 setupBroadcasterPk;
        uint256 lenderPk;
    }

    struct Result {
        address recoverySwitch;
        uint256 guardTxId;
        uint256 roleTxId;
        uint256 recoveryTxId;
        uint256 releaseTime;
    }

    function run() external returns (Result memory r) {
        Cfg memory c = Cfg({
            account: vm.envAddress("ACCOUNT"),
            recoverySwitch: vm.envOr("SWITCH", address(0)),
            loanId: vm.envOr("LOAN_ID", uint256(1)),
            deployerPk: vm.envUint("DEPLOYER_PRIVATE_KEY"),
            ownerPk: vm.envUint("OWNER_PRIVATE_KEY"),
            setupBroadcasterPk: vm.envUint("SETUP_BROADCASTER_PRIVATE_KEY"),
            lenderPk: vm.envUint("LENDER_PRIVATE_KEY")
        });
        r = execute(c);
        console2.log("account          ", c.account);
        console2.log("recoverySwitch   ", r.recoverySwitch);
        console2.log("guardConfig txId ", r.guardTxId);
        console2.log("roleConfig txId  ", r.roleTxId);
        console2.log("recovery txId    ", r.recoveryTxId);
        console2.log("releaseTime      ", r.releaseTime);
    }

    function execute(Cfg memory c) public returns (Result memory r) {
        BasicAccount acct = BasicAccount(payable(c.account));
        address owner = vm.addr(c.ownerPk);
        address setupBroadcaster = vm.addr(c.setupBroadcasterPk);
        address lender = vm.addr(c.lenderPk);

        _checkPreconditions(acct, owner, setupBroadcaster);

        // 1. Switch
        r.recoverySwitch = c.recoverySwitch;
        if (r.recoverySwitch == address(0)) {
            vm.broadcast(c.deployerPk);
            r.recoverySwitch = address(new RecoverySwitch());
        }

        // 2. Guard config: register activate(uint256), whitelist the switch.
        {
            EngineBlox.TxAction[] memory actions = new EngineBlox.TxAction[](3);
            actions[0] = EngineBlox.TxAction.EXECUTE_TIME_DELAY_REQUEST;
            actions[1] = EngineBlox.TxAction.EXECUTE_TIME_DELAY_APPROVE;
            actions[2] = EngineBlox.TxAction.EXECUTE_TIME_DELAY_CANCEL;

            IGuardController.GuardConfigAction[] memory g = new IGuardController.GuardConfigAction[](2);
            g[0] = IGuardController.GuardConfigAction({
                actionType: IGuardController.GuardConfigActionType.REGISTER_FUNCTION,
                data: abi.encode(ACTIVATE_SIG, ACTIVATE_OP_NAME, actions)
            });
            g[1] = IGuardController.GuardConfigAction({
                actionType: IGuardController.GuardConfigActionType.ADD_TARGET_TO_WHITELIST,
                data: abi.encode(ACTIVATE_SELECTOR, r.recoverySwitch)
            });

            EngineBlox.MetaTransaction memory m = _signOwnerMeta(
                acct,
                c.ownerPk,
                setupBroadcaster,
                GCD.CONTROLLER_CONFIG_BATCH,
                GCD.GUARD_CONFIG_BATCH_EXECUTE_SELECTOR,
                GCD.GUARD_CONFIG_BATCH_META_SELECTOR,
                abi.encode(g)
            );
            vm.broadcast(c.setupBroadcasterPk);
            r.guardTxId = acct.guardConfigBatchRequestAndApprove(m);
            _requireCompleted(acct, setupBroadcaster, r.guardTxId, "guard config");
        }

        // 3. Role config: PINKY_CREDITOR = lender, may request + approve activate (not cancel).
        {
            IRuntimeRBAC.RoleConfigAction[] memory a = new IRuntimeRBAC.RoleConfigAction[](5);
            a[0] = IRuntimeRBAC.RoleConfigAction({
                actionType: IRuntimeRBAC.RoleConfigActionType.CREATE_ROLE,
                data: abi.encode(CREDITOR_ROLE_NAME, uint256(1))
            });
            a[1] = IRuntimeRBAC.RoleConfigAction({
                actionType: IRuntimeRBAC.RoleConfigActionType.ADD_WALLET,
                data: abi.encode(CREDITOR_ROLE, lender)
            });
            a[2] = _grant(
                ACTIVATE_SELECTOR,
                _bit(EngineBlox.TxAction.EXECUTE_TIME_DELAY_REQUEST) | _bit(EngineBlox.TxAction.EXECUTE_TIME_DELAY_APPROVE)
            );
            a[3] = _grant(GCD.EXECUTE_WITH_TIMELOCK_SELECTOR, _bit(EngineBlox.TxAction.EXECUTE_TIME_DELAY_REQUEST));
            a[4] = _grant(GCD.APPROVE_TIMELOCK_EXECUTION_SELECTOR, _bit(EngineBlox.TxAction.EXECUTE_TIME_DELAY_APPROVE));

            EngineBlox.MetaTransaction memory m = _signOwnerMeta(
                acct,
                c.ownerPk,
                setupBroadcaster,
                RRD.ROLE_CONFIG_BATCH,
                RRD.ROLE_CONFIG_BATCH_EXECUTE_SELECTOR,
                RRD.ROLE_CONFIG_BATCH_META_SELECTOR,
                abi.encode(a)
            );
            vm.broadcast(c.setupBroadcasterPk);
            r.roleTxId = acct.roleConfigBatchRequestAndApprove(m);
            _requireCompleted(acct, setupBroadcaster, r.roleTxId, "role config");
        }

        // 4. Queue the protected recovery activation. Starts the 1 day clock.
        vm.broadcast(c.lenderPk);
        r.recoveryTxId = acct.executeWithTimeLock(
            r.recoverySwitch, 0, ACTIVATE_SELECTOR, abi.encode(c.loanId), ACTIVATE_GAS_LIMIT, ACTIVATE_OP_TYPE
        );

        vm.prank(setupBroadcaster);
        EngineBlox.TxRecord memory rec = acct.getTransaction(r.recoveryTxId);
        require(rec.status == EngineBlox.TxStatus.PENDING, "recovery request not PENDING");
        require(rec.params.target == r.recoverySwitch, "recovery target mismatch");
        require(rec.params.executionSelector == ACTIVATE_SELECTOR, "recovery selector mismatch");
        require(keccak256(rec.params.executionParams) == keccak256(abi.encode(c.loanId)), "loan id mismatch");
        r.releaseTime = rec.releaseTime;
    }

    // ---------------------------------------------------------------- helpers

    function _checkPreconditions(BasicAccount acct, address owner, address setupBroadcaster) internal {
        require(acct.owner() == owner, "owner mismatch");
        address[] memory b = acct.getBroadcasters();
        require(b.length == 1 && b[0] == setupBroadcaster, "expected setup broadcaster as sole broadcaster");
        vm.prank(setupBroadcaster);
        require(acct.getTimeLockPeriodSec() == 1 days, "timelock must be 1 day");
    }

    function _signOwnerMeta(
        BasicAccount acct,
        uint256 ownerPk,
        address relayer,
        bytes32 operationType,
        bytes4 executionSelector,
        bytes4 handlerSelector,
        bytes memory executionParams
    ) internal returns (EngineBlox.MetaTransaction memory m) {
        address owner = vm.addr(ownerPk);
        // Meta-tx builders are role-gated views: read them as the (role-bearing) relayer.
        vm.startPrank(relayer);
        EngineBlox.MetaTxParams memory p = acct.createMetaTxParams(
            address(acct),
            handlerSelector,
            EngineBlox.TxAction.SIGN_META_REQUEST_AND_APPROVE,
            META_DEADLINE_SEC,
            0,
            owner
        );
        m = acct.generateUnsignedMetaTransactionForNew(
            owner, address(acct), 0, 0, operationType, executionSelector, executionParams, p
        );
        vm.stopPrank();
        (uint8 v, bytes32 rr, bytes32 s) = vm.sign(ownerPk, m.message);
        m.signature = abi.encodePacked(rr, s, v);
    }

    function _grant(bytes4 selector, uint16 bitmap) internal pure returns (IRuntimeRBAC.RoleConfigAction memory) {
        bytes4[] memory self_ = new bytes4[](1);
        self_[0] = selector;
        EngineBlox.FunctionPermission memory fp =
            EngineBlox.FunctionPermission({functionSelector: selector, grantedActionsBitmap: bitmap, handlerForSelectors: self_});
        return IRuntimeRBAC.RoleConfigAction({
            actionType: IRuntimeRBAC.RoleConfigActionType.ADD_FUNCTION_TO_ROLE,
            data: abi.encode(CREDITOR_ROLE, fp)
        });
    }

    function _bit(EngineBlox.TxAction a) internal pure returns (uint16) {
        return uint16(1) << uint8(a);
    }

    function _requireCompleted(BasicAccount acct, address reader, uint256 txId, string memory what) internal {
        vm.prank(reader);
        EngineBlox.TxRecord memory rec = acct.getTransaction(txId);
        require(rec.status == EngineBlox.TxStatus.COMPLETED, string.concat(what, ": inner tx not COMPLETED"));
    }
}
