// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";

/// @title TightGuard: gas fee insurance for Monad
/// @notice Runs a call with a tight inner gas limit. If the call runs out of gas, it refunds the
///         transaction fee in the same transaction. Refunds come from an insurance vault that lives in
///         this contract: LPs deposit MON for shares (tgMON) and earn the premium paid on every call.
/// @dev Monad bills gas_limit x price, so every unit of gas this contract needs on top of the inner
///      call is paid on every transaction. The vault sits in the guard rather than in its own contract
///      because pulling a refund from another contract would add a cold account access (10,100 gas on
///      Monad) to the refund path, and the refund reserve is billed on every call.
///      Shares follow ERC-4626 naming but the asset is native MON, so the contract is not ERC-4626.
contract TightGuard is ERC20 {
    /// @notice Gas kept back after the inner call so the refund path can always finish.
    uint256 public immutable payoutGas;
    /// @notice Gas outside the inner call that the refund also covers (intrinsic gas + this contract).
    uint256 public immutable fixedGas;
    /// @notice Highest priority fee the refund pays back, so a validator cannot inflate its own refund.
    uint256 public constant MAX_TIP = 2 gwei;
    /// @dev Virtual shares and one virtual wei of assets, against the first-depositor inflation attack
    ///      (same idea as OpenZeppelin's ERC4626 decimals offset).
    uint256 private constant VIRTUAL_SHARES = 1e3;

    address public immutable owner;

    /// @notice Whether a (target, selector) pair is covered, and its premium per unit of innerGas in
    ///         wei. Calls differ in how far their gas need moves between the estimate and inclusion, so
    ///         each is priced from its own measured miss rate (script/mainnet_savings.py). Both fields
    ///         share one storage slot: one read on every call.
    struct Coverage {
        bool on;
        uint128 premiumPerGas;
    }

    mapping(address target => mapping(bytes4 selector => Coverage)) public coverage;

    /// @dev One guarded call per transaction. fixedGas includes the 21,000 intrinsic gas, which a
    ///      transaction pays once; without this lock a contract could loop execute() and collect it
    ///      on every iteration. It also blocks re-entry from the refund call.
    bool private transient _used;

    /// @dev Three small events instead of one wide one: a log costs 375 per topic and 8 per data
    ///      byte, and the success path runs on every transaction.
    ///      Each carries the premium (msg.value) so the vault's income can be read from logs alone.
    event Passed(address indexed user, address indexed target, uint256 innerGas, uint256 premium);
    event Reverted(address indexed user, address indexed target, uint256 innerGas, uint256 premium);
    event Refunded(address indexed user, address indexed target, uint256 innerGas, uint256 premium, uint256 refund);
    event CoverageSet(address indexed target, bytes4 indexed selector, bool on, uint256 premiumPerGas);
    event Deposit(address indexed owner, uint256 assets, uint256 shares);
    event Withdraw(address indexed owner, uint256 assets, uint256 shares);

    error NotOwner();
    error NotCovered();
    error GasTooLow();
    error OncePerTx();
    error NoCode();
    error PremiumTooLow();
    error ZeroShares();
    error TransferFailed();

    constructor(uint256 payoutGas_, uint256 fixedGas_) ERC20("TightGas Vault Share", "tgMON") {
        owner = msg.sender;
        payoutGas = payoutGas_;
        fixedGas = fixedGas_;
    }

    /// @notice Plain transfers are donations to the LPs.
    receive() external payable {}

    // ------------------------------------------------------------------------------------------ vault

    function decimals() public pure override returns (uint8) {
        return 21; // 18 for MON plus 3 for the virtual shares
    }

    function totalAssets() public view returns (uint256) {
        return address(this).balance;
    }

    function convertToShares(uint256 assets) public view returns (uint256) {
        return assets * (totalSupply() + VIRTUAL_SHARES) / (totalAssets() + 1);
    }

    function convertToAssets(uint256 shares) public view returns (uint256) {
        return shares * (totalAssets() + 1) / (totalSupply() + VIRTUAL_SHARES);
    }

    /// @notice Deposit MON, receive shares at the current price.
    function deposit() external payable returns (uint256 shares) {
        // msg.value is already in the balance: price against the assets that were there before it.
        shares = msg.value * (totalSupply() + VIRTUAL_SHARES) / (totalAssets() - msg.value + 1);
        if (shares == 0) revert ZeroShares();
        _mint(msg.sender, shares);
        emit Deposit(msg.sender, msg.value, shares);
    }

    /// @notice Burn shares, receive their MON at the current price.
    function redeem(uint256 shares) external returns (uint256 assets) {
        assets = convertToAssets(shares);
        _burn(msg.sender, shares);
        (bool sent,) = msg.sender.call{value: assets}("");
        if (!sent) revert TransferFailed();
        emit Withdraw(msg.sender, assets, shares);
    }

    // ------------------------------------------------------------------------------------------ guard

    /// @notice Only (target, selector) pairs with a measured gas profile are covered. An unknown
    ///         contract could burn all of its gas on purpose and drain the refunds, and a call whose gas
    ///         need jumps between estimate and inclusion would fail too often to be worth covering.
    function setCoverage(address target, bytes4 selector, bool on, uint128 premiumPerGas) external {
        if (msg.sender != owner) revert NotOwner();
        coverage[target][selector] = Coverage(on, premiumPerGas);
        emit CoverageSet(target, selector, on, premiumPerGas);
    }

    /// @notice Storage slot of coverage[target][selector]. Put it in the access list together with the
    ///         target: a listed slot costs far less than a cold storage page read (8,100 on Monad).
    function coveredSlot(address target, bytes4 selector) external pure returns (bytes32) {
        bytes32 base;
        assembly ("memory-safe") {
            base := coverage.slot
        }
        return keccak256(abi.encode(selector, keccak256(abi.encode(target, base))));
    }

    /// @notice MON to send as msg.value with execute().
    function premiumFor(address target, bytes4 selector, uint256 innerGas) external view returns (uint256) {
        return innerGas * coverage[target][selector].premiumPerGas;
    }

    /// @param innerGas Gas forwarded to the target. The tx gas limit must cover this function's own
    ///        cost, plus innerGas, plus max(innerGas / 63, payoutGas).
    /// @dev msg.value must be at least premiumFor(target, selector, innerGas). It stays in the vault,
    ///      also when the call reverts or runs out of gas.
    function execute(address target, bytes calldata data, uint256 innerGas) external payable returns (bool ok) {
        if (_used) revert OncePerTx();
        _used = true;
        Coverage memory c = coverage[target][bytes4(data[:4])];
        if (!c.on) revert NotCovered();
        if (msg.value < innerGas * c.premiumPerGas) revert PremiumTooLow();

        // Touch the target before the gas check. A cold account access costs 10,100 gas on Monad;
        // paying it here means payoutGas only has to cover the refund path. The result must be used:
        // the optimizer deletes an unused extcodesize.
        if (target.code.length == 0) revert NoCode();

        uint256 ptr;
        assembly ("memory-safe") {
            ptr := mload(0x40)
            calldatacopy(ptr, data.offset, data.length)
            // Claim the copied bytes so Solidity code between the two blocks cannot overwrite them.
            mstore(0x40, add(ptr, and(add(data.length, 31), not(31))))
        }

        // A CALL forwards at most 63/64 of the gas left, so the target only gets the full innerGas if
        // about innerGas / 63 stays behind. That remainder is still ours after the call, so it counts
        // towards the refund path's reserve: the reserve is the larger of the two, not their sum.
        uint256 reserve = innerGas / 63 + 200;
        if (reserve < payoutGas) reserve = payoutGas;
        if (gasleft() < innerGas + reserve) revert GasTooLow();

        uint256 before;
        uint256 afterCall;
        assembly ("memory-safe") {
            before := gas()
            // Return data is not copied: a target cannot grief us with a huge revert payload.
            ok := call(innerGas, target, 0, ptr, data.length, 0, 0)
            afterCall := gas()
        }

        if (ok) {
            emit Passed(msg.sender, target, innerGas, msg.value);
            return true;
        }
        // On out-of-gas the target consumes all of innerGas. A normal revert hands back what it did
        // not use. A revert with almost no gas left is treated as out-of-gas too.
        if (before - afterCall < innerGas) {
            emit Reverted(msg.sender, target, innerGas, msg.value);
            return false;
        }
        uint256 price = tx.gasprice;
        uint256 cap = block.basefee + MAX_TIP;
        if (price > cap) price = cap;
        uint256 refund = (innerGas + fixedGas) * price;
        if (refund > address(this).balance) refund = address(this).balance;
        (bool sent,) = msg.sender.call{value: refund}("");
        if (!sent) refund = 0;
        emit Refunded(msg.sender, target, innerGas, msg.value, refund);
    }
}
