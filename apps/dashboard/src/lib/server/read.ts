import "server-only";
import { ethers } from "ethers";
import { fundingSwap, readContractEvents, readLatest } from "@fixpoint/shared";
import type { RawFeed } from "../feed";
import { cfg } from "./env";

export async function readRaw(): Promise<RawFeed> {
  const c = cfg();
  const provider = new ethers.JsonRpcProvider(c.JSON_RPC_URL, c.CHAIN_ID, { staticNetwork: true });
  const swap = fundingSwap(c.FUNDING_SWAP_ADDRESS, provider);
  const since = `${Math.floor(Date.now() / 1000) - 6 * 3600}.000000000`;
  const [rate, quotes, decisions, news, events, chain] = await Promise.all([
    readLatest(c.MIRROR_URL, c.TOPIC_RATE, 60),
    readLatest(c.MIRROR_URL, c.TOPIC_QUOTES, 12),
    readLatest(c.MIRROR_URL, c.TOPIC_DECISIONS, 60),
    readLatest(c.MIRROR_URL, c.TOPIC_NEWS, 10),
    readContractEvents(c.MIRROR_URL, c.FUNDING_SWAP_ADDRESS, { afterTimestamp: since }),
    Promise.all([swap.isFresh!(), swap.lastPeriod!(), swap.paused!(), swap.liveSwapIds!(), swap.mmInventory!()])
      .then(([fresh, lastPeriod, paused, live, inv]) => ({ fresh, lastPeriod, paused, liveSwaps: (live as unknown[]).length, mmInventory: inv }))
      .catch(() => null),
  ]);
  return { mirror: c.MIRROR_URL, topics: { rate: c.TOPIC_RATE, quotes: c.TOPIC_QUOTES, decisions: c.TOPIC_DECISIONS, news: c.TOPIC_NEWS }, rate, quotes, decisions, news, events, chain };
}
