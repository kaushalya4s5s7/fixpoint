import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { readVenueCsv, writeVenueCsv } from "../src/data";

describe("venue CSV", () => {
  it("round-trips exactly", () => {
    const p = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "fx-")), "binance.csv");
    const rows = [{ ts: 1, rate: -0.000123456789, intervalH: 8 }, { ts: 2, rate: 0.0001, intervalH: 4 }];
    writeVenueCsv(p, rows);
    expect(fs.readFileSync(p, "utf8").split("\n")[0]).toBe("ts_s,rate,interval_h");
    expect(readVenueCsv(p)).toEqual(rows);
  });
});
