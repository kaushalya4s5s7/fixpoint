"""Writes packages/quant/test/fixtures/parity.json from hedges.py + reference.py. Run from packages/quant:
    ../../../nautilus_lab/.venv/bin/python parity/make_fixtures.py
Set NAUTILUS_LAB=/path/to/nautilus_lab if the checkout is not the repo's sibling (hedges.py is found via reference.py).
Inputs are generated here with a fixed numpy seed and stored IN the fixture, so TS never needs numpy's RNG."""
import json
import os
import sys

import numpy as np

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from reference import (avellaneda_stoikov, choose_hedge_ratio, mulberry32, ou_fit_full, quantile_upper,  # noqa: E402
                       simulate_floating_sums, stress_move)
from hedges import (cvar_lower, cvar_upper, ou_fit, ou_forecast_avg, premium, rolling_sum, swap_rate)  # noqa: E402  (path set by reference.py from NAUTILUS_LAB)


def ar1(rng, n, mu, b, sigma, f0):
    out = [f0]
    for _ in range(n - 1):
        out.append(mu + b * (out[-1] - mu) + rng.normal(0, sigma))
    return np.array(out)


rng = np.random.default_rng(20251010)
calm = ar1(rng, 600, 0.10, 0.90, 0.02, 0.10)
spike = np.concatenate([ar1(rng, 500, 0.10, 0.90, 0.02, 0.10), [-0.4, -0.8, -1.2, -0.9, -0.5, -0.2], ar1(rng, 94, 0.10, 0.85, 0.03, -0.1)])
series = {
    "calm": calm,
    "spike": spike,
    "short": calm[:10],
    "flat": np.full(50, 0.1),
    "unit_root": np.cumsum(rng.normal(0, 0.01, 300)) + 0.1,
    # b < 0 before clipping, so b == 0 after the clip
    "alternating": np.array([0.0, 0.2] * 25),
    # 0.125 sums exactly in binary, so var == 0 exactly and b == 0 in both languages (contrast with "flat")
    "flat_exact": np.full(50, 0.125),
    # the minimum ouFit accepts
    "three": np.array([0.1, 0.13, 0.08]),
}

cases = []
for name, x in series.items():
    mu, b, sigma = ou_fit(x)
    fmu, fb, fsigma, fa, fresid = ou_fit_full(x)
    assert (mu, b, sigma) == (fmu, fb, fsigma), name  # reference agrees with hedges.py exactly
    c = {
        "name": name,
        "input": x.tolist(),
        "ouFit": {"mu": mu, "b": b, "sigma": sigma},
        "ouFitFull": {"a": fa, "resid": fresid.tolist()},
        "ouForecastAvg": {str(n): ou_forecast_avg(float(x[-1]), mu, b, n) for n in (1, 12, 90)},
        "swapTheo": {"n12_lb540": swap_rate(x, n=12, spread_apr=0.0, lookback=540), "n90_lb100": swap_rate(x, n=90, spread_apr=0.0, lookback=100)},
        "rollingSum12": rolling_sum(x, 12).tolist(),
        "cvarUpper": {str(q): cvar_upper(x, q) for q in (0.9, 0.95, 0.99)},
        "cvarLower": {str(q): cvar_lower(x, q) for q in (0.9, 0.95, 0.99)},
        "premium": {"l15_q99": premium(np.maximum(-x, 0.0), 0.15, 0.99), "l30_q95": premium(np.maximum(-x, 0.0), 0.30, 0.95)},
        "quantileUpper": {str(q): quantile_upper(x, q) for q in (0.5, 0.95, 0.99)},
    }
    if len(x) > 30:
        c["stressMove_n12_h12"] = stress_move(x, 12, 12, 0.99)
        sums = simulate_floating_sums(x, 12, 200, 7, 4, 540)
        c["sims_n12_p200_s7"] = sums
        K = swap_rate(x, n=12, spread_apr=0.0, lookback=540)
        c["hedge"] = {str(lim): choose_hedge_ratio(sums, K, 12, lim) for lim in (-0.5, -0.05, 0.0, 0.05, 1.0)}  # -0.5: infeasible at every ratio
        c["hedgeK"] = K
    cases.append(c)

prng = {str(s): [r() for r in [mulberry32(s)] for _ in range(10)] for s in (0, 7, 0xDEADBEEF)}
asc = [dict(theo=t, q=q, gamma=g, sigma=s, tau=tau, k=k) for t, q, g, s, tau, k in
       [(0.1, 0, 0.5, 0.1, 12, 50), (0.1, 0.8, 0.5, 0.1, 12, 50), (-0.2, -1, 2, 0.3, 12, 10), (0.05, 0.3, 0.1, 0.02, 90, 100)]]
as_cases = [{"in": a, "out": avellaneda_stoikov(**a)} for a in asc]

out = os.path.join(os.path.dirname(__file__), "..", "test", "fixtures", "parity.json")
os.makedirs(os.path.dirname(out), exist_ok=True)
with open(out, "w") as f:
    json.dump({"generatedBy": "parity/make_fixtures.py", "cases": cases, "mulberry32": prng, "avellanedaStoikov": as_cases}, f)
print(f"wrote {out}: {len(cases)} series")
