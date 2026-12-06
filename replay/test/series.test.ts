import { describe, expect, it } from "vitest";
import { buildBenchmarkSeries, readingAt } from "../src/series";
import type { VenueSeries } from "../src/types";

const P = { venueStaleSeconds: 32_400, minVenues: 3, outlierMad: 5, madFloorApr: 0.01, maxJumpApr: 0.5, jumpConfirmTolApr: 0.1 };
const H = 28_800;
const eightH = (id: string, rate: number, n = 6): VenueSeries => ({ id, rows: Array.from({ length: n }, (_, k) => ({ ts: (k + 1) * H, rate, intervalH: 8 })) });
const hourly = (id: string, rate: number, n = 48): VenueSeries => ({ id, rows: Array.from({ length: n }, (_, k) => ({ ts: (k + 1) * 3600, rate, intervalH: 1 })) });

describe("readingAt", () => {
  it("averages prints in (t − window, t]", () => {
    const v: VenueSeries = { id: "h", rows: [{ ts: 3600, rate: 1, intervalH: 1 }, { ts: 7200, rate: 3, intervalH: 1 }, { ts: 10_800, rate: 5, intervalH: 1 }] };
    expect(readingAt(v, 10_800, 7200)).toEqual({ id: "h", ratePerInterval: 4, intervalH: 1, asOfS: 10_800 });
    expect(readingAt(v, 100, 50)).toBeNull();
  });
});

describe("buildBenchmarkSeries", () => {
  it("hourly and 8h venues at the same APR agree; 3 venues → OK", () => {
    const s = buildBenchmarkSeries([eightH("a", 0.0001), eightH("b", 0.0001), hourly("c", 0.0000125)], [2 * H, 3 * H], P);
    expect(s.map((g) => g.status)).toEqual(["OK", "OK"]);
    expect(s[0]!.apr).toBeCloseTo(0.1095, 9);
  });
  it("2 venues → DEGRADED, no rate", () => {
    const s = buildBenchmarkSeries([eightH("a", 0.0001), eightH("b", 0.0001)], [2 * H], P);
    expect(s[0]).toMatchObject({ status: "DEGRADED", apr: null });
  });
  it("a big move goes JUMP_PENDING (no rate) then JUMP_CONFIRMED (rate)", () => {
    const v = (id: string) => ({ id, rows: [1, 2, 3, 4].map((k) => ({ ts: k * H, rate: k < 3 ? 0.0001 : -0.001, intervalH: 8 })) });
    const s = buildBenchmarkSeries([v("a"), v("b"), v("c")], [2 * H, 3 * H, 4 * H], P);
    expect(s.map((g) => g.status)).toEqual(["OK", "JUMP_PENDING", "JUMP_CONFIRMED"]);
    expect(s[1]!.apr).toBeNull();
    expect(s[2]!.apr).toBeCloseTo(-1.095, 9);
  });
});
