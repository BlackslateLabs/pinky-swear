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
import {TestToken} from "../src/TestToken.sol";

/// @title ExitB: a fully clean exit for account B after loan 2 is repaid
/// @notice B's controller is already removed (the setup broadcaster is B's sole broadcaster again).
///         Two residuals remain: the lender is still in B's PINKY_CREDITOR role, and B's pUSD
///         allowance to the CreditFacility is max. This script removes both, with owner-signed
///         meta-transactions relayed by B's current broadcaster (the setup broadcaster), copying
///         the Gate2 pattern in reverse. One small step per invocation (so each step reads the
///         state that was actually mined before it), in this order:
///
///   unlock()         whitelist pUSD for approve; give OWNER sign-request-and-approve and BROADCASTER
///                    relay-request-and-approve on approve(address,uint256). Nothing else, and the
///                    creditor never gets any approval power.
///   approveZero()    owner-signed account.approve(facility, 0), relayed by the setup broadcaster.
///   relock()         remove both approve grants and the approve whitelist entry (locked state).
///   removeCreditor() REMOVE_ROLE PINKY_CREDITOR: the lender leaves the role and every grant of the
///                    role is deleted with it (EngineBlox.removeRole). The role itself is gone.
///   verify()         read-only: asserts the fully released end state.
///   report()         read-only: prints the state (run before and after).
///
/// Optional, separate (cancel the two spare recovery activations still pending on B):
///   cancelUnlock()   owner gets EXECUTE_TIME_DELAY_CANCEL on activate(uint256)
///   cancelRecovery() owner cancels the pending activate requests (CANCEL_IDS, default 3,4)
///   cancelRelock()   owner's grant on activate(uint256) is removed again
///
/// Every step is idempotent: it reads the chain first, skips what is already done, and aborts with a
/// message when it finds a state it does not recognise (a half-done run is resumable by re-running
/// the same step, or the next one). Run every step against a fork first; keys come from the env.
contract ExitB is Script {
    bytes4 internal constant APPROVE_SEL = 0x095ea7b3;
    bytes4 internal constant ACTIVATE_SEL = 0xb260c42a; // activate(uint256)
    string internal constant APPROVE_OP_NAME = "PINKY_ALLOWANCE";
    bytes32 internal constant CREDITOR_ROLE = keccak256("PINKY_CREDITOR");
    uint256 internal constant META_DEADLINE_SEC = 1 hours;

    uint16 internal constant OWNER_APPROVE_BITS = uint16(1) << 3; // SIGN_META_REQUEST_AND_APPROVE
    uint16 internal constant BROADCASTER_APPROVE_BITS = uint16(1) << 6; // EXECUTE_META_REQUEST_AND_APPROVE
    uint16 internal constant CANCEL_BITS = uint16(1) << 2; // EXECUTE_TIME_DELAY_CANCEL

    struct Ctx {
        BasicAccount acct;
        TestToken token;
        address facility;
        address lender;
        address recoverySwitch;
        address controller;
        address owner;
        address setup;
        uint256 ownerPk;
        uint256 setupPk;
    }

    // ================================================================= read-only

    /// Prints B's state as the owner reads it. No transaction.
    function report() external {
        Ctx memory c = _ctx(false);
        _report(c);
    }

    /// Asserts the fully released end state (reverts if any line is false). No transaction.
    function verify() external {
        Ctx memory c = _ctx(false);
        require(c.token.allowance(address(c.acct), c.facility) == 0, "EXIT FAIL: allowance to the facility is not 0");
        (bool roleExists, bool lenderIn) = _creditor(c);
        require(!lenderIn, "EXIT FAIL: lender is still a creditor member");
        require(!roleExists, "EXIT FAIL: PINKY_CREDITOR role still exists");
        require(!_whitelisted(c), "EXIT FAIL: approve is still whitelisted for pUSD");
        (bool po,) = _grant(c, EngineBlox.OWNER_ROLE, APPROVE_SEL);
        (bool pb,) = _grant(c, EngineBlox.BROADCASTER_ROLE, APPROVE_SEL);
        require(!po && !pb, "EXIT FAIL: an approve grant is still held");
        require(c.acct.owner() == c.owner, "EXIT FAIL: owner changed");
        address[] memory b = c.acct.getBroadcasters();
        require(b.length == 1 && b[0] == c.setup, "EXIT FAIL: broadcaster changed");
        console2.log("EXIT: verified: allowance 0, lender not a creditor member (role removed), approve locked, owner and broadcaster unchanged");
    }

    // ================================================================= steps

    /// Step 1: the narrowest grant that lets the owner sign ONE approve and the broadcaster relay it.
    function unlock() external {
        Ctx memory c = _ctx(true);
        if (c.token.allowance(address(c.acct), c.facility) == 0) {
            console2.log("EXIT: allowance already 0; nothing to unlock (run relock to clear any leftover grant)");
            return;
        }
        (bool po, uint16 bo) = _grant(c, EngineBlox.OWNER_ROLE, APPROVE_SEL);
        (bool pb, uint16 bb) = _grant(c, EngineBlox.BROADCASTER_ROLE, APPROVE_SEL);
        require(!po || bo == OWNER_APPROVE_BITS, "EXIT ABORT: owner holds an unexpected approve grant");
        require(!pb || bb == BROADCASTER_APPROVE_BITS, "EXIT ABORT: broadcaster holds an unexpected approve grant");

        if (!_whitelisted(c)) {
            IGuardController.GuardConfigAction[] memory g = new IGuardController.GuardConfigAction[](1);
            g[0] = _gAction(IGuardController.GuardConfigActionType.ADD_TARGET_TO_WHITELIST, abi.encode(APPROVE_SEL, address(c.token)));
            _guardBatch(c, g);
        } else {
            console2.log("EXIT: approve already whitelisted for pUSD (resuming)");
        }

        uint256 n = (po ? 0 : 1) + (pb ? 0 : 1);
        if (n > 0) {
            IRuntimeRBAC.RoleConfigAction[] memory a = new IRuntimeRBAC.RoleConfigAction[](n);
            uint256 i;
            if (!po) a[i++] = _addGrant(EngineBlox.OWNER_ROLE, APPROVE_SEL, OWNER_APPROVE_BITS);
            if (!pb) a[i++] = _addGrant(EngineBlox.BROADCASTER_ROLE, APPROVE_SEL, BROADCASTER_APPROVE_BITS);
            _roleBatch(c, a);
        } else {
            console2.log("EXIT: approve grants already present (resuming)");
        }
        require(_whitelisted(c), "EXIT FAIL: whitelist entry missing after unlock");
        (po,) = _grant(c, EngineBlox.OWNER_ROLE, APPROVE_SEL);
        (pb,) = _grant(c, EngineBlox.BROADCASTER_ROLE, APPROVE_SEL);
        require(po && pb, "EXIT FAIL: approve grants missing after unlock");
        console2.log("EXIT: approve UNLOCKED (whitelist + owner sign + broadcaster relay). Run approveZero then relock now.");
    }

    /// Step 2: the one approve(facility, 0).
    function approveZero() external {
        Ctx memory c = _ctx(true);
        if (c.token.allowance(address(c.acct), c.facility) == 0) {
            console2.log("EXIT: allowance already 0; skipping approve");
            return;
        }
        require(_whitelisted(c), "EXIT ABORT: approve is not unlocked (whitelist missing); run unlock first");
        (bool po, uint16 bo) = _grant(c, EngineBlox.OWNER_ROLE, APPROVE_SEL);
        (bool pb, uint16 bb) = _grant(c, EngineBlox.BROADCASTER_ROLE, APPROVE_SEL);
        require(po && bo == OWNER_APPROVE_BITS && pb && bb == BROADCASTER_APPROVE_BITS, "EXIT ABORT: approve grants missing; run unlock first");

        EngineBlox.MetaTransaction memory m = _signNew(
            c,
            address(c.token),
            keccak256(bytes(APPROVE_OP_NAME)),
            APPROVE_SEL,
            abi.encode(c.facility, uint256(0)),
            GCD.REQUEST_AND_APPROVE_EXECUTION_SELECTOR
        );
        vm.broadcast(c.setupPk);
        uint256 id = c.acct.requestAndApproveExecution(m);
        _requireCompleted(c, id, "approve(facility, 0)");
        require(c.token.allowance(address(c.acct), c.facility) == 0, "EXIT FAIL: allowance not 0 after approve");
        console2.log("EXIT: allowance set to 0; bloxTxId", id);
    }

    /// Step 3: back to the locked state, whatever was left open.
    function relock() external {
        Ctx memory c = _ctx(true);
        (bool po,) = _grant(c, EngineBlox.OWNER_ROLE, APPROVE_SEL);
        (bool pb,) = _grant(c, EngineBlox.BROADCASTER_ROLE, APPROVE_SEL);
        uint256 n = (po ? 1 : 0) + (pb ? 1 : 0);
        if (n > 0) {
            IRuntimeRBAC.RoleConfigAction[] memory a = new IRuntimeRBAC.RoleConfigAction[](n);
            uint256 i;
            if (po) a[i++] = _rAction(IRuntimeRBAC.RoleConfigActionType.REMOVE_FUNCTION_FROM_ROLE, abi.encode(EngineBlox.OWNER_ROLE, APPROVE_SEL));
            if (pb) a[i++] = _rAction(IRuntimeRBAC.RoleConfigActionType.REMOVE_FUNCTION_FROM_ROLE, abi.encode(EngineBlox.BROADCASTER_ROLE, APPROVE_SEL));
            _roleBatch(c, a);
        } else {
            console2.log("EXIT: no approve grants to remove");
        }
        if (_whitelisted(c)) {
            IGuardController.GuardConfigAction[] memory g = new IGuardController.GuardConfigAction[](1);
            g[0] = _gAction(IGuardController.GuardConfigActionType.REMOVE_TARGET_FROM_WHITELIST, abi.encode(APPROVE_SEL, address(c.token)));
            _guardBatch(c, g);
        } else {
            console2.log("EXIT: approve not whitelisted");
        }
        (po,) = _grant(c, EngineBlox.OWNER_ROLE, APPROVE_SEL);
        (pb,) = _grant(c, EngineBlox.BROADCASTER_ROLE, APPROVE_SEL);
        require(!po && !pb && !_whitelisted(c), "EXIT FAIL: approve is not locked after relock");
        console2.log("EXIT: approve LOCKED again (no grant, no whitelist)");
    }

    /// Step 4: the lender leaves for good. REMOVE_ROLE deletes the role's wallets and all its grants.
    function removeCreditor() external {
        Ctx memory c = _ctx(true);
        (bool roleExists, bool lenderIn) = _creditor(c);
        if (!roleExists) {
            console2.log("EXIT: PINKY_CREDITOR already removed");
            return;
        }
        // Do not touch a role we do not recognise: it must be exactly {lender}.
        vm.startPrank(c.owner);
        address[] memory w = c.acct.getAuthorizedWallets(CREDITOR_ROLE);
        vm.stopPrank();
        require(lenderIn && w.length == 1 && w[0] == c.lender, "EXIT ABORT: PINKY_CREDITOR members are not exactly [lender]");
        IRuntimeRBAC.RoleConfigAction[] memory a = new IRuntimeRBAC.RoleConfigAction[](1);
        a[0] = _rAction(IRuntimeRBAC.RoleConfigActionType.REMOVE_ROLE, abi.encode(CREDITOR_ROLE));
        _roleBatch(c, a);
        (roleExists, lenderIn) = _creditor(c);
        require(!roleExists && !lenderIn, "EXIT FAIL: creditor role still present");
        console2.log("EXIT: PINKY_CREDITOR removed; the lender holds no role on B");
    }

    // ================================================================= optional: cancel the spare activations

    /// Owner gets cancel on activate(uint256) (the cancelTimeLockExecution handler grant is already the owner's).
    function cancelUnlock() external {
        Ctx memory c = _ctx(true);
        uint256[] memory ids = _cancelIds();
        bool anyPending;
        for (uint256 i; i < ids.length; i++) {
            if (_cancelable(c, ids[i])) anyPending = true;
        }
        if (!anyPending) {
            console2.log("EXIT: nothing left to cancel; no grant needed");
            return;
        }
        (bool p, uint16 bits) = _grant(c, EngineBlox.OWNER_ROLE, ACTIVATE_SEL);
        if (p) {
            require(bits == CANCEL_BITS, "EXIT ABORT: owner holds an unexpected activate grant");
            console2.log("EXIT: owner already holds cancel on activate (resuming)");
            return;
        }
        IRuntimeRBAC.RoleConfigAction[] memory a = new IRuntimeRBAC.RoleConfigAction[](1);
        a[0] = _addGrant(EngineBlox.OWNER_ROLE, ACTIVATE_SEL, CANCEL_BITS);
        _roleBatch(c, a);
        console2.log("EXIT: owner may cancel activate requests. Run cancelRecovery then cancelRelock now.");
    }

    /// Owner cancels the pending activate requests directly (CANCEL_IDS, default 3,4). Only recovery
    /// activations on the switch are ever cancelled; anything else aborts.
    function cancelRecovery() external {
        Ctx memory c = _ctx(true);
        uint256[] memory ids = _cancelIds();
        for (uint256 i; i < ids.length; i++) {
            if (!_cancelable(c, ids[i])) {
                console2.log("EXIT: already cancelled; bloxTxId", ids[i]);
                continue;
            }
            (bool p, uint16 bits) = _grant(c, EngineBlox.OWNER_ROLE, ACTIVATE_SEL);
            require(p && bits == CANCEL_BITS, "EXIT ABORT: owner cannot cancel yet; run cancelUnlock first");
            vm.broadcast(c.ownerPk);
            c.acct.cancelTimeLockExecution(ids[i]);
            require(_record(c, ids[i]).status == EngineBlox.TxStatus.CANCELLED, "EXIT FAIL: not cancelled");
            console2.log("EXIT: cancelled bloxTxId", ids[i]);
        }
    }

    /// The owner's grant on activate(uint256) is removed again.
    function cancelRelock() external {
        Ctx memory c = _ctx(true);
        (bool p,) = _grant(c, EngineBlox.OWNER_ROLE, ACTIVATE_SEL);
        if (!p) {
            console2.log("EXIT: owner holds no activate grant");
            return;
        }
        IRuntimeRBAC.RoleConfigAction[] memory a = new IRuntimeRBAC.RoleConfigAction[](1);
        a[0] = _rAction(IRuntimeRBAC.RoleConfigActionType.REMOVE_FUNCTION_FROM_ROLE, abi.encode(EngineBlox.OWNER_ROLE, ACTIVATE_SEL));
        _roleBatch(c, a);
        (p,) = _grant(c, EngineBlox.OWNER_ROLE, ACTIVATE_SEL);
        require(!p, "EXIT FAIL: owner still holds an activate grant");
        console2.log("EXIT: owner's activate grant removed");
    }

    // ================================================================= reads

    function _ctx(bool needKeys) internal returns (Ctx memory c) {
        require(block.chainid == 84532, "Base Sepolia (or a fork of it) only");
        string memory j = vm.readFile("../deployments/base-sepolia.json");
        c.acct = BasicAccount(payable(vm.parseJsonAddress(j, ".accounts.borrowerB.basicAccount")));
        c.token = TestToken(vm.parseJsonAddress(j, ".contracts.TestToken"));
        c.facility = vm.parseJsonAddress(j, ".contracts.CreditFacility");
        c.recoverySwitch = vm.parseJsonAddress(j, ".contracts.RecoverySwitch");
        c.controller = vm.parseJsonAddress(j, ".contracts.Controller");
        c.lender = vm.parseJsonAddress(j, ".roles.lender");
        c.owner = vm.parseJsonAddress(j, ".roles.owner");
        c.setup = vm.parseJsonAddress(j, ".roles.setupBroadcaster");
        if (needKeys) {
            c.ownerPk = vm.envUint("OWNER_PRIVATE_KEY");
            c.setupPk = vm.envUint("SETUP_BROADCASTER_PRIVATE_KEY");
            require(vm.addr(c.ownerPk) == c.owner, "OWNER_PRIVATE_KEY is not the recorded owner");
            require(vm.addr(c.setupPk) == c.setup, "SETUP_BROADCASTER_PRIVATE_KEY is not the recorded setup broadcaster");
        }
        require(c.acct.owner() == c.owner, "EXIT ABORT: B's owner is not the recorded owner");
        address[] memory b = c.acct.getBroadcasters();
        require(b.length == 1 && b[0] == c.setup, "EXIT ABORT: the setup broadcaster is not B's sole broadcaster (re-release B first)");
    }

    /// (role exists, lender is a member). hasRole reverts when the role was removed.
    function _creditor(Ctx memory c) internal view returns (bool roleExists, bool lenderIn) {
        try c.acct.hasRole(CREDITOR_ROLE, c.lender) returns (bool m) {
            return (true, m);
        } catch {
            return (false, false);
        }
    }

    function _whitelisted(Ctx memory c) internal returns (bool found) {
        vm.startPrank(c.owner); // role-gated read
        address[] memory t = c.acct.getFunctionWhitelistTargets(APPROVE_SEL);
        vm.stopPrank();
        for (uint256 i; i < t.length; i++) {
            if (t[i] == address(c.token)) found = true;
            else revert("EXIT ABORT: approve has an unexpected whitelisted target");
        }
    }

    /// (present, bitmap) of `sel` in `role`'s grants.
    function _grant(Ctx memory c, bytes32 role, bytes4 sel) internal returns (bool present, uint16 bitmap) {
        vm.startPrank(c.owner); // role-gated read
        EngineBlox.FunctionPermission[] memory p = c.acct.getActiveRolePermissions(role);
        vm.stopPrank();
        for (uint256 i; i < p.length; i++) {
            if (p[i].functionSelector == sel) return (true, p[i].grantedActionsBitmap);
        }
    }

    function _record(Ctx memory c, uint256 id) internal returns (EngineBlox.TxRecord memory r) {
        vm.startPrank(c.owner);
        r = c.acct.getTransaction(id);
        vm.stopPrank();
    }

    function _cancelIds() internal view returns (uint256[] memory ids) {
        uint256[] memory dflt = new uint256[](2);
        dflt[0] = 3;
        dflt[1] = 4;
        ids = vm.envOr("CANCEL_IDS", ",", dflt);
    }

    /// true: PENDING and a recovery activation on the switch (cancel it). false: already CANCELLED.
    /// Anything else aborts: only recovery activations are ever cancelled.
    function _cancelable(Ctx memory c, uint256 id) internal returns (bool) {
        EngineBlox.TxRecord memory r = _record(c, id);
        if (r.status == EngineBlox.TxStatus.CANCELLED) return false;
        require(r.status == EngineBlox.TxStatus.PENDING, "EXIT ABORT: request is neither pending nor cancelled");
        require(
            r.params.target == c.recoverySwitch && r.params.executionSelector == ACTIVATE_SEL,
            "EXIT ABORT: request is not an activate on the RecoverySwitch"
        );
        return true;
    }

    function _report(Ctx memory c) internal {
        console2.log("EXIT: account B", address(c.acct));
        console2.log("EXIT: allowance to facility", c.token.allowance(address(c.acct), c.facility));
        (bool roleExists, bool lenderIn) = _creditor(c);
        console2.log("EXIT: creditor role exists", roleExists);
        console2.log("EXIT: lender is a creditor member", lenderIn);
        console2.log("EXIT: approve whitelisted for pUSD", _whitelisted(c));
        (bool po,) = _grant(c, EngineBlox.OWNER_ROLE, APPROVE_SEL);
        (bool pb,) = _grant(c, EngineBlox.BROADCASTER_ROLE, APPROVE_SEL);
        console2.log("EXIT: owner approve grant", po);
        console2.log("EXIT: broadcaster approve grant", pb);
        (bool pa,) = _grant(c, EngineBlox.OWNER_ROLE, ACTIVATE_SEL);
        console2.log("EXIT: owner activate grant", pa);
        vm.startPrank(c.owner);
        uint256[] memory pend = c.acct.getPendingTransactions();
        vm.stopPrank();
        for (uint256 i; i < pend.length; i++) {
            EngineBlox.TxRecord memory r = _record(c, pend[i]);
            console2.log("EXIT: pending bloxTxId", pend[i]);
            console2.log("EXIT:   target", r.params.target);
            console2.logBytes4(r.params.executionSelector);
        }
    }

    // ================================================================= meta-tx helpers (as Gate2)

    function _guardBatch(Ctx memory c, IGuardController.GuardConfigAction[] memory g) internal {
        EngineBlox.MetaTransaction memory m = _signNew(
            c, address(c.acct), GCD.CONTROLLER_CONFIG_BATCH, GCD.GUARD_CONFIG_BATCH_EXECUTE_SELECTOR, abi.encode(g), GCD.GUARD_CONFIG_BATCH_META_SELECTOR
        );
        vm.broadcast(c.setupPk);
        uint256 id = c.acct.guardConfigBatchRequestAndApprove(m);
        _requireCompleted(c, id, "guard batch");
    }

    function _roleBatch(Ctx memory c, IRuntimeRBAC.RoleConfigAction[] memory a) internal {
        EngineBlox.MetaTransaction memory m = _signNew(
            c, address(c.acct), RRD.ROLE_CONFIG_BATCH, RRD.ROLE_CONFIG_BATCH_EXECUTE_SELECTOR, abi.encode(a), RRD.ROLE_CONFIG_BATCH_META_SELECTOR
        );
        vm.broadcast(c.setupPk);
        uint256 id = c.acct.roleConfigBatchRequestAndApprove(m);
        _requireCompleted(c, id, "role batch");
    }

    function _signNew(Ctx memory c, address target, bytes32 opType, bytes4 execSel, bytes memory params, bytes4 handlerSel)
        internal
        returns (EngineBlox.MetaTransaction memory m)
    {
        vm.startPrank(c.setup); // role-gated reads
        EngineBlox.MetaTxParams memory p = c.acct.createMetaTxParams(
            address(c.acct), handlerSel, EngineBlox.TxAction.SIGN_META_REQUEST_AND_APPROVE, META_DEADLINE_SEC, 0, c.owner
        );
        m = c.acct.generateUnsignedMetaTransactionForNew(c.owner, target, 0, 0, opType, execSel, params, p);
        vm.stopPrank();
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(c.ownerPk, m.message);
        m.signature = abi.encodePacked(r, s, v);
    }

    function _requireCompleted(Ctx memory c, uint256 id, string memory what) internal {
        require(_record(c, id).status == EngineBlox.TxStatus.COMPLETED, string.concat(what, ": unexpected inner status"));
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

    function _addGrant(bytes32 role, bytes4 sel, uint16 bitmap) internal pure returns (IRuntimeRBAC.RoleConfigAction memory) {
        bytes4[] memory h = new bytes4[](1);
        h[0] = sel;
        return _rAction(
            IRuntimeRBAC.RoleConfigActionType.ADD_FUNCTION_TO_ROLE,
            abi.encode(role, EngineBlox.FunctionPermission({functionSelector: sel, grantedActionsBitmap: bitmap, handlerForSelectors: h}))
        );
    }
}
