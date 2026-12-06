/** The chain reads and the one write the settlement keeper needs. Implemented over JSON-RPC in main.ts. */
export interface KeeperChain {
  lastSettled(): Promise<number>;
  lastPeriod(): Promise<number>;
  /** getRate(period).set */
  isSet(period: number): Promise<boolean>;
  /** The first posted period, i.e. the one the contract settles first. Only asked while nothing has been settled. */
  firstPosted(): Promise<number | null>;
  settle(period: number): Promise<string>;
}

/** First period whose getRate(p).set is still unknown. Periods below it (and above lastSettled) are known to have no rate. */
export interface KeeperCursor { next: number | null }

export const MAX_SCAN_PER_RUN = 64;

/**
 * Settle every posted period in (lastSettled, lastPeriod], ascending, reading only the chain (FundingSwap.settle walks
 * posted periods in order; a period with no rate pays nothing and is skipped). Before the first settle, start from the
 * first posted period. At most maxScan getRate reads per run, so a long gap is walked over several ticks. Stops at the
 * first revert; that period is retried next run.
 */
export async function runKeeper(
  c: KeeperChain, cursor: KeeperCursor, log: (event: string, data?: Record<string, unknown>) => void, maxScan = MAX_SCAN_PER_RUN,
): Promise<number[]> {
  const [settled, last] = await Promise.all([c.lastSettled(), c.lastPeriod()]);
  if (!(await c.isSet(last))) return []; // nothing posted yet
  let start: number;
  if (settled > 0) start = settled + 1;
  else {
    const first = await c.firstPosted();
    if (first === null) return [];
    start = first;
  }
  let p = Math.max(start, cursor.next ?? start);
  const done: number[] = [];
  for (let reads = 0; p <= last && reads < maxScan; reads++, p++) {
    if (await c.isSet(p)) {
      try { await c.settle(p); } catch (e) { log("settle_reverted", { period: p, error: String(e).slice(0, 200) }); cursor.next = p; return done; }
      done.push(p);
    }
    cursor.next = p + 1;
  }
  return done;
}
