// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Script, console} from "forge-std/Script.sol";
import {TightGuard} from "../src/TightGuard.sol";
import {GasHeavy} from "../src/GasHeavy.sol";

/// forge script script/Deploy.s.sol --rpc-url monad_testnet --broadcast --private-key $PRIVATE_KEY
/// HEAVY=0x... reuses a deployed GasHeavy instead of deploying a new one.
contract Deploy is Script {
    function run() external {
        uint256 payoutGas = vm.envOr("PAYOUT_GAS", uint256(11_000));
        uint256 fixedGas = vm.envOr("FIXED_GAS", uint256(36_000));
        uint256 premiumPerGas = vm.envOr("PREMIUM_PER_GAS", uint256(2 gwei));
        uint256 seed = vm.envOr("VAULT_SEED_WEI", uint256(0.1 ether));

        vm.startBroadcast();
        address existing = vm.envOr("HEAVY", address(0));
        GasHeavy heavy = existing == address(0) ? new GasHeavy() : GasHeavy(existing);
        TightGuard guard = new TightGuard(payoutGas, fixedGas);
        guard.setCoverage(address(heavy), GasHeavy.mint.selector, true, uint128(premiumPerGas));
        // The deployer is the first LP.
        guard.deposit{value: seed}();
        vm.stopBroadcast();

        console.log("HEAVY=%s", address(heavy));
        console.log("GUARD=%s", address(guard));
    }
}
