import { describe, expect, it } from "vitest";
import { InsufficientHistoryError, mulberry32, ouFit, ouFitFull, ouForecastAvg, swapTheo } from "../src/index";
import { cases, close, closeArr, FX } from "./parity";

describe("mulberry32 parity", () => {
  for (const [seed, expected] of Object.entries(FX.mulberry32 as Record<string, number[]>)) {
    it(`seed ${seed}`, () => {
      const r = mulberry32(Number(seed));
      expect(Array.from({ length: 10 }, () => r())).toEqual(expected); // bit-exact
    });
  }
});

// "flat" (constant 0.1) is a rounding-sensitive canary: its x-variance is ~1e-33 rather than 0, so b lands on the
// 0.995 clip only because TS and numpy happen to round the mean the same way. If it ever breaks on a toolchain bump,
// relax only its b (and dependent mu/a) assertion; "flat_exact" (0.125, var == 0 exactly, b == 0) must keep passing.
describe.each(cases)("OU parity: $name", (c) => {
  it("ouFit matches hedges.ou_fit", () => {
    const f = ouFit(c.input);
    close(f.mu, c.ouFit.mu, "mu"); close(f.b, c.ouFit.b, "b"); close(f.sigma, c.ouFit.sigma, "sigma");
  });
  it("ouFitFull gives a and residuals", () => {
    const f = ouFitFull(c.input);
    close(f.a, c.ouFitFull.a, "a"); closeArr(f.resid, c.ouFitFull.resid, "resid");
  });
  it("ouForecastAvg matches for n = 1, 12, 90", () => {
    for (const n of [1, 12, 90]) close(ouForecastAvg(c.input.at(-1), c.ouFit.mu, c.ouFit.b, n), c.ouForecastAvg[String(n)], `n=${n}`);
  });
  it("swapTheo matches swap_rate with zero spread", () => {
    close(swapTheo(c.input, 12, 540), c.swapTheo.n12_lb540, "n12");
    close(swapTheo(c.input, 90, 100), c.swapTheo.n90_lb100, "n90");
  });
});

describe("degenerate series", () => {
  it("alternating → b clipped to 0; flat_exact → b exactly 0; three points accepted", () => {
    const by = (n: string) => cases.find((c) => c.name === n)!;
    expect(ouFit(by("alternating").input).b).toBe(0);
    expect(ouFit(by("flat_exact").input).b).toBe(0);
    expect(by("three").input.length).toBe(3);
  });
});

describe("fail closed on short history", () => {
  it("throws InsufficientHistoryError below 3 points", () => {
    expect(() => ouFit([0.1, 0.2])).toThrow(InsufficientHistoryError);
    expect(() => swapTheo([0.1], 12)).toThrow(InsufficientHistoryError);
  });
});

describe("fail closed on non-finite history", () => {
  it("ouFit / ouFitFull / swapTheo throw on NaN or Infinity in the history", () => {
    for (const bad of [Number.NaN, Number.POSITIVE_INFINITY]) {
      const h = [0.1, 0.12, bad, 0.11, 0.09];
      expect(() => ouFitFull(h)).toThrow(/non-finite/);
      expect(() => ouFit(h)).toThrow(/non-finite/);
      expect(() => swapTheo(h, 12)).toThrow(/non-finite/);
    }
  });
});
