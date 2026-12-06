import { describe, expect, it } from "vitest";
import { mulberry32 } from "@fixpoint/quant";
import { Book, MAX_LIVE, MAX_LIVE_PER_TAKER, MIN_NOTIONAL } from "../src/book";
import { passiveQuotes } from "../src/passive";
import { drawTakers, takerChoice } from "../src/takers";

const DT = 28_800 / 31_536_000;

describe("Book (contract settlement maths)", () => {
  it("MM payer loses (K − F) × dt × notional when the taker receives fixed", () => {
    const b = new Book();
    b.open({ side: 0, notional: 10_000, K: 0.1, start: 1, tenor: 2 });
    b.settle(1, 0.05, DT);
    expect(b.cash).toBeCloseTo(-10_000 * 0.05 * DT, 12);
    expect(b.inventory()).toBe(10_000);
    expect(b.notionalPeriods()).toBe(20_000);
  });
  it("MM receiver gains when the taker pays fixed; matures after tenor; null rate pays nothing but counts", () => {
    const b = new Book();
    b.open({ side: 1, notional: 1_000, K: 0.1, start: 1, tenor: 2 });
    b.settle(0, 0.5, DT);       // before start: nothing
    b.settle(1, null, DT);      // no rate: nothing, period consumed
    b.settle(2, 0.0, DT);
    expect(b.cash).toBeCloseTo(1_000 * 0.1 * DT, 12);
    expect(b.live()).toHaveLength(0);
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
    b.settle(0, 0.1, DT);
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
    b.settle(0, 0.1, DT);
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
  it("is theo ± fixed half spread, symmetric, no skew from inventory", () => {
    const hist = Array.from({ length: 200 }, (_, i) => 0.1 + 0.01 * Math.sin(i));
    const flat = passiveQuotes(hist, { nPeriods: 9, lookback: 540, halfSpread: 0.02, size: 10_000, inventory: 0, inventoryPeriods: 0, caps: { maxInventory: 1e9, maxDv01: 1e9 }, periodSeconds: 28_800 });
    const long = passiveQuotes(hist, { nPeriods: 9, lookback: 540, halfSpread: 0.02, size: 10_000, inventory: 50_000, inventoryPeriods: 450_000, caps: { maxInventory: 1e9, maxDv01: 1e9 }, periodSeconds: 28_800 });
    expect(flat.payer!.fixedApr - flat.receiver!.fixedApr).toBeCloseTo(0.04, 12);
    expect(long.receiver!.fixedApr).toBe(flat.receiver!.fixedApr);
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
