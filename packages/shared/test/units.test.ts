import { describe, expect, it } from "vitest";
import { aprToWad, currentPeriod, fusdToUnits, periodPaymentUnits, toApr, tsToNanos, unitsToFusd, wadToApr, WAD } from "../src/units";

describe("units (spec §4)", () => {
  it("normalises per-interval funding to APR", () => {
    expect(toApr(0.0001, 8)).toBeCloseTo(0.1095, 12);
    expect(toApr(0.0000125, 1)).toBeCloseTo(0.1095, 12);
    expect(toApr(0.00005, 4)).toBeCloseTo(0.1095, 12);
    expect(() => toApr(0.0001, 0)).toThrow();
  });
  it("round-trips APR <-> WAD at 1e-9 APR precision, including negatives", () => {
    expect(aprToWad(0.1095)).toBe(109_500_000_000_000_000n);
    expect(aprToWad(-3)).toBe(-3n * WAD);
    expect(wadToApr(aprToWad(-0.123456789))).toBeCloseTo(-0.123456789, 12);
    expect(() => aprToWad(Number.NaN)).toThrow();
  });
  it("converts fUSD to 6-decimal base units", () => {
    expect(fusdToUnits(1.5)).toBe(1_500_000n);
    expect(unitsToFusd(2_000_001n)).toBe(2.000001);
  });
  it("computes the period payment with Solidity truncation toward zero", () => {
    const n = fusdToUnits(1_000_000);
    expect(periodPaymentUnits(n, aprToWad(0.10), aprToWad(0.05), 300)).toBe(475_646n);
    expect(periodPaymentUnits(n, aprToWad(0.05), aprToWad(0.10), 300)).toBe(-475_646n);
    expect(periodPaymentUnits(n, aprToWad(0.10), aprToWad(-0.20), 300)).toBe(2_853_881n);
  });
  it("derives the period index from unix seconds", () => {
    expect(currentPeriod(1_765_000_123, 300)).toBe(5_883_333);
  });
  it("orders HCS consensus timestamps exactly", () => {
    expect(tsToNanos("1765000000.000000001")).toBe(1_765_000_000_000_000_001n);
    expect(tsToNanos("1765000000.5")).toBe(1_765_000_000_500_000_000n);
    expect(tsToNanos("1765000000")).toBe(1_765_000_000_000_000_000n);
  });
});
