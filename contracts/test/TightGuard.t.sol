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
    function run(TightGuard guard, address target, bytes calldata data) external payable {
        uint256 premium = msg.value / 2;
        guard.execute{value: premium}(target, data, 200_000);
        guard.execute{value: premium}(target, data, 200_000);
    }
}

/// @notice Correctness of the guard and its vault, plus a local (Ethereum gas schedule) estimate of the
///         guard's overhead. The Monad numbers come from script/measure_override.py, not from here.
contract TightGuardTest is Test {
    TightGuard internal guard;
    GasHeavy internal heavy;
    Reverter internal reverter;
    uint256 internal nonce;

    uint256 internal constant PAYOUT_GAS = 11_000;
    uint256 internal constant FIXED_GAS = 36_000;
    uint256 internal constant PREMIUM = 2 gwei;

    address internal alice = makeAddr("alice");
    address internal bob = makeAddr("bob");

    receive() external payable {}

    function setUp() public {
        heavy = new GasHeavy();
        reverter = new Reverter();
        guard = _newGuard(PAYOUT_GAS, PREMIUM);
        vm.fee(50 gwei);
        vm.txGasPrice(51 gwei);
    }

    function _newGuard(uint256 payoutGas, uint256 premiumPerGas) internal returns (TightGuard g) {
        g = new TightGuard(payoutGas, FIXED_GAS);
        g.setCoverage(address(heavy), GasHeavy.mint.selector, true, uint128(premiumPerGas));
        g.setCoverage(address(reverter), Reverter.boom.selector, true, uint128(premiumPerGas));
        g.deposit{value: 100 ether}();
    }

    function _fresh() internal returns (address) {
        return address(uint160(uint256(keccak256(abi.encode("recipient", nonce++)))));
    }

    /// Each attempt should start cold, the way a real transaction does.
    function _cool(TightGuard g) internal {
        vm.cool(address(g));
        vm.cool(address(heavy));
    }

    function _mint(uint256 n) internal returns (bytes memory) {
        return abi.encodeCall(GasHeavy.mint, (_fresh(), n));
    }

    // ---------------------------------------------------------------- guard

    function test_successPassesThrough() public {
        address to = _fresh();
        uint256 innerGas = 500_000;
        bool ok = guard.execute{value: innerGas * PREMIUM}(
            address(heavy), abi.encodeCall(GasHeavy.mint, (to, 3)), innerGas
        );
        assertTrue(ok);
        assertEq(heavy.count(to), 3);
    }

    function test_outOfGasRefundsFee() public {
        uint256 innerGas = 30_000; // far too little for 20 fresh slots
        uint256 premium = innerGas * PREMIUM;
        uint256 balanceBefore = address(this).balance;
        bool ok = guard.execute{value: premium}(address(heavy), _mint(20), innerGas);
        assertFalse(ok);
        assertEq(address(this).balance + premium - balanceBefore, (innerGas + FIXED_GAS) * 51 gwei);
    }

    function test_normalRevertIsNotRefunded() public {
        uint256 innerGas = 200_000;
        uint256 premium = innerGas * PREMIUM;
        uint256 balanceBefore = address(this).balance;
        bool ok = guard.execute{value: premium}(address(reverter), abi.encodeCall(Reverter.boom, ()), innerGas);
        assertFalse(ok);
        assertEq(balanceBefore - address(this).balance, premium);
    }

    function test_refundTipIsCapped() public {
        vm.txGasPrice(500 gwei);
        uint256 innerGas = 30_000;
        uint256 premium = innerGas * PREMIUM;
        uint256 balanceBefore = address(this).balance;
        guard.execute{value: premium}(address(heavy), _mint(20), innerGas);
        assertEq(
            address(this).balance + premium - balanceBefore, (innerGas + FIXED_GAS) * (50 gwei + guard.MAX_TIP())
        );
    }

    function test_premiumTooLowIsRejected() public {
        uint256 innerGas = 100_000;
        vm.expectRevert(TightGuard.PremiumTooLow.selector);
        guard.execute{value: innerGas * PREMIUM - 1}(address(heavy), _mint(1), innerGas);
    }

    function test_secondCallInSameTxIsRejected() public {
        DoubleCaller caller = new DoubleCaller();
        vm.expectRevert(TightGuard.OncePerTx.selector);
        caller.run{value: 2 * 200_000 * PREMIUM}(guard, address(heavy), _mint(1));
    }

    function test_unknownTargetIsRejected() public {
        vm.expectRevert(TightGuard.NotCovered.selector);
        guard.execute{value: 100_000 * PREMIUM}(address(0xBEEF), _mint(1), 100_000);
    }

    function test_coveredSlotMatchesStorage() public view {
        bytes32 slot = guard.coveredSlot(address(heavy), GasHeavy.mint.selector);
        uint256 word = uint256(vm.load(address(guard), slot));
        assertEq(word & 0xff, 1); // on
        assertEq(word >> 8, PREMIUM); // premiumPerGas, packed after the bool
        bytes32 other = guard.coveredSlot(address(heavy), bytes4(0xdeadbeef));
        assertEq(uint256(vm.load(address(guard), other)), 0);
    }

    function test_premiumIsPerCall() public {
        guard.setCoverage(address(reverter), Reverter.boom.selector, true, 30 gwei);
        assertEq(guard.premiumFor(address(heavy), GasHeavy.mint.selector, 1000), 1000 * PREMIUM);
        assertEq(guard.premiumFor(address(reverter), Reverter.boom.selector, 1000), 1000 * 30 gwei);
        uint256 innerGas = 50_000;
        vm.expectRevert(TightGuard.PremiumTooLow.selector);
        guard.execute{value: innerGas * PREMIUM}(address(reverter), abi.encodeCall(Reverter.boom, ()), innerGas);
    }

    function test_coverageCanBeTurnedOff() public {
        guard.setCoverage(address(heavy), GasHeavy.mint.selector, false, 0);
        vm.expectRevert(TightGuard.NotCovered.selector);
        guard.execute{value: 100_000 * PREMIUM}(address(heavy), _mint(1), 100_000);
    }

    function test_eventsCarryThePremium() public {
        uint256 innerGas = 300_000;
        vm.expectEmit(true, true, false, true, address(guard));
        emit TightGuard.Passed(address(this), address(heavy), innerGas, innerGas * PREMIUM);
        guard.execute{value: innerGas * PREMIUM}(address(heavy), _mint(1), innerGas);
    }

    // ---------------------------------------------------------------- vault

    function test_depositAndRedeemRoundTrip() public {
        vm.deal(alice, 5 ether);
        vm.prank(alice);
        uint256 shares = guard.deposit{value: 5 ether}();
        assertApproxEqAbs(guard.convertToAssets(shares), 5 ether, 1);

        vm.prank(alice);
        uint256 assets = guard.redeem(shares);
        assertApproxEqAbs(assets, 5 ether, 1);
        assertEq(alice.balance, assets);
        assertEq(guard.balanceOf(alice), 0);
    }

    function test_premiumsAccrueToLPs() public {
        vm.deal(alice, 10 ether);
        vm.prank(alice);
        uint256 shares = guard.deposit{value: 10 ether}();

        uint256 premiums;
        for (uint256 i; i < 5; ++i) {
            uint256 innerGas = 300_000;
            premiums += innerGas * PREMIUM;
            guard.execute{value: innerGas * PREMIUM}(address(heavy), _mint(3), innerGas);
        }
        // Alice holds 10 / 110 of the vault, so she gets that share of the premiums.
        uint256 expected = 10 ether + premiums * 10 / 110;
        assertApproxEqAbs(guard.convertToAssets(shares), expected, 1e3);
        assertGt(guard.convertToAssets(shares), 10 ether);
    }

    function test_refundsComeOutOfLPAssets() public {
        uint256 assetsBefore = guard.totalAssets();
        uint256 innerGas = 30_000;
        uint256 premium = innerGas * PREMIUM;
        guard.execute{value: premium}(address(heavy), _mint(20), innerGas);
        uint256 refund = (innerGas + FIXED_GAS) * 51 gwei;
        assertEq(assetsBefore + premium - refund, guard.totalAssets());
    }

    function test_refundIsCappedByVault() public {
        TightGuard tiny = new TightGuard(PAYOUT_GAS, FIXED_GAS);
        tiny.setCoverage(address(heavy), GasHeavy.mint.selector, true, 0);
        tiny.deposit{value: 1 gwei}();
        tiny.execute(address(heavy), _mint(20), 30_000);
        assertEq(tiny.totalAssets(), 0);
    }

    /// First-depositor attack: deposit 1 wei, donate a lot, hope the next depositor rounds to 0 shares.
    function test_inflationAttackDoesNotPay() public {
        TightGuard fresh = new TightGuard(PAYOUT_GAS, FIXED_GAS);
        vm.deal(alice, 10 ether + 1);
        vm.deal(bob, 1 ether);

        vm.startPrank(alice);
        uint256 aliceShares = fresh.deposit{value: 1}();
        (bool sent,) = address(fresh).call{value: 10 ether}("");
        assertTrue(sent);
        vm.stopPrank();

        vm.prank(bob);
        uint256 bobShares = fresh.deposit{value: 1 ether}();
        assertGt(bobShares, 0);
        assertGe(fresh.convertToAssets(bobShares), 0.99 ether);
        // The attacker cannot get the donation back.
        assertLt(fresh.convertToAssets(aliceShares), 10 ether);
    }

    function test_onlyOwnerSetsCoverage() public {
        vm.prank(alice);
        vm.expectRevert(TightGuard.NotOwner.selector);
        guard.setCoverage(address(heavy), bytes4(0x12345678), true, 1 gwei);
    }

    // ---------------------------------------------------------------- measurement (local schedule)
    // A guard with no premium, so msg.value does not change the call's gas accounting.

    function _directOk(uint256 n, uint256 g) internal returns (bool ok) {
        _cool(guard);
        (ok,) = address(heavy).call{gas: g}(_mint(n));
    }

    function _guardedOk(TightGuard g, uint256 n, uint256 innerGas, uint256 gasLimit) internal returns (bool ok) {
        _cool(g);
        (bool callOk, bytes memory ret) =
            address(g).call{gas: gasLimit}(abi.encodeCall(TightGuard.execute, (address(heavy), _mint(n), innerGas)));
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

    function _minGuarded(TightGuard g, uint256 n, uint256 innerGas) internal returns (uint256 lo) {
        lo = 1;
        uint256 hi = 30_000_000;
        while (lo < hi) {
            uint256 mid = (lo + hi) / 2;
            if (_guardedOk(g, n, innerGas, mid)) hi = mid;
            else lo = mid + 1;
        }
    }

    /// Gas the call frame needs with and without the guard, for growing workloads.
    function test_logOverheadByWorkload() public {
        TightGuard g = _newGuard(PAYOUT_GAS, 0);
        uint256[5] memory ns = [uint256(1), 3, 10, 30, 100];
        for (uint256 i; i < ns.length; ++i) {
            uint256 need = _minDirect(ns[i]);
            uint256 guarded = _minGuarded(g, ns[i], need);
            console.log("n=%d  direct need=%d  guarded need=%d", ns[i], need, guarded);
            console.log("      overhead=%d", guarded - need);
        }
    }

    function _oogCall(TightGuard g, uint256 innerGas, uint256 gasLimit) internal returns (bool ok, bytes memory ret) {
        _cool(g);
        (ok, ret) = address(g).call{gas: gasLimit}(abi.encodeCall(TightGuard.execute, (address(heavy), _mint(20), innerGas)));
    }

    /// The reserve is right when every gas limit that passes the GasTooLow check also completes the
    /// refund. Too small a reserve lets a call pass the check and then run out of gas in the refund
    /// path, which reverts the whole transaction: the user pays and gets nothing back.
    function test_logPayoutReserve() public {
        uint256[8] memory reserves = [uint256(8_000), 9_000, 10_000, 11_000, 12_000, 12_500, 13_000, 15_000];
        uint256 innerGas = 30_000;
        for (uint256 i; i < reserves.length; ++i) {
            TightGuard g = _newGuard(reserves[i], 0);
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
