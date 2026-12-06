import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { inferIntervals, parseBinanceHistory, parseBybitHistory, parseHyperliquidHistory, parseOkxHistory } from "../src/fetch/venues";

const FX = path.resolve(import.meta.dirname, "../../scripts/cruxes/fixtures");
const fixture = (n: string) => JSON.parse(fs.readFileSync(path.join(FX, n), "utf8"));

describe("history parsers → {ts, rate} ascending", () => {
  it("binance", () => {
    expect(parseBinanceHistory([{ symbol: "HBARUSDT", fundingTime: 1759478400000, fundingRate: "0.00010000" }, { symbol: "HBARUSDT", fundingTime: 1759449600001, fundingRate: "-0.0002" }]))
      .toEqual([{ ts: 1759449600, rate: -0.0002 }, { ts: 1759478400, rate: 0.0001 }]);
  });
  it("bybit (descending list in result.list)", () => {
    expect(parseBybitHistory({ retCode: 0, result: { list: [{ fundingRate: "0.0001", fundingRateTimestamp: "1759478400000" }, { fundingRate: "0.00005", fundingRateTimestamp: "1759449600000" }] } }))
      .toEqual([{ ts: 1759449600, rate: 0.00005 }, { ts: 1759478400, rate: 0.0001 }]);
  });
  it("okx", () => {
    expect(parseOkxHistory({ code: "0", data: [{ fundingRate: "0.0001", realizedRate: "0.00009", fundingTime: "1759478400000" }] }))
      .toEqual([{ ts: 1759478400, rate: 0.00009 }]);
  });
  it("hyperliquid", () => {
    expect(parseHyperliquidHistory([{ coin: "HBAR", fundingRate: "0.0000125", premium: "0", time: 1759478400000 }])).toEqual([{ ts: 1759478400, rate: 0.0000125 }]);
  });
  it("rejects non-success envelopes", () => {
    expect(() => parseBybitHistory({ retCode: 10001, retMsg: "bad" })).toThrow(/bybit/);
    expect(() => parseOkxHistory({ code: "51000", msg: "bad", data: [] })).toThrow(/okx/);
  });
});

describe("parsers on real saved C3 responses", () => {
  const ascending = (xs: { ts: number }[]) => xs.every((x, i) => i === 0 || x.ts > xs[i - 1]!.ts);
  it("binance: 42 ascending prints", () => {
    const r = parseBinanceHistory(fixture("binance-history.json"));
    expect(r).toHaveLength(42); expect(ascending(r)).toBe(true); expect(Number.isFinite(r[0]!.rate)).toBe(true);
  });
  it("bybit: 42 ascending prints", () => {
    const r = parseBybitHistory(fixture("bybit-history.json"));
    expect(r).toHaveLength(42); expect(ascending(r)).toBe(true);
  });
  it("hyperliquid: 336 hourly prints inferred as 1h", () => {
    const r = parseHyperliquidHistory(fixture("hyperliquid-history.json"));
    expect(r).toHaveLength(336); expect(ascending(r)).toBe(true);
    expect(inferIntervals(r, 1).every((x) => x.intervalH === 1)).toBe(true);
  });
  it("binance/bybit infer 8h", () => {
    expect(new Set(inferIntervals(parseBinanceHistory(fixture("binance-history.json"))).map((x) => x.intervalH))).toEqual(new Set([8]));
    expect(new Set(inferIntervals(parseBybitHistory(fixture("bybit-history.json"))).map((x) => x.intervalH))).toEqual(new Set([8]));
  });
});

describe("inferIntervals", () => {
  it("derives the interval from neighbour gaps, snapped to 1/2/4/8h", () => {
    const rows = inferIntervals([{ ts: 0, rate: 1 }, { ts: 28800, rate: 1 }, { ts: 43200, rate: 1 }, { ts: 57600, rate: 1 }]);
    expect(rows.map((r) => r.intervalH)).toEqual([8, 8, 4, 4]);
  });
  it("uses the default when there is a single row", () => {
    expect(inferIntervals([{ ts: 0, rate: 1 }], 1)[0]!.intervalH).toBe(1);
  });
});
