import { afterEach, describe, expect, it, vi } from "vitest";
import { checkToken, newsCooldown, takeCooldown } from "@/lib/server/guard";

const req = (token?: string) => new Request("http://x", { method: "POST", headers: token === undefined ? {} : { "x-attack-token": token } });
afterEach(() => vi.unstubAllEnvs());

describe("checkToken", () => {
  it("disables attacks when ATTACK_TOKEN is unset or blank", () => {
    vi.stubEnv("ATTACK_TOKEN", "");
    expect(checkToken(req("anything"))).toEqual({ status: 403, error: "attacks disabled: ATTACK_TOKEN not set" });
  });
  it("401 for a missing or wrong token (including a different length)", () => {
    vi.stubEnv("ATTACK_TOKEN", "s3cret");
    expect(checkToken(req())?.status).toBe(401);
    expect(checkToken(req("s3creT"))?.status).toBe(401);
    expect(checkToken(req("s3cret-longer"))?.status).toBe(401);
  });
  it("passes the right token", () => {
    vi.stubEnv("ATTACK_TOKEN", "s3cret");
    expect(checkToken(req("s3cret"))).toBeNull();
  });
});

describe("takeCooldown", () => {
  it("allows once per 120 s per key", () => {
    expect(takeCooldown("k1", 1_000_000)).toBeNull();
    expect(takeCooldown("k1", 1_000_000 + 119_000)?.status).toBe(429);
    expect(takeCooldown("k2", 1_000_000 + 119_000)).toBeNull();
    expect(takeCooldown("k1", 1_000_000 + 120_001)).toBeNull();
  });
});

describe("newsCooldown (shared across instances via the NEWS topic)", () => {
  it("refuses when the latest NEWS is less than 120 s old", () => {
    expect(newsCooldown("1000.500000000", 1_100_000)?.status).toBe(429);
    expect(newsCooldown("1000.500000000", 1_100_000)?.error).toMatch(/another attack ran 99 s ago/);
  });
  it("allows when the latest NEWS is older, or there is none", () => {
    expect(newsCooldown("1000.0", 1_121_000)).toBeNull();
    expect(newsCooldown(null, 1_121_000)).toBeNull();
  });
});
