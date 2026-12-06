import { ethers } from "ethers";
import { load, MIRROR } from "./lib";

async function main() {
  const { contract, abi } = load<{ contract: string; abi: any[] }>("c1.json");
  const iface = new ethers.Interface(abi);
  const res = await fetch(`${MIRROR}/api/v1/contracts/${contract}/results/logs?order=asc&limit=25`);
  const body = (await res.json()) as { logs: { timestamp: string; topics: string[]; data: string; transaction_hash: string }[]; links: { next: string | null } };
  for (const l of body.logs) {
    const parsed = iface.parseLog({ topics: l.topics, data: l.data });
    console.log(l.timestamp, l.transaction_hash.slice(0, 18), parsed?.name, parsed?.args.toArray());
  }
  const ok = body.logs.length > 0 && body.logs.every((l) => /^\d+\.\d{9}$/.test(l.timestamp));
  console.log(ok ? "C8 PASS" : "C8 FAIL");
}
main().catch((e) => { console.error(e); process.exit(1); });
