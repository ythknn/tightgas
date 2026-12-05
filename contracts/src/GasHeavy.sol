// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

/// @notice Demo target whose gas need grows with `n`: each item writes a fresh storage slot.
contract GasHeavy {
    mapping(address owner => uint256[] items) internal _items;

    event Minted(address indexed to, uint256 n);

    function mint(address to, uint256 n) external {
        uint256[] storage list = _items[to];
        for (uint256 i; i < n; ++i) {
            list.push(block.number ^ i);
        }
        emit Minted(to, n);
    }

    function count(address owner) external view returns (uint256) {
        return _items[owner].length;
    }
}
