# W2 · Quant core Implementation Plan

> **For Claude:** REQUIRED: Use superpowers:subagent-driven-development (if subagents available) or superpowers:executing-plans to implement this plan. Steps use checkbox (`- [ ]`) syntax for tracking. Read `00-index.md` first. Use @superpowers:test-driven-development.

**Goal:** Implement every function behind the frozen `packages/quant` signatures. The port of `hedges.py` must match Python to 1e-12. The new functions (PRNG, stress move, simulation, hedge ratio, A–S) must match a Python reference to 1e-12. The decision rules (benchmark, quote builder, LLM clamps) must be pure and property-tested.

**Architecture:** These are pure functions over `number[]` with no I/O, no clock, and randomness only from a seeded `mulberry32`. One Python script (run with `../nautilus_lab/.venv`) imports `hedges.py` plus `parity/reference.py` and writes `test/fixtures/parity.json`. The TS tests read that file and compare every output with tolerance `|ts − py| ≤ 1e-12 · max(1, |py|)`.

**Tech Stack:** TypeScript, vitest; Python 3.13 + numpy 2.5 for fixtures only.

**Starts after:** W0 tag `interfaces-v1`. **Owns:** `packages/quant/**` except `src/types.ts` and `src/index.ts` (frozen; W0). Do not change any exported signature. If you need one changed, file a request in `docs/08-interface-requests.md`.

**Python source being ported:** `/Users/kaushalchaudhari/Desktop/TUM/nautilus_lab/hedge_lab/hedges.py` (read it first: `ou_fit`, `ou_forecast_avg`, `swap_rate`, `rolling_sum`, `cvar_upper`, `cvar_lower`, `premium`).

**Downstream:** W5 needs Task 5, W3 needs Task 6, W4 needs Task 7, and W6 needs Tasks 1–7. Announce each task when it lands on `main`.

---

## Chunk 1: Parity fixtures and the hedges.py port

### Task 1: Python reference and fixture generator

**Files:**
- Create: `packages/quant/parity/reference.py`
- Create: `packages/quant/parity/make_fixtures.py`
- Create (generated): `packages/quant/test/fixtures/parity.json`

- [ ] **Step 1: Write `packages/quant/parity/reference.py`.** It covers the functions `hedges.py` does not have (D17). Each must match the TS module line for line.

```python
"""Python reference for quant functions that hedges.py lacks (decision D17).
Each function mirrors packages/quant/src/*.ts operation for operation, so parity holds to 1e-12."""
from __future__ import annotations

import math
import os
import sys

import numpy as np

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "..", "..", "..", "nautilus_lab", "hedge_lab"))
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
```

- [ ] **Step 2: Write `packages/quant/parity/make_fixtures.py`**

```python
"""Writes packages/quant/test/fixtures/parity.json from hedges.py + reference.py. Run from packages/quant:
    ../../../nautilus_lab/.venv/bin/python parity/make_fixtures.py
Inputs are generated here with a fixed numpy seed and stored IN the fixture, so TS never needs numpy's RNG."""
import json
import os
import sys

import numpy as np

sys.path.insert(0, os.path.dirname(__file__))
from reference import (avellaneda_stoikov, choose_hedge_ratio, mulberry32, ou_fit_full, quantile_upper,  # noqa: E402
                       simulate_floating_sums, stress_move)
from hedges import (cvar_lower, cvar_upper, ou_fit, ou_forecast_avg, premium, rolling_sum, swap_rate)  # noqa: E402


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
        c["hedge"] = {str(lim): choose_hedge_ratio(sums, K, 12, lim) for lim in (-0.05, 0.0, 0.05, 1.0)}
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
```

- [ ] **Step 3: Generate the fixtures**

Run: `cd packages/quant && ../../../nautilus_lab/.venv/bin/python parity/make_fixtures.py`
Expected: `wrote …/parity.json: 5 series`. The assert proves `reference.ou_fit_full` equals `hedges.ou_fit` exactly. Check the size with `ls -la test/fixtures/parity.json` (expect roughly 200–400 KB).

- [ ] **Step 4: Commit.** The fixture is committed so CI needs no Python.

```bash
git add packages/quant/parity packages/quant/test/fixtures/parity.json
git commit -m "quant: Python reference + parity fixture generator (hedges.py + D17 functions)"
```

### Task 2: `mulberry32`, stats and the OU functions (parity)

**Files:**
- Create: `packages/quant/src/stats.ts`, `packages/quant/test/parity.ts` (test helper)
- Modify: `packages/quant/src/prng.ts`, `packages/quant/src/ou.ts`
- Test: `packages/quant/test/ou.parity.test.ts`

- [ ] **Step 1: Write the test helper `packages/quant/test/parity.ts`**

```ts
import fs from "node:fs";
import path from "node:path";
import { expect } from "vitest";

export const FX = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, "fixtures", "parity.json"), "utf8"));
export type Case = (typeof FX.cases)[number] & Record<string, any>;
export const cases: Case[] = FX.cases;

/** |ts − py| ≤ 1e-12 · max(1, |py|) */
export function close(ts: number, py: number, label = "") {
  const tol = 1e-12 * Math.max(1, Math.abs(py));
  if (!(Math.abs(ts - py) <= tol)) expect.fail(`${label}: ts=${ts} py=${py} diff=${Math.abs(ts - py)} > ${tol}`);
}
export function closeArr(ts: readonly number[], py: readonly number[], label = "") {
  expect(ts.length, `${label} length`).toBe(py.length);
  ts.forEach((v, i) => close(v, py[i]!, `${label}[${i}]`));
}
```

- [ ] **Step 2: Write the failing test `packages/quant/test/ou.parity.test.ts`**

```ts
import { describe, expect, it } from "vitest";
import { InsufficientHistoryError, mulberry32, ouFit, ouFitFull, ouForecastAvg, swapTheo } from "../src/index";
import { cases, close, closeArr, FX } from "./parity";

describe("mulberry32 parity", () => {
  for (const [seed, expected] of Object.entries(FX.mulberry32 as Record<string, number[]>)) {
    it(`seed ${seed}`, () => {
      const r = mulberry32(Number(seed));
      expect(Array.from({ length: 10 }, () => r())).toEqual(expected); // bit-exact
    });
  }
});

describe.each(cases)("OU parity: $name", (c) => {
  it("ouFit matches hedges.ou_fit", () => {
    const f = ouFit(c.input);
    close(f.mu, c.ouFit.mu, "mu"); close(f.b, c.ouFit.b, "b"); close(f.sigma, c.ouFit.sigma, "sigma");
  });
  it("ouFitFull gives a and residuals", () => {
    const f = ouFitFull(c.input);
    close(f.a, c.ouFitFull.a, "a"); closeArr(f.resid, c.ouFitFull.resid, "resid");
  });
  it("ouForecastAvg matches for n = 1, 12, 90", () => {
    for (const n of [1, 12, 90]) close(ouForecastAvg(c.input.at(-1), c.ouFit.mu, c.ouFit.b, n), c.ouForecastAvg[String(n)], `n=${n}`);
  });
  it("swapTheo matches swap_rate with zero spread", () => {
    close(swapTheo(c.input, 12, 540), c.swapTheo.n12_lb540, "n12");
    close(swapTheo(c.input, 90, 100), c.swapTheo.n90_lb100, "n90");
  });
});

describe("fail closed on short history", () => {
  it("throws InsufficientHistoryError below 3 points", () => {
    expect(() => ouFit([0.1, 0.2])).toThrow(InsufficientHistoryError);
    expect(() => swapTheo([0.1], 12)).toThrow(InsufficientHistoryError);
  });
});
```

- [ ] **Step 3: Run it and verify it fails**

Run: `pnpm --filter @fixpoint/quant test`
Expected: FAIL with "not implemented: W2".

- [ ] **Step 4: Implement `packages/quant/src/stats.ts`** (internal, not exported from the index)

```ts
/** Sequential sums. numpy uses pairwise summation; the difference is ~1e-16 relative, well inside parity tolerance. */
export function sum(x: readonly number[]): number {
  let s = 0;
  for (const v of x) s += v;
  return s;
}
export function mean(x: readonly number[]): number {
  return sum(x) / x.length;
}
/** numpy std(ddof=1) */
export function std1(x: readonly number[]): number {
  const m = mean(x);
  let s = 0;
  for (const v of x) s += (v - m) * (v - m);
  return Math.sqrt(s / (x.length - 1));
}
export function sortedAsc(x: readonly number[]): number[] {
  return [...x].sort((a, b) => a - b);
}
/** Python: max(1, ceil(round(n*(1-q), 9))) */
export function tailCount(n: number, q: number): number {
  return Math.max(1, Math.ceil(Math.round(n * (1 - q) * 1e9) / 1e9));
}
```

- [ ] **Step 5: Implement `packages/quant/src/prng.ts`**

```ts
/** mulberry32: identical stream to parity/reference.py (D17). Returns floats in [0, 1). */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return function next(): number {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
```

- [ ] **Step 6: Implement `packages/quant/src/ou.ts`**

```ts
import { mean, std1 } from "./stats";
import { InsufficientHistoryError, type OuFit, type OuFitFull } from "./types";

/** Discrete OU = AR(1): f[t+1] = a + b f[t] + e. b clipped to [0, 0.995] (hedges.ou_fit). Needs >= 3 points (fail closed). */
export function ouFitFull(rates: readonly number[]): OuFitFull {
  if (rates.length < 3) throw new InsufficientHistoryError(3, rates.length);
  const x = rates.slice(0, -1);
  const y = rates.slice(1);
  const xm = mean(x);
  const ym = mean(y);
  let varx = 0;
  let cov = 0;
  for (let i = 0; i < x.length; i++) {
    const dx = x[i]! - xm;
    varx += dx * dx;
    cov += dx * (y[i]! - ym);
  }
  let b = varx > 0 ? cov / varx : 0;
  b = Math.min(Math.max(b, 0), 0.995);
  const a = ym - b * xm;
  const mu = a / (1 - b);
  const resid = y.map((v, i) => v - (a + b * x[i]!));
  const sigma = resid.length > 1 ? std1(resid) : 0;
  return { mu, b, sigma, a, resid };
}

export function ouFit(rates: readonly number[]): OuFit {
  const { mu, b, sigma } = ouFitFull(rates);
  return { mu, b, sigma };
}

/** Expected average over the next n prints: mu + (f0 - mu) · b(1 - b^n) / (n(1 - b)). */
export function ouForecastAvg(f0: number, mu: number, b: number, n: number): number {
  if (b <= 0) return mu;
  const geo = (b * (1 - Math.pow(b, n))) / (n * (1 - b));
  return mu + (f0 - mu) * geo;
}

/** Fair fixed rate K before spread: hedges.swap_rate with spread_apr = 0, fitted on the trailing `lookback` prints only. */
export function swapTheo(history: readonly number[], n: number, lookback = 540): number {
  const h = history.slice(-lookback);
  const { mu, b } = ouFit(h);
  return ouForecastAvg(h[h.length - 1]!, mu, b, n);
}
```

- [ ] **Step 7: Run the test to verify it passes**

Run: `pnpm --filter @fixpoint/quant test`
Expected: PASS for all 5 series. If one value misses by more than 1e-12, find which operation differs from numpy (usually a `**2` vs `x*x` or the order of a sum) and match Python's order. Never loosen the tolerance.

- [ ] **Step 8: Commit**

```bash
git add packages/quant/src/stats.ts packages/quant/src/prng.ts packages/quant/src/ou.ts packages/quant/test
git commit -m "quant: mulberry32 and OU fit/forecast/theo with 1e-12 parity to hedges.py"
```

### Task 3: Risk functions and stress move (parity) + `stress-move` CLI

**Files:**
- Modify: `packages/quant/src/risk.ts`, `packages/quant/package.json`
- Create: `packages/quant/src/cli/stress-move.ts`
- Test: `packages/quant/test/risk.parity.test.ts`

- [ ] **Step 1: Write the failing test**

```ts
import { describe, expect, it } from "vitest";
import { cvarLower, cvarUpper, premium, quantileUpper, rollingSum, stressMove } from "../src/index";
import { cases, close, closeArr } from "./parity";

describe.each(cases)("risk parity: $name", (c) => {
  it("rollingSum(12) matches the cumsum construction", () => closeArr(rollingSum(c.input, 12), c.rollingSum12, "roll"));
  it("cvarUpper / cvarLower at q = 0.9, 0.95, 0.99", () => {
    for (const q of ["0.9", "0.95", "0.99"]) {
      close(cvarUpper(c.input, Number(q)), c.cvarUpper[q], `upper ${q}`);
      close(cvarLower(c.input, Number(q)), c.cvarLower[q], `lower ${q}`);
    }
  });
  it("premium on adverse-funding claims", () => {
    const claims = c.input.map((f: number) => Math.max(-f, 0));
    close(premium(claims, 0.15, 0.99), c.premium.l15_q99, "l15");
    close(premium(claims, 0.30, 0.95), c.premium.l30_q95, "l30");
  });
  it("quantileUpper", () => { for (const q of ["0.5", "0.95", "0.99"]) close(quantileUpper(c.input, Number(q)), c.quantileUpper[q], q); });
  it.runIf(c.stressMove_n12_h12 !== undefined)("stressMove(n=12, horizon=12, 0.99)", () => close(stressMove(c.input, 12, 12, 0.99), c.stressMove_n12_h12, "stress"));
});

describe("risk edges", () => {
  it("cvarUpper/premium of empty = 0; cvarLower of empty throws", () => {
    expect(cvarUpper([], 0.99)).toBe(0);
    expect(premium([])).toBe(0);
    expect(() => cvarLower([])).toThrow();
  });
  it("cvar picks exactly ceil(n(1-q)) points, with the float-rounding guard (100 × 0.05 = 5)", () => {
    const x = Array.from({ length: 100 }, (_, i) => i);
    expect(cvarLower(x, 0.95)).toBe(2); // mean of 0..4
    expect(cvarUpper(x, 0.95)).toBe(97); // mean of 95..99
  });
  it("stressMove throws when history is too short", () => expect(() => stressMove([0.1, 0.2, 0.3], 2, 5)).toThrow());
});
```

- [ ] **Step 2: Run it and verify it fails**

Run: `pnpm --filter @fixpoint/quant test`
Expected: FAIL ("not implemented: W2").

- [ ] **Step 3: Implement `packages/quant/src/risk.ts`**

```ts
import { mean, sortedAsc, tailCount } from "./stats";

/** All overlapping n-window sums via cumsum differences (hedges.rolling_sum, same float order). */
export function rollingSum(x: readonly number[], n: number): number[] {
  if (n < 1) throw new Error("n must be >= 1");
  const c = [0];
  for (const v of x) c.push(c[c.length - 1]! + v);
  const out: number[] = [];
  for (let j = 0; j + n < c.length; j++) out.push(c[j + n]! - c[j]!);
  return out;
}

/** Mean of the worst (largest) (1-q) share. Empty → 0. */
export function cvarUpper(x: readonly number[], q: number): number {
  if (x.length === 0) return 0;
  const k = tailCount(x.length, q);
  return mean(sortedAsc(x).slice(-k));
}

/** Mean of the worst (lowest) (1-q) share. Empty → throws (as in Python). */
export function cvarLower(x: readonly number[], q = 0.95): number {
  if (x.length === 0) throw new Error("cvarLower of empty array");
  const k = tailCount(x.length, q);
  return mean(sortedAsc(x).slice(0, k));
}

/** E[claim] + loading × (CVaR_q[claim] − E[claim]). Empty → 0. */
export function premium(claims: readonly number[], loading = 0.15, q = 0.99): number {
  if (claims.length === 0) return 0;
  const e = mean(claims);
  return e + loading * (cvarUpper(claims, q) - e);
}

/** Upper empirical quantile: sorted[ceil(round(n·q, 9)) − 1], clamped to range. */
export function quantileUpper(x: readonly number[], q: number): number {
  if (x.length === 0) throw new Error("quantile of empty array");
  const s = sortedAsc(x);
  const idx = Math.min(s.length - 1, Math.max(0, Math.ceil(Math.round(s.length * q * 1e9) / 1e9) - 1));
  return s[idx]!;
}

/** q-quantile of |Δ| over `horizon` periods of the n-period average rate. Used to set stressMoveWad (IM). */
export function stressMove(history: readonly number[], n: number, horizon: number, q = 0.99): number {
  const avg = rollingSum(history, n).map((v) => v / n);
  if (avg.length <= horizon) throw new Error("history too short for stressMove");
  const moves: number[] = [];
  for (let i = horizon; i < avg.length; i++) moves.push(Math.abs(avg[i]! - avg[i - horizon]!));
  return quantileUpper(moves, q);
}
```

- [ ] **Step 4: Run the test to verify it passes**

Run: `pnpm --filter @fixpoint/quant test`
Expected: PASS.

- [ ] **Step 5: Add the CLI that W1's deploy uses, `packages/quant/src/cli/stress-move.ts`.** CLI files are the only place in quant allowed to do I/O.

```ts
import fs from "node:fs";
import { stressMove } from "../risk";

const file = process.argv[2];
const n = Number(process.argv[3] ?? 12);
const horizon = Number(process.argv[4] ?? 12);
if (!file) { console.error("usage: stress-move <series.json> [n=12] [horizon=12]"); process.exit(2); }
const raw = JSON.parse(fs.readFileSync(file, "utf8"));
const series: number[] = Array.isArray(raw) ? raw : raw.apr;
const v = stressMove(series, n, horizon, 0.99);
console.log(`CAP_STRESS_MOVE_APR=${v.toFixed(6)}`);
```

Add `"stress-move": "tsx src/cli/stress-move.ts"` to `packages/quant/package.json` scripts (and `pnpm --filter @fixpoint/quant add -D tsx` if missing).

Run: `echo '[0.1,0.12,0.08,0.11,0.3,-0.2,0.1,0.09,0.1,0.12,0.13,0.1,0.1,0.11,0.12,0.4,0.1,0.1,0.1,0.1,0.1,0.1,0.1,0.1,0.1,0.1,0.1,0.1]' > /tmp/s.json && pnpm --filter @fixpoint/quant stress-move /tmp/s.json 4 4`
Expected: one line of the form `CAP_STRESS_MOVE_APR=0.xxxxxx`.

- [ ] **Step 6: Commit**

```bash
git add packages/quant/src/risk.ts packages/quant/src/cli packages/quant/package.json packages/quant/test/risk.parity.test.ts
git commit -m "quant: CVaR, premium, quantile, stress move (parity) and stress-move CLI"
```

### Task 4: `simulateFloatingSums` (parity)

**Files:**
- Modify: `packages/quant/src/sim.ts`
- Test: `packages/quant/test/sim.parity.test.ts`

- [ ] **Step 1: Write the failing test**

```ts
import { describe, expect, it } from "vitest";
import { simulateFloatingSums } from "../src/index";
import { cases, closeArr } from "./parity";

describe.each(cases.filter((c) => c.sims_n12_p200_s7))("sim parity: $name", (c) => {
  it("200 paths × 12 periods, seed 7, block 4, lookback 540", () => {
    closeArr(simulateFloatingSums({ history: c.input, n: 12, paths: 200, seed: 7, block: 4, lookback: 540 }), c.sims_n12_p200_s7, "sums");
  });
});

describe("sim properties", () => {
  const h = cases[0]!.input as number[];
  it("is deterministic per seed and differs across seeds", () => {
    const a = simulateFloatingSums({ history: h, n: 12, paths: 50, seed: 1 });
    expect(simulateFloatingSums({ history: h, n: 12, paths: 50, seed: 1 })).toEqual(a);
    expect(simulateFloatingSums({ history: h, n: 12, paths: 50, seed: 2 })).not.toEqual(a);
  });
  it("throws when residuals are fewer than the block", () => {
    expect(() => simulateFloatingSums({ history: [0.1, 0.2, 0.15, 0.12], n: 3, paths: 1, seed: 1, block: 4 })).toThrow();
  });
});
```

- [ ] **Step 2: Run it and verify it fails**

Run: `pnpm --filter @fixpoint/quant test`
Expected: FAIL.

- [ ] **Step 3: Implement `packages/quant/src/sim.ts`**

```ts
import { ouFitFull } from "./ou";
import { mulberry32 } from "./prng";
import type { SimParams } from "./types";

/** OU paths from the last observed rate, with block-bootstrapped fitted residuals. Returns Σ of n simulated rates per path. */
export function simulateFloatingSums(p: SimParams): number[] {
  const block = p.block ?? 4;
  const h = p.history.slice(-(p.lookback ?? 540));
  const { a, b, resid } = ouFitFull(h);
  const R = resid.length;
  if (R < block) throw new Error(`need >= ${block} residuals, got ${R}`);
  const rng = mulberry32(p.seed);
  const out: number[] = [];
  for (let path = 0; path < p.paths; path++) {
    let f = h[h.length - 1]!;
    let s = 0;
    let start = 0;
    for (let j = 0; j < p.n; j++) {
      if (j % block === 0) start = Math.floor(rng() * (R - block + 1));
      f = a + b * f + resid[start + (j % block)]!;
      s += f;
    }
    out.push(s);
  }
  return out;
}
```

- [ ] **Step 4: Run the test to verify it passes**

Run: `pnpm --filter @fixpoint/quant test`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add packages/quant/src/sim.ts packages/quant/test/sim.parity.test.ts
git commit -m "quant: seeded OU block-bootstrap simulator with parity"
```

---

## Chunk 2: Decision rules (hedge, benchmark, quotes)

### Task 5: `chooseHedgeRatio` (parity) and the hedger LLM clamp

**Files:**
- Modify: `packages/quant/src/hedge.ts`
- Test: `packages/quant/test/hedge.test.ts`

- [ ] **Step 1: Write the failing test**

```ts
import { describe, expect, it } from "vitest";
import { applyHedgerPerception, chooseHedgeRatio } from "../src/index";
import { cases, close } from "./parity";

describe.each(cases.filter((c) => c.hedge))("hedge ratio parity: $name", (c) => {
  for (const lim of ["-0.05", "0", "0.05", "1"]) {
    it(`cvarLimit ${lim}`, () => {
      const py = c.hedge[lim === "0" ? "0.0" : lim === "1" ? "1.0" : lim];
      const ts = chooseHedgeRatio({ sums: c.sims_n12_p200_s7, K: c.hedgeK, n: 12, cvarLimit: Number(lim) });
      expect(ts.ratio).toBe(py.ratio);
      expect(ts.feasible).toBe(py.feasible);
      ts.table.forEach((row, i) => { close(row.mean, py.table[i].mean, "mean"); close(row.cvar, py.table[i].cvar, "cvar"); expect(row.feasible).toBe(py.table[i].feasible); });
    });
  }
});

describe("hedge rules", () => {
  it("full hedge locks K: ratio 1 has zero dispersion", () => {
    const r = chooseHedgeRatio({ sums: [1.2, -0.5, 0.3], K: 0.1, n: 12, cvarLimit: -0.1 });
    const full = r.table.find((t) => t.ratio === 1)!;
    expect(full.mean).toBeCloseTo(0.1, 15);
    expect(full.cvar).toBeCloseTo(0.1, 15);
  });
  it("picks the smallest feasible ratio; returns max ratio + feasible:false when none qualify", () => {
    expect(chooseHedgeRatio({ sums: [1.2, 1.2], K: 0.05, n: 12, cvarLimit: 0 }).ratio).toBe(0);
    const none = chooseHedgeRatio({ sums: [-12, -12], K: -0.5, n: 12, cvarLimit: 0.1 });
    expect(none).toMatchObject({ ratio: 1, feasible: false });
  });
  it("LLM may only LOWER cvarLimit (hedge more); broken LLM leaves it unchanged", () => {
    expect(applyHedgerPerception(0.05, { regime: "panic", cvarLimit: 0.0, reason: "r" }).cvarLimit).toBe(0.0);
    const raised = applyHedgerPerception(0.05, { regime: "calm", cvarLimit: 0.5, reason: "go big" });
    expect(raised.cvarLimit).toBe(0.05);
    expect(raised.clamps).toEqual([{ field: "cvarLimit", proposed: 0.5, applied: 0.05 }]);
    expect(applyHedgerPerception(0.05, null)).toMatchObject({ cvarLimit: 0.05, fallback: true });
    expect(applyHedgerPerception(0.05, { regime: "calm", cvarLimit: Number.NaN, reason: "" })).toMatchObject({ cvarLimit: 0.05, fallback: true });
  });
});
```

- [ ] **Step 2: Run it and verify it fails**

Run: `pnpm --filter @fixpoint/quant test`
Expected: FAIL.

- [ ] **Step 3: Implement `packages/quant/src/hedge.ts`**

```ts
import { cvarLower } from "./risk";
import { mean } from "./stats";
import type { HedgeRatioParams, HedgeRatioResult, HedgeRatioRow, HedgerPerceptionApplied, HedgerPerceptionRaw } from "./types";

const DEFAULT_RATIOS = [0, 0.25, 0.5, 0.75, 1] as const;

/**
 * Net average APR per path for hedge ratio h: (Σf + h(nK − Σf)) / n.
 * Feasible when CVaR_q(net) ≥ −cvarLimit (cvarLimit = largest tolerated tail loss, D21). Smallest feasible ratio wins.
 */
export function chooseHedgeRatio(p: HedgeRatioParams): HedgeRatioResult {
  const ratios = p.ratios ?? DEFAULT_RATIOS;
  const q = p.q ?? 0.95;
  const table: HedgeRatioRow[] = ratios.map((h) => {
    const net = p.sums.map((s) => (s + h * (p.n * p.K - s)) / p.n);
    const cvar = cvarLower(net, q);
    return { ratio: h, mean: mean(net), cvar, feasible: cvar >= -p.cvarLimit };
  });
  const feasible = table.filter((r) => r.feasible);
  if (feasible.length) return { ratio: Math.min(...feasible.map((r) => r.ratio)), feasible: true, table };
  return { ratio: Math.max(...ratios), feasible: false, table };
}

/** Rule 1: the LLM may only lower cvarLimit. Missing/non-finite output → limit unchanged (spec §8). */
export function applyHedgerPerception(baseLimit: number, raw: HedgerPerceptionRaw | null): HedgerPerceptionApplied {
  if (!raw || !Number.isFinite(raw.cvarLimit)) {
    return { regime: raw?.regime ?? "stressed", cvarLimit: baseLimit, reason: raw ? "llm cvarLimit not finite: unchanged" : "llm unavailable: unchanged", fallback: true, clamps: [] };
  }
  const applied = Math.min(baseLimit, raw.cvarLimit);
  const clamps = raw.cvarLimit > baseLimit ? [{ field: "cvarLimit", proposed: raw.cvarLimit, applied: baseLimit }] : [];
  return { regime: raw.regime, cvarLimit: applied, reason: raw.reason.slice(0, 240), fallback: false, clamps };
}
```

- [ ] **Step 4: Run the test to verify it passes**

Run: `pnpm --filter @fixpoint/quant test`
Expected: PASS. The Python fixture keys are `str(float)`, so they read `"0.0"` and `"1.0"`. The test maps them as shown.

- [ ] **Step 5: Commit and announce "W2 Task 5 landed" (unblocks W5 decide tests)**

```bash
git add packages/quant/src/hedge.ts packages/quant/test/hedge.test.ts
git commit -m "quant: CVaR-budget hedge-ratio chooser (parity) and lower-only LLM clamp"
```

### Task 6: The benchmark rule `computeBenchmark` (D7, D14)

**Files:**
- Modify: `packages/quant/src/benchmark.ts`
- Test: `packages/quant/test/benchmark.test.ts`

- [ ] **Step 1: Write the failing test**

```ts
import { describe, expect, it } from "vitest";
import { computeBenchmark, median, type BenchmarkParams, type VenueReading } from "../src/index";

const P: BenchmarkParams = { venueStaleSeconds: 900, minVenues: 3, outlierMad: 5, madFloorApr: 0.01, maxJumpApr: 0.5, jumpConfirmTolApr: 0.1 };
const NOW = 1_765_000_000;
const v = (id: string, apr: number, intervalH = 8, age = 10): VenueReading => ({ id, ratePerInterval: apr / (8760 / intervalH), intervalH, asOfS: NOW - age });
const four = [v("binance", 0.10), v("bybit", 0.11, 8), v("okx", 0.12, 4), v("hyperliquid", 0.105, 1)];

describe("median", () => {
  it("odd/even", () => { expect(median([3, 1, 2])).toBe(2); expect(median([4, 1, 3, 2])).toBe(2.5); expect(() => median([])).toThrow(); });
});

describe("computeBenchmark", () => {
  it("normalises per-venue intervals and takes the median", () => {
    const r = computeBenchmark({ readings: four, nowS: NOW, lastPosted: null, pendingJump: null, params: P });
    expect(r.status).toBe("OK");
    expect(r.post).toBe(true);
    expect(r.aprBenchmark).toBeCloseTo(0.1075, 12);
    expect(r.venues.find((x) => x.id === "okx")!.apr).toBeCloseTo(0.12, 12);
  });
  it("flags a −300% venue as an outlier and keeps the benchmark near the others", () => {
    const r = computeBenchmark({ readings: [v("binance", -3), ...four.slice(1)], nowS: NOW, lastPosted: 0.1075, pendingJump: null, params: P });
    expect(r.venues.find((x) => x.id === "binance")!.outlier).toBe(true);
    expect(r.status).toBe("OK");
    expect(Math.abs(r.aprBenchmark! - 0.1075)).toBeLessThan(0.01);
  });
  it("is DEGRADED with fewer than 3 fresh venues: no post", () => {
    const r = computeBenchmark({ readings: [four[0]!, four[1]!, v("okx", 0.12, 4, 5000)], nowS: NOW, lastPosted: null, pendingJump: null, params: P });
    expect(r).toMatchObject({ status: "DEGRADED", aprBenchmark: null, post: false, pendingJump: null });
    expect(r.venues.find((x) => x.id === "okx")!.stale).toBe(true);
  });
  it("is DEGRADED when outlier removal leaves fewer than minVenues inliers", () => {
    // MAD is robust only with a clean majority; with minVenues 4, dropping the one outlier leaves 3 < 4.
    const r = computeBenchmark({ readings: [v("a", 0.1), v("b", 0.11), v("c", 0.105), v("d", 5)], nowS: NOW, lastPosted: null, pendingJump: null, params: { ...P, minVenues: 4 } });
    expect(r.venues.find((x) => x.id === "d")!.outlier).toBe(true);
    expect(r.status).toBe("DEGRADED");
  });
  it("treats bad interval / non-finite rates as stale", () => {
    const bad: VenueReading = { id: "x", ratePerInterval: Number.NaN, intervalH: 8, asOfS: NOW };
    const r = computeBenchmark({ readings: [bad, ...four.slice(0, 2)], nowS: NOW, lastPosted: null, pendingJump: null, params: P });
    expect(r.status).toBe("DEGRADED");
    expect(Number.isFinite(r.venues[0]!.apr)).toBe(true); // schema-safe
  });
  it("holds a jump as JUMP_PENDING, then confirms on the next consistent reading", () => {
    const spiked = four.map((x) => ({ ...x, ratePerInterval: x.ratePerInterval - 0.9 / (8760 / x.intervalH) }));
    const first = computeBenchmark({ readings: spiked, nowS: NOW, lastPosted: 0.1075, pendingJump: null, params: P });
    expect(first).toMatchObject({ status: "JUMP_PENDING", post: false });
    expect(first.pendingJump).toBeCloseTo(-0.7925, 12);
    const second = computeBenchmark({ readings: spiked, nowS: NOW + 60, lastPosted: 0.1075, pendingJump: first.pendingJump, params: P });
    expect(second).toMatchObject({ status: "JUMP_CONFIRMED", post: true, pendingJump: null });
  });
  it("a jump that is not confirmed by a consistent reading stays pending at the new level", () => {
    const r = computeBenchmark({ readings: four.map((x) => ({ ...x, ratePerInterval: x.ratePerInterval + 1 / (8760 / x.intervalH) })), nowS: NOW, lastPosted: 0.1, pendingJump: -0.8, params: P });
    expect(r.status).toBe("JUMP_PENDING");
  });
});
```

- [ ] **Step 2: Run it and verify it fails**

Run: `pnpm --filter @fixpoint/quant test`
Expected: FAIL.

- [ ] **Step 3: Implement `packages/quant/src/benchmark.ts`**

```ts
import { sortedAsc } from "./stats";
import type { BenchmarkInput, BenchmarkResult, VenueView } from "./types";

const HOURS_PER_YEAR = 8760;

export function median(xs: readonly number[]): number {
  if (xs.length === 0) throw new Error("median of empty array");
  const s = sortedAsc(xs);
  const m = s.length >> 1;
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
}

/**
 * The deterministic oracle rule (spec §5.4, D7): normalise → drop stale → median → MAD outlier reject → re-median →
 * jump guard (two consecutive consistent readings). Fewer than minVenues at any step → DEGRADED, no post (fail closed).
 */
export function computeBenchmark(input: BenchmarkInput): BenchmarkResult {
  const { readings, nowS, lastPosted, pendingJump, params: p } = input;
  const venues: VenueView[] = readings.map((r) => {
    const ageS = Math.max(0, nowS - r.asOfS);
    const valid = Number.isFinite(r.ratePerInterval) && r.intervalH > 0;
    const apr = valid ? r.ratePerInterval * (HOURS_PER_YEAR / r.intervalH) : 0;
    return { id: r.id, apr, intervalH: r.intervalH > 0 ? r.intervalH : 1, ageS, outlier: false, stale: !valid || ageS > p.venueStaleSeconds };
  });
  const degraded = (): BenchmarkResult => ({ status: "DEGRADED", aprBenchmark: null, venues, post: false, pendingJump: null });

  const fresh = venues.filter((x) => !x.stale);
  if (fresh.length < p.minVenues) return degraded();
  const med = median(fresh.map((x) => x.apr));
  const mad = median(fresh.map((x) => Math.abs(x.apr - med)));
  const threshold = p.outlierMad * Math.max(mad, p.madFloorApr);
  for (const x of fresh) x.outlier = Math.abs(x.apr - med) > threshold;
  const inliers = fresh.filter((x) => !x.outlier);
  if (inliers.length < p.minVenues) return degraded();
  const bench = median(inliers.map((x) => x.apr));

  if (lastPosted !== null && Math.abs(bench - lastPosted) > p.maxJumpApr) {
    if (pendingJump !== null && Math.abs(bench - pendingJump) <= p.jumpConfirmTolApr) {
      return { status: "JUMP_CONFIRMED", aprBenchmark: bench, venues, post: true, pendingJump: null };
    }
    return { status: "JUMP_PENDING", aprBenchmark: bench, venues, post: false, pendingJump: bench };
  }
  return { status: "OK", aprBenchmark: bench, venues, post: true, pendingJump: null };
}
```

- [ ] **Step 4: Run the test to verify it passes**

Run: `pnpm --filter @fixpoint/quant test`
Expected: PASS.

- [ ] **Step 5: Commit and announce "W2 Task 6 landed" (unblocks W3 decide tests)**

```bash
git add packages/quant/src/benchmark.ts packages/quant/test/benchmark.test.ts
git commit -m "quant: deterministic benchmark rule (median, MAD outliers, staleness, jump confirm)"
```

### Task 7: A–S, the MM LLM clamp and `buildQuotes` (rule 1 by construction)

**Files:**
- Modify: `packages/quant/src/mm.ts`
- Test: `packages/quant/test/mm.test.ts`

- [ ] **Step 1: Write the failing test.** It includes a seeded property test for rule 1.

```ts
import { describe, expect, it } from "vitest";
import { applyPerception, avellanedaStoikov, buildQuotes, mulberry32, type MmPerceptionRaw, type QuoteInput } from "../src/index";
import { cases, close, FX } from "./parity";

const calm = cases.find((c) => c.name === "calm")!.input as number[];
const base = (over: Partial<QuoteInput> = {}): QuoteInput => ({
  history: calm, nPeriods: 12, inventory: 0, inventoryPeriods: 0,
  caps: { maxInventory: 500_000, maxDv01: 50 },
  params: { gamma: 0.5, k: 50, minHalfSpread: 0.01, baseSize: 10_000, invBuffer: 0.1, periodSeconds: 300, lookback: 540 },
  perception: applyPerception({ regime: "calm", spreadMultiplier: 1, sizeMultiplier: 1, pause: false, reason: "" }),
  ...over,
});

describe("avellanedaStoikov parity", () => {
  for (const c of FX.avellanedaStoikov) it(JSON.stringify(c.in), () => {
    const r = avellanedaStoikov(c.in);
    close(r.reservation, c.out.reservation, "r"); close(r.halfSpread, c.out.halfSpread, "half");
  });
  it("long inventory (q > 0) lowers the reservation rate", () => {
    expect(avellanedaStoikov({ theo: 0.1, q: 0.5, gamma: 0.5, sigma: 0.1, tau: 12, k: 50 }).reservation).toBeLessThan(0.1);
  });
});

describe("applyPerception (rule 1, D5)", () => {
  it("clamps spread to [1, 5] and size to [0, 1], recording clamps", () => {
    const a = applyPerception({ regime: "calm", spreadMultiplier: 0.2, sizeMultiplier: 9, pause: false, reason: "go max size" });
    expect(a).toMatchObject({ spreadMultiplier: 1, sizeMultiplier: 1, fallback: false });
    expect(a.clamps).toEqual([{ field: "spreadMultiplier", proposed: 0.2, applied: 1 }, { field: "sizeMultiplier", proposed: 9, applied: 1 }]);
    expect(applyPerception({ regime: "panic", spreadMultiplier: 50, sizeMultiplier: -1, pause: true, reason: "" })).toMatchObject({ spreadMultiplier: 5, sizeMultiplier: 0, pause: true });
  });
  it("null or non-finite → cautious default ×1.5 spread, ×0.5 size", () => {
    expect(applyPerception(null)).toMatchObject({ regime: "stressed", spreadMultiplier: 1.5, sizeMultiplier: 0.5, pause: false, fallback: true });
    expect(applyPerception({ regime: "calm", spreadMultiplier: Number.NaN, sizeMultiplier: 1, pause: false, reason: "" })).toMatchObject({ spreadMultiplier: 1.5, fallback: false });
  });
});

describe("buildQuotes", () => {
  it("quotes both sides symmetric around the reservation when flat", () => {
    const b = buildQuotes(base());
    expect(b.receiver!.fixedApr).toBeCloseTo(b.reservation - b.halfSpread, 15);
    expect(b.payer!.fixedApr).toBeCloseTo(b.reservation + b.halfSpread, 15);
    expect(b.receiver!.maxNotional).toBe(10_000);
    expect(b.reservation).toBeCloseTo(b.theo, 15);
  });
  it("pause removes both sides", () => {
    const b = buildQuotes(base({ perception: applyPerception({ regime: "panic", spreadMultiplier: 3, sizeMultiplier: 0.1, pause: true, reason: "" }) }));
    expect(b).toMatchObject({ receiver: null, payer: null, paused: true });
  });
  it("near the inventory cap, quotes only the side that reduces inventory", () => {
    const b = buildQuotes(base({ inventory: 445_000, inventoryPeriods: 445_000 * 12 }));
    expect(b.receiver).toBeNull(); // a RECEIVER fill would add to MM payer inventory
    expect(b.payer).not.toBeNull();
  });
  it("DV01 cap blocks the risk-adding side", () => {
    const b = buildQuotes(base({ caps: { maxInventory: 10_000_000, maxDv01: 0.0001 } }));
    expect(b.receiver).toBeNull(); expect(b.payer).toBeNull();
  });
  it("throws on insufficient history (MM then SKIPs)", () => expect(() => buildQuotes(base({ history: [0.1, 0.1] }))).toThrow());
  it("PROPERTY: no LLM output can tighten or enlarge quotes vs the quant core", () => {
    const core = buildQuotes(base());
    const rng = mulberry32(99);
    for (let i = 0; i < 2000; i++) {
      const raw: MmPerceptionRaw = { regime: "calm", spreadMultiplier: (rng() - 0.3) * 20, sizeMultiplier: (rng() - 0.3) * 20, pause: rng() < 0.1, reason: "x" };
      const b = buildQuotes(base({ perception: applyPerception(raw) }));
      expect(b.halfSpread).toBeGreaterThanOrEqual(core.halfSpread);
      for (const side of [b.receiver, b.payer]) if (side) expect(side.maxNotional).toBeLessThanOrEqual(core.receiver!.maxNotional);
      if (b.receiver) expect(b.receiver.fixedApr).toBeLessThanOrEqual(core.receiver!.fixedApr);
      if (b.payer) expect(b.payer.fixedApr).toBeGreaterThanOrEqual(core.payer!.fixedApr);
    }
  });
});
```

- [ ] **Step 2: Run it and verify it fails**

Run: `pnpm --filter @fixpoint/quant test`
Expected: FAIL.

- [ ] **Step 3: Implement `packages/quant/src/mm.ts`**

```ts
import { ouFit, swapTheo } from "./ou";
import type { AsParams, AsResult, Clamp, MmPerceptionApplied, MmPerceptionRaw, PolicyCheck, QuoteBook, QuoteInput } from "./types";

const YEAR_SECONDS = 31_536_000;
const FALLBACK = { regime: "stressed", spreadMultiplier: 1.5, sizeMultiplier: 0.5, pause: false } as const;

/** Avellaneda–Stoikov in rate space (tum_rnd_prep/07). q > 0 = MM net payer → lower reservation. */
export function avellanedaStoikov(p: AsParams): AsResult {
  const v = p.sigma * p.sigma;
  return { reservation: p.theo - p.q * p.gamma * v * p.tau, halfSpread: 0.5 * (p.gamma * v * p.tau + (2 / p.gamma) * Math.log(1 + p.gamma / p.k)) };
}

/** Rule 1 + D5: spread ∈ [1, 5], size ∈ [0, 1]. No output → cautious default. Non-finite field → that field's cautious value. */
export function applyPerception(raw: MmPerceptionRaw | null): MmPerceptionApplied {
  if (!raw) return { ...FALLBACK, reason: "llm unavailable: cautious default", fallback: true, clamps: [] };
  const clamps: Clamp[] = [];
  const clamp = (field: string, x: number, lo: number, hi: number, bad: number): number => {
    const v = !Number.isFinite(x) ? bad : Math.min(hi, Math.max(lo, x));
    if (v !== x) clamps.push({ field, proposed: Number.isFinite(x) ? x : null, applied: v });
    return v;
  };
  return {
    regime: raw.regime,
    spreadMultiplier: clamp("spreadMultiplier", raw.spreadMultiplier, 1, 5, FALLBACK.spreadMultiplier),
    sizeMultiplier: clamp("sizeMultiplier", raw.sizeMultiplier, 0, 1, FALLBACK.sizeMultiplier),
    pause: raw.pause === true,
    reason: String(raw.reason).slice(0, 240),
    fallback: false,
    clamps,
  };
}

/**
 * Quote construction (spec §5.5 steps 1–4): theo → A–S → widen/shrink by the clamped perception → caps check
 * after a worst-case fill (minus buffer). Throws InsufficientHistoryError on short history (caller SKIPs).
 */
export function buildQuotes(input: QuoteInput): QuoteBook {
  const { history, nPeriods, inventory, inventoryPeriods, caps, params: p, perception } = input;
  const h = history.slice(-p.lookback);
  const theo = swapTheo(h, nPeriods, p.lookback);
  const { sigma } = ouFit(h);
  const q = caps.maxInventory > 0 ? inventory / caps.maxInventory : 0;
  const as = avellanedaStoikov({ theo, q, gamma: p.gamma, sigma, tau: nPeriods, k: p.k });
  const halfSpread = Math.max(as.halfSpread, p.minHalfSpread) * perception.spreadMultiplier;
  const size = p.baseSize * perception.sizeMultiplier;
  const head = { theo, sigma, q, reservation: as.reservation, halfSpread };

  if (perception.pause) return { ...head, receiver: null, payer: null, paused: true, checks: [{ name: "pause", ok: false, detail: "perception pause" }] };
  if (!(size > 0)) return { ...head, receiver: null, payer: null, paused: false, checks: [{ name: "size", ok: false, detail: "size multiplier 0" }] };

  const invLimit = caps.maxInventory * (1 - p.invBuffer);
  const dvLimit = caps.maxDv01 * (1 - p.invBuffer);
  const dv01 = (np: number) => (Math.abs(np) * p.periodSeconds) / YEAR_SECONDS / 1e4;
  const recvOk = Math.abs(inventory + size) <= invLimit && dv01(inventoryPeriods + size * nPeriods) <= dvLimit;
  const payOk = Math.abs(inventory - size) <= invLimit && dv01(inventoryPeriods - size * nPeriods) <= dvLimit;
  const checks: PolicyCheck[] = [
    { name: "recv-caps", ok: recvOk, detail: `inv ${Math.round(inventory + size)}/${Math.round(invLimit)}` },
    { name: "pay-caps", ok: payOk, detail: `inv ${Math.round(inventory - size)}/${Math.round(invLimit)}` },
  ];
  return {
    ...head,
    receiver: recvOk ? { fixedApr: as.reservation - halfSpread, maxNotional: size } : null,
    payer: payOk ? { fixedApr: as.reservation + halfSpread, maxNotional: size } : null,
    paused: false,
    checks,
  };
}
```

- [ ] **Step 4: Run the test to verify it passes**

Run: `pnpm --filter @fixpoint/quant test`
Expected: PASS, including the 2000-case property test.

- [ ] **Step 5: Commit and announce "W2 Task 7 landed" (unblocks W4, W6)**

```bash
git add packages/quant/src/mm.ts packages/quant/test/mm.test.ts
git commit -m "quant: A-S quotes, MM LLM clamp, caps policy; property test that LLM cannot tighten"
```

### Task 8: Purity guard and final check

**Files:**
- Test: `packages/quant/test/purity.test.ts`

- [ ] **Step 1: Write a test that the core modules do no I/O, use no clock and draw no unseeded randomness**

```ts
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

describe("purity (spec §5.2)", () => {
  const dir = path.join(import.meta.dirname, "..", "src");
  for (const f of fs.readdirSync(dir).filter((x) => x.endsWith(".ts"))) {
    it(`${f} has no I/O, clock or Math.random`, () => {
      const src = fs.readFileSync(path.join(dir, f), "utf8");
      expect(src).not.toMatch(/Date\.now|new Date|Math\.random|from "node:|require\(|fetch\(|process\./);
    });
  }
});
```

- [ ] **Step 2: Run everything**

Run: `pnpm --filter @fixpoint/quant test && pnpm --filter @fixpoint/quant typecheck`
Expected: all green, with no type errors. (The `src/cli/` folder is not scanned, because only top-level `src/*.ts` files are read.)

- [ ] **Step 3: Commit**

```bash
git add packages/quant/test/purity.test.ts
git commit -m "quant: purity guard test"
```
