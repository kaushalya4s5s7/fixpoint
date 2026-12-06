import { describe, expect, it } from "vitest";
import { simulateFloatingSums } from "../src/index";
import { cases, closeArr } from "./parity";

describe.each(cases.filter((c) => c.sims_n12_p200_s7))("sim parity: $name", (c) => {
  it("200 paths × 12 periods, seed 7, block 4, lookback 540", () => {
    closeArr(simulateFloatingSums({ history: c.input, n: 12, paths: 200, seed: 7, block: 4, lookback: 540 }), c.sims_n12_p200_s7, "sums");
  });
});

describe("sim properties", () => {
  const h = cases[0]!.input as number[];
  it("is deterministic per seed and differs across seeds", () => {
    const a = simulateFloatingSums({ history: h, n: 12, paths: 50, seed: 1 });
    expect(simulateFloatingSums({ history: h, n: 12, paths: 50, seed: 1 })).toEqual(a);
    expect(simulateFloatingSums({ history: h, n: 12, paths: 50, seed: 2 })).not.toEqual(a);
  });
  it("throws on NaN in the history instead of returning NaN sums (I1)", () => {
    const bad = [...h.slice(0, 100), Number.NaN, ...h.slice(101)];
    expect(() => simulateFloatingSums({ history: bad, n: 12, paths: 10, seed: 1 })).toThrow(/non-finite/);
  });
  it("throws when residuals are fewer than the block", () => {
    expect(() => simulateFloatingSums({ history: [0.1, 0.2, 0.15, 0.12], n: 3, paths: 1, seed: 1, block: 4 })).toThrow();
  });
});
