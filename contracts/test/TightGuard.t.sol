// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Test, console} from "forge-std/Test.sol";
import {TightGuard} from "../src/TightGuard.sol";
import {GasHeavy} from "../src/GasHeavy.sol";

contract Reverter {
    function boom() external pure {
        revert("no");
    }
}

/// Calls the guard twice inside one transaction.
contract DoubleCaller {
    function run(TightGuard guard, address target, bytes calldata data) external {
        guard.execute(target, data, 200_000);
        guard.execute(target, data, 200_000);
    }
}

/// @notice Correctness of the guard, plus a local (Ethereum gas schedule) estimate of its overhead.
///         The Monad numbers come from the testnet measurement script, not from here.
contract TightGuardTest is Test {
    TightGuard internal guard;
    GasHeavy internal heavy;
    Reverter internal reverter;
    uint256 internal nonce;

    uint256 internal constant PAYOUT_GAS = 11_000;
    uint256 internal constant FIXED_GAS = 36_000;

    receive() external payable {}

    function setUp() public {
        heavy = new GasHeavy();
        reverter = new Reverter();
        guard = _newGuard(PAYOUT_GAS);
        vm.fee(50 gwei);
        vm.txGasPrice(51 gwei);
    }

    function _newGuard(uint256 payoutGas) internal returns (TightGuard g) {
        g = new TightGuard{value: 100 ether}(payoutGas, FIXED_GAS);
        g.setCovered(address(heavy), GasHeavy.mint.selector, true);
        g.setCovered(address(reverter), Reverter.boom.selector, true);
    }

    function _fresh() internal returns (address) {
        return address(uint160(uint256(keccak256(abi.encode("recipient", nonce++)))));
    }

    /// Each attempt should start cold, the way a real transaction does.
    function _cool(TightGuard g) internal {
        vm.cool(address(g));
        vm.cool(address(heavy));
    }

    // ---------------------------------------------------------------- correctness

    function test_successPassesThrough() public {
        address to = _fresh();
        bool ok = guard.execute(address(heavy), abi.encodeCall(GasHeavy.mint, (to, 3)), 500_000);
        assertTrue(ok);
        assertEq(heavy.count(to), 3);
    }

    function test_outOfGasRefundsFee() public {
        uint256 innerGas = 30_000; // far too little for 20 fresh slots
        uint256 balanceBefore = address(this).balance;
        bool ok = guard.execute(address(heavy), abi.encodeCall(GasHeavy.mint, (_fresh(), 20)), innerGas);
        assertFalse(ok);
        assertEq(address(this).balance - balanceBefore, (innerGas + FIXED_GAS) * 51 gwei);
    }

    function test_normalRevertIsNotRefunded() public {
        uint256 balanceBefore = address(this).balance;
        bool ok = guard.execute(address(reverter), abi.encodeCall(Reverter.boom, ()), 200_000);
        assertFalse(ok);
        assertEq(address(this).balance, balanceBefore);
    }

    function test_refundTipIsCapped() public {
        vm.txGasPrice(500 gwei);
        uint256 innerGas = 30_000;
        uint256 balanceBefore = address(this).balance;
        guard.execute(address(heavy), abi.encodeCall(GasHeavy.mint, (_fresh(), 20)), innerGas);
        assertEq(address(this).balance - balanceBefore, (innerGas + FIXED_GAS) * (50 gwei + guard.MAX_TIP()));
    }

    function test_secondCallInSameTxIsRejected() public {
        DoubleCaller caller = new DoubleCaller();
        vm.expectRevert(TightGuard.OncePerTx.selector);
        caller.run(guard, address(heavy), abi.encodeCall(GasHeavy.mint, (_fresh(), 1)));
    }

    function test_unknownTargetIsRejected() public {
        vm.expectRevert(TightGuard.NotCovered.selector);
        guard.execute(address(0xBEEF), abi.encodeCall(GasHeavy.mint, (_fresh(), 1)), 100_000);
    }

    // ---------------------------------------------------------------- measurement (local schedule)

    function _directOk(uint256 n, uint256 g) internal returns (bool ok) {
        _cool(guard);
        (ok,) = address(heavy).call{gas: g}(abi.encodeCall(GasHeavy.mint, (_fresh(), n)));
    }

    function _guardedOk(TightGuard g, uint256 n, uint256 innerGas, uint256 gasLimit) internal returns (bool ok) {
        _cool(g);
        bytes memory inner = abi.encodeCall(GasHeavy.mint, (_fresh(), n));
        (bool callOk, bytes memory ret) =
            address(g).call{gas: gasLimit}(abi.encodeCall(TightGuard.execute, (address(heavy), inner, innerGas)));
        ok = callOk && abi.decode(ret, (bool));
    }

    function _minDirect(uint256 n) internal returns (uint256 lo) {
        lo = 1;
        uint256 hi = 30_000_000;
        while (lo < hi) {
            uint256 mid = (lo + hi) / 2;
            if (_directOk(n, mid)) hi = mid;
            else lo = mid + 1;
        }
    }

    function _minGuarded(uint256 n, uint256 innerGas) internal returns (uint256 lo) {
        lo = 1;
        uint256 hi = 30_000_000;
        while (lo < hi) {
            uint256 mid = (lo + hi) / 2;
            if (_guardedOk(guard, n, innerGas, mid)) hi = mid;
            else lo = mid + 1;
        }
    }

    /// Gas the call frame needs with and without the guard, for growing workloads.
    function test_logOverheadByWorkload() public {
        uint256[5] memory ns = [uint256(1), 3, 10, 30, 100];
        for (uint256 i; i < ns.length; ++i) {
            uint256 need = _minDirect(ns[i]);
            uint256 guarded = _minGuarded(ns[i], need);
            console.log("n=%d  direct need=%d  guarded need=%d", ns[i], need, guarded);
            console.log("      overhead=%d (of which EIP-150 1/63 = %d)", guarded - need, need / 63);
        }
    }

    function _oogCall(TightGuard g, uint256 innerGas, uint256 gasLimit) internal returns (bool ok, bytes memory ret) {
        _cool(g);
        (ok, ret) = address(g).call{gas: gasLimit}(
            abi.encodeCall(TightGuard.execute, (address(heavy), abi.encodeCall(GasHeavy.mint, (_fresh(), 20)), innerGas))
        );
    }

    /// The reserve is right when every gas limit that passes the GasTooLow check also completes the
    /// refund. Too small a reserve lets a call pass the check and then run out of gas in the refund
    /// path, which reverts the whole transaction: the user pays and gets nothing back.
    function test_logPayoutReserve() public {
        uint256[8] memory reserves = [uint256(12_000), 12_500, 13_000, 13_500, 14_000, 14_500, 15_000, 20_000];
        uint256 innerGas = 30_000;
        for (uint256 i; i < reserves.length; ++i) {
            TightGuard g = _newGuard(reserves[i]);
            // Lowest gas limit that gets past the GasTooLow check.
            uint256 lo = 1;
            uint256 hi = 5_000_000;
            while (lo < hi) {
                uint256 mid = (lo + hi) / 2;
                (bool callOk, bytes memory ret) = _oogCall(g, innerGas, mid);
                bool tooLow = !callOk && ret.length == 4 && bytes4(ret) == TightGuard.GasTooLow.selector;
                // Very low limits fail before the check (plain out-of-gas, empty revert data): treat as too low.
                bool beforeCheck = !callOk && ret.length == 0 && mid < innerGas;
                if (!tooLow && !beforeCheck) hi = mid;
                else lo = mid + 1;
            }
            uint256 balanceBefore = address(this).balance;
            (bool ok,) = _oogCall(g, innerGas, lo);
            bool refunded = ok && address(this).balance > balanceBefore;
            console.log("payoutGas=%d  check passes at=%d  refund completed=%s", reserves[i], lo, refunded ? "yes" : "NO");
        }
    }
}
