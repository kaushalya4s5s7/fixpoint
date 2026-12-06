"""Python reference for quant functions that hedges.py lacks (decision D17).
Each function mirrors packages/quant/src/*.ts operation for operation, so parity holds to 1e-12."""
from __future__ import annotations

import math
import os
import sys

import numpy as np

# NAUTILUS_LAB overrides the location of the nautilus_lab checkout (e.g. when the repo lives in a git worktree);
# the default is the sibling of the fixpoint repo in the original layout.
NAUTILUS_LAB = os.environ.get("NAUTILUS_LAB") or os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "..", "..", "..", "nautilus_lab")
sys.path.insert(0, os.path.join(NAUTILUS_LAB, "hedge_lab"))
from hedges import cvar_lower, rolling_sum  # noqa: E402

M32 = 0xFFFFFFFF


def _imul(a: int, b: int) -> int:
    return (a * b) & M32


def mulberry32(seed: int):
    """Same stream as JS: a=(a+0x6D2B79F5)|0; t=imul(a^a>>>15,1|a); t=(t+imul(t^t>>>7,61|t))^t; ((t^t>>>14)>>>0)/2^32"""
    state = seed & M32

    def nxt() -> float:
        nonlocal state
        state = (state + 0x6D2B79F5) & M32
        t = _imul(state ^ (state >> 15), state | 1)
        t = ((t + _imul(t ^ (t >> 7), t | 61)) & M32) ^ t
        return ((t ^ (t >> 14)) & M32) / 4294967296

    return nxt


def ou_fit_full(rates: np.ndarray):
    """hedges.ou_fit plus the intercept a and the residuals (needed by the simulator)."""
    x, y = rates[:-1], rates[1:]
    xm, ym = x.mean(), y.mean()
    var = ((x - xm) ** 2).sum()
    b = float(((x - xm) * (y - ym)).sum() / var) if var > 0 else 0.0
    b = min(max(b, 0.0), 0.995)
    a = float(ym - b * xm)
    mu = a / (1 - b)
    resid = y - (a + b * x)
    sigma = float(resid.std(ddof=1)) if len(resid) > 1 else 0.0
    return float(mu), b, sigma, a, resid


def quantile_upper(x, q: float) -> float:
    s = np.sort(np.asarray(x, dtype=float))
    idx = min(len(s) - 1, max(0, math.ceil(round(len(s) * q, 9)) - 1))
    return float(s[idx])


def stress_move(history, n: int, horizon: int, q: float = 0.99) -> float:
    """q-quantile of |change| in the n-period average rate over `horizon` periods (margin, tum_rnd_prep/06 §5)."""
    avg = rolling_sum(np.asarray(history, dtype=float), n) / n
    if len(avg) <= horizon:
        raise ValueError("history too short")
    moves = np.abs(avg[horizon:] - avg[:-horizon])
    return quantile_upper(moves, q)


def simulate_floating_sums(history, n: int, paths: int, seed: int, block: int = 4, lookback: int = 540):
    """OU paths from the last print, with block-bootstrapped fitted residuals. Returns the sum of n simulated prints per path."""
    h = np.asarray(history[-lookback:], dtype=float)
    _, b, _, a, resid = ou_fit_full(h)
    R = len(resid)
    if R < block:
        raise ValueError("too few residuals")
    rng = mulberry32(seed)
    out = []
    for _ in range(paths):
        f = float(h[-1])
        s = 0.0
        start = 0
        for j in range(n):
            if j % block == 0:
                start = int(math.floor(rng() * (R - block + 1)))
            f = a + b * f + float(resid[start + j % block])
            s += f
        out.append(s)
    return out


def choose_hedge_ratio(sums, K: float, n: int, cvar_limit: float, ratios=(0.0, 0.25, 0.5, 0.75, 1.0), q: float = 0.95):
    """Smallest ratio whose CVaR_q of average net APR is >= -cvar_limit (D21). None feasible -> max ratio, feasible False."""
    rows = []
    for h in ratios:
        net = np.array([(s + h * (n * K - s)) / n for s in sums])
        cv = cvar_lower(net, q)
        rows.append({"ratio": h, "mean": float(net.mean()), "cvar": cv, "feasible": bool(cv >= -cvar_limit)})
    feas = [r for r in rows if r["feasible"]]
    if feas:
        return {"ratio": min(r["ratio"] for r in feas), "feasible": True, "table": rows}
    return {"ratio": max(ratios), "feasible": False, "table": rows}


def avellaneda_stoikov(theo: float, q: float, gamma: float, sigma: float, tau: float, k: float):
    """tum_rnd_prep/07: r = s - q*gamma*sigma^2*tau ; half spread = (gamma*sigma^2*tau + (2/gamma) ln(1 + gamma/k)) / 2"""
    var = sigma * sigma
    return {"reservation": theo - q * gamma * var * tau, "halfSpread": 0.5 * (gamma * var * tau + (2 / gamma) * math.log(1 + gamma / k))}
