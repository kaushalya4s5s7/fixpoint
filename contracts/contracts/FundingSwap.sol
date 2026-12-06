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
    uint256 public constant MAX_LIVE_PER_TAKER = 8;   // D27
    uint256 public constant MIN_NOTIONAL = 100e6;     // 100 fUSD (D27): no dust fills
    uint256 public constant MAX_NOTIONAL = 1e18;      // explicit bound before the int casts (D27, M6)
    uint64 public constant GRACE_PERIODS = 12;        // IM lapses this many periods after a swap's end (D28)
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
    mapping(address => uint256) private _liveCount; // live swaps per taker (D27)

    modifier onlyOwner() {
        if (msg.sender != _owner) revert NotOwner();
        _;
    }

    constructor(address collateral_, address benchmark_, address mm_, address approver_, uint64 periodSeconds_, Caps memory caps_)
        EIP712("Fixpoint", "1")
    {
        require(periodSeconds_ > 0, "periodSeconds = 0");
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
        uint64 maxPeriod = _currentPeriod() + 1; // shared currentPeriod + 1 for boundary skew (D28)
        if (period > maxPeriod) revert WrongPeriod(maxPeriod, period);
        if (_anyRate) {
            if (period <= _lastPeriod) revert WrongPeriod(_lastPeriod == type(uint64).max ? _lastPeriod : _lastPeriod + 1, period);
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
        uint256 nowP = _currentPeriod();
        for (uint256 i = 0; i < _live.length; i++) {
            Swap storage s = _swaps[_live[i]];
            if (s.receiver != account && s.payer != account) continue;
            if (uint256(s.endPeriod) + GRACE_PERIODS <= nowP) continue; // dead oracle: IM lapses (D28)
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
        if (_live.length >= MAX_LIVE || _liveCount[msg.sender] >= MAX_LIVE_PER_TAKER) revert TooManySwaps();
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
        _liveCount[msg.sender] += 1;

        uint256 takerIM = requiredIM(msg.sender);
        if (takerIM == 0 || _margin[msg.sender] < takerIM) revert InsufficientMargin(msg.sender); // IM 0 = dust (D27)
        if (_margin[_mm] < requiredIM(_mm)) revert InsufficientMargin(_mm);
        emit Opened(id, msg.sender, _mm, q.side, notional, q.fixedAprWad, q.startPeriod, q.tenorPeriods, decisionSeq);
    }

    function _checkQuote(Quote calldata q, bytes calldata mmSig, uint256 notional) internal view {
        if (q.mm != _mm || msg.sender == _mm) revert WrongMm();
        if (q.side > 1) revert BadSide();
        if (block.timestamp > q.expiry) revert QuoteExpired();
        if (_nonceUsed[q.nonce]) revert NonceUsed();
        if (notional < MIN_NOTIONAL || notional > MAX_NOTIONAL || notional > q.maxNotional) revert ExceedsQuoteSize();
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
        bool mmPays = s.payer == _mm;
        int256 sign = mmPays ? int256(1) : int256(-1);
        _liveCount[mmPays ? s.receiver : s.payer] -= 1;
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
    /// Same as shared `currentPeriod(now, periodSeconds)`.
    function _currentPeriod() internal view returns (uint64) {
        return uint64(block.timestamp / _periodSeconds);
    }
    function _absInt(int256 x) internal pure returns (int256) { return x < 0 ? -x : x; }
    function _absU(int256 x) internal pure returns (uint256) { return uint256(x < 0 ? -x : x); }
}
