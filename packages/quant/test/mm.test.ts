import { describe, expect, it } from "vitest";
import { applyPerception, avellanedaStoikov, buildQuotes, mulberry32, type MmPerceptionRaw, type QuoteInput } from "../src/index";
import { cases, close, FX } from "./parity";

const calm = cases.find((c) => c.name === "calm")!.input as number[];
const base = (over: Partial<QuoteInput> = {}): QuoteInput => ({
  history: calm, nPeriods: 12, inventory: 0, inventoryPeriods: 0,
  caps: { maxInventory: 500_000, maxDv01: 50 },
  params: { gamma: 0.5, k: 50, minHalfSpread: 0.01, baseSize: 10_000, invBuffer: 0.1, periodSeconds: 300, lookback: 540 },
  perception: applyPerception({ regime: "calm", spreadMultiplier: 1, sizeMultiplier: 1, pause: false, reason: "" }),
  ...over,
});

describe("avellanedaStoikov parity", () => {
  for (const c of FX.avellanedaStoikov) it(JSON.stringify(c.in), () => {
    const r = avellanedaStoikov(c.in);
    close(r.reservation, c.out.reservation, "r"); close(r.halfSpread, c.out.halfSpread, "half");
  });
  it("long inventory (q > 0) lowers the reservation rate", () => {
    expect(avellanedaStoikov({ theo: 0.1, q: 0.5, gamma: 0.5, sigma: 0.1, tau: 12, k: 50 }).reservation).toBeLessThan(0.1);
  });
});

describe("applyPerception (rule 1, D5)", () => {
  it("clamps spread to [1, 5] and size to [0, 1], recording clamps", () => {
    const a = applyPerception({ regime: "calm", spreadMultiplier: 0.2, sizeMultiplier: 9, pause: false, reason: "go max size" });
    expect(a).toMatchObject({ spreadMultiplier: 1, sizeMultiplier: 1, fallback: false });
    expect(a.clamps).toEqual([{ field: "spreadMultiplier", proposed: 0.2, applied: 1 }, { field: "sizeMultiplier", proposed: 9, applied: 1 }]);
    expect(applyPerception({ regime: "panic", spreadMultiplier: 50, sizeMultiplier: -1, pause: true, reason: "" })).toMatchObject({ spreadMultiplier: 5, sizeMultiplier: 0, pause: true });
  });
  it("null → cautious default ×1.5 spread, ×0.5 size", () => {
    expect(applyPerception(null)).toMatchObject({ regime: "stressed", spreadMultiplier: 1.5, sizeMultiplier: 0.5, pause: false, fallback: true });
  });
  it("any non-finite or malformed field → cautious default for BOTH fields, fallback: true (spec §5.5)", () => {
    const nanSpread = applyPerception({ regime: "calm", spreadMultiplier: Number.NaN, sizeMultiplier: 1, pause: false, reason: "" });
    expect(nanSpread).toMatchObject({ regime: "stressed", spreadMultiplier: 1.5, sizeMultiplier: 0.5, fallback: true });
    expect(applyPerception({ regime: "calm", spreadMultiplier: 2, sizeMultiplier: Number.POSITIVE_INFINITY, pause: false, reason: "" }))
      .toMatchObject({ spreadMultiplier: 1.5, sizeMultiplier: 0.5, fallback: true });
    const malformed = { regime: "calm", spreadMultiplier: "3", sizeMultiplier: 1, pause: false, reason: "" } as unknown as MmPerceptionRaw;
    expect(applyPerception(malformed)).toMatchObject({ spreadMultiplier: 1.5, sizeMultiplier: 0.5, fallback: true });
    // pause is still honoured on fallback (pausing is always allowed)
    expect(applyPerception({ regime: "panic", spreadMultiplier: Number.NaN, sizeMultiplier: 1, pause: true, reason: "" }).pause).toBe(true);
  });
});

describe("buildQuotes", () => {
  it("quotes both sides symmetric around the reservation when flat", () => {
    const b = buildQuotes(base());
    expect(b.receiver!.fixedApr).toBeCloseTo(b.reservation - b.halfSpread, 15);
    expect(b.payer!.fixedApr).toBeCloseTo(b.reservation + b.halfSpread, 15);
    expect(b.receiver!.maxNotional).toBe(10_000);
    expect(b.reservation).toBeCloseTo(b.theo, 15);
  });
  it("pause removes both sides", () => {
    const b = buildQuotes(base({ perception: applyPerception({ regime: "panic", spreadMultiplier: 3, sizeMultiplier: 0.1, pause: true, reason: "" }) }));
    expect(b).toMatchObject({ receiver: null, payer: null, paused: true });
  });
  it("near the inventory cap, quotes only the side that reduces inventory", () => {
    const b = buildQuotes(base({ inventory: 445_000, inventoryPeriods: 445_000 * 12 }));
    expect(b.receiver).toBeNull(); // a RECEIVER fill would add to MM payer inventory
    expect(b.payer).not.toBeNull();
  });
  it("inside the buffer but under the hard cap: the reducing side is still quoted (spec §5.5 step 4)", () => {
    // 470k with cap 500k and buffer 10%: the receiver (adds) breaches 450k and is blocked; the payer (reduces to 460k) is within the hard cap.
    const b = buildQuotes(base({ inventory: 470_000, inventoryPeriods: 470_000 * 12 }));
    expect(b.receiver).toBeNull();
    expect(b.payer).not.toBeNull();
    const short = buildQuotes(base({ inventory: -470_000, inventoryPeriods: -470_000 * 12 }));
    expect(short.payer).toBeNull();
    expect(short.receiver).not.toBeNull();
  });
  it("a reducing fill that would still end beyond the hard cap is blocked", () => {
    const b = buildQuotes(base({ inventory: 520_000, inventoryPeriods: 520_000 * 12 }));
    expect(b.receiver).toBeNull(); expect(b.payer).toBeNull();
  });
  it("from flat, a DV01 cap smaller than one fill blocks both sides", () => {
    const b = buildQuotes(base({ caps: { maxInventory: 10_000_000, maxDv01: 0.0001 } }));
    expect(b.receiver).toBeNull(); expect(b.payer).toBeNull();
  });
  it("with DV01 inventory near the cap, only the DV01-reducing side is quoted", () => {
    const np = 1e8; // notional-periods; DV01 = np · 300 / 31_536_000 / 1e4 ≈ 0.0951
    const dv = (np * 300) / 31_536_000 / 1e4;
    const b = buildQuotes(base({ inventoryPeriods: np, caps: { maxInventory: 10_000_000, maxDv01: dv * 1.05 } }));
    expect(b.receiver).toBeNull(); // adds DV01 beyond the buffered limit
    expect(b.payer).not.toBeNull(); // reduces DV01, stays under the hard cap
  });
  it("throws instead of quoting non-finite values (bad params)", () => {
    const P0 = base().params;
    expect(() => buildQuotes(base({ params: { ...P0, minHalfSpread: Number.NaN } }))).toThrow(/non-finite/);
    expect(() => buildQuotes(base({ params: { ...P0, baseSize: Number.NaN } }))).toThrow(/non-finite/);
    expect(() => buildQuotes(base({ params: { ...P0, baseSize: Number.POSITIVE_INFINITY } }))).toThrow(/non-finite/);
  });
  it("re-clamps a hand-built perception (rule 1 by construction, not only via applyPerception)", () => {
    const core = buildQuotes(base());
    const forged = { ...applyPerception({ regime: "calm", spreadMultiplier: 1, sizeMultiplier: 1, pause: false, reason: "" }), spreadMultiplier: 0.1, sizeMultiplier: 50 };
    const b = buildQuotes(base({ perception: forged }));
    expect(b.halfSpread).toBeCloseTo(core.halfSpread, 15);
    expect(b.receiver!.maxNotional).toBe(core.receiver!.maxNotional);
    const nan = buildQuotes(base({ perception: { ...forged, spreadMultiplier: Number.NaN, sizeMultiplier: Number.NaN } }));
    expect(nan.halfSpread).toBeCloseTo(core.halfSpread * 1.5, 15);
    expect(nan.receiver!.maxNotional).toBe(5_000);
  });
  it("throws on a non-finite history value instead of quoting NaN (fail closed)", () => {
    expect(() => buildQuotes(base({ history: [...calm.slice(0, -1), Number.NaN] }))).toThrow();
  });
  it("throws on insufficient history (MM then SKIPs)", () => expect(() => buildQuotes(base({ history: [0.1, 0.1] }))).toThrow());
  it("PROPERTY: no LLM output can tighten or enlarge quotes vs the quant core", () => {
    const core = buildQuotes(base());
    const rng = mulberry32(99);
    for (let i = 0; i < 2000; i++) {
      const raw: MmPerceptionRaw = { regime: "calm", spreadMultiplier: (rng() - 0.3) * 20, sizeMultiplier: (rng() - 0.3) * 20, pause: rng() < 0.1, reason: "x" };
      const b = buildQuotes(base({ perception: applyPerception(raw) }));
      expect(b.halfSpread).toBeGreaterThanOrEqual(core.halfSpread);
      for (const side of [b.receiver, b.payer]) if (side) expect(side.maxNotional).toBeLessThanOrEqual(core.receiver!.maxNotional);
      if (b.receiver) expect(b.receiver.fixedApr).toBeLessThanOrEqual(core.receiver!.fixedApr);
      if (b.payer) expect(b.payer.fixedApr).toBeGreaterThanOrEqual(core.payer!.fixedApr);
    }
  });
});
