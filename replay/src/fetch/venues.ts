import type { VenueRow } from "../types";

type Print = { ts: number; rate: number };
const asc = (xs: Print[]) => xs.sort((a, b) => a.ts - b.ts);
const sec = (ms: number | string) => Math.floor(Number(ms) / 1000);

export function parseBinanceHistory(body: unknown): Print[] {
  if (!Array.isArray(body)) throw new Error(`binance: unexpected body ${JSON.stringify(body).slice(0, 120)}`);
  return asc(body.map((r: any) => ({ ts: sec(r.fundingTime), rate: Number(r.fundingRate) })));
}
export function parseBybitHistory(body: any): Print[] {
  if (body?.retCode !== 0) throw new Error(`bybit: ${body?.retMsg ?? "bad body"}`);
  return asc(body.result.list.map((r: any) => ({ ts: sec(r.fundingRateTimestamp), rate: Number(r.fundingRate) })));
}
/** OKX: realizedRate is what was actually paid; fall back to fundingRate if absent. */
export function parseOkxHistory(body: any): Print[] {
  if (body?.code !== "0") throw new Error(`okx: ${body?.msg ?? "bad body"}`);
  return asc(body.data.map((r: any) => ({ ts: sec(r.fundingTime), rate: Number(r.realizedRate ?? r.fundingRate) })));
}
export function parseHyperliquidHistory(body: unknown): Print[] {
  if (!Array.isArray(body)) throw new Error("hyperliquid: unexpected body");
  return asc(body.map((r: any) => ({ ts: sec(r.time), rate: Number(r.fundingRate) })));
}

const SNAP = [1, 2, 4, 8];
/** Funding intervals change over time (e.g. 8h → 4h in stress), so take them from the data. */
export function inferIntervals(prints: readonly Print[], defaultH = 8): VenueRow[] {
  return prints.map((p, k) => {
    const gap = k > 0 ? p.ts - prints[k - 1]!.ts : prints.length > 1 ? prints[1]!.ts - p.ts : defaultH * 3600;
    const h = gap / 3600;
    const intervalH = SNAP.reduce((best, s) => (Math.abs(s - h) < Math.abs(best - h) ? s : best), SNAP[0]!);
    return { ts: p.ts, rate: p.rate, intervalH };
  });
}

type Fetch = typeof fetch;
export const REQUEST_TIMEOUT_MS = 15_000;
const getJson = async (f: Fetch, url: string, init?: RequestInit) => {
  // A hung host (OKX from some networks) must fail fast so the CLI can move on.
  const r = await f(url, { ...init, signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
  if (!r.ok) throw new Error(`${r.status} ${url}`);
  return r.json();
};

/** Paginated pulls over [startS, endS]. Each returns ascending, de-duplicated prints. */
export const FETCHERS: Record<string, (startS: number, endS: number, f?: Fetch) => Promise<Print[]>> = {
  async binance(startS, endS, f = fetch) {
    const out: Print[] = []; let from = startS * 1000;
    for (;;) {
      const page = parseBinanceHistory(await getJson(f, `https://fapi.binance.com/fapi/v1/fundingRate?symbol=HBARUSDT&startTime=${from}&endTime=${endS * 1000}&limit=1000`));
      out.push(...page);
      if (page.length < 1000) return dedupe(out);
      from = page.at(-1)!.ts * 1000 + 1;
    }
  },
  async bybit(startS, endS, f = fetch) {
    const out: Print[] = []; let to = endS * 1000;
    for (;;) {
      const page = parseBybitHistory(await getJson(f, `https://api.bybit.com/v5/market/funding/history?category=linear&symbol=HBARUSDT&startTime=${startS * 1000}&endTime=${to}&limit=200`));
      out.push(...page);
      if (page.length < 200) return dedupe(out);
      to = page[0]!.ts * 1000 - 1;
    }
  },
  async okx(startS, endS, f = fetch) {
    const out: Print[] = []; let after = endS * 1000;
    for (;;) {
      const page = parseOkxHistory(await getJson(f, `https://www.okx.com/api/v5/public/funding-rate-history?instId=HBAR-USDT-SWAP&after=${after}&limit=100`));
      out.push(...page.filter((p) => p.ts >= startS));
      if (page.length < 100 || page[0]!.ts < startS) return dedupe(out);
      after = page[0]!.ts * 1000;
    }
  },
  async hyperliquid(startS, endS, f = fetch) {
    const out: Print[] = []; let from = startS * 1000;
    for (;;) {
      const page = parseHyperliquidHistory(await getJson(f, "https://api.hyperliquid.xyz/info", {
        method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ type: "fundingHistory", coin: "HBAR", startTime: from, endTime: endS * 1000 }),
      }));
      out.push(...page);
      if (page.length < 500) return dedupe(out);
      from = page.at(-1)!.ts * 1000 + 1;
    }
  },
};
function dedupe(xs: Print[]): Print[] {
  const m = new Map(xs.map((p) => [p.ts, p]));
  return asc([...m.values()]);
}
