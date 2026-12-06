import { fundingSwapInterface } from "./chain";

export interface ContractEvent { name: string; args: Record<string, unknown>; timestamp: string; txHash: string }
interface MirrorLog { timestamp: string; topics: string[]; data: string; transaction_hash: string }

/** All FundingSwap events from the mirror node, ascending, decoded with the frozen ABI (crux C8). */
export async function readContractEvents(mirrorUrl: string, address: string, opts: { afterTimestamp?: string; fetchFn?: typeof fetch } = {}): Promise<ContractEvent[]> {
  const f = opts.fetchFn ?? fetch;
  const ts = opts.afterTimestamp ? `&timestamp=gt:${opts.afterTimestamp}` : "";
  let url: string | null = `${mirrorUrl}/api/v1/contracts/${address}/results/logs?order=asc&limit=100${ts}`;
  const out: ContractEvent[] = [];
  while (url) {
    const res = await f(url);
    if (!res.ok) throw new Error(`mirror ${res.status} for ${url}`);
    const body = (await res.json()) as { logs: MirrorLog[]; links: { next: string | null } };
    for (const l of body.logs) {
      const parsed = fundingSwapInterface.parseLog({ topics: l.topics, data: l.data });
      if (!parsed) continue;
      const args: Record<string, unknown> = {};
      parsed.fragment.inputs.forEach((inp, i) => { args[inp.name] = parsed.args[i]; });
      out.push({ name: parsed.name, args, timestamp: l.timestamp, txHash: l.transaction_hash });
    }
    url = body.links.next ? `${mirrorUrl}${body.links.next}` : null;
  }
  return out;
}
