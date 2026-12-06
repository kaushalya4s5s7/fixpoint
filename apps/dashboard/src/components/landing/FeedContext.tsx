"use client";
import { createContext, useContext, type ReactNode } from "react";
import type { FeedView } from "@/lib/types";
import { useFeed } from "../useFeed";

type FeedState = { feed: FeedView | null; error: string | null };
const Ctx = createContext<FeedState>({ feed: null, error: null });

/** One /api/feed poller for the whole landing page; server-rendered children pass straight through. */
export function FeedProvider({ children }: { children: ReactNode }) {
  const state = useFeed(10_000);
  return <Ctx.Provider value={state}>{children}</Ctx.Provider>;
}
export const useLandingFeed = () => useContext(Ctx);
