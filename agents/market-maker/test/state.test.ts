import { describe, expect, it } from "vitest";
import { assembleHistory, isFresh, recentHeadlines } from "../src/state";

describe("state helpers", () => {
  it("prepends seed history (D22) to the live period series", () => {
    expect(assembleHistory([0.1, 0.2], [{ period: 5, apr: 0.3 }, { period: 7, apr: 0.4 }])).toEqual([0.1, 0.2, 0.3, 0.4]);
  });
  it("is fresh only if the chain says so AND the latest RATE is younger than maxDataAgeS", () => {
    expect(isFresh({ chainFresh: true, latestRateAtS: 1000, nowS: 1100, maxDataAgeS: 120 })).toBe(true);
    expect(isFresh({ chainFresh: true, latestRateAtS: 1000, nowS: 1200, maxDataAgeS: 120 })).toBe(false);
    expect(isFresh({ chainFresh: false, latestRateAtS: 1000, nowS: 1001, maxDataAgeS: 120 })).toBe(false);
    expect(isFresh({ chainFresh: true, latestRateAtS: null, nowS: 1001, maxDataAgeS: 120 })).toBe(false);
  });
  it("keeps the newest N headlines inside the window, trimmed", () => {
    const h = [{ atS: 100, text: "old" }, { atS: 950, text: "a".repeat(400) }, { atS: 990, text: "new" }];
    expect(recentHeadlines(h, 1000, 600, 5)).toEqual(["a".repeat(280), "new"]);
  });
  it("never includes a headline from the future (replay look-ahead guard)", () => {
    expect(recentHeadlines([{ atS: 990, text: "past" }, { atS: 1001, text: "future" }], 1000, 600, 5)).toEqual(["past"]);
  });
});
