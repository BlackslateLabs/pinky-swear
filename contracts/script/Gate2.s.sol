// SPDX-License-Identifier: MIT
pragma solidity 0.8.35;

import {Script, console2} from "forge-std/Script.sol";
import {BasicAccount} from "@bloxchain/contracts/account/BasicAccount.sol";
import {EngineBlox} from "@bloxchain/contracts/core/lib/EngineBlox.sol";
import {IGuardController} from "@bloxchain/contracts/core/execution/interface/IGuardController.sol";
import {ISecureOwnable} from "@bloxchain/contracts/core/security/interface/ISecureOwnable.sol";
import {IRuntimeRBAC} from "@bloxchain/contracts/core/access/interface/IRuntimeRBAC.sol";
import {GuardControllerDefinitions as GCD} from
    "@bloxchain/contracts/core/execution/lib/definitions/GuardControllerDefinitions.sol";
import {RuntimeRBACDefinitions as RRD} from
    "@bloxchain/contracts/core/access/lib/definitions/RuntimeRBACDefinitions.sol";
import {RecoverySwitch} from "../src/RecoverySwitch.sol";
import {TestToken} from "../src/TestToken.sol";
import {CreditFacility} from "../src/CreditFacility.sol";
import {Controller} from "../src/Controller.sol";

/// @title Gate2
/// @notice Deploys TestToken + CreditFacility + Controller and adopts the controller as the
///         sole broadcaster on existing Gate-1 accounts, WITHOUT touching their pending
///         recovery requests (PINKY_CREDITOR grants and the switch whitelist are left intact).
///
/// Per account (owner signs every config meta-tx; the temporary setup broadcaster relays):
///   1. guard config : register approve(address,uint256); whitelist token for transfer + approve
///   2. role config  : PINKY_OPERATOR = borrower signer (sign routine transfers, request
///                     sensitive ones); broadcaster may execute transfer meta-txs; creditor may
///                     sign approvals of / directly cancel sensitive transfers; owner may sign
///                     the one-off approve.
///   3. allowance    : account.approve(facility, max) via owner-signed meta-tx
///   4. lock approve : remove both approve grants and the approve whitelist entry
///   5. adopt        : owner requests broadcaster update (setup -> controller), signs the meta
///                     approval, setup broadcaster relays it. Verify controller is sole broadcaster.
contract Gate2 is Script {
    bytes4 public constant TRANSFER_SEL = 0xa9059cbb;
    bytes4 public constant APPROVE_SEL = 0x095ea7b3;
    string internal constant APPROVE_SIG = "approve(address,uint256)";
    string internal constant APPROVE_OP_NAME = "PINKY_ALLOWANCE";
    bytes32 public constant OPERATOR_ROLE = keccak256("PINKY_OPERATOR");
    bytes32 public constant CREDITOR_ROLE = keccak256("PINKY_CREDITOR");
    uint256 internal constant META_DEADLINE_SEC = 1 hours;

    struct Deployed {
        TestToken token;
        CreditFacility facility;
        Controller controller;
    }

    struct Keys {
        uint256 deployerPk;
        uint256 ownerPk;
        uint256 setupPk;
        uint256 lenderPk;
        address borrowerSigner;
    }

    function run() external {
        Keys memory k = Keys({
            deployerPk: vm.envUint("DEPLOYER_PRIVATE_KEY"),
            ownerPk: vm.envUint("OWNER_PRIVATE_KEY"),
            setupPk: vm.envUint("SETUP_BROADCASTER_PRIVATE_KEY"),
            lenderPk: vm.envUint("LENDER_PRIVATE_KEY"),
            borrowerSigner: vm.envAddress("BORROWER_SIGNER_ADDRESS")
        });
        RecoverySwitch sw = RecoverySwitch(vm.envAddress("SWITCH"));
        Deployed memory d = deploy(k, sw);
        address[] memory accounts = vm.envAddress("ACCOUNTS", ",");
        for (uint256 i; i < accounts.length; i++) {
            adopt(k, d, accounts[i]);
            console2.log("adopted", accounts[i]);
        }
        console2.log("TestToken     ", address(d.token));
        console2.log("CreditFacility", address(d.facility));
        console2.log("Controller    ", address(d.controller));
    }

    function deploy(Keys memory k, RecoverySwitch sw) public returns (Deployed memory d) {
        vm.startBroadcast(k.deployerPk);
        d.token = new TestToken(vm.addr(k.deployerPk));
        d.facility = new CreditFacility(vm.addr(k.lenderPk), d.token, sw);
        d.controller = new Controller(d.facility);
        d.facility.setController(address(d.controller));
        vm.stopBroadcast();
    }

    function adopt(Keys memory k, Deployed memory d, address account) public {
        BasicAccount acct = BasicAccount(payable(account));
        address setup = vm.addr(k.setupPk);
        address owner = vm.addr(k.ownerPk);
        {
            address[] memory b = acct.getBroadcasters();
            require(b.length == 1 && b[0] == setup, "setup broadcaster must be sole broadcaster");
            require(acct.owner() == owner, "owner mismatch");
        }

        // 1. guard config
        {
            EngineBlox.TxAction[] memory acts = new EngineBlox.TxAction[](2);
            acts[0] = EngineBlox.TxAction.SIGN_META_REQUEST_AND_APPROVE;
            acts[1] = EngineBlox.TxAction.EXECUTE_META_REQUEST_AND_APPROVE;
            IGuardController.GuardConfigAction[] memory g = new IGuardController.GuardConfigAction[](3);
            g[0] = _gAction(IGuardController.GuardConfigActionType.REGISTER_FUNCTION, abi.encode(APPROVE_SIG, APPROVE_OP_NAME, acts));
            g[1] = _gAction(IGuardController.GuardConfigActionType.ADD_TARGET_TO_WHITELIST, abi.encode(TRANSFER_SEL, address(d.token)));
            g[2] = _gAction(IGuardController.GuardConfigActionType.ADD_TARGET_TO_WHITELIST, abi.encode(APPROVE_SEL, address(d.token)));
            _guardBatch(acct, k, g);
        }

        // 2. role config
        {
            IRuntimeRBAC.RoleConfigAction[] memory a = new IRuntimeRBAC.RoleConfigAction[](11);
            a[0] = _rAction(IRuntimeRBAC.RoleConfigActionType.CREATE_ROLE, abi.encode("PINKY_OPERATOR", uint256(1)));
            a[1] = _rAction(IRuntimeRBAC.RoleConfigActionType.ADD_WALLET, abi.encode(OPERATOR_ROLE, k.borrowerSigner));
            a[2] = _grant(OPERATOR_ROLE, TRANSFER_SEL, _b(3) | _b(0)); // SIGN_META_RAA | TD_REQUEST
            a[3] = _grant(OPERATOR_ROLE, GCD.REQUEST_AND_APPROVE_EXECUTION_SELECTOR, _b(3));
            a[4] = _grant(OPERATOR_ROLE, GCD.EXECUTE_WITH_TIMELOCK_SELECTOR, _b(0));
            a[5] = _grant(EngineBlox.BROADCASTER_ROLE, TRANSFER_SEL, _b(6) | _b(7)); // EXEC_META_RAA | EXEC_META_APPROVE
            a[6] = _grant(EngineBlox.BROADCASTER_ROLE, APPROVE_SEL, _b(6));
            a[7] = _grant(EngineBlox.OWNER_ROLE, APPROVE_SEL, _b(3));
            a[8] = _grant(CREDITOR_ROLE, TRANSFER_SEL, _b(4) | _b(2)); // SIGN_META_APPROVE | TD_CANCEL
            a[9] = _grant(CREDITOR_ROLE, GCD.APPROVE_TIMELOCK_EXECUTION_META_SELECTOR, _b(4));
            a[10] = _grant(CREDITOR_ROLE, GCD.CANCEL_TIMELOCK_EXECUTION_SELECTOR, _b(2));
            _roleBatch(acct, k, a);
        }

        // 3. allowance account -> facility (the only approve the account will ever execute)
        {
            EngineBlox.MetaTransaction memory m = _signNew(
                acct,
                k.ownerPk,
                setup,
                address(d.token),
                keccak256(bytes(APPROVE_OP_NAME)),
                APPROVE_SEL,
                abi.encode(address(d.facility), type(uint256).max),
                GCD.REQUEST_AND_APPROVE_EXECUTION_SELECTOR
            );
            vm.broadcast(k.setupPk);
            uint256 id = acct.requestAndApproveExecution(m);
            _requireStatus(acct, setup, id, EngineBlox.TxStatus.COMPLETED, "allowance");
            require(d.token.allowance(account, address(d.facility)) == type(uint256).max, "allowance not set");
        }

        // 4. lock approve: drop grants + whitelist
        {
            IRuntimeRBAC.RoleConfigAction[] memory a = new IRuntimeRBAC.RoleConfigAction[](2);
            a[0] = _rAction(IRuntimeRBAC.RoleConfigActionType.REMOVE_FUNCTION_FROM_ROLE, abi.encode(EngineBlox.OWNER_ROLE, APPROVE_SEL));
            a[1] = _rAction(IRuntimeRBAC.RoleConfigActionType.REMOVE_FUNCTION_FROM_ROLE, abi.encode(EngineBlox.BROADCASTER_ROLE, APPROVE_SEL));
            _roleBatch(acct, k, a);
            IGuardController.GuardConfigAction[] memory g = new IGuardController.GuardConfigAction[](1);
            g[0] = _gAction(IGuardController.GuardConfigActionType.REMOVE_TARGET_FROM_WHITELIST, abi.encode(APPROVE_SEL, address(d.token)));
            _guardBatch(acct, k, g);
        }

        // 5. adopt the controller as sole broadcaster
        {
            vm.broadcast(k.ownerPk);
            uint256 reqId = acct.updateBroadcasterRequest(address(d.controller), setup);
            vm.startPrank(setup);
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
            m.signature = _sig(k.ownerPk, m.message);
            vm.broadcast(k.setupPk);
            acct.updateBroadcasterApprovalWithMetaTx(m);

            address[] memory b = acct.getBroadcasters();
            require(b.length == 1 && b[0] == address(d.controller), "controller is not sole broadcaster");
        }
    }

    // ------------------------------------------------------------------ helpers

    function _guardBatch(BasicAccount acct, Keys memory k, IGuardController.GuardConfigAction[] memory g) internal {
        address setup = vm.addr(k.setupPk);
        EngineBlox.MetaTransaction memory m = _signNew(
            acct, k.ownerPk, setup, address(acct), GCD.CONTROLLER_CONFIG_BATCH, GCD.GUARD_CONFIG_BATCH_EXECUTE_SELECTOR,
            abi.encode(g), GCD.GUARD_CONFIG_BATCH_META_SELECTOR
        );
        vm.broadcast(k.setupPk);
        uint256 id = acct.guardConfigBatchRequestAndApprove(m);
        _requireStatus(acct, setup, id, EngineBlox.TxStatus.COMPLETED, "guard batch");
    }

    function _roleBatch(BasicAccount acct, Keys memory k, IRuntimeRBAC.RoleConfigAction[] memory a) internal {
        address setup = vm.addr(k.setupPk);
        EngineBlox.MetaTransaction memory m = _signNew(
            acct, k.ownerPk, setup, address(acct), RRD.ROLE_CONFIG_BATCH, RRD.ROLE_CONFIG_BATCH_EXECUTE_SELECTOR,
            abi.encode(a), RRD.ROLE_CONFIG_BATCH_META_SELECTOR
        );
        vm.broadcast(k.setupPk);
        uint256 id = acct.roleConfigBatchRequestAndApprove(m);
        _requireStatus(acct, setup, id, EngineBlox.TxStatus.COMPLETED, "role batch");
    }

    function _signNew(
        BasicAccount acct,
        uint256 signerPk,
        address reader,
        address target,
        bytes32 opType,
        bytes4 execSel,
        bytes memory params,
        bytes4 handlerSel
    ) internal returns (EngineBlox.MetaTransaction memory m) {
        address signer = vm.addr(signerPk);
        vm.startPrank(reader);
        EngineBlox.MetaTxParams memory p = acct.createMetaTxParams(
            address(acct), handlerSel, EngineBlox.TxAction.SIGN_META_REQUEST_AND_APPROVE, META_DEADLINE_SEC, 0, signer
        );
        m = acct.generateUnsignedMetaTransactionForNew(signer, target, 0, 0, opType, execSel, params, p);
        vm.stopPrank();
        m.signature = _sig(signerPk, m.message);
    }

    function _sig(uint256 pk, bytes32 digest) internal pure returns (bytes memory) {
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(pk, digest);
        return abi.encodePacked(r, s, v);
    }

    function _gAction(IGuardController.GuardConfigActionType t, bytes memory data)
        internal
        pure
        returns (IGuardController.GuardConfigAction memory)
    {
        return IGuardController.GuardConfigAction({actionType: t, data: data});
    }

    function _rAction(IRuntimeRBAC.RoleConfigActionType t, bytes memory data)
        internal
        pure
        returns (IRuntimeRBAC.RoleConfigAction memory)
    {
        return IRuntimeRBAC.RoleConfigAction({actionType: t, data: data});
    }

    function _grant(bytes32 role, bytes4 sel, uint16 bitmap) internal pure returns (IRuntimeRBAC.RoleConfigAction memory) {
        bytes4[] memory h = new bytes4[](1);
        h[0] = sel;
        return _rAction(
            IRuntimeRBAC.RoleConfigActionType.ADD_FUNCTION_TO_ROLE,
            abi.encode(role, EngineBlox.FunctionPermission({functionSelector: sel, grantedActionsBitmap: bitmap, handlerForSelectors: h}))
        );
    }

    function _b(uint8 action) internal pure returns (uint16) {
        return uint16(1) << action;
    }

    function _requireStatus(BasicAccount acct, address reader, uint256 id, EngineBlox.TxStatus want, string memory what)
        internal
    {
        vm.prank(reader);
        EngineBlox.TxRecord memory r = acct.getTransaction(id);
        require(r.status == want, string.concat(what, ": unexpected inner status"));
    }
}
