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
  it("writes the file owner-only (0600), including an existing world-readable file", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "fx-"));
    const fresh = path.join(dir, "new.env");
    mergeEnvFile(fresh, { A: "1" });
    expect(fs.statSync(fresh).mode & 0o777).toBe(0o600);
    const old = path.join(dir, "old.env");
    fs.writeFileSync(old, "A=1\n", { mode: 0o644 });
    fs.chmodSync(old, 0o644);
    mergeEnvFile(old, { B: "2" });
    expect(fs.statSync(old).mode & 0o777).toBe(0o600);
  });
  it("strips CRLF line endings when reading and merging", () => {
    const p = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "fx-")), ".env.local");
    fs.writeFileSync(p, "A=1\r\nB=2\r\n");
    expect(readEnvFile(p)).toEqual({ A: "1", B: "2" });
    mergeEnvFile(p, { B: "3" });
    expect(readEnvFile(p)).toEqual({ A: "1", B: "3" });
  });
});
