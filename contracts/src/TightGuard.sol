// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

/// @title TightGuard (spike)
/// @notice Runs a call with a tight inner gas limit. If the call runs out of gas, it refunds the
///         transaction fee from its own balance in the same transaction.
/// @dev Monad bills gas_limit x price, so every unit of gas this contract needs on top of the inner
///      call is paid on every transaction. This spike exists to measure that overhead.
contract TightGuard {
    /// @notice Gas kept back after the inner call so the refund path can always finish.
    uint256 public immutable payoutGas;
    /// @notice Gas outside the inner call that the refund also covers (intrinsic gas + this contract).
    uint256 public immutable fixedGas;
    /// @notice Highest priority fee the refund pays back, so a validator cannot inflate its own refund.
    uint256 public constant MAX_TIP = 2 gwei;

    address public immutable owner;
    mapping(address target => mapping(bytes4 selector => bool)) public covered;

    /// @dev One guarded call per transaction. fixedGas includes the 21,000 intrinsic gas, which a
    ///      transaction pays once; without this lock a contract could loop execute() and collect it
    ///      on every iteration. It also blocks re-entry from the refund call.
    bool private transient _used;

    /// @dev Three small events instead of one wide one: a log costs 375 per topic and 8 per data
    ///      byte, and the success path runs on every transaction.
    event Passed(address indexed user, address indexed target, uint256 innerGas);
    event Reverted(address indexed user, address indexed target, uint256 innerGas);
    event Refunded(address indexed user, address indexed target, uint256 innerGas, uint256 refund);

    error NotOwner();
    error NotCovered();
    error GasTooLow();
    error OncePerTx();
    error NoCode();

    constructor(uint256 payoutGas_, uint256 fixedGas_) payable {
        owner = msg.sender;
        payoutGas = payoutGas_;
        fixedGas = fixedGas_;
    }

    receive() external payable {}

    /// @notice Only (target, selector) pairs with a measured gas profile are covered. An unknown
    ///         contract could burn all of its gas on purpose and drain the refunds.
    function setCovered(address target, bytes4 selector, bool on) external {
        if (msg.sender != owner) revert NotOwner();
        covered[target][selector] = on;
    }

    /// @param innerGas Gas forwarded to the target. The tx gas limit must cover this function's own
    ///        cost, plus innerGas, plus max(innerGas / 63, payoutGas).
    function execute(address target, bytes calldata data, uint256 innerGas) external payable returns (bool ok) {
        if (_used) revert OncePerTx();
        _used = true;
        bytes4 selector = bytes4(data[:4]);
        if (!covered[target][selector]) revert NotCovered();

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
            emit Passed(msg.sender, target, innerGas);
            return true;
        }
        // On out-of-gas the target consumes all of innerGas. A normal revert hands back what it did
        // not use. A revert with almost no gas left is treated as out-of-gas too.
        if (before - afterCall < innerGas) {
            emit Reverted(msg.sender, target, innerGas);
            return false;
        }
        uint256 price = tx.gasprice;
        uint256 cap = block.basefee + MAX_TIP;
        if (price > cap) price = cap;
        uint256 refund = (innerGas + fixedGas) * price;
        if (refund > address(this).balance) refund = address(this).balance;
        (bool sent,) = msg.sender.call{value: refund}("");
        if (!sent) refund = 0;
        emit Refunded(msg.sender, target, innerGas, refund);
    }
}
