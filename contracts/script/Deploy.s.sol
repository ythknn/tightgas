// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Script, console} from "forge-std/Script.sol";
import {TightGuard} from "../src/TightGuard.sol";
import {GasHeavy} from "../src/GasHeavy.sol";

/// forge script script/Deploy.s.sol --rpc-url monad_testnet --broadcast --private-key $PRIVATE_KEY
contract Deploy is Script {
    function run() external {
        uint256 payoutGas = vm.envOr("PAYOUT_GAS", uint256(11_000));
        uint256 fixedGas = vm.envOr("FIXED_GAS", uint256(36_000));
        uint256 seed = vm.envOr("GUARD_SEED_WEI", uint256(0.05 ether));

        vm.startBroadcast();
        GasHeavy heavy = new GasHeavy();
        TightGuard guard = new TightGuard{value: seed}(payoutGas, fixedGas);
        guard.setCovered(address(heavy), GasHeavy.mint.selector, true);
        vm.stopBroadcast();

        console.log("HEAVY=%s", address(heavy));
        console.log("GUARD=%s", address(guard));
    }
}
