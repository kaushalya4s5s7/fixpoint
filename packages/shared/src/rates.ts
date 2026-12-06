import type { RateMsg } from "./schemas";

export interface PeriodRate { period: number; apr: number }

/** The benchmark posts the first OK/JUMP_CONFIRMED reading in each period. Rebuild that series from RATE messages. */
export function periodSeries(entries: readonly { msg: RateMsg; consensusTs: string }[]): PeriodRate[] {
  const first = new Map<number, number>();
  for (const { msg } of entries) {
    if ((msg.status === "OK" || msg.status === "JUMP_CONFIRMED") && msg.aprBenchmark !== null && !first.has(msg.period)) {
      first.set(msg.period, msg.aprBenchmark);
    }
  }
  return [...first.entries()].sort((a, b) => a[0] - b[0]).map(([period, apr]) => ({ period, apr }));
}
