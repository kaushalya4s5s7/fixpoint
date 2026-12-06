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
    int256 public constant MAX_ABS_APR_WAD = 10e18;   // ±1000% APR: bounds posted and quoted rates so settle cannot overflow (D28)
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
        _setCaps(caps_);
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
        require(aprWad >= -MAX_ABS_APR_WAD && aprWad <= MAX_ABS_APR_WAD, "rate: bound"); // also on postRateJump and the first post (D28)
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
            uint64 from = s.startPeriod > cursor ? s.startPeriod : cursor;
            if (s.endPeriod <= from) continue;
            // Dead oracle: IM lapses GRACE_PERIODS after the end, unless a posted period at or after the cursor is
            // still waiting to be settled (oracle alive, settler dead): then the payment is priced and IM holds (D28).
            if (uint256(s.endPeriod) + GRACE_PERIODS <= nowP && !(_anyRate && _lastPeriod >= from)) continue;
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
        require(q.fixedAprWad >= -MAX_ABS_APR_WAD && q.fixedAprWad <= MAX_ABS_APR_WAD, "quote: apr bound"); // D28
        if (block.timestamp > q.expiry) revert QuoteExpired();
        if (_nonceUsed[q.nonce]) revert NonceUsed();
        if (notional < MIN_NOTIONAL || notional > MAX_NOTIONAL || notional > q.maxNotional) revert ExceedsQuoteSize();
        if (q.startPeriod <= _lastPeriod || q.tenorPeriods == 0) revert WrongStartPeriod();
        (address signer, ECDSA.RecoverError err, ) = ECDSA.tryRecover(hashQuote(q), mmSig); // D29, M1
        if (err != ECDSA.RecoverError.NoError || signer != _mm) revert BadSignature();
    }

    function _applyMmRisk(uint8 side, uint256 notional, uint64 tenor) internal {
        int256 sign = side == 0 ? int256(1) : int256(-1); // taker RECEIVER => MM is payer => +
        int256 inv = _mmInventory + sign * int256(notional);
        // A fill that strictly reduces the MM's risk is always allowed, even above a lowered cap (D29, M5).
        if (_absU(inv) > _caps.maxInventoryNotional && _absU(inv) >= _absU(_mmInventory)) revert InventoryCap();
        int256 np = _mmNotionalPeriods + sign * int256(notional) * int256(uint256(tenor));
        if (_dv01(np) > _caps.maxDv01 && _absU(np) >= _absU(_mmNotionalPeriods)) revert Dv01Cap();
        _mmInventory = inv;
        _mmNotionalPeriods = np;
    }

    function hashQuote(Quote calldata q) public view returns (bytes32) {
        return _hashTypedDataV4(keccak256(abi.encode(
            QUOTE_TYPEHASH, q.mm, q.side, q.fixedAprWad, q.maxNotional, q.tenorPeriods, q.startPeriod, q.expiry, q.nonce
        )));
    }

    // ------------------------------------------------------------------ settlement

    // Per-swap scratch for one settle() call (D26). Not part of the ABI.
    uint8 private constant SKIP = 0;    // not started yet
    uint8 private constant KEEP = 1;    // paid, stays live
    uint8 private constant MATURE = 2;  // closes as matured
    uint8 private constant LIQ = 3;     // closes as liquidated (close-out paid)
    uint8 private constant CHECK = 4;   // paid in full, IM check pending

    struct Leg {
        uint256 id;
        int256 pnl;     // period amount owed, receiver-positive, before the margin cap
        int256 moved;   // amount actually moved, receiver-positive (period + close-out)
        address loser;  // address(0) when pnl == 0
        uint8 action;
        bool paid;      // the period fell inside [startPeriod, endPeriod): emit Settled
    }

    /// Settles the next posted period. Periods without a posted rate pay nothing (D12): never zero, never a guess.
    /// Three passes, in ascending swap id, so the outcome does not depend on the order of `_live` (D26):
    /// (1) period payments, (2) liquidation decisions on post-payment margins against IM over the unchanged live set,
    /// (3) close-outs at the posted rate, then closes.
    function settle(uint64 period) external {
        Rate memory r = _rates[period];
        if (!r.set) revert NoRate();
        uint64 expected = _anySettled ? _nextPosted[_lastSettled] : _firstPeriod;
        if (period != expected) revert WrongPeriod(expected, period);
        _lastSettled = period;
        _anySettled = true;

        Leg[] memory legs = _sortedLegs();
        _payPeriod(legs, period, r.aprWad);
        _decideLiquidations(legs);
        _closeOut(legs, period);
        _finish(legs, period);
    }

    /// Live swaps in ascending id (insertion sort; at most MAX_LIVE entries).
    function _sortedLegs() internal view returns (Leg[] memory legs) {
        uint256 n = _live.length;
        legs = new Leg[](n);
        for (uint256 i = 0; i < n; i++) {
            uint256 id = _live[i];
            uint256 j = i;
            while (j > 0 && legs[j - 1].id > id) { legs[j] = legs[j - 1]; j--; }
            legs[j] = Leg(id, 0, 0, address(0), SKIP, false);
        }
    }

    /// Pass 1: each started swap pays this period's amount, capped by the loser's margin.
    function _payPeriod(Leg[] memory legs, uint64 period, int256 floatWad) internal {
        for (uint256 i = 0; i < legs.length; i++) {
            Swap storage s = _swaps[legs[i].id];
            if (period < s.startPeriod) continue;
            if (period >= s.endPeriod) { legs[i].action = MATURE; continue; } // its remaining periods were all skipped
            int256 pnl = _periodPnl(s, floatWad);
            (int256 moved, address loser) = _transfer(s, pnl, _absU(pnl));
            legs[i].pnl = pnl;
            legs[i].moved = moved;
            legs[i].loser = loser;
            legs[i].paid = true;
            bool short = _absU(moved) < _absU(pnl);
            legs[i].action = period + 1 >= s.endPeriod ? MATURE : (short ? LIQ : CHECK);
        }
    }

    /// Pass 2: a swap is liquidated if its loser's margin is below the loser's IM. IM is computed once per account
    /// over the live set as it was before this settle closes anything.
    function _decideLiquidations(Leg[] memory legs) internal view {
        address[] memory accts = new address[](legs.length);
        uint256[] memory ims = new uint256[](legs.length);
        uint256 nAccts = 0;
        for (uint256 i = 0; i < legs.length; i++) {
            if (legs[i].action != CHECK) continue;
            address loser = legs[i].loser;
            if (loser == address(0)) { legs[i].action = KEEP; continue; }
            uint256 k = 0;
            while (k < nAccts && accts[k] != loser) k++;
            if (k == nAccts) { accts[k] = loser; ims[k] = requiredIM(loser); nAccts++; }
            legs[i].action = _margin[loser] < ims[k] ? LIQ : KEEP;
        }
    }

    /// Pass 3: close-out at the posted rate: the loser pays min(margin, |pay| × remaining periods) (D26).
    function _closeOut(Leg[] memory legs, uint64 period) internal {
        for (uint256 i = 0; i < legs.length; i++) {
            if (legs[i].action != LIQ || legs[i].pnl == 0) continue;
            Swap storage s = _swaps[legs[i].id];
            uint256 remaining = uint256(s.endPeriod - period - 1);
            (int256 moved, ) = _transfer(s, legs[i].pnl, _absU(legs[i].pnl) * remaining);
            legs[i].moved += moved;
        }
    }

    function _finish(Leg[] memory legs, uint64 period) internal {
        bool anyClosed = false;
        for (uint256 i = 0; i < legs.length; i++) {
            uint256 id = legs[i].id;
            if (legs[i].paid) emit Settled(period, id, legs[i].moved);
            if (legs[i].action == MATURE) { _close(_swaps[id]); emit Matured(id); anyClosed = true; }
            else if (legs[i].action == LIQ) { _close(_swaps[id]); emit Liquidated(id, legs[i].loser, period); anyClosed = true; }
        }
        if (anyClosed) {
            uint256 j = 0;
            while (j < _live.length) {
                if (_swaps[_live[j]].live) { j++; continue; }
                _live[j] = _live[_live.length - 1];
                _live.pop();
            }
        }
    }

    /// notional × (K − F) × periodSeconds / (YEAR × WAD), truncated toward zero: same order as shared periodPaymentUnits.
    function _periodPnl(Swap storage s, int256 floatWad) internal view returns (int256) {
        return (int256(s.notional) * (s.fixedAprWad - floatWad) * int256(uint256(_periodSeconds))) / int256(YEAR * WAD);
    }

    /// Moves up to `amt` from the side that loses when `pnl` has this sign to the other side, capped by the loser's
    /// margin. Returns the amount moved (receiver-positive) and the loser (address(0) if pnl == 0).
    function _transfer(Swap storage s, int256 pnl, uint256 amt) internal returns (int256 moved, address loser) {
        if (pnl == 0) return (0, address(0));
        address winner;
        if (pnl > 0) { winner = s.receiver; loser = s.payer; }
        else { winner = s.payer; loser = s.receiver; }
        uint256 m = _margin[loser];
        uint256 paid = amt <= m ? amt : m;
        _margin[loser] = m - paid;
        _margin[winner] += paid;
        moved = pnl > 0 ? int256(paid) : -int256(paid);
    }

    /// Marks a swap closed and unwinds the MM's risk; `_finish` removes it from `_live`.
    function _close(Swap storage s) internal {
        s.live = false;
        bool mmPays = s.payer == _mm;
        int256 sign = mmPays ? int256(1) : int256(-1);
        _liveCount[mmPays ? s.receiver : s.payer] -= 1;
        _mmInventory -= sign * int256(s.notional);
        _mmNotionalPeriods -= sign * int256(s.notional) * int256(uint256(s.endPeriod - s.startPeriod));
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
        if (decisionSeq == 0) revert MissingDecision(); // D29, M3
        _largeAllowance[taker] = maxNotional;
        emit LargeApproved(taker, maxNotional, decisionSeq);
    }

    function setCaps(Caps calldata c) external onlyOwner {
        _setCaps(c);
    }

    /// Bounds (D29, M4): no cap may be set to a value that silently disables its check.
    function _setCaps(Caps memory c) internal {
        require(c.maxInventoryNotional > 0 && c.maxDv01 > 0 && c.largeNotional > 0, "caps: zero cap");
        require(c.maxJumpWad > 0, "caps: maxJumpWad");
        require(c.staleAfter >= _periodSeconds && c.staleAfter <= 24 * uint256(_periodSeconds), "caps: staleAfter");
        require(c.stressMoveWad > 0 && c.stressMoveWad <= 5 * WAD, "caps: stressMoveWad");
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
