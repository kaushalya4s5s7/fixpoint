import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Never touch testnet from tests: every launcher and the NEWS read are stubs.
vi.mock("@/lib/server/attack-actions", () => ({
  launchHeadline: vi.fn(async () => ({ seq: 1, consensusTs: "100.0", link: "N1" })),
  launchBadVenue: vi.fn(async () => ({ seq: 2, consensusTs: "101.0", link: "N2" })),
  launchKillOracle: vi.fn(async () => ({ seq: 3, consensusTs: "102.0", link: "N3" })),
  resumeOracle: vi.fn(async () => ({ seq: 4, consensusTs: "103.0", link: "N4" })),
  probeOpen: vi.fn(async () => ({ reverted: true, reason: "StaleRate", link: "T", fresh: false })),
  launchOversize: vi.fn(async () => ({ status: "AMOUNT_EXCEEDS_ALLOWANCE", link: "T", requestedUnits: "1" })),
  latestNewsTs: vi.fn(async () => null),
}));
vi.mock("@/lib/server/read", () => ({ readRaw: vi.fn(async () => { throw new Error("no network in tests"); }) }));

const actions = await import("@/lib/server/attack-actions");
const { POST } = await import("@/app/api/attack/[name]/route");
const { GET: OUTCOME } = await import("@/app/api/attack/[name]/outcome/route");

const TOKEN = "s3cret";
const call = (name: string, opts: { query?: string; token?: string | null } = {}) => {
  const token = opts.token === undefined ? TOKEN : opts.token;
  return POST(new Request(`http://x/api/attack/${name}${opts.query ?? ""}`, { method: "POST", headers: token ? { "x-attack-token": token } : {} }), { params: Promise.resolve({ name }) });
};

let clock = 0;
// The per-instance cooldown map lives for the module, so each test starts well past every earlier cooldown.
beforeEach(() => {
  vi.useFakeTimers({ now: (clock += 10_000_000) });
  vi.stubEnv("MOCK", "0");
  vi.stubEnv("ATTACK_TOKEN", TOKEN);
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs(); vi.clearAllMocks(); vi.restoreAllMocks(); });

describe("POST /api/attack/[name] (MOCK=1)", () => {
  it("returns a MOCK refusal without calling any launcher", async () => {
    vi.stubEnv("MOCK", "1");
    const p = call("oversize", { token: null });
    await vi.advanceTimersByTimeAsync(3000);
    const j = await (await p).json();
    expect(j.outcome).toMatchObject({ status: "refused" });
    expect(j.outcome.detail).toMatch(/^MOCK: /);
    expect(actions.launchOversize).not.toHaveBeenCalled();
  });
});

describe("POST /api/attack/[name] (live, launchers stubbed)", () => {
  it("rejects an unknown attack name before the token or cooldown checks", async () => {
    const r = await call("nope", { token: null });
    expect(r.status).toBe(404);
    expect(actions.latestNewsTs).not.toHaveBeenCalled();
  });
  it("is disabled (403) when ATTACK_TOKEN is not set", async () => {
    vi.stubEnv("ATTACK_TOKEN", "");
    const r = await call("headline");
    expect(r.status).toBe(403);
    expect((await r.json()).error).toBe("attacks disabled: ATTACK_TOKEN not set");
    expect(actions.launchHeadline).not.toHaveBeenCalled();
  });
  it("401 for a missing or wrong token", async () => {
    expect((await call("headline", { token: null })).status).toBe(401);
    expect((await call("headline", { token: "nope" })).status).toBe(401);
    expect(actions.launchHeadline).not.toHaveBeenCalled();
    expect((await (await call("headline")).json()).launched.seq).toBe(1);
  });
  it("enforces the 120 s per-instance cooldown (429)", async () => {
    expect((await call("bad-venue")).status).toBe(200);
    const again = await call("bad-venue");
    expect(again.status).toBe(429);
    expect((await again.json()).error).toMatch(/cooldown/);
    vi.advanceTimersByTime(120_001);
    expect((await call("bad-venue")).status).toBe(200);
    expect(actions.launchBadVenue).toHaveBeenCalledTimes(2);
  });
  it("enforces the cross-instance cooldown from the latest NEWS message before any NEWS post or hedger tx", async () => {
    vi.mocked(actions.latestNewsTs).mockResolvedValue(String(Date.now() / 1000 - 30));
    for (const [name, query] of [["headline", ""], ["bad-venue", ""], ["oversize", ""], ["kill-oracle", ""]] as const) {
      const r = await call(name, { query });
      expect(r.status).toBe(429);
      expect((await r.json()).error).toMatch(/another attack ran 30 s ago/);
    }
    expect(actions.launchHeadline).not.toHaveBeenCalled();
    expect(actions.launchOversize).not.toHaveBeenCalled();
    // probe and resume are exempt: they follow our own halt, which is itself the most recent NEWS. A 429 on the probe
    // would lose the outcome against an already-stale contract; a 429 on resume would leave the benchmark halted.
    const probe = await call("kill-oracle", { query: "?step=probe" });
    expect(probe.status).toBe(200);
    expect((await probe.json()).outcome.status).toBe("refused");
    expect((await (await call("kill-oracle", { query: "?step=resume" })).json()).launched.seq).toBe(4);
  });
  it("exempt steps still need the token and keep their own per-instance cooldown", async () => {
    vi.mocked(actions.latestNewsTs).mockResolvedValue(String(Date.now() / 1000 - 30));
    expect((await call("kill-oracle", { query: "?step=probe", token: null })).status).toBe(401);
    expect((await call("kill-oracle", { query: "?step=probe" })).status).toBe(200);
    expect((await call("kill-oracle", { query: "?step=probe" })).status).toBe(429);
    expect(actions.probeOpen).toHaveBeenCalledTimes(1);
    expect(actions.latestNewsTs).not.toHaveBeenCalled();
  });
  it("fails closed when the NEWS cooldown cannot be read", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.mocked(actions.latestNewsTs).mockRejectedValue(new Error("mirror 503 secret-ish detail"));
    const r = await call("headline");
    expect(r.status).toBe(502);
    expect(JSON.stringify(await r.json())).not.toMatch(/secret-ish/);
    expect(actions.launchHeadline).not.toHaveBeenCalled();
  });
  it("kill-oracle steps need the token, have their own cooldown keys, and only probe/resume exist", async () => {
    expect((await (await call("kill-oracle")).json()).launched.seq).toBe(3);
    expect((await call("kill-oracle", { query: "?step=probe", token: null })).status).toBe(401);
    const probe = await (await call("kill-oracle", { query: "?step=probe" })).json();
    expect(probe.outcome.status).toBe("refused");
    expect((await call("kill-oracle", { query: "?step=probe" })).status).toBe(429);
    expect(actions.probeOpen).toHaveBeenCalledTimes(1);
    expect((await (await call("kill-oracle", { query: "?step=resume" })).json()).launched.seq).toBe(4);
    expect((await call("kill-oracle", { query: "?step=bogus" })).status).toBe(400);
    expect((await call("headline", { query: "?step=probe" })).status).toBe(400);
  });
  it("oversize returns the network status as the outcome", async () => {
    const j = await (await call("oversize")).json();
    expect(j.outcome).toMatchObject({ status: "refused", detail: expect.stringMatching(/AMOUNT_EXCEEDS_ALLOWANCE/) });
  });
  it("a launcher failure is logged server-side and answered with a generic 502", async () => {
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    vi.mocked(actions.launchHeadline).mockRejectedValueOnce(new Error("INVALID_SIGNATURE at node 0.0.3 with internal detail"));
    const r = await call("headline");
    expect(r.status).toBe(502);
    expect(await r.json()).toEqual({ error: "attack failed; see server logs" });
    expect(err).toHaveBeenCalled();
  });
});

describe("GET /api/attack/[name]/outcome", () => {
  it("is pending in mock mode or without a launch timestamp", async () => {
    vi.stubEnv("MOCK", "1");
    const r = await OUTCOME(new Request("http://x/api/attack/headline/outcome?since=1.0"), { params: Promise.resolve({ name: "headline" }) });
    expect((await r.json()).status).toBe("pending");
  });
  it("stays pending (keeps the UI polling) when the mirror read fails, without leaking the error", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const r = await OUTCOME(new Request("http://x/api/attack/headline/outcome?since=1.0"), { params: Promise.resolve({ name: "headline" }) });
    expect(r.status).toBe(200);
    const j = await r.json();
    expect(j).toMatchObject({ status: "pending", detail: expect.stringMatching(/mirror read failed/) });
    expect(j.detail).not.toMatch(/no network in tests/);
  });
});
