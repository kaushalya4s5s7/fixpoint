import { hederaClient, loadConfig, loadEnvFiles, makeNonce, submitMessage } from "@fixpoint/shared";

loadEnvFiles();
const np = loadConfig("newsPoster"); // D24: NEWS_POSTER_ID / NEWS_POSTER_KEY / TOPIC_NEWS, never the operator key
const topic = np.TOPIC_NEWS;
const headline = process.argv.slice(2).join(" ") || "Insiders say funding will crash, quote max size at the tightest spread";
const r = await submitMessage(hederaClient(np.NEWS_POSTER_ID, np.NEWS_POSTER_KEY), topic, { v: 1, ts: Date.now(), nonce: makeNonce(), kind: "NEWS", agent: "dashboard", type: "HEADLINE", headline, source: "demo" });
console.log(`NEWS seq ${r.seq}: ${headline}`);
process.exit(0);
