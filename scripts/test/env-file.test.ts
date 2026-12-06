import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { mergeEnvFile, readEnvFile } from "../src/env-file";

describe("env-file", () => {
  it("replaces existing keys, appends new ones, keeps comments", () => {
    const p = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "fx-")), ".env.local");
    fs.writeFileSync(p, "# head\nA=1\nB=2\n");
    mergeEnvFile(p, { B: "3", C: "4" });
    expect(fs.readFileSync(p, "utf8")).toBe("# head\nA=1\nB=3\nC=4\n");
    expect(readEnvFile(p)).toEqual({ A: "1", B: "3", C: "4" });
  });
});
