import { afterEach, describe, expect, it, vi } from "vitest";
import { mockRaw } from "@/lib/mock";

const readRaw = vi.fn();
vi.mock("@/lib/server/read", () => ({ readRaw: () => readRaw() }));
const { GET } = await import("@/app/api/feed/route");

afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); readRaw.mockReset(); });

describe("GET /api/feed", () => {
  it("mock mode is never cached", async () => {
    vi.stubEnv("MOCK", "1");
    const r = await GET();
    expect(r.headers.get("cache-control")).toBe("no-store");
    expect((await r.json()).mock).toBe(true);
  });
  it("live mode lets the CDN absorb polling for a few seconds", async () => {
    vi.stubEnv("MOCK", "0");
    readRaw.mockResolvedValue(mockRaw(1_796_542_000));
    const r = await GET();
    expect(r.headers.get("cache-control")).toBe("public, s-maxage=3, stale-while-revalidate=5");
    expect((await r.json()).mock).toBe(false);
  });
  it("a read failure is logged server-side and answered with a generic 502", async () => {
    vi.stubEnv("MOCK", "0");
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    readRaw.mockRejectedValue(new Error("invalid config for dashboard: HEDGER_KEY: expected 32-byte hex key"));
    const r = await GET();
    expect(r.status).toBe(502);
    expect(await r.json()).toEqual({ error: "feed read failed; see server logs" });
    expect(err).toHaveBeenCalled();
  });
});
