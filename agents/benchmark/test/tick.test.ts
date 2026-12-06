import { describe, expect, it, vi } from "vitest";
import { dryRunIo, tick, type Deps } from "../src/main";

const NOW = 1_765_000_000;
const r = (id: string) => ({ id, ratePerInterval: 0.0001, intervalH: 8, asOfS: NOW - 5 });

function deps(over: Partial<Deps> = {}): Deps {
  return {
    now: () => NOW, periodSeconds: 300, demoMode: false, params: { venueStaleSeconds: 900, minVenues: 3, outlierMad: 5, madFloorApr: 0.01, maxJumpApr: 0.5, jumpConfirmTolApr: 0.1 },
    fetchReadings: async () => ({ readings: [r("binance"), r("bybit"), r("okx")], errors: {} }),
    readNews: async () => [],
    submitRate: vi.fn(async () => 77n),
    postRate: vi.fn(async () => "0xtx"),
    settleDue: vi.fn(async () => []),
    log: () => {},
    ...over,
  };
}
const state = () => ({ lastPosted: null, lastPostedPeriod: null, pendingJump: null, posted: [] as number[] });

describe("tick (rule 2)", () => {
  it("submits RATE first, then posts with that sequence number", async () => {
    const order: string[] = [];
    const d = deps({ submitRate: vi.fn(async () => { order.push("hcs"); return 77n; }), postRate: vi.fn(async () => { order.push("tx"); return "0xtx"; }) });
    const s = state();
    await tick(d, s);
    expect(order).toEqual(["hcs", "tx"]);
    expect(d.postRate).toHaveBeenCalledWith({ period: Math.floor(NOW / 300), aprWad: expect.any(BigInt), jump: false }, 77n);
    expect(s.lastPostedPeriod).toBe(Math.floor(NOW / 300));
    expect(s.posted).toEqual([Math.floor(NOW / 300)]);
  });
  it("takes no action when the HCS submit fails", async () => {
    const d = deps({ submitRate: vi.fn(async () => { throw new Error("BUSY"); }) });
    const s = state();
    await tick(d, s);
    expect(d.postRate).not.toHaveBeenCalled();
    expect(s.lastPostedPeriod).toBeNull();
  });
  it("does not update state when postRate reverts", async () => {
    const d = deps({ postRate: vi.fn(async () => { throw new Error("JumpTooLarge"); }) });
    const s = state();
    await tick(d, s);
    expect(s.lastPostedPeriod).toBeNull();
    expect(s.posted).toEqual([]);
  });
  it("a halted benchmark submits nothing and posts nothing", async () => {
    const d = deps({ demoMode: true, readNews: async () => [{ atS: NOW - 5, msg: { type: "CONTROL", target: "benchmark", action: "halt", ttlS: 900 } as any }] });
    await tick(d, state());
    expect(d.submitRate).not.toHaveBeenCalled();
    expect(d.postRate).not.toHaveBeenCalled();
  });
  it("fewer than 3 venues → DEGRADED RATE is written, no post (fail closed)", async () => {
    const d = deps({ fetchReadings: async () => ({ readings: [r("binance"), r("bybit")], errors: { okx: "timeout" } }) });
    await tick(d, state());
    expect(d.submitRate).toHaveBeenCalledWith(expect.objectContaining({ status: "DEGRADED", aprBenchmark: null }));
    expect(d.postRate).not.toHaveBeenCalled();
  });
  it("ignores NEWS outside demo mode (never reads it)", async () => {
    const readNews = vi.fn(async () => [{ atS: NOW - 5, msg: { type: "CONTROL", target: "benchmark", action: "halt", ttlS: 900 } as any }]);
    const d = deps({ readNews });
    await tick(d, state());
    expect(readNews).not.toHaveBeenCalled();
    expect(d.postRate).toHaveBeenCalled();
  });
});

describe("dry run", () => {
  it("encodes the full RATE message (schema + 1024-byte check) and never touches the network", async () => {
    const lines: [string, Record<string, unknown> | undefined][] = [];
    const io = dryRunIo((e, data) => lines.push([e, data]));
    const d = deps({ ...io });
    const s = state();
    await tick(d, s);
    const rate = lines.find(([e]) => e === "dry_run_rate");
    expect(rate?.[1]?.bytes).toBeGreaterThan(100);
    expect(lines.some(([e]) => e === "dry_run_post")).toBe(true);
  });
  it("a message that fails the schema is an HCS failure: no post", async () => {
    const io = dryRunIo(() => {});
    const d = deps({ ...io, postRate: vi.fn(async () => "x"), fetchReadings: async () => ({ readings: [r("binance"), r("bybit"), r("a-venue-id-longer-than-16")], errors: {} }) });
    await tick(d, state());
    expect(d.postRate).not.toHaveBeenCalled();
  });
});
