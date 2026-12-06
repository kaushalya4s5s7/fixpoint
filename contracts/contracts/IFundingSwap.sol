// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @title Fixpoint FundingSwap interface (frozen by W0; spec §5.3 + decisions D12, D13, D19)
/// Units: rates are APR in WAD (1e18 = 100%, signed). Notional and margin are fUSD base units (6 decimals).
/// side = the side the TAKER gets: 0 = RECEIVER (receives fixed, pays floating), 1 = PAYER.
interface IFundingSwap {
    struct Quote {
        address mm;
        uint8 side;
        int256 fixedAprWad;
        uint256 maxNotional;
        uint64 tenorPeriods;
        uint64 startPeriod;
        uint64 expiry;
        uint256 nonce;
    }

    struct Caps {
        uint256 maxInventoryNotional; // |MM net payer notional| limit, fUSD units
        uint256 maxDv01;              // MM DV01 limit, fUSD units per 1bp
        int256 maxJumpWad;            // largest |Δrate| allowed by postRate
        uint64 staleAfter;            // seconds after the last post before the rate counts as stale
        uint256 stressMoveWad;        // IM = notional × remainingYears × stressMoveWad
        uint256 largeNotional;        // opens above this need approveLarge
    }

    struct Rate {
        int256 aprWad;
        uint64 postedAt;
        uint64 hcsSeq;
        bool set;
    }

    struct Swap {
        address receiver;
        address payer;
        uint256 notional;
        int256 fixedAprWad;
        uint64 startPeriod;
        uint64 endPeriod; // exclusive
        bool live;
    }

    event RatePosted(uint64 indexed period, int256 aprWad, uint64 hcsSeq, bool jumpConfirmed);
    event Deposited(address indexed account, uint256 amount);
    event Withdrawn(address indexed account, uint256 amount);
    event Opened(uint256 indexed id, address indexed taker, address indexed mm, uint8 takerSide, uint256 notional, int256 fixedAprWad, uint64 startPeriod, uint64 tenorPeriods, uint64 decisionSeq);
    event Settled(uint64 indexed period, uint256 indexed id, int256 receiverPnl);
    event Matured(uint256 indexed id);
    event Liquidated(uint256 indexed id, address indexed account, uint64 period);
    event PausedSet(bool paused, address indexed by, uint64 decisionSeq);
    event NonceCancelled(uint256 nonce);
    event LargeApproved(address indexed taker, uint256 maxNotional, uint64 decisionSeq);
    event CapsSet(Caps caps);

    error NotOwner();
    error NotBenchmark();
    error NotMmOrOwner();
    error NotApprover();
    error MissingDecision();
    error WrongPeriod(uint64 expected, uint64 got);
    error JumpTooLarge(int256 delta, int256 maxJump);
    error NoRate();
    error StaleRate();
    error MmPaused();
    error WrongMm();
    error BadSide();
    error QuoteExpired();
    error NonceUsed();
    error ExceedsQuoteSize();
    error WrongStartPeriod();
    error BadSignature();
    error LargeNotApproved(uint64 decisionSeq);
    error TooManySwaps();
    error InventoryCap();
    error Dv01Cap();
    error InsufficientMargin(address account);
    error AssociateFailed(int64 responseCode);

    // benchmark
    function postRate(uint64 period, int256 aprWad, uint64 hcsSeq) external;
    function postRateJump(uint64 period, int256 aprWad, uint64 hcsSeq) external;
    // anyone
    function deposit(uint256 amount) external;
    function withdraw(uint256 amount) external;
    function open(Quote calldata q, bytes calldata mmSig, uint256 notional, uint64 decisionSeq) external returns (uint256 id);
    function settle(uint64 period) external;
    // MM / owner
    function cancelNonce(uint256 nonce) external;
    function setPaused(bool paused_, uint64 decisionSeq) external;
    // human
    function approveLarge(address taker, uint256 maxNotional, uint64 decisionSeq) external;
    function setCaps(Caps calldata c) external;
    function associateCollateral() external;

    // views
    function owner() external view returns (address);
    function collateral() external view returns (address);
    function benchmark() external view returns (address);
    function mm() external view returns (address);
    function approver() external view returns (address);
    function periodSeconds() external view returns (uint64);
    function getCaps() external view returns (Caps memory);
    function paused() external view returns (bool);
    function lastPeriod() external view returns (uint64);
    function lastSettled() external view returns (uint64);
    function getRate(uint64 period) external view returns (Rate memory);
    function isFresh() external view returns (bool);
    function margin(address account) external view returns (uint256);
    function requiredIM(address account) external view returns (uint256);
    function mmInventory() external view returns (int256);
    function mmNotionalPeriods() external view returns (int256);
    function mmDv01() external view returns (uint256);
    function getSwap(uint256 id) external view returns (Swap memory);
    function liveSwapIds() external view returns (uint256[] memory);
    function nonceUsed(uint256 nonce) external view returns (bool);
    function largeAllowance(address taker) external view returns (uint256);
    function hashQuote(Quote calldata q) external view returns (bytes32);
    function domainSeparator() external view returns (bytes32);
}
