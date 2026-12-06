import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { parseBinance } from "../src/venues/binance";
import { parseBybit } from "../src/venues/bybit";
import { parseOkx } from "../src/venues/okx";
import { parseHyperliquid } from "../src/venues/hyperliquid";
import { fetchAll } from "../src/venues";

const fx = (f: string) => JSON.parse(fs.readFileSync(path.join(import.meta.dirname, "fixtures", f), "utf8"));
const NOW = 1_765_000_000;
const sane = (r: { ratePerInterval: number; intervalH: number; asOfS: number }) => {
  expect(Number.isFinite(r.ratePerInterval)).toBe(true);
  expect(Math.abs(r.ratePerInterval)).toBeLessThan(0.05); // per-interval, not APR, not percent
  expect([1, 2, 4, 8]).toContain(r.intervalH);
  expect(r.asOfS).toBeGreaterThan(1_600_000_000);
  expect(r.asOfS).toBeLessThan(10_000_000_000); // seconds, not milliseconds (quant marks >60 s in the future stale)
};

describe("venue parsers on recorded C2 responses", () => {
  it("binance: lastFundingRate + fundingInfo interval (default 8h)", () => {
    const r = parseBinance(fx("binance-latest.json"), fx("binance-fundinginfo.json"), NOW);
    expect(r.id).toBe("binance"); sane(r);
    expect(parseBinance({ ...fx("binance-latest.json") }, [], NOW).intervalH).toBe(8);
  });
  it("bybit: fundingRate + fundingInterval minutes → hours", () => {
    const r = parseBybit(fx("bybit-latest.json"), fx("bybit-instrument.json"), NOW); expect(r.id).toBe("bybit"); sane(r);
  });
  it("okx: interval from nextFundingTime − fundingTime", () => {
    const r = parseOkx(fx("okx-latest.json"), NOW); expect(r.id).toBe("okx"); sane(r);
    expect(r.intervalH).toBe(8);
  });
  it("hyperliquid: HBAR ctx funding is hourly", () => {
    const r = parseHyperliquid(fx("hyperliquid-latest.json"), NOW); expect(r).toMatchObject({ id: "hyperliquid", intervalH: 1, asOfS: NOW }); sane(r);
  });
  it("throws on an error payload (the venue is then dropped, never guessed)", () => {
    expect(() => parseBybit({ retCode: 10001, result: { list: [] } }, fx("bybit-instrument.json"), NOW)).toThrow();
    expect(() => parseOkx({ code: "51001", data: [] }, NOW)).toThrow();
    expect(() => parseBinance({ code: -1121, msg: "Invalid symbol." }, [], NOW)).toThrow();
    expect(() => parseHyperliquid({ error: "x" }, NOW)).toThrow();
  });
  it("bybit: an invalid instruments-info payload drops the venue (no silent 8h default)", () => {
    const t = fx("bybit-latest.json");
    expect(() => parseBybit(t, { retCode: 10006, result: { list: [] } }, NOW)).toThrow();
    expect(() => parseBybit(t, { retCode: 0, result: { list: [{ symbol: "BTCUSDT", fundingInterval: 60 }] } }, NOW)).toThrow();
    expect(() => parseBybit(t, { retCode: 0, result: { list: [{ symbol: "HBARUSDT", fundingInterval: "x" }] } }, NOW)).toThrow();
  });
  it("binance: a non-array fundingInfo (error object) drops the venue; a valid list without the symbol means 8h", () => {
    const l = fx("binance-latest.json");
    expect(() => parseBinance(l, { code: -1003, msg: "Too many requests" }, NOW)).toThrow();
    expect(parseBinance(l, [{ symbol: "BTCUSDT", fundingIntervalHours: 4 }], NOW).intervalH).toBe(8);
    expect(() => parseBinance(l, [{ symbol: "HBARUSDT", fundingIntervalHours: 0 }], NOW)).toThrow();
  });
  it("reads venue symbols at call time, after env files are loaded", () => {
    const prev = process.env.BINANCE_SYMBOL;
    process.env.BINANCE_SYMBOL = "XYZUSDT";
    try {
      expect(() => parseBinance(fx("binance-latest.json"), [], NOW)).toThrow();
      expect(parseBinance({ ...fx("binance-latest.json"), symbol: "XYZUSDT" }, [], NOW).id).toBe("binance");
    } finally {
      if (prev === undefined) delete process.env.BINANCE_SYMBOL; else process.env.BINANCE_SYMBOL = prev;
    }
  });
});

describe("fetchAll", () => {
  it("drops a venue that hangs, within the timeout (even if the fetch ignores the abort signal)", async () => {
    const hang: typeof fetch = () => new Promise<Response>(() => {});
    const t0 = Date.now();
    const { readings, errors } = await fetchAll(["okx"], NOW, 50, hang);
    expect(Date.now() - t0).toBeLessThan(2000);
    expect(readings).toEqual([]);
    expect(errors.okx).toMatch(/timeout|abort/i);
  });
  it("passes an abort signal to every request", async () => {
    const signals: (AbortSignal | null | undefined)[] = [];
    const f: typeof fetch = async (_u, init) => { signals.push(init?.signal); return new Response(JSON.stringify(fx("okx-latest.json"))); };
    const { readings } = await fetchAll(["okx"], NOW, 1000, f);
    expect(readings).toHaveLength(1);
    expect(signals.length).toBe(1);
    expect(signals[0]).toBeInstanceOf(AbortSignal);
  });
  it("drops an HTTP error and an unknown venue, keeps the rest", async () => {
    const f: typeof fetch = async (u) => String(u).includes("okx")
      ? new Response(JSON.stringify(fx("okx-latest.json")))
      : new Response("busy", { status: 503 });
    const { readings, errors } = await fetchAll(["okx", "binance", "nope"], NOW, 1000, f);
    expect(readings.map((r) => r.id)).toEqual(["okx"]);
    expect(Object.keys(errors).sort()).toEqual(["binance", "nope"]);
  });
});
