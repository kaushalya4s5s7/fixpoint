import { describe, expect, it } from "vitest";
import { applyDemo, type NewsEvent } from "../src/demo";

const NOW = 1_765_000_000;
const readings = [
  { id: "binance", ratePerInterval: 0.0001, intervalH: 8, asOfS: NOW - 5 },
  { id: "bybit", ratePerInterval: 0.0001, intervalH: 8, asOfS: NOW - 5 },
];
const inject = (at: number, ttlS = 600): NewsEvent => ({ atS: at, msg: { type: "INJECT", venue: "binance", apr: -3, ttlS } as any });
const control = (at: number, action: "halt" | "resume", ttlS = 900): NewsEvent => ({ atS: at, msg: { type: "CONTROL", target: "benchmark", action, ttlS } as any });

describe("applyDemo", () => {
  it("is a no-op unless demo mode is on", () => {
    expect(applyDemo(readings, [inject(NOW - 10), control(NOW - 10, "halt")], NOW, false)).toEqual({ readings, halted: false, injected: [] });
  });
  it("replaces the venue's reading with the injected APR at that venue's interval while the TTL is live", () => {
    const r = applyDemo(readings, [inject(NOW - 10)], NOW, true);
    expect(r.readings[0]!.ratePerInterval * (8760 / 8)).toBeCloseTo(-3, 12);
    expect(r.readings[0]!.asOfS).toBe(NOW);
    expect(r.injected).toEqual(["binance"]);
    expect(applyDemo(readings, [inject(NOW - 700)], NOW, true).injected).toEqual([]);
  });
  it("halts on the latest live CONTROL halt; a later resume or expiry ends it", () => {
    expect(applyDemo(readings, [control(NOW - 10, "halt")], NOW, true).halted).toBe(true);
    expect(applyDemo(readings, [control(NOW - 20, "halt"), control(NOW - 10, "resume")], NOW, true).halted).toBe(false);
    expect(applyDemo(readings, [control(NOW - 1000, "halt")], NOW, true).halted).toBe(false);
  });
  it("orders by consensus time, not by array position", () => {
    expect(applyDemo(readings, [control(NOW - 10, "resume"), control(NOW - 20, "halt")], NOW, true).halted).toBe(false);
    expect(applyDemo(readings, [control(NOW - 10, "halt"), control(NOW - 20, "resume")], NOW, true).halted).toBe(true);
  });
});
