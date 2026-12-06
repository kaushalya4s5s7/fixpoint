import { describe, expect, it } from "vitest";
import { aprToWad, encodeMessage, MAX_MESSAGE_BYTES } from "@fixpoint/shared";
import { decideBenchmark, type BenchState } from "../src/decide";
import { periodsToSettle } from "../src/keeper";

const NOW = 1_765_000_000;
const P = { venueStaleSeconds: 900, minVenues: 3, outlierMad: 5, madFloorApr: 0.01, maxJumpApr: 0.5, jumpConfirmTolApr: 0.1 };
const r = (id: string, apr: number) => ({ id, ratePerInterval: apr / 1095, intervalH: 8, asOfS: NOW - 5 });
const st = (over: Partial<BenchState> = {}): BenchState => ({
  readings: [r("binance", 0.1), r("bybit", 0.11), r("okx", 0.12)], nowS: NOW, period: 500, halted: false,
  lastPosted: null, lastPostedPeriod: null, pendingJump: null, params: P, ...over,
});
const wire = (body: NonNullable<ReturnType<typeof decideBenchmark>["message"]>) =>
  encodeMessage({ v: 1, ts: 1_796_545_113_123, nonce: "abcd1234", ...body });

describe("decideBenchmark", () => {
  it("OK → message and a postRate for this period with the WAD rate", () => {
    const d = decideBenchmark(st());
    expect(d.message).toMatchObject({ kind: "RATE", agent: "benchmark", period: 500, status: "OK", aprBenchmark: 0.11 });
    expect(d.post).toEqual({ period: 500, aprWad: aprToWad(0.11), jump: false });
  });
  it("halted → nothing at all (the contract then goes stale: fail closed)", () => {
    expect(decideBenchmark(st({ halted: true }))).toEqual({ message: null, post: null, nextPendingJump: null });
  });
  it("DEGRADED → message, no post", () => {
    const d = decideBenchmark(st({ readings: [r("binance", 0.1)] }));
    expect(d.message!.status).toBe("DEGRADED");
    expect(d.post).toBeNull();
  });
  it("posts at most once per period", () => {
    expect(decideBenchmark(st({ lastPosted: 0.11, lastPostedPeriod: 500 })).post).toBeNull();
  });
  it("keeps a confirmed jump pending when this period is already posted, so it posts next period", () => {
    const readings = [r("binance", -0.8), r("bybit", -0.79), r("okx", -0.81)];
    const first = decideBenchmark(st({ readings, lastPosted: 0.1, lastPostedPeriod: 499 }));
    const confirmed = decideBenchmark(st({ readings, lastPosted: 0.1, lastPostedPeriod: 500, pendingJump: first.nextPendingJump, nowS: NOW + 60 }));
    expect(confirmed.message!.status).toBe("JUMP_CONFIRMED");
    expect(confirmed.post).toBeNull();
    expect(confirmed.nextPendingJump).not.toBeNull();
  });
  it("JUMP_CONFIRMED → postRateJump", () => {
    const readings = [r("binance", -0.8), r("bybit", -0.79), r("okx", -0.81)];
    const first = decideBenchmark(st({ readings, lastPosted: 0.1, lastPostedPeriod: 499 }));
    expect(first.message!.status).toBe("JUMP_PENDING");
    expect(first.post).toBeNull();
    const second = decideBenchmark(st({ readings, lastPosted: 0.1, lastPostedPeriod: 499, pendingJump: first.nextPendingJump, nowS: NOW + 60 }));
    expect(second.post).toMatchObject({ period: 500, jump: true });
  });
  it("the posted WAD equals the message's aprBenchmark exactly", () => {
    const d = decideBenchmark(st({ readings: [r("binance", 0.1234567891234), r("bybit", 0.1234567899), r("okx", 0.12345678)] }));
    expect(d.post!.aprWad).toBe(aprToWad(d.message!.aprBenchmark!));
    expect(BigInt(Math.round(d.message!.aprBenchmark! * 1e9)) * 10n ** 9n).toBe(d.post!.aprWad);
  });
  it("rounds venue apr to 8 significant digits and ageS to an integer", () => {
    const d = decideBenchmark(st({ readings: [
      { id: "binance", ratePerInterval: 0.0000219512345678, intervalH: 8, asOfS: NOW - 5 },
      { id: "bybit", ratePerInterval: 0.00004219, intervalH: 8, asOfS: NOW - 7 },
      { id: "okx", ratePerInterval: 0.0000847205586911, intervalH: 8, asOfS: NOW - 12 },
    ], nowS: NOW + 0.73 }));
    for (const v of d.message!.venues) {
      expect(Number.isInteger(v.ageS)).toBe(true);
      expect(v.apr).toBe(Number(v.apr.toPrecision(8)));
    }
    expect(d.message!.venues[2]!.apr).toBe(0.092769012);
  });
  it("keeps the RATE message within 1024 bytes with 4 venues", () => {
    const d = decideBenchmark(st({ readings: [r("binance", 0.1), r("bybit", 0.11), r("okx", 0.12), r("hyperliquid", 0.105)] }));
    expect(wire(d.message!).length).toBeLessThan(MAX_MESSAGE_BYTES);
  });
  it("keeps the RATE message within 1024 bytes with 8 venues, long floats, stale and outlier flags", () => {
    const ids = ["binance", "bybit", "okx", "hyperliquid", "deribit", "gateio", "bitget", "kucoinfutures"];
    const readings = ids.map((id, i) => ({
      id, ratePerInterval: -(0.000123456789012345 + i * 1.1111111111e-7) * (i === 7 ? 1e6 : 1), intervalH: i % 2 ? 8 : 1 / 3,
      asOfS: NOW - (i === 6 ? 123_456.789 : 5.123456789 * i),
    }));
    const d = decideBenchmark(st({ readings, nowS: NOW + 0.987654321, period: 5_988_483 }));
    expect(d.message!.venues).toHaveLength(8);
    const bytes = wire(d.message!).length;
    expect(bytes).toBeLessThan(MAX_MESSAGE_BYTES);
    expect(d.message!.venues[0]!.apr).toBe(Number(d.message!.venues[0]!.apr.toPrecision(8))); // realistic case keeps 8 digits
  });
  it("coarsens venue precision only when a pathological message would not fit (16-char ids and nonce, 10-digit ages)", () => {
    const readings = Array.from({ length: 8 }, (_, i) => ({
      id: ("venue" + i).padEnd(16, "x"), ratePerInterval: -(0.000123456789012345 + i * 1.1e-7), intervalH: 1 / 3, asOfS: NOW - 1_234_567_890.5,
    }));
    const d = decideBenchmark(st({ readings, nowS: NOW + 0.98, period: 5_988_483, params: { ...P, venueStaleSeconds: 9e9 } }));
    expect(d.message!.status).toBe("OK");
    const msg = { v: 1 as const, ts: 9_999_999_999_999, nonce: "n".repeat(16), ...d.message! };
    expect(encodeMessage(msg).length).toBeLessThanOrEqual(MAX_MESSAGE_BYTES);
    expect(d.post!.aprWad).toBe(aprToWad(d.message!.aprBenchmark!)); // the posted rate is never coarsened
  });
});

describe("periodsToSettle", () => {
  it("returns posted periods after lastSettled, ascending", () => {
    expect(periodsToSettle([7, 3, 5, 9], 5)).toEqual([7, 9]);
    expect(periodsToSettle([3, 5], 0)).toEqual([3, 5]);
    expect(periodsToSettle([3, 3, 5], 0)).toEqual([3, 5]);
  });
});
