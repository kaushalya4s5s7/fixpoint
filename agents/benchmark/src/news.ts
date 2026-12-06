import { tsToNanos, type NewsMsg, type TopicEntry } from "@fixpoint/shared";
import type { NewsEvent } from "./demo";

/** NewsMsgSchema caps ttlS at 3600, so nothing older than an hour can still be live. */
export const MAX_NEWS_TTL_S = 3600;
const FIRST_READ_LIMIT = 100;

export interface NewsSource {
  /** The newest n entries, ascending (shared readLatest). */
  latest: (n: number) => Promise<TopicEntry[]>;
  /** Entries after seq, ascending (shared readTopic with afterSeq). */
  after: (seq: bigint) => Promise<TopicEntry[]>;
}

/**
 * Reads the NEWS topic incrementally. The first read takes only the latest messages from the last hour (not the whole
 * topic). A first-read failure throws: the tick logs news_unavailable and applies no injections. A later failure keeps
 * the events already known, so a live CONTROL halt stays in force.
 */
export function makeNewsReader(src: NewsSource, now: () => number, log: (event: string, data?: Record<string, unknown>) => void) {
  let cursor: bigint | undefined;
  let started = false;
  let events: NewsEvent[] = [];
  const prune = () => { events = events.filter((e) => e.atS + MAX_NEWS_TTL_S > now()); };
  return async (): Promise<NewsEvent[]> => {
    let entries: TopicEntry[];
    try {
      entries = cursor === undefined ? await src.latest(FIRST_READ_LIMIT) : await src.after(cursor);
    } catch (e) {
      if (!started) throw e;
      log("news_unavailable", { error: String(e).slice(0, 200), keptEvents: events.length });
      prune();
      return events;
    }
    started = true;
    for (const e of entries) {
      cursor = e.seq;
      if (e.msg?.kind === "NEWS") events.push({ atS: Number(tsToNanos(e.consensusTs) / 1_000_000_000n), msg: e.msg as NewsMsg });
    }
    prune();
    return events;
  };
}
