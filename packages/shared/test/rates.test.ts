import { describe, expect, it } from "vitest";
import { periodSeries } from "../src/rates";
import type { RateMsg } from "../src/schemas";

const r = (period: number, apr: number | null, status: RateMsg["status"], ts = "1.0"): { msg: RateMsg; consensusTs: string } =>
  ({ consensusTs: ts, msg: { v: 1, ts: 0, nonce: "n", kind: "RATE", agent: "benchmark", period, aprBenchmark: apr, venues: [], status } });

describe("periodSeries", () => {
  it("takes the first OK/JUMP_CONFIRMED message per period, ascending, skipping missing periods", () => {
    const s = periodSeries([r(3, 0.1, "OK"), r(3, 0.2, "OK"), r(1, 0.05, "OK"), r(2, null, "DEGRADED"), r(4, 0.9, "JUMP_PENDING"), r(4, 0.9, "JUMP_CONFIRMED")]);
    expect(s).toEqual([{ period: 1, apr: 0.05 }, { period: 3, apr: 0.1 }, { period: 4, apr: 0.9 }]);
  });
});
