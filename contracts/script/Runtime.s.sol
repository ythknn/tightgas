// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Script, console} from "forge-std/Script.sol";
import {TightGuard} from "../src/TightGuard.sol";
import {GasHeavy} from "../src/GasHeavy.sol";

/// Prints runtime bytecode (immutables filled in) for eth_call / eth_estimateGas state overrides,
/// so the guard can be measured on Monad testnet before anything is deployed.
contract Runtime is Script {
    function run() external {
        uint256 payoutGas = vm.envOr("PAYOUT_GAS", uint256(11_000));
        uint256 fixedGas = vm.envOr("FIXED_GAS", uint256(36_000));
        GasHeavy heavy = new GasHeavy();
        uint256 premiumPerGas = vm.envOr("PREMIUM_PER_GAS", uint256(2 gwei));
        TightGuard guard = new TightGuard(payoutGas, fixedGas, premiumPerGas);
        console.log("HEAVY_CODE");
        console.logBytes(address(heavy).code);
        console.log("GUARD_CODE");
        console.logBytes(address(guard).code);
    }
}
