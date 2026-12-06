export type Fetch = typeof fetch;

/** Every venue request has a timeout: an unreachable host (OKX once hung for minutes, crux C2) must not stall the loop. */
export const DEFAULT_TIMEOUT_MS = 5000;

/** Wrap a fetch so each request aborts after timeoutMs. The signal also covers reading the body. */
export function timedFetch(timeoutMs = DEFAULT_TIMEOUT_MS, f: Fetch = fetch): Fetch {
  return (url, init) => f(url, { ...init, signal: AbortSignal.timeout(timeoutMs) });
}

export async function getJson(f: Fetch, url: string, init?: RequestInit): Promise<any> {
  const res = await f(url, init);
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
  return res.json();
}

/** Hard deadline on a whole venue call, for the case where a fetch implementation ignores its abort signal. */
export function withDeadline<T>(p: Promise<T>, ms: number, label: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`${label}: timeout after ${ms} ms`)), ms);
  });
  return Promise.race([p, deadline]).finally(() => clearTimeout(timer));
}
