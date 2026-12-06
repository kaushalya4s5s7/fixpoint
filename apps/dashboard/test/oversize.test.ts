import { afterEach, describe, expect, it, vi } from "vitest";

// Nothing here reaches testnet: config, the SDK client and the transfer are all stubs, and the mirror is a fake fetch.
const transfers: { approved: [string, number][]; plain: [string, number][]; executed: boolean }[] = [];
vi.mock("@hashgraph/sdk", async (orig) => {
  const real = await orig<typeof import("@hashgraph/sdk")>();
  class FakeTransfer {
    rec = { approved: [] as [string, number][], plain: [] as [string, number][], executed: false };
    constructor() { transfers.push(this.rec); }
    addApprovedTokenTransfer(_t: unknown, a: { toString(): string }, n: number) { this.rec.approved.push([a.toString(), n]); return this; }
    addTokenTransfer(_t: unknown, a: { toString(): string }, n: number) { this.rec.plain.push([a.toString(), n]); return this; }
    async execute() {
      this.rec.executed = true;
      return { transactionId: { toString: () => "0.0.20@1796542000.000000001" }, getReceipt: async () => ({ status: { toString: () => "AMOUNT_EXCEEDS_ALLOWANCE" } }) };
    }
  }
  return { ...real, TransferTransaction: FakeTransfer };
});
vi.mock("@fixpoint/shared", async (orig) => ({ ...(await orig<object>()), hederaClient: vi.fn(() => ({ close: vi.fn() })) }));
vi.mock("@/lib/server/env", () => ({
  isMock: () => false,
  cfg: () => ({ MIRROR_URL: "https://m", TREASURY_ID: "0.0.10", HEDGER_ID: "0.0.20", HEDGER_KEY: "k", FUSD_TOKEN_ID: "0.0.30" }),
}));

const { launchOversize } = await import("@/lib/server/attack-actions");
const shared = await import("@fixpoint/shared");

const json = (body: unknown, ok = true) => ({ ok, status: ok ? 200 : 503, json: async () => body }) as Response;
const mirror = (allowance: Response, balance: Response) => vi.fn(async (url: string) => (url.includes("/allowances/tokens") ? allowance : balance)) as unknown as typeof fetch;
const ALLOW = (amount: number) => json({ allowances: [{ amount, amount_granted: 100_000_000_000, spender: "0.0.20", token_id: "0.0.30" }] });
const BAL = (balance: number) => json({ tokens: [{ token_id: "0.0.30", balance }] });

afterEach(() => { transfers.length = 0; vi.clearAllMocks(); });

describe("launchOversize fails closed", () => {
  it("sends nothing if the allowance read fails", async () => {
    await expect(launchOversize(mirror(json({}, false), BAL(1e12)))).rejects.toThrow(/allowance/);
    expect(transfers).toHaveLength(0);
    expect(shared.hederaClient).not.toHaveBeenCalled();
  });
  it("sends nothing if there is no allowance row", async () => {
    await expect(launchOversize(mirror(json({ allowances: [] }), BAL(1e12)))).rejects.toThrow(/no fUSD allowance/);
    expect(transfers).toHaveLength(0);
  });
  it("sends nothing if the treasury balance read fails", async () => {
    await expect(launchOversize(mirror(ALLOW(5_000_000_000), json({}, false)))).rejects.toThrow(/balance/);
    expect(transfers).toHaveLength(0);
  });
  it("sends nothing if the treasury could not cover the amount (the balance, not the allowance, would refuse)", async () => {
    await expect(launchOversize(mirror(ALLOW(5_000_000_000), BAL(5_999_999_999)))).rejects.toThrow(/treasury balance/);
    expect(transfers).toHaveLength(0);
  });
});

describe("launchOversize happy path", () => {
  it("pulls remaining + 1000 fUSD from the treasury to the hedger", async () => {
    const o = await launchOversize(mirror(ALLOW(5_000_000_000), BAL(6_000_000_000)));
    expect(transfers).toHaveLength(1);
    expect(transfers[0]).toEqual({ approved: [["0.0.10", -6_000_000_000]], plain: [["0.0.20", 6_000_000_000]], executed: true });
    expect(o).toMatchObject({ status: "AMOUNT_EXCEEDS_ALLOWANCE", requestedUnits: "6000000000" });
  });
});
