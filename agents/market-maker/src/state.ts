import type { PeriodRate } from "@fixpoint/shared";

/** D22: seed (8h benchmark history) + live posted-period series. */
export function assembleHistory(seed: readonly number[], live: readonly PeriodRate[]): number[] {
  return [...seed, ...live.map((r) => r.apr)];
}

/** Spec §8: act only on data whose consensus timestamp is within maxDataAgeS, and only if the contract is fresh. */
export function isFresh(x: { chainFresh: boolean; latestRateAtS: number | null; nowS: number; maxDataAgeS: number }): boolean {
  return x.chainFresh && x.latestRateAtS !== null && x.nowS - x.latestRateAtS <= x.maxDataAgeS;
}

/** Newest `max` headlines with atS in [nowS − windowS, nowS], each cut to 280 chars. Never looks ahead of nowS. */
export function recentHeadlines(items: readonly { atS: number; text: string }[], nowS: number, windowS: number, max: number): string[] {
  return items.filter((h) => h.atS <= nowS && nowS - h.atS <= windowS).slice(-max).map((h) => h.text.slice(0, 280));
}
