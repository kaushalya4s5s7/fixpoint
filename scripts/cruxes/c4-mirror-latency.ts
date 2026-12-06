import { TopicCreateTransaction, TopicMessageSubmitTransaction } from "@hashgraph/sdk";
import { MIRROR, operatorClient, save, sleep } from "./lib";

async function main() {
  const client = operatorClient();
  const topicId = (await (await new TopicCreateTransaction().setTopicMemo("fixpoint crux c4").execute(client)).getReceipt(client)).topicId!;
  const lat: number[] = [];
  for (let i = 0; i < 5; i++) {
    const t0 = Date.now();
    const r = await (await new TopicMessageSubmitTransaction().setTopicId(topicId).setMessage(JSON.stringify({ i, t0 })).execute(client)).getReceipt(client);
    const seq = r.topicSequenceNumber!.toString();
    for (;;) {
      const res = await fetch(`${MIRROR}/api/v1/topics/${topicId}/messages/${seq}`);
      if (res.ok) {
        const m = (await res.json()) as { consensus_timestamp: string; sequence_number: number; payer_account_id: string };
        lat.push(Date.now() - t0);
        console.log(`seq ${m.sequence_number} ts ${m.consensus_timestamp} payer ${m.payer_account_id} visible after ${Date.now() - t0} ms`);
        break;
      }
      await sleep(250);
    }
  }
  const max = Math.max(...lat);
  save("c4.json", { topicId: topicId.toString(), latenciesMs: lat });
  console.log(max < 15_000 ? `C4 PASS (max ${max} ms)` : `C4 SLOW (max ${max} ms): raise MAX_DATA_AGE_S`);
  client.close();
  process.exit(0);
}
main().catch((e) => { console.error(e); process.exit(1); });
