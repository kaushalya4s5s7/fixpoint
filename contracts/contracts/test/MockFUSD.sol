// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";

/// Local stand-in for the fUSD HTS token (6 decimals). Never deployed to testnet unless crux C1 failed (D8 fallback).
contract MockFUSD is ERC20 {
    constructor() ERC20("Fixpoint test USD", "fUSD") {}
    function decimals() public pure override returns (uint8) { return 6; }
    function mint(address to, uint256 amount) external { _mint(to, amount); }
}
