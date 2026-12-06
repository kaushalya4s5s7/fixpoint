import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Never touch testnet from tests: every launcher is a stub.
vi.mock("@/lib/server/attack-actions", () => ({
  launchHeadline: vi.fn(async () => ({ seq: 1, consensusTs: "100.0", link: "N1" })),
  launchBadVenue: vi.fn(async () => ({ seq: 2, consensusTs: "101.0", link: "N2" })),
  launchKillOracle: vi.fn(async () => ({ seq: 3, consensusTs: "102.0", link: "N3" })),
  resumeOracle: vi.fn(async () => ({ seq: 4, consensusTs: "103.0", link: "N4" })),
  probeOpen: vi.fn(async () => ({ reverted: true, reason: "StaleRate", link: "T", fresh: false })),
  launchOversize: vi.fn(async () => ({ status: "AMOUNT_EXCEEDS_ALLOWANCE", link: "T", requestedUnits: "1" })),
}));
vi.mock("@/lib/server/read", () => ({ readRaw: vi.fn(async () => { throw new Error("no network in tests"); }) }));

const actions = await import("@/lib/server/attack-actions");
const { POST } = await import("@/app/api/attack/[name]/route");
const { GET: OUTCOME } = await import("@/app/api/attack/[name]/outcome/route");

const call = (name: string, opts: { query?: string; token?: string } = {}) =>
  POST(new Request(`http://x/api/attack/${name}${opts.query ?? ""}`, { method: "POST", headers: opts.token ? { "x-attack-token": opts.token } : {} }), { params: Promise.resolve({ name }) });

let clock = 0;
// The guard's cooldown map lives for the module, so each test starts well past every earlier cooldown.
beforeEach(() => { vi.useFakeTimers({ now: (clock += 10_000_000) }); });
afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs(); vi.clearAllMocks(); });

describe("POST /api/attack/[name] (MOCK=1)", () => {
  it("returns a MOCK refusal without calling any launcher", async () => {
    vi.stubEnv("MOCK", "1");
    const p = call("oversize");
    await vi.advanceTimersByTimeAsync(3000);
    const j = await (await p).json();
    expect(j.outcome).toMatchObject({ status: "refused" });
    expect(j.outcome.detail).toMatch(/^MOCK: /);
    expect(actions.launchOversize).not.toHaveBeenCalled();
  });
});

describe("POST /api/attack/[name] (live, launchers stubbed)", () => {
  it("requires the token when ATTACK_TOKEN is set", async () => {
    vi.stubEnv("MOCK", "0");
    vi.stubEnv("ATTACK_TOKEN", "s3cret");
    const r = await call("headline");
    expect(r.status).toBe(429);
    expect((await r.json()).error).toMatch(/token/);
    expect(actions.launchHeadline).not.toHaveBeenCalled();
    const ok = await call("headline", { token: "s3cret" });
    expect((await ok.json()).launched.seq).toBe(1);
  });
  it("enforces a 120 s per-attack cooldown", async () => {
    vi.stubEnv("MOCK", "0");
    vi.stubEnv("ATTACK_TOKEN", "");
    expect((await call("bad-venue")).status).toBe(200);
    const again = await call("bad-venue");
    expect(again.status).toBe(429);
    expect((await again.json()).error).toMatch(/cooldown/);
    vi.advanceTimersByTime(120_001);
    expect((await call("bad-venue")).status).toBe(200);
    expect(actions.launchBadVenue).toHaveBeenCalledTimes(2);
  });
  it("kill-oracle follow-up steps skip the cooldown and map the probe to an outcome", async () => {
    vi.stubEnv("MOCK", "0");
    vi.stubEnv("ATTACK_TOKEN", "");
    expect((await (await call("kill-oracle")).json()).launched.seq).toBe(3);
    const probe = await (await call("kill-oracle", { query: "?step=probe" })).json();
    expect(probe.outcome.status).toBe("refused");
    expect((await (await call("kill-oracle", { query: "?step=resume" })).json()).launched.seq).toBe(4);
  });
  it("oversize returns the network status as the outcome", async () => {
    vi.stubEnv("MOCK", "0");
    vi.stubEnv("ATTACK_TOKEN", "");
    const j = await (await call("oversize")).json();
    expect(j.outcome).toMatchObject({ status: "refused", detail: expect.stringMatching(/AMOUNT_EXCEEDS_ALLOWANCE/) });
  });
  it("kill-oracle steps still need the token, are rate-limited, and only probe/resume exist", async () => {
    vi.stubEnv("MOCK", "0");
    vi.stubEnv("ATTACK_TOKEN", "s3cret");
    expect((await call("kill-oracle", { query: "?step=probe" })).status).toBe(429);
    expect(actions.probeOpen).not.toHaveBeenCalled();
    expect((await call("kill-oracle", { query: "?step=probe", token: "s3cret" })).status).toBe(200);
    expect((await call("kill-oracle", { query: "?step=probe", token: "s3cret" })).status).toBe(429);
    expect(actions.probeOpen).toHaveBeenCalledTimes(1);
    expect((await call("kill-oracle", { query: "?step=bogus", token: "s3cret" })).status).toBe(400);
    expect((await call("headline", { query: "?step=probe", token: "s3cret" })).status).toBe(400);
  });
  it("unknown attack is 404", async () => {
    vi.stubEnv("MOCK", "0");
    vi.stubEnv("ATTACK_TOKEN", "");
    expect((await call("nope")).status).toBe(404);
  });
});

describe("GET /api/attack/[name]/outcome", () => {
  it("is pending in mock mode or without a launch timestamp", async () => {
    vi.stubEnv("MOCK", "1");
    const r = await OUTCOME(new Request("http://x/api/attack/headline/outcome?since=1.0"), { params: Promise.resolve({ name: "headline" }) });
    expect((await r.json()).status).toBe("pending");
  });
  it("stays pending (keeps the UI polling) when the mirror read fails", async () => {
    vi.stubEnv("MOCK", "0");
    const r = await OUTCOME(new Request("http://x/api/attack/headline/outcome?since=1.0"), { params: Promise.resolve({ name: "headline" }) });
    expect(r.status).toBe(200);
    expect(await r.json()).toMatchObject({ status: "pending", detail: expect.stringMatching(/mirror read failed/) });
  });
});
