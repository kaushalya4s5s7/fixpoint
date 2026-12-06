import { describe, expect, it } from "vitest";
import * as q from "../src/index";

describe("frozen quant surface", () => {
  it("exports every function in spec §5.2 + D14", () => {
    for (const name of ["mulberry32", "ouFit", "ouFitFull", "ouForecastAvg", "swapTheo", "rollingSum", "cvarUpper", "cvarLower", "premium",
      "quantileUpper", "stressMove", "simulateFloatingSums", "chooseHedgeRatio", "applyHedgerPerception", "avellanedaStoikov",
      "applyPerception", "buildQuotes", "median", "computeBenchmark"]) {
      expect(typeof (q as Record<string, unknown>)[name]).toBe("function");
    }
  });
});
