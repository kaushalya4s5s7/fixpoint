import { describe, expect, it } from "vitest";
import { applyPerception, buildQuotes, mulberry32 } from "@fixpoint/quant";
import { aprToWad, fusdToUnits, periodPaymentUnits, unitsToFusd } from "@fixpoint/shared";
import { Book, MAX_LIVE, MAX_LIVE_PER_TAKER, MIN_NOTIONAL } from "../src/book";
import { passiveQuotes } from "../src/passive";
import { drawTakers, takerChoice } from "../src/takers";

const P = 28_800;
/** What FundingSwap.settle moves for one period, from the MM's side (MM is payer when the taker received fixed, side 0). */
const mmPay = (side: 0 | 1, notional: number, K: number, F: number) => {
  const recv = unitsToFusd(periodPaymentUnits(fusdToUnits(notional), aprToWad(K), aprToWad(F), P));
  return side === 0 ? -recv : recv;
};

describe("Book (contract settlement maths)", () => {
  it("MM payer loses (K − F) × dt × notional when the taker receives fixed", () => {
    const b = new Book();
    b.open({ side: 0, notional: 10_000, K: 0.1, start: 1, tenor: 2 });
    b.settle(1, 0.05, P);
    expect(b.cash).toBeCloseTo(-10_000 * 0.05 * P / 31_536_000, 5);
    expect(b.cash).toBe(mmPay(0, 10_000, 0.1, 0.05));
    expect(b.inventory()).toBe(10_000);
    expect(b.notionalPeriods()).toBe(20_000);
  });
  it("MM receiver gains when the taker pays fixed; matures after tenor; null rate pays nothing but counts", () => {
    const b = new Book();
    b.open({ side: 1, notional: 1_000, K: 0.1, start: 1, tenor: 2 });
    b.settle(0, 0.5, P);       // before start: nothing
    b.settle(1, null, P);      // no rate: nothing, period consumed
    b.settle(2, 0.0, P);
    expect(b.cash).toBe(mmPay(1, 1_000, 0.1, 0));
    expect(b.live()).toHaveLength(0);
  });
  it("settles in fUSD base units with the contract formula (shared periodPaymentUnits: WAD rates, truncation toward zero)", () => {
    const b = new Book();
    // K with more than 9 decimals is rounded to the WAD grid like a quote; 7 fUSD × tiny spread truncates to whole units.
    b.open({ side: 1, notional: 7, K: 0.1234567891234, start: 0, tenor: 3 });
    b.open({ side: 0, notional: 12_345.678901, K: -0.3, start: 0, tenor: 3 });
    for (const [i, F] of [[0, 0.05], [1, -0.7], [2, 0.123456789]] as const) b.settle(i, F, P);
    let want = 0n;
    for (const F of [0.05, -0.7, 0.123456789]) {
      want += periodPaymentUnits(fusdToUnits(7), aprToWad(0.1234567891234), aprToWad(F), P);
      want -= periodPaymentUnits(fusdToUnits(12_345.678901), aprToWad(-0.3), aprToWad(F), P);
    }
    expect(b.cash).toBe(unitsToFusd(want));
  });
  it("caps: an open that breaks inventory is refused", () => {
    const b = new Book();
    expect(b.canOpen(0, 60_000, 9, { maxInventory: 50_000, maxDv01: 1e9 }, 28_800)).toBe(false);
    expect(b.canOpen(0, 40_000, 9, { maxInventory: 50_000, maxDv01: 1e9 }, 28_800)).toBe(true);
  });
});

describe("Book hardened contract limits", () => {
  const caps = { maxInventory: 1e9, maxDv01: 1e9 };
  it("refuses opens below MIN_NOTIONAL", () => {
    const b = new Book();
    expect(b.canOpen(0, MIN_NOTIONAL - 1, 1, caps, 28_800)).toBe(false);
    expect(b.canOpen(0, MIN_NOTIONAL, 1, caps, 28_800)).toBe(true);
  });
  it("caps live swaps per taker, and frees the slot at maturity", () => {
    const b = new Book();
    for (let k = 0; k < MAX_LIVE_PER_TAKER; k++) b.open({ side: 0, notional: 1_000, K: 0.1, start: 0, tenor: 1, taker: 7 });
    expect(b.canOpen(0, 1_000, 1, caps, 28_800, 7)).toBe(false);
    expect(b.canOpen(0, 1_000, 1, caps, 28_800, 8)).toBe(true);
    b.settle(0, 0.1, P);
    expect(b.canOpen(0, 1_000, 1, caps, 28_800, 7)).toBe(true);
  });
});

describe("Book contract-wide limits", () => {
  const caps = { maxInventory: 1e9, maxDv01: 1e9 };
  it("caps all live swaps at MAX_LIVE (32), whatever the taker", () => {
    const b = new Book();
    for (let k = 0; k < MAX_LIVE; k++) b.open({ side: k % 2 === 0 ? 0 : 1, notional: 1_000, K: 0.1, start: 0, tenor: 1, taker: k });
    expect(MAX_LIVE).toBe(32);
    expect(b.canOpen(0, 1_000, 1, caps, 28_800, 999)).toBe(false);
    expect(b.canOpen(0, 1_000, 1, caps, 28_800)).toBe(false);
    b.settle(0, 0.1, P);
    expect(b.canOpen(0, 1_000, 1, caps, 28_800, 999)).toBe(true);
  });
  it("allows a fill that strictly reduces risk even above a cap (D29 M5)", () => {
    const b = new Book();
    b.open({ side: 0, notional: 60_000, K: 0.1, start: 0, tenor: 9 }); // inventory 60k, above a 50k cap
    const tight = { maxInventory: 50_000, maxDv01: 1e9 };
    expect(b.canOpen(1, 5_000, 9, tight, 28_800)).toBe(true);  // 55k < 60k: reduces
    expect(b.canOpen(0, 1_000, 9, tight, 28_800)).toBe(false); // 61k: grows
  });
});

describe("passiveQuotes", () => {
  const QUOTE = { gamma: 0.5, k: 50, minHalfSpread: 0.01, baseSize: 10_000, invBuffer: 0.1, periodSeconds: 28_800, lookback: 540 };
  const big = { maxInventory: 1e9, maxDv01: 1e9 };
  const hist = Array.from({ length: 200 }, (_, i) => 0.1 + 0.3 * Math.sin(i / 3));
  const calm = applyPerception({ regime: "calm", spreadMultiplier: 1, sizeMultiplier: 1, pause: false, reason: "calm" });
  it("is theo ± the agent's calm A–S half-spread at q = 0 (same σ, same quant defaults), size = base size (D30)", () => {
    const flat = passiveQuotes(hist, { nPeriods: 9, params: QUOTE, inventory: 0, inventoryPeriods: 0, caps: big });
    const agent = buildQuotes({ history: hist, nPeriods: 9, inventory: 0, inventoryPeriods: 0, caps: big, params: QUOTE, perception: calm });
    expect(agent.halfSpread).toBeGreaterThan(QUOTE.minHalfSpread); // the A–S term binds here, not the floor
    expect(flat.theo).toBe(agent.theo);
    expect(flat.halfSpread).toBe(agent.halfSpread);
    expect(flat.receiver).toEqual({ fixedApr: agent.receiver!.fixedApr, maxNotional: 10_000 });
    expect(flat.payer).toEqual({ fixedApr: agent.payer!.fixedApr, maxNotional: 10_000 });
  });
  it("has no inventory skew: a long book quotes the same prices as a flat one (the agent would skew)", () => {
    const flat = passiveQuotes(hist, { nPeriods: 9, params: QUOTE, inventory: 0, inventoryPeriods: 0, caps: big });
    const long = passiveQuotes(hist, { nPeriods: 9, params: QUOTE, inventory: 400_000, inventoryPeriods: 3_600_000, caps: { maxInventory: 500_000, maxDv01: 1e9 } });
    expect(long.receiver!.fixedApr).toBe(flat.receiver!.fixedApr);
    expect(long.payer!.fixedApr).toBe(flat.payer!.fixedApr);
  });
  it("returns no quotes (does not throw) on short or non-finite history", () => {
    const args = { nPeriods: 9, params: QUOTE, inventory: 0, inventoryPeriods: 0, caps: big };
    for (const h of [[], [0.1, 0.2], [...hist.slice(0, 100), Number.NaN, ...hist.slice(100)], [...hist, Number.POSITIVE_INFINITY]]) {
      const q = passiveQuotes(h, args);
      expect(q.receiver).toBeNull();
      expect(q.payer).toBeNull();
    }
  });
  it("drops a side that would breach a cap after a full fill (no buffer, no M5 exception)", () => {
    const atCap = passiveQuotes(hist, { nPeriods: 9, params: QUOTE, inventory: 495_000, inventoryPeriods: 0, caps: { maxInventory: 500_000, maxDv01: 1e9 } });
    expect(atCap.receiver).toBeNull(); // +10k → 505k > 500k
    expect(atCap.payer).not.toBeNull();
  });
});

describe("takers", () => {
  it("draw the same stream for the same seed (both MMs face identical flow)", () => {
    const p = { perPeriod: 4, pInformed: 0.3, pNoiseTrade: 0.5, notional: 10_000 };
    expect(drawTakers(mulberry32(1), p)).toEqual(drawTakers(mulberry32(1), p));
  });
  it("informed takers pick the side with positive realized edge; null periods pay nothing", () => {
    const q = { receiver: { fixedApr: 0.08, maxNotional: 1 }, payer: { fixedApr: 0.12, maxNotional: 1 } };
    const inf = { informed: true, trade: true, side: 0 as const };
    expect(takerChoice(inf, q, [0.3, 0.3, null])).toBe(1);   // float ≫ ask → pay fixed
    expect(takerChoice(inf, q, [-0.5, 0.0, null])).toBe(0);  // float ≪ bid → receive fixed
    expect(takerChoice(inf, q, [0.1, 0.1])).toBeNull();      // inside the spread → no trade
  });
  it("noise takers trade their drawn side if that quote exists", () => {
    const q = { receiver: null, payer: { fixedApr: 0.12, maxNotional: 1 } };
    expect(takerChoice({ informed: false, trade: true, side: 1 }, q, [])).toBe(1);
    expect(takerChoice({ informed: false, trade: true, side: 0 }, q, [])).toBeNull();
    expect(takerChoice({ informed: false, trade: false, side: 1 }, q, [])).toBeNull();
  });
});
