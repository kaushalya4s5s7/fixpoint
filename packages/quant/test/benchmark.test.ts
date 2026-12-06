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
  it("fails closed on a non-finite timestamp or interval (never treated as fresh) and stays schema-safe", () => {
    const badTime: VenueReading = { ...four[2]!, id: "t", asOfS: Number.NaN };
    const badInterval: VenueReading = { ...four[3]!, id: "i", intervalH: Number.POSITIVE_INFINITY };
    const r = computeBenchmark({ readings: [four[0]!, four[1]!, badTime, badInterval], nowS: NOW, lastPosted: null, pendingJump: null, params: P });
    expect(r.status).toBe("DEGRADED");
    for (const id of ["t", "i"]) {
      const x = r.venues.find((y) => y.id === id)!;
      expect(x.stale).toBe(true);
      expect(Number.isFinite(x.apr) && Number.isFinite(x.ageS) && Number.isFinite(x.intervalH) && x.intervalH > 0).toBe(true);
    }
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
    expect(r.pendingJump).toBeCloseTo(1.1075, 12); // the pending level moves to the new bench
    expect(r.post).toBe(false);
  });
  it("a pending jump that reverts to normal posts OK and clears the pending level", () => {
    const r = computeBenchmark({ readings: four, nowS: NOW, lastPosted: 0.1, pendingJump: -0.8, params: P });
    expect(r).toMatchObject({ status: "OK", post: true, pendingJump: null });
    expect(r.aprBenchmark).toBeCloseTo(0.1075, 12);
  });
  it("MAD = 0 (all venues identical): the floor applies, nobody is an outlier", () => {
    const same = [v("a", 0.1), v("b", 0.1), v("c", 0.1)];
    const r = computeBenchmark({ readings: same, nowS: NOW, lastPosted: null, pendingJump: null, params: P });
    expect(r.status).toBe("OK");
    expect(r.venues.every((x) => !x.outlier)).toBe(true);
    expect(r.aprBenchmark).toBeCloseTo(0.1, 15);
    // with the floor, a venue 0.04 away (< 5 × 0.01) is kept; one 0.06 away is rejected
    const r2 = computeBenchmark({ readings: [...same, v("d", 0.14), v("e", 0.16)], nowS: NOW, lastPosted: null, pendingJump: null, params: P });
    expect(r2.venues.find((x) => x.id === "d")!.outlier).toBe(false);
    expect(r2.venues.find((x) => x.id === "e")!.outlier).toBe(true);
  });
  it("a future timestamp (ms instead of s) is stale, not fresh forever (I2); ageS stays finite and >= 0", () => {
    const ms: VenueReading = { ...four[2]!, id: "ms", asOfS: NOW * 1000 };
    const r = computeBenchmark({ readings: [four[0]!, four[1]!, ms], nowS: NOW, lastPosted: null, pendingJump: null, params: P });
    const x = r.venues.find((y) => y.id === "ms")!;
    expect(x.stale).toBe(true);
    expect(Number.isFinite(x.ageS) && x.ageS >= 0).toBe(true);
    expect(r.status).toBe("DEGRADED");
  });
  it("small clock skew (asOf a few seconds ahead) is tolerated", () => {
    const r = computeBenchmark({ readings: [four[0]!, four[1]!, { ...four[2]!, asOfS: NOW + 30 }], nowS: NOW, lastPosted: null, pendingJump: null, params: P });
    expect(r.status).toBe("OK");
  });
});
