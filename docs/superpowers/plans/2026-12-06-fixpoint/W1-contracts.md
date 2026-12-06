# W1 · FundingSwap contract Implementation Plan

> **For Claude:** REQUIRED: Use superpowers:subagent-driven-development (if subagents available) or superpowers:executing-plans to implement this plan. Steps use checkbox (`- [ ]`) syntax for tracking. Read `00-index.md` first. Use @superpowers:test-driven-development.

**Goal:** Implement `FundingSwap.sol` against the frozen `IFundingSwap.sol`. It must have tests for every revert path, the settlement maths (including negative funding), IM, the staleness gate, the jump rule and liquidation. Then deploy it to Hedera testnet.

**Architecture:** One contract with one MM (D19). Rates are stored per period, and periods strictly increase but may skip (D12). Swaps live in a bounded array (`MAX_LIVE = 32`), so IM and settlement loops stay within Hedera gas. Margin is plain fUSD accounting. The contract enforces fail-closed rules: open checks freshness first, and a period with no rate never settles.

**Tech Stack:** Solidity 0.8.24 (`evmVersion: paris`), OpenZeppelin 5 (`EIP712`, `ECDSA`, `SafeERC20`), Hardhat 2 + hardhat-toolbox (ethers 6, chai matchers, network helpers).

**Starts after:** W0 tag `interfaces-v1`. **Owns:** `contracts/**` except `contracts/contracts/IFundingSwap.sol` (frozen; request changes in `docs/08-interface-requests.md`).

**Reference:** spec §5.3, §8; decisions D12, D13, D18, D19.

---

## Chunk 1: Contract and tests

### Task 1: Mock collateral and test fixture

**Files:**
- Create: `contracts/contracts/test/MockFUSD.sol`
- Create: `contracts/test/fixture.ts`

- [ ] **Step 1: Create `contracts/contracts/test/MockFUSD.sol`**

```solidity
// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";

/// Local stand-in for the fUSD HTS token (6 decimals). Never deployed to testnet unless crux C1 failed (D8 fallback).
contract MockFUSD is ERC20 {
    constructor() ERC20("Fixpoint test USD", "fUSD") {}
    function decimals() public pure override returns (uint8) { return 6; }
    function mint(address to, uint256 amount) external { _mint(to, amount); }
}
```

- [ ] **Step 2: Create `contracts/test/fixture.ts`**

```ts
import { ethers } from "hardhat";
import { time } from "@nomicfoundation/hardhat-network-helpers";

export const WAD = 10n ** 18n;
export const U = 10n ** 6n; // fUSD base units
export const PERIOD = 300n;
export const YEAR = 31_536_000n;
export const apr = (x: number) => BigInt(Math.round(x * 1e9)) * 10n ** 9n;

export const CAPS = {
  maxInventoryNotional: 2_000_000n * U,
  maxDv01: 30_000n,
  maxJumpWad: apr(0.5),
  staleAfter: 600n,
  stressMoveWad: apr(0.5),
  largeNotional: 500_000n * U,
};

/** Must equal packages/shared/src/eip712.ts QUOTE_TYPES (pinned by the typehash test). */
export const QUOTE_TYPES = {
  Quote: [
    { name: "mm", type: "address" }, { name: "side", type: "uint8" }, { name: "fixedAprWad", type: "int256" },
    { name: "maxNotional", type: "uint256" }, { name: "tenorPeriods", type: "uint64" }, { name: "startPeriod", type: "uint64" },
    { name: "expiry", type: "uint64" }, { name: "nonce", type: "uint256" },
  ],
};

export async function deployFixture() {
  const [owner, bench, mm, taker, approver, other] = await ethers.getSigners();
  const token = await (await ethers.getContractFactory("MockFUSD")).deploy();
  const swap = await (await ethers.getContractFactory("FundingSwap")).deploy(
    await token.getAddress(), bench!.address, mm!.address, approver!.address, PERIOD, CAPS);
  const swapAddr = await swap.getAddress();
  for (const s of [mm!, taker!, other!]) {
    await token.mint(s.address, 10_000_000n * U);
    await token.connect(s).approve(swapAddr, ethers.MaxUint256);
  }
  const domain = { name: "Fixpoint", version: "1", chainId: (await ethers.provider.getNetwork()).chainId, verifyingContract: swapAddr };
  return { owner: owner!, bench: bench!, mm: mm!, taker: taker!, approver: approver!, other: other!, token, swap, domain };
}

export type Fx = Awaited<ReturnType<typeof deployFixture>>;

export async function quote(fx: Fx, over: Partial<Record<string, unknown>> = {}) {
  const now = BigInt(await time.latest());
  return {
    mm: fx.mm.address, side: 0, fixedAprWad: apr(0.10), maxNotional: 1_000_000n * U,
    tenorPeriods: 12n, startPeriod: 101n, expiry: now + 60n, nonce: 1n, ...over,
  };
}

export async function sign(fx: Fx, q: Awaited<ReturnType<typeof quote>>, signer = fx.mm) {
  return signer.signTypedData(fx.domain, QUOTE_TYPES, q);
}

/** Post period 100 at 5% APR and fund both sides with 1M fUSD margin. Ready to open a swap starting at 101. */
export async function readyFixture() {
  const fx = await deployFixture();
  await fx.swap.connect(fx.bench).postRate(100, apr(0.05), 1);
  await fx.swap.connect(fx.mm).deposit(1_000_000n * U);
  await fx.swap.connect(fx.taker).deposit(1_000_000n * U);
  return fx;
}
```

- [ ] **Step 3: Commit**

```bash
git add contracts/contracts/test/MockFUSD.sol contracts/test/fixture.ts
git commit -m "contracts: MockFUSD and test fixtures"
```

### Task 2: Rate posting (`postRate`, `postRateJump`, freshness)

**Files:**
- Create: `contracts/contracts/FundingSwap.sol`
- Test: `contracts/test/rates.test.ts`

- [ ] **Step 1: Write the failing test**

```ts
import { expect } from "chai";
import { loadFixture, time } from "@nomicfoundation/hardhat-network-helpers";
import { apr, CAPS, deployFixture } from "./fixture";

describe("rates", () => {
  it("only the benchmark posts, and hcsSeq must be non-zero", async () => {
    const fx = await loadFixture(deployFixture);
    await expect(fx.swap.connect(fx.other).postRate(1, apr(0.1), 1)).to.be.revertedWithCustomError(fx.swap, "NotBenchmark");
    await expect(fx.swap.connect(fx.bench).postRate(1, apr(0.1), 0)).to.be.revertedWithCustomError(fx.swap, "MissingDecision");
  });
  it("stores the rate, emits RatePosted, and periods must strictly increase (gaps allowed)", async () => {
    const fx = await loadFixture(deployFixture);
    await expect(fx.swap.connect(fx.bench).postRate(10, apr(0.1), 7)).to.emit(fx.swap, "RatePosted").withArgs(10, apr(0.1), 7, false);
    expect((await fx.swap.getRate(10)).aprWad).to.equal(apr(0.1));
    await expect(fx.swap.connect(fx.bench).postRate(10, apr(0.1), 8)).to.be.revertedWithCustomError(fx.swap, "WrongPeriod").withArgs(11, 10);
    await fx.swap.connect(fx.bench).postRate(13, apr(0.12), 9);
    expect(await fx.swap.lastPeriod()).to.equal(13);
  });
  it("rejects a jump above maxJumpWad on postRate but accepts it on postRateJump", async () => {
    const fx = await loadFixture(deployFixture);
    await fx.swap.connect(fx.bench).postRate(1, apr(0.1), 1);
    await expect(fx.swap.connect(fx.bench).postRate(2, apr(-0.5), 2))
      .to.be.revertedWithCustomError(fx.swap, "JumpTooLarge").withArgs(apr(0.6), CAPS.maxJumpWad);
    await expect(fx.swap.connect(fx.bench).postRateJump(2, apr(-0.5), 3)).to.emit(fx.swap, "RatePosted").withArgs(2, apr(-0.5), 3, true);
  });
  it("is fresh until staleAfter passes", async () => {
    const fx = await loadFixture(deployFixture);
    expect(await fx.swap.isFresh()).to.equal(false);
    await fx.swap.connect(fx.bench).postRate(1, apr(0.1), 1);
    expect(await fx.swap.isFresh()).to.equal(true);
    await time.increase(Number(CAPS.staleAfter) + 1);
    expect(await fx.swap.isFresh()).to.equal(false);
  });
});
```

- [ ] **Step 2: Run it and verify it fails**

Run: `pnpm --filter @fixpoint/contracts test`
Expected: FAIL with `HH700: Artifact for contract "FundingSwap" not found`.

- [ ] **Step 3: Write the full `contracts/contracts/FundingSwap.sol`.** The later tasks test the rest of it.

```solidity
// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {EIP712} from "@openzeppelin/contracts/utils/cryptography/EIP712.sol";
import {ECDSA} from "@openzeppelin/contracts/utils/cryptography/ECDSA.sol";
import {IFundingSwap} from "./IFundingSwap.sol";

interface IHederaTokenService {
    function associateToken(address account, address token) external returns (int64);
}

/// @title Fixpoint FundingSwap: a funding-rate swap with RFQ quotes, caps, a staleness gate and per-period settlement.
/// @notice Small on purpose so it can be audited by reading (D2). Units: see IFundingSwap.
contract FundingSwap is IFundingSwap, EIP712 {
    using SafeERC20 for IERC20;

    uint256 internal constant WAD = 1e18;
    uint256 internal constant YEAR = 365 days;
    uint256 public constant MAX_LIVE = 32;
    int64 internal constant HTS_SUCCESS = 22;
    bytes32 public constant QUOTE_TYPEHASH = keccak256(
        "Quote(address mm,uint8 side,int256 fixedAprWad,uint256 maxNotional,uint64 tenorPeriods,uint64 startPeriod,uint64 expiry,uint256 nonce)"
    );

    IERC20 private immutable _collateral;
    address private immutable _owner;
    address private immutable _benchmark;
    address private immutable _mm;
    address private immutable _approver;
    uint64 private immutable _periodSeconds;

    Caps private _caps;
    bool private _paused;
    bool private _anyRate;
    bool private _anySettled;
    uint64 private _firstPeriod;
    uint64 private _lastPeriod;
    uint64 private _lastSettled;
    int256 private _mmInventory;       // net payer notional of the MM (+ = MM pays fixed)
    int256 private _mmNotionalPeriods; // signed Σ notional × tenor, for DV01 (conservative: full tenor until close)
    uint256 private _nextId = 1;
    uint256[] private _live;

    mapping(uint64 => Rate) private _rates;
    mapping(uint64 => uint64) private _nextPosted;
    mapping(address => uint256) private _margin;
    mapping(uint256 => bool) private _nonceUsed;
    mapping(address => uint256) private _largeAllowance;
    mapping(uint256 => Swap) private _swaps;

    modifier onlyOwner() {
        if (msg.sender != _owner) revert NotOwner();
        _;
    }

    constructor(address collateral_, address benchmark_, address mm_, address approver_, uint64 periodSeconds_, Caps memory caps_)
        EIP712("Fixpoint", "1")
    {
        _collateral = IERC20(collateral_);
        _owner = msg.sender;
        _benchmark = benchmark_;
        _mm = mm_;
        _approver = approver_;
        _periodSeconds = periodSeconds_;
        _caps = caps_;
        emit CapsSet(caps_);
    }

    // ------------------------------------------------------------------ rates (D12)

    function postRate(uint64 period, int256 aprWad, uint64 hcsSeq) external {
        _post(period, aprWad, hcsSeq, false);
    }

    /// Skips the jump check. verify (W8) fails unless RATE message #hcsSeq has status JUMP_CONFIRMED.
    function postRateJump(uint64 period, int256 aprWad, uint64 hcsSeq) external {
        _post(period, aprWad, hcsSeq, true);
    }

    function _post(uint64 period, int256 aprWad, uint64 hcsSeq, bool jump) internal {
        if (msg.sender != _benchmark) revert NotBenchmark();
        if (hcsSeq == 0) revert MissingDecision();
        if (_anyRate) {
            if (period <= _lastPeriod) revert WrongPeriod(_lastPeriod + 1, period);
            if (!jump) {
                int256 d = _absInt(aprWad - _rates[_lastPeriod].aprWad);
                if (d > _caps.maxJumpWad) revert JumpTooLarge(d, _caps.maxJumpWad);
            }
            _nextPosted[_lastPeriod] = period;
        } else {
            _anyRate = true;
            _firstPeriod = period;
        }
        _rates[period] = Rate(aprWad, uint64(block.timestamp), hcsSeq, true);
        _lastPeriod = period;
        emit RatePosted(period, aprWad, hcsSeq, jump);
    }

    function isFresh() public view returns (bool) {
        return _anyRate && block.timestamp - _rates[_lastPeriod].postedAt <= _caps.staleAfter;
    }

    // ------------------------------------------------------------------ margin

    function deposit(uint256 amount) external {
        _collateral.safeTransferFrom(msg.sender, address(this), amount);
        _margin[msg.sender] += amount;
        emit Deposited(msg.sender, amount);
    }

    function withdraw(uint256 amount) external {
        uint256 m = _margin[msg.sender];
        if (amount > m || m - amount < requiredIM(msg.sender)) revert InsufficientMargin(msg.sender);
        _margin[msg.sender] = m - amount;
        _collateral.safeTransfer(msg.sender, amount);
        emit Withdrawn(msg.sender, amount);
    }

    /// IM = Σ notional × remainingPeriods × periodSeconds / YEAR × stressMoveWad / WAD over the account's live swaps.
    function requiredIM(address account) public view returns (uint256 total) {
        uint64 cursor = _anySettled ? _lastSettled + 1 : 0;
        for (uint256 i = 0; i < _live.length; i++) {
            Swap storage s = _swaps[_live[i]];
            if (s.receiver != account && s.payer != account) continue;
            uint64 from = s.startPeriod > cursor ? s.startPeriod : cursor;
            if (s.endPeriod <= from) continue;
            total += (s.notional * uint256(s.endPeriod - from) * _periodSeconds * _caps.stressMoveWad) / (YEAR * WAD);
        }
    }

    // ------------------------------------------------------------------ open (RFQ fill)

    function open(Quote calldata q, bytes calldata mmSig, uint256 notional, uint64 decisionSeq) external returns (uint256 id) {
        if (!isFresh()) revert StaleRate(); // first: fail closed before anything else
        if (decisionSeq == 0) revert MissingDecision();
        if (_paused) revert MmPaused();
        _checkQuote(q, mmSig, notional);
        if (notional > _caps.largeNotional) {
            if (_largeAllowance[msg.sender] < notional) revert LargeNotApproved(decisionSeq);
            _largeAllowance[msg.sender] -= notional;
        }
        if (_live.length >= MAX_LIVE) revert TooManySwaps();
        _nonceUsed[q.nonce] = true;
        _applyMmRisk(q.side, notional, q.tenorPeriods);

        id = _nextId++;
        bool takerReceives = q.side == 0;
        _swaps[id] = Swap({
            receiver: takerReceives ? msg.sender : _mm,
            payer: takerReceives ? _mm : msg.sender,
            notional: notional,
            fixedAprWad: q.fixedAprWad,
            startPeriod: q.startPeriod,
            endPeriod: q.startPeriod + q.tenorPeriods,
            live: true
        });
        _live.push(id);

        if (_margin[msg.sender] < requiredIM(msg.sender)) revert InsufficientMargin(msg.sender);
        if (_margin[_mm] < requiredIM(_mm)) revert InsufficientMargin(_mm);
        emit Opened(id, msg.sender, _mm, q.side, notional, q.fixedAprWad, q.startPeriod, q.tenorPeriods, decisionSeq);
    }

    function _checkQuote(Quote calldata q, bytes calldata mmSig, uint256 notional) internal view {
        if (q.mm != _mm || msg.sender == _mm) revert WrongMm();
        if (q.side > 1) revert BadSide();
        if (block.timestamp > q.expiry) revert QuoteExpired();
        if (_nonceUsed[q.nonce]) revert NonceUsed();
        if (notional == 0 || notional > q.maxNotional) revert ExceedsQuoteSize();
        if (q.startPeriod <= _lastPeriod || q.tenorPeriods == 0) revert WrongStartPeriod();
        if (ECDSA.recover(hashQuote(q), mmSig) != _mm) revert BadSignature();
    }

    function _applyMmRisk(uint8 side, uint256 notional, uint64 tenor) internal {
        int256 sign = side == 0 ? int256(1) : int256(-1); // taker RECEIVER => MM is payer => +
        int256 inv = _mmInventory + sign * int256(notional);
        if (_absU(inv) > _caps.maxInventoryNotional) revert InventoryCap();
        int256 np = _mmNotionalPeriods + sign * int256(notional) * int256(uint256(tenor));
        if (_dv01(np) > _caps.maxDv01) revert Dv01Cap();
        _mmInventory = inv;
        _mmNotionalPeriods = np;
    }

    function hashQuote(Quote calldata q) public view returns (bytes32) {
        return _hashTypedDataV4(keccak256(abi.encode(
            QUOTE_TYPEHASH, q.mm, q.side, q.fixedAprWad, q.maxNotional, q.tenorPeriods, q.startPeriod, q.expiry, q.nonce
        )));
    }

    // ------------------------------------------------------------------ settlement

    /// Settles the next posted period. Periods without a posted rate pay nothing (D12): never zero, never a guess.
    function settle(uint64 period) external {
        Rate memory r = _rates[period];
        if (!r.set) revert NoRate();
        uint64 expected = _anySettled ? _nextPosted[_lastSettled] : _firstPeriod;
        if (period != expected) revert WrongPeriod(expected, period);
        _lastSettled = period;
        _anySettled = true;

        uint256 i = 0;
        while (i < _live.length) {
            uint256 id = _live[i];
            Swap storage s = _swaps[id];
            if (period < s.startPeriod) { i++; continue; }
            if (period >= s.endPeriod) { _close(i); emit Matured(id); continue; }
            (bool liquidate, address loser) = _pay(period, id, s, r.aprWad);
            if (period + 1 >= s.endPeriod) { _close(i); emit Matured(id); }
            else if (liquidate) { _close(i); emit Liquidated(id, loser, period); }
            else { i++; }
        }
    }

    function _pay(uint64 period, uint256 id, Swap storage s, int256 floatWad) internal returns (bool liquidate, address loser) {
        int256 pnl = (int256(s.notional) * (s.fixedAprWad - floatWad) * int256(uint256(_periodSeconds))) / int256(YEAR * WAD);
        address winner;
        uint256 amt;
        if (pnl >= 0) { winner = s.receiver; loser = s.payer; amt = uint256(pnl); }
        else { winner = s.payer; loser = s.receiver; amt = uint256(-pnl); }
        uint256 paid = amt <= _margin[loser] ? amt : _margin[loser];
        _margin[loser] -= paid;
        _margin[winner] += paid;
        emit Settled(period, id, pnl >= 0 ? int256(paid) : -int256(paid));
        liquidate = paid < amt || _margin[loser] < requiredIM(loser);
    }

    function _close(uint256 idx) internal {
        uint256 id = _live[idx];
        Swap storage s = _swaps[id];
        s.live = false;
        int256 sign = s.payer == _mm ? int256(1) : int256(-1);
        _mmInventory -= sign * int256(s.notional);
        _mmNotionalPeriods -= sign * int256(s.notional) * int256(uint256(s.endPeriod - s.startPeriod));
        _live[idx] = _live[_live.length - 1];
        _live.pop();
    }

    // ------------------------------------------------------------------ MM / human controls (D13)

    function cancelNonce(uint256 nonce) external {
        if (msg.sender != _mm && msg.sender != _owner) revert NotMmOrOwner();
        _nonceUsed[nonce] = true;
        emit NonceCancelled(nonce);
    }

    function setPaused(bool paused_, uint64 decisionSeq) external {
        if (msg.sender != _mm && msg.sender != _owner) revert NotMmOrOwner();
        if (msg.sender == _mm && decisionSeq == 0) revert MissingDecision();
        _paused = paused_;
        emit PausedSet(paused_, msg.sender, decisionSeq);
    }

    function approveLarge(address taker, uint256 maxNotional, uint64 decisionSeq) external {
        if (msg.sender != _approver) revert NotApprover();
        _largeAllowance[taker] = maxNotional;
        emit LargeApproved(taker, maxNotional, decisionSeq);
    }

    function setCaps(Caps calldata c) external onlyOwner {
        _caps = c;
        emit CapsSet(c);
    }

    /// Hedera only: associate this contract with the HTS collateral token (crux C1).
    function associateCollateral() external onlyOwner {
        (bool ok, bytes memory ret) = address(0x167).call(
            abi.encodeWithSelector(IHederaTokenService.associateToken.selector, address(this), address(_collateral))
        );
        int64 rc = ok && ret.length >= 32 ? abi.decode(ret, (int64)) : int64(-1);
        if (rc != HTS_SUCCESS) revert AssociateFailed(rc);
    }

    // ------------------------------------------------------------------ views

    function owner() external view returns (address) { return _owner; }
    function collateral() external view returns (address) { return address(_collateral); }
    function benchmark() external view returns (address) { return _benchmark; }
    function mm() external view returns (address) { return _mm; }
    function approver() external view returns (address) { return _approver; }
    function periodSeconds() external view returns (uint64) { return _periodSeconds; }
    function getCaps() external view returns (Caps memory) { return _caps; }
    function paused() external view returns (bool) { return _paused; }
    function lastPeriod() external view returns (uint64) { return _lastPeriod; }
    function lastSettled() external view returns (uint64) { return _lastSettled; }
    function getRate(uint64 period) external view returns (Rate memory) { return _rates[period]; }
    function margin(address account) external view returns (uint256) { return _margin[account]; }
    function mmInventory() external view returns (int256) { return _mmInventory; }
    function mmNotionalPeriods() external view returns (int256) { return _mmNotionalPeriods; }
    function mmDv01() external view returns (uint256) { return _dv01(_mmNotionalPeriods); }
    function getSwap(uint256 id) external view returns (Swap memory) { return _swaps[id]; }
    function liveSwapIds() external view returns (uint256[] memory) { return _live; }
    function nonceUsed(uint256 nonce) external view returns (bool) { return _nonceUsed[nonce]; }
    function largeAllowance(address taker) external view returns (uint256) { return _largeAllowance[taker]; }
    function domainSeparator() external view returns (bytes32) { return _domainSeparatorV4(); }

    // ------------------------------------------------------------------ helpers

    /// DV01 in fUSD units per 1bp: |Σ notional × periods| × periodSeconds / YEAR / 1e4
    function _dv01(int256 notionalPeriods) internal view returns (uint256) {
        return (_absU(notionalPeriods) * _periodSeconds) / YEAR / 1e4;
    }
    function _absInt(int256 x) internal pure returns (int256) { return x < 0 ? -x : x; }
    function _absU(int256 x) internal pure returns (uint256) { return uint256(x < 0 ? -x : x); }
}
```

- [ ] **Step 4: Run the test to verify it passes**

Run: `pnpm --filter @fixpoint/contracts test`
Expected: `4 passing`. If the compiler reports "stack too deep" in `open`, move the `Swap` construction into a `_create(Quote calldata q, uint256 notional) internal returns (uint256)` helper. Do not turn on `viaIR`.

- [ ] **Step 5: Commit**

```bash
git add contracts/contracts/FundingSwap.sol contracts/test/rates.test.ts
git commit -m "contracts: FundingSwap with rate posting, jump rule and freshness"
```

### Task 3: `open`, every revert path, the EIP-712 pin and caps

**Files:**
- Test: `contracts/test/open.test.ts`

- [ ] **Step 1: Write the test**

```ts
import { expect } from "chai";
import { ethers } from "hardhat";
import { loadFixture, time } from "@nomicfoundation/hardhat-network-helpers";
import { apr, CAPS, quote, readyFixture, sign, U } from "./fixture";

describe("open", () => {
  it("pins the EIP-712 type string shared with packages/shared", async () => {
    const fx = await loadFixture(readyFixture);
    expect(await fx.swap.QUOTE_TYPEHASH()).to.equal(ethers.id(
      "Quote(address mm,uint8 side,int256 fixedAprWad,uint256 maxNotional,uint64 tenorPeriods,uint64 startPeriod,uint64 expiry,uint256 nonce)"));
    const q = await quote(fx);
    expect(await fx.swap.hashQuote(q)).to.equal(ethers.TypedDataEncoder.hash(fx.domain, (await import("./fixture")).QUOTE_TYPES, q));
  });

  it("opens a RECEIVER swap for the taker and emits Opened with decisionSeq", async () => {
    const fx = await loadFixture(readyFixture);
    const q = await quote(fx);
    await expect(fx.swap.connect(fx.taker).open(q, await sign(fx, q), 100_000n * U, 42))
      .to.emit(fx.swap, "Opened").withArgs(1, fx.taker.address, fx.mm.address, 0, 100_000n * U, apr(0.10), 101, 12, 42);
    const s = await fx.swap.getSwap(1);
    expect(s.receiver).to.equal(fx.taker.address);
    expect(s.payer).to.equal(fx.mm.address);
    expect(await fx.swap.mmInventory()).to.equal(100_000n * U);
    expect(await fx.swap.nonceUsed(1)).to.equal(true);
  });

  it("checks staleness first: a stale rate reverts StaleRate even for a bad quote", async () => {
    const fx = await loadFixture(readyFixture);
    await time.increase(Number(CAPS.staleAfter) + 1);
    const q = await quote(fx, { expiry: 1n });
    await expect(fx.swap.connect(fx.taker).open(q, "0x", 1n, 0)).to.be.revertedWithCustomError(fx.swap, "StaleRate");
  });

  const cases: [string, (fx: any) => Promise<[any, string, bigint, number, any?]>][] = [
    ["MissingDecision", async (fx) => { const q = await quote(fx); return [q, await sign(fx, q), 1n * U, 0]; }],
    ["WrongMm", async (fx) => { const q = await quote(fx, { mm: fx.other.address }); return [q, await sign(fx, q), 1n * U, 1]; }],
    ["BadSide", async (fx) => { const q = await quote(fx, { side: 2 }); return [q, await sign(fx, q), 1n * U, 1]; }],
    ["QuoteExpired", async (fx) => { const q = await quote(fx, { expiry: 1n }); return [q, await sign(fx, q), 1n * U, 1]; }],
    ["ExceedsQuoteSize", async (fx) => { const q = await quote(fx); return [q, await sign(fx, q), q.maxNotional + 1n, 1]; }],
    ["ExceedsQuoteSize", async (fx) => { const q = await quote(fx); return [q, await sign(fx, q), 0n, 1]; }],
    ["WrongStartPeriod", async (fx) => { const q = await quote(fx, { startPeriod: 100n }); return [q, await sign(fx, q), 1n * U, 1]; }],
    ["WrongStartPeriod", async (fx) => { const q = await quote(fx, { tenorPeriods: 0n }); return [q, await sign(fx, q), 1n * U, 1]; }],
    ["BadSignature", async (fx) => { const q = await quote(fx); return [q, await sign(fx, q, fx.other), 1n * U, 1]; }],
    ["BadSignature", async (fx) => { const q = await quote(fx); const sig = await sign(fx, q); return [{ ...q, fixedAprWad: apr(0.2) }, sig, 1n * U, 1]; }],
  ];
  for (const [err, build] of cases) {
    it(`reverts ${err}`, async () => {
      const fx = await loadFixture(readyFixture);
      const [q, sig, notional, seq] = await build(fx);
      await expect(fx.swap.connect(fx.taker).open(q, sig, notional, seq)).to.be.revertedWithCustomError(fx.swap, err);
    });
  }

  it("reverts NonceUsed on replay and after cancelNonce", async () => {
    const fx = await loadFixture(readyFixture);
    const q = await quote(fx);
    const sig = await sign(fx, q);
    await fx.swap.connect(fx.taker).open(q, sig, 1n * U, 1);
    await expect(fx.swap.connect(fx.taker).open(q, sig, 1n * U, 2)).to.be.revertedWithCustomError(fx.swap, "NonceUsed");
    const q2 = await quote(fx, { nonce: 2n });
    await fx.swap.connect(fx.mm).cancelNonce(2);
    await expect(fx.swap.connect(fx.taker).open(q2, await sign(fx, q2), 1n * U, 3)).to.be.revertedWithCustomError(fx.swap, "NonceUsed");
  });

  it("reverts MmPaused while paused", async () => {
    const fx = await loadFixture(readyFixture);
    await fx.swap.connect(fx.mm).setPaused(true, 5);
    const q = await quote(fx);
    await expect(fx.swap.connect(fx.taker).open(q, await sign(fx, q), 1n * U, 1)).to.be.revertedWithCustomError(fx.swap, "MmPaused");
  });

  it("enforces the inventory cap and the DV01 cap", async () => {
    const fx = await loadFixture(readyFixture);
    await fx.swap.setCaps({ ...CAPS, maxInventoryNotional: 50_000n * U });
    let q = await quote(fx);
    await expect(fx.swap.connect(fx.taker).open(q, await sign(fx, q), 60_000n * U, 1)).to.be.revertedWithCustomError(fx.swap, "InventoryCap");
    await fx.swap.setCaps({ ...CAPS, maxDv01: 10_000n }); // 1M notional × 12 periods → 11 415 units/bp
    q = await quote(fx, { nonce: 9n });
    await expect(fx.swap.connect(fx.taker).open(q, await sign(fx, q), 1_000_000n * U, 1)).to.be.revertedWithCustomError(fx.swap, "Dv01Cap");
  });

  it("requires approveLarge above largeNotional and consumes the allowance", async () => {
    const fx = await loadFixture(readyFixture);
    const big = 600_000n * U;
    let q = await quote(fx);
    await expect(fx.swap.connect(fx.taker).open(q, await sign(fx, q), big, 7)).to.be.revertedWithCustomError(fx.swap, "LargeNotApproved").withArgs(7);
    await expect(fx.swap.connect(fx.other).approveLarge(fx.taker.address, big, 7)).to.be.revertedWithCustomError(fx.swap, "NotApprover");
    await expect(fx.swap.connect(fx.approver).approveLarge(fx.taker.address, big, 7)).to.emit(fx.swap, "LargeApproved").withArgs(fx.taker.address, big, 7);
    await fx.swap.connect(fx.taker).open(q, await sign(fx, q), big, 8);
    expect(await fx.swap.largeAllowance(fx.taker.address)).to.equal(0);
  });

  it("reverts InsufficientMargin when the taker cannot cover IM", async () => {
    const fx = await loadFixture(readyFixture);
    const q = await quote(fx);
    // IM for 1M × 12 periods × 300 s at 50% stress = 57 077 625 units; `other` has deposited nothing
    await expect(fx.swap.connect(fx.other).open(q, await sign(fx, q), 1_000_000n * U, 1))
      .to.be.revertedWithCustomError(fx.swap, "InsufficientMargin").withArgs(fx.other.address);
  });

  it("caps live swaps at MAX_LIVE", async () => {
    const fx = await loadFixture(readyFixture);
    for (let i = 1n; i <= 32n; i++) { const q = await quote(fx, { nonce: i }); await fx.swap.connect(fx.taker).open(q, await sign(fx, q), 1n * U, 1); }
    const q = await quote(fx, { nonce: 99n });
    await expect(fx.swap.connect(fx.taker).open(q, await sign(fx, q), 1n * U, 1)).to.be.revertedWithCustomError(fx.swap, "TooManySwaps");
  });
});
```

- [ ] **Step 2: Run it**

Run: `pnpm --filter @fixpoint/contracts test`
Expected: all `open` tests pass against the Task 2 contract. If one fails, fix the contract, not the test, unless the test contradicts spec §5.3.

- [ ] **Step 3: Commit**

```bash
git add contracts/test/open.test.ts
git commit -m "contracts: open revert paths, EIP-712 pin, caps and large-trade gate tests"
```

### Task 4: Settlement maths, negative funding, IM, liquidation, maturity, skipped periods

**Files:**
- Test: `contracts/test/settle.test.ts`

- [ ] **Step 1: Write the test**

```ts
import { expect } from "chai";
import { loadFixture, time } from "@nomicfoundation/hardhat-network-helpers";
import { apr, PERIOD, quote, readyFixture, sign, U, WAD, YEAR } from "./fixture";

const pay = (n: bigint, k: bigint, f: bigint) => (n * (k - f) * PERIOD) / (YEAR * WAD);

async function openOne(fx: any, notional = 1_000_000n * U, over = {}) {
  const q = await quote(fx, over);
  await fx.swap.connect(fx.taker).open(q, await sign(fx, q), notional, 1);
}

describe("settle", () => {
  it("pays receiver (K − F) × τ: 1M fUSD, K=10%, F=5% → 475 646 units", async () => {
    const fx = await loadFixture(readyFixture);
    await openOne(fx);
    await fx.swap.connect(fx.bench).postRate(101, apr(0.05), 2);
    await fx.swap.settle(100); // period 100 is before the swap starts: nothing moves
    const before = await fx.swap.margin(fx.taker.address);
    await expect(fx.swap.settle(101)).to.emit(fx.swap, "Settled").withArgs(101, 1, 475_646n);
    expect(await fx.swap.margin(fx.taker.address)).to.equal(before + 475_646n);
    expect(pay(1_000_000n * U, apr(0.10), apr(0.05))).to.equal(475_646n);
  });

  it("handles negative funding: F = −20% → receiver gains (K − F) = 30% APR", async () => {
    const fx = await loadFixture(readyFixture);
    await openOne(fx);
    await fx.swap.connect(fx.bench).postRate(101, apr(-0.20), 2);
    await fx.swap.settle(100);
    await expect(fx.swap.settle(101)).to.emit(fx.swap, "Settled").withArgs(101, 1, 2_853_881n);
  });

  it("moves money from receiver to payer when F > K (negative receiverPnl)", async () => {
    const fx = await loadFixture(readyFixture);
    await openOne(fx);
    await fx.swap.connect(fx.bench).postRate(101, apr(0.30), 2);
    await fx.swap.settle(100);
    const mmBefore = await fx.swap.margin(fx.mm.address);
    await expect(fx.swap.settle(101)).to.emit(fx.swap, "Settled").withArgs(101, 1, pay(1_000_000n * U, apr(0.10), apr(0.30)));
    expect(await fx.swap.margin(fx.mm.address)).to.equal(mmBefore - pay(1_000_000n * U, apr(0.10), apr(0.30)));
  });

  it("settles posted periods strictly in order and never a period without a rate", async () => {
    const fx = await loadFixture(readyFixture);
    await expect(fx.swap.settle(101)).to.be.revertedWithCustomError(fx.swap, "NoRate");
    await fx.swap.connect(fx.bench).postRate(103, apr(0.05), 2); // 101, 102 skipped (benchmark DEGRADED)
    await expect(fx.swap.settle(103)).to.be.revertedWithCustomError(fx.swap, "WrongPeriod").withArgs(100, 103);
    await fx.swap.settle(100);
    await fx.swap.settle(103);
    expect(await fx.swap.lastSettled()).to.equal(103);
  });

  it("IM falls as the tenor runs down, and withdraw respects it", async () => {
    const fx = await loadFixture(readyFixture);
    await openOne(fx);
    const im0 = await fx.swap.requiredIM(fx.taker.address);
    expect(im0).to.equal((1_000_000n * U * 12n * PERIOD * apr(0.5)) / (YEAR * WAD)); // 57 077 625
    await fx.swap.connect(fx.bench).postRate(101, apr(0.10), 2);
    await fx.swap.settle(100);
    await fx.swap.settle(101);
    expect(await fx.swap.requiredIM(fx.taker.address)).to.be.lessThan(im0);
    const m = await fx.swap.margin(fx.taker.address);
    const im = await fx.swap.requiredIM(fx.taker.address);
    await expect(fx.swap.connect(fx.taker).withdraw(m - im + 1n)).to.be.revertedWithCustomError(fx.swap, "InsufficientMargin");
    await fx.swap.connect(fx.taker).withdraw(m - im);
  });

  it("matures after the last tenor period and unwinds MM inventory", async () => {
    const fx = await loadFixture(readyFixture);
    await openOne(fx, 1_000n * U, { tenorPeriods: 2n });
    await fx.swap.settle(100);
    await fx.swap.connect(fx.bench).postRate(101, apr(0.05), 2);
    await fx.swap.settle(101);
    await fx.swap.connect(fx.bench).postRate(102, apr(0.05), 3);
    await expect(fx.swap.settle(102)).to.emit(fx.swap, "Matured").withArgs(1);
    expect(await fx.swap.mmInventory()).to.equal(0);
    expect((await fx.swap.liveSwapIds()).length).to.equal(0);
  });

  it("matures a swap whose remaining periods were all skipped", async () => {
    const fx = await loadFixture(readyFixture);
    await openOne(fx, 1_000n * U, { tenorPeriods: 2n });
    await fx.swap.settle(100);
    await fx.swap.connect(fx.bench).postRate(110, apr(0.05), 2);
    await expect(fx.swap.settle(110)).to.emit(fx.swap, "Matured").withArgs(1);
  });

  it("liquidates when the loser's margin drops below IM, paying only what exists", async () => {
    const fx = await loadFixture(readyFixture);
    // Taker deposits only just enough IM, then loses to a +500% APR print (posted as a confirmed jump).
    await fx.swap.connect(fx.other).deposit(60n * U);
    const q = await quote(fx);
    await fx.swap.connect(fx.other).open(q, await sign(fx, q), 1_000_000n * U, 1);
    await fx.swap.connect(fx.bench).postRateJump(101, apr(5.0), 2);
    await fx.swap.settle(100);
    await expect(fx.swap.settle(101)).to.emit(fx.swap, "Liquidated").withArgs(1, fx.other.address, 101);
    expect(await fx.swap.margin(fx.other.address)).to.equal(0);
  });

  it("settle waits (does not run) on a stale feed: nothing posted means nothing to settle", async () => {
    const fx = await loadFixture(readyFixture);
    await fx.swap.settle(100);
    await time.increase(10_000);
    await expect(fx.swap.settle(101)).to.be.revertedWithCustomError(fx.swap, "NoRate");
  });
});
```

- [ ] **Step 2: Run it**

Run: `pnpm --filter @fixpoint/contracts test`
Expected: all pass. The liquidation case: 1M × (5.0 − 0.1) × 300 / YEAR ≈ 46.6 fUSD paid, which leaves about 13.4 fUSD, below the remaining IM of about 52 fUSD, so `Liquidated` fires. If the numbers differ, recompute them with `pay()` in the test file instead of changing the contract.

- [ ] **Step 3: Commit**

```bash
git add contracts/test/settle.test.ts
git commit -m "contracts: settlement maths incl. negative funding, IM decay, liquidation, skipped periods"
```

### Task 5: Access control and admin paths

**Files:**
- Test: `contracts/test/admin.test.ts`

- [ ] **Step 1: Write the test**

```ts
import { expect } from "chai";
import { loadFixture } from "@nomicfoundation/hardhat-network-helpers";
import { CAPS, deployFixture } from "./fixture";

describe("admin", () => {
  it("only owner sets caps; agents cannot", async () => {
    const fx = await loadFixture(deployFixture);
    for (const s of [fx.mm, fx.bench, fx.taker, fx.approver]) {
      await expect(fx.swap.connect(s).setCaps(CAPS)).to.be.revertedWithCustomError(fx.swap, "NotOwner");
    }
    await expect(fx.swap.setCaps({ ...CAPS, staleAfter: 900n })).to.emit(fx.swap, "CapsSet");
    expect((await fx.swap.getCaps()).staleAfter).to.equal(900n);
  });
  it("setPaused: MM needs a decisionSeq; owner (human) may pass 0; others are refused", async () => {
    const fx = await loadFixture(deployFixture);
    await expect(fx.swap.connect(fx.mm).setPaused(true, 0)).to.be.revertedWithCustomError(fx.swap, "MissingDecision");
    await expect(fx.swap.connect(fx.mm).setPaused(true, 3)).to.emit(fx.swap, "PausedSet").withArgs(true, fx.mm.address, 3);
    await expect(fx.swap.connect(fx.owner).setPaused(false, 0)).to.emit(fx.swap, "PausedSet").withArgs(false, fx.owner.address, 0);
    await expect(fx.swap.connect(fx.taker).setPaused(true, 1)).to.be.revertedWithCustomError(fx.swap, "NotMmOrOwner");
    await expect(fx.swap.connect(fx.taker).cancelNonce(1)).to.be.revertedWithCustomError(fx.swap, "NotMmOrOwner");
  });
  it("associateCollateral reverts AssociateFailed off-Hedera (no precompile) and is owner-only", async () => {
    const fx = await loadFixture(deployFixture);
    await expect(fx.swap.connect(fx.mm).associateCollateral()).to.be.revertedWithCustomError(fx.swap, "NotOwner");
    await expect(fx.swap.associateCollateral()).to.be.revertedWithCustomError(fx.swap, "AssociateFailed").withArgs(-1);
  });
  it("exposes the wiring views", async () => {
    const fx = await loadFixture(deployFixture);
    expect(await fx.swap.mm()).to.equal(fx.mm.address);
    expect(await fx.swap.benchmark()).to.equal(fx.bench.address);
    expect(await fx.swap.approver()).to.equal(fx.approver.address);
    expect(await fx.swap.collateral()).to.equal(await fx.token.getAddress());
    expect(await fx.swap.periodSeconds()).to.equal(300n);
  });
});
```

- [ ] **Step 2: Run the whole suite with gas reporting**

Run: `REPORT_GAS=true pnpm --filter @fixpoint/contracts test`
Expected: everything passes. In the gas report, `settle` with 32 live swaps must stay under 6 000 000 (Hedera's per-tx limit is 15M). If it doesn't, lower `MAX_LIVE` to 16 and tell W0 through an interface request (the constant is not in the frozen interface, so no tag bump is needed).

- [ ] **Step 3: Commit**

```bash
git add contracts/test/admin.test.ts
git commit -m "contracts: access-control and wiring tests"
```

---

## Chunk 2: Deploy to Hedera testnet

### Task 6: Deploy script and post-deploy check

**Files:**
- Create: `contracts/scripts/deploy.ts`, `contracts/scripts/check-deploy.ts`
- Create (generated): `contracts/deployments/testnet.json`

- [ ] **Step 1: Write `contracts/scripts/deploy.ts`**

```ts
import fs from "node:fs";
import path from "node:path";
import { ethers } from "hardhat";

const ROOT = path.join(__dirname, "..", "..");
const ENV_LOCAL = path.join(ROOT, ".env.local");
const req = (k: string) => { const v = process.env[k]; if (!v) throw new Error(`missing ${k} (run scripts/setup-testnet first)`); return v; };
const aprWad = (x: string) => BigInt(Math.round(Number(x) * 1e9)) * 10n ** 9n;
const U = 10n ** 6n;

function mergeEnv(updates: Record<string, string>) {
  const lines = fs.existsSync(ENV_LOCAL) ? fs.readFileSync(ENV_LOCAL, "utf8").replace(/\n$/, "").split("\n") : [];
  for (const [k, v] of Object.entries(updates)) {
    const i = lines.findIndex((l) => l.startsWith(`${k}=`));
    if (i >= 0) lines[i] = `${k}=${v}`; else lines.push(`${k}=${v}`);
  }
  fs.writeFileSync(ENV_LOCAL, lines.join("\n") + "\n");
}

async function main() {
  const period = BigInt(process.env.PERIOD_SECONDS ?? "300");
  const caps = {
    maxInventoryNotional: BigInt(process.env.CAP_MAX_INVENTORY ?? "500000") * U,
    maxDv01: BigInt(process.env.CAP_MAX_DV01_UNITS ?? "50000"),
    maxJumpWad: aprWad(process.env.MAX_JUMP_APR ?? "0.5"), // same threshold the benchmark uses (D12)
    staleAfter: BigInt(process.env.CAP_STALE_AFTER ?? String(2n * period)),
    stressMoveWad: aprWad(process.env.CAP_STRESS_MOVE_APR ?? "0.5"), // from `pnpm --filter @fixpoint/quant stress-move replay/data/seed-history.json` (W2 Task 3)
    largeNotional: BigInt(process.env.LARGE_TRADE_THRESHOLD ?? "50000") * U,
  };
  const [owner] = await ethers.getSigners();
  console.log("owner (operator):", owner!.address, "caps:", caps);

  const swap = await (await ethers.getContractFactory("FundingSwap")).deploy(
    req("FUSD_EVM_ADDRESS"), req("BENCHMARK_EVM_ADDRESS"), req("MM_EVM_ADDRESS"), req("HUMAN_APPROVER_EVM_ADDRESS"), period, caps,
    { gasLimit: 6_000_000 },
  );
  await swap.waitForDeployment();
  const address = await swap.getAddress();
  console.log("FundingSwap:", address);

  await (await swap.associateCollateral({ gasLimit: 1_000_000 })).wait();
  console.log("associated with fUSD");

  fs.mkdirSync(path.join(__dirname, "..", "deployments"), { recursive: true });
  fs.writeFileSync(path.join(__dirname, "..", "deployments", "testnet.json"),
    JSON.stringify({ address, period: period.toString(), caps: Object.fromEntries(Object.entries(caps).map(([k, v]) => [k, v.toString()])), deployedAt: new Date().toISOString() }, null, 2) + "\n");
  mergeEnv({ FUNDING_SWAP_ADDRESS: address });
  console.log(`hashscan: https://hashscan.io/testnet/contract/${address}`);
}
main().catch((e) => { console.error(e); process.exit(1); });
```

If crux C1 failed, deploy `MockFUSD` first, pass its address as the collateral, skip `associateCollateral`, and mint to the MM and the hedger.

- [ ] **Step 2: Write `contracts/scripts/check-deploy.ts`**

```ts
import { ethers } from "hardhat";

async function main() {
  const swap = await ethers.getContractAt("FundingSwap", process.env.FUNDING_SWAP_ADDRESS!);
  const out = {
    owner: await swap.owner(), mm: await swap.mm(), benchmark: await swap.benchmark(), approver: await swap.approver(),
    collateral: await swap.collateral(), periodSeconds: await swap.periodSeconds(), caps: await swap.getCaps(),
    isFresh: await swap.isFresh(), liveSwaps: (await swap.liveSwapIds()).length,
  };
  console.log(out);
  const ok = out.mm.toLowerCase() === process.env.MM_EVM_ADDRESS!.toLowerCase() && out.isFresh === false;
  console.log(ok ? "DEPLOY OK (not fresh until the benchmark posts: fail-closed)" : "DEPLOY MISMATCH");
  process.exit(ok ? 0 : 1);
}
main().catch((e) => { console.error(e); process.exit(1); });
```

- [ ] **Step 3: Deploy and check**

Run:
```bash
pnpm --filter @fixpoint/contracts deploy:testnet
pnpm --filter @fixpoint/contracts exec hardhat run scripts/check-deploy.ts --network hederaTestnet
```
Expected: `FundingSwap: 0x…`, `associated with fUSD`, a HashScan link, then `DEPLOY OK`. `.env.local` now contains `FUNDING_SWAP_ADDRESS`. Log any relay friction, such as gas estimation or nonce errors, in `docs/04-cruxes.md`.

- [ ] **Step 4: Commit and announce**

```bash
git add contracts/scripts/deploy.ts contracts/scripts/check-deploy.ts contracts/deployments/testnet.json
git commit -m "contracts: deploy FundingSwap to Hedera testnet"
```

Tell the coordinator the deployed address. W3–W5 can now go live, and W8 can start.
