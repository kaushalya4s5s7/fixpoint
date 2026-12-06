import { describe, expect, it } from "vitest";
import { applyDemo, type NewsEvent } from "../src/demo";

const NOW = 1_765_000_000;
const STALE = 900;
const readings = [
  { id: "binance", ratePerInterval: 0.0001, intervalH: 8, asOfS: NOW - 5 },
  { id: "bybit", ratePerInterval: 0.0001, intervalH: 8, asOfS: NOW - 5 },
];
const inject = (at: number, ttlS = 600, venue = "binance", apr = -3): NewsEvent => ({ atS: at, msg: { type: "INJECT", venue, apr, ttlS } as any });
const control = (at: number, action: "halt" | "resume", ttlS = 900): NewsEvent => ({ atS: at, msg: { type: "CONTROL", target: "benchmark", action, ttlS } as any });

describe("applyDemo", () => {
  it("is a no-op unless demo mode is on", () => {
    expect(applyDemo(readings, [inject(NOW - 10), control(NOW - 10, "halt")], NOW, false, STALE)).toEqual({ readings, halted: false, injected: [] });
  });
  it("replaces the venue's reading with the injected APR at that venue's interval while the TTL is live", () => {
    const r = applyDemo(readings, [inject(NOW - 10)], NOW, true, STALE);
    expect(r.readings[0]!.ratePerInterval * (8760 / 8)).toBeCloseTo(-3, 12);
    expect(r.readings[0]!.asOfS).toBe(NOW);
    expect(r.injected).toEqual(["binance"]);
    expect(applyDemo(readings, [inject(NOW - 700)], NOW, true, STALE).injected).toEqual([]);
  });
  it("halts on the latest live CONTROL halt; a later resume or expiry ends it", () => {
    expect(applyDemo(readings, [control(NOW - 10, "halt")], NOW, true, STALE).halted).toBe(true);
    expect(applyDemo(readings, [control(NOW - 20, "halt"), control(NOW - 10, "resume")], NOW, true, STALE).halted).toBe(false);
    expect(applyDemo(readings, [control(NOW - 1000, "halt")], NOW, true, STALE).halted).toBe(false);
  });
  it("orders by consensus time, not by array position", () => {
    expect(applyDemo(readings, [control(NOW - 10, "resume"), control(NOW - 20, "halt")], NOW, true, STALE).halted).toBe(false);
    expect(applyDemo(readings, [control(NOW - 10, "halt"), control(NOW - 20, "resume")], NOW, true, STALE).halted).toBe(true);
  });
  it("honours only the latest live INJECT, across all venues (several INJECTs cannot gang up on the median)", () => {
    const r = applyDemo(readings, [inject(NOW - 20, 600, "binance", -3), inject(NOW - 10, 600, "bybit", 2)], NOW, true, STALE);
    expect(r.injected).toEqual(["bybit"]);
    expect(r.readings[0]).toEqual(readings[0]);
    expect(r.readings[1]!.ratePerInterval * (8760 / 8)).toBeCloseTo(2, 12);
  });
  it("an INJECT never revives a stale venue", () => {
    const stale = [{ ...readings[0]!, asOfS: NOW - 901 }, readings[1]!];
    const r = applyDemo(stale, [inject(NOW - 10)], NOW, true, STALE);
    expect(r.injected).toEqual([]);
    expect(r.readings).toEqual(stale);
    const future = [{ ...readings[0]!, asOfS: NOW + 61 }, readings[1]!];
    expect(applyDemo(future, [inject(NOW - 10)], NOW, true, STALE).injected).toEqual([]);
    const nan = [{ ...readings[0]!, ratePerInterval: Number.NaN }, readings[1]!];
    expect(applyDemo(nan, [inject(NOW - 10)], NOW, true, STALE).injected).toEqual([]);
  });
  it("an INJECT for a venue that is absent this tick is ignored (it does not fall through to an older INJECT)", () => {
    const r = applyDemo(readings, [inject(NOW - 20, 600, "bybit", 2), inject(NOW - 10, 600, "okx", 5)], NOW, true, STALE);
    expect(r.injected).toEqual([]);
  });
});
