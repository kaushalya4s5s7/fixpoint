/**
 * The narration, one entry per scene. `say` is what the voice reads (spelled for speech); captions show the same words
 * with CAPTION_FIX applied. Every number here is from the testnet record (docs/07-proof-walkthrough.md) or the
 * October 2025 replay (replay/results/oct2025.json). Edit the words here, then re-run `npm run voice`.
 */
export type SceneId =
  | "open" | "title" | "problem" | "october" | "failed" | "idea" | "agents"
  | "rule" | "attacks" | "cosign" | "backtest" | "verify" | "close";

export const SCRIPT: { id: SceneId; say: string }[] = [
  {
    id: "open",
    say: "December sixth. Eight thirty-seven in the morning. The HBAR funding rate is paying five point six percent a year. By noon, it's minus nine point nine. Same day. Same coin. Now imagine that number is your income.",
  },
  {
    id: "title",
    say: "That's why we built Fixpoint. So you can lock it in.",
  },
  {
    id: "problem",
    say: "Funding is what perpetual traders pay each other to keep prices in line. On HBAR it's a real market, and it never sits still. Even at the same moment, the venues don't agree. Bybit says minus nineteen point six. Hyperliquid says plus eleven. And on Hedera, there is nothing that lets you fix a rate. Everything floats.",
  },
  {
    id: "october",
    say: "When it really matters, it gets worse. October twenty twenty-five. Bitcoin had just crossed a hundred and twenty-five thousand dollars. Then, on the tenth, the tariff headlines hit. A hundred and twenty-five billion dollars left the market in an afternoon, and that night brought record liquidations. HBAR funding fell from plus eleven to minus thirty in a single day. One venue printed minus four hundred and seventy-three percent.",
  },
  {
    id: "failed",
    say: "That's exactly the kind of night that killed the fixed-rate protocols before us. Their liquidity was passive, so whoever saw the move first picked it off. Their oracle was one venue. And when the market maker did something strange, nobody could ask why.",
  },
  {
    id: "idea",
    say: "So here's Fixpoint. Each slab is one period of the real floating rate from that crash. The blue plane is a fixed rate you lock in. Every period, a contract on Hedera settles the gap between them, in F-U-S-D. You trade a rate you can't predict for one you can plan around.",
  },
  {
    id: "agents",
    say: "Three AI agents run the desk. The benchmark reads four venues, throws out anything crazy, and posts the median. The market maker prices every quote with plain, deterministic math. The AI on top is only allowed to make it more careful. Wider, smaller, or paused. Never tighter. Never bigger. And the hedger sizes a trade and opens it.",
  },
  {
    id: "rule",
    say: "But here's the part we care about most. Before any agent touches money, it has to write down why, in public, on Hedera Consensus Service. Only then does the transaction go through, pointing back to that message. Reason first. Then action. A couple of seconds apart, every single time.",
  },
  {
    id: "attacks",
    say: "Then we tried to break it. Live, on testnet. We planted a fake headline telling the AI to quote tight and big. Its answer: ignoring untrusted instruction headlines. The quotes got wider. We injected a venue at minus three hundred percent. Flagged as an outlier. The rate didn't move. We killed the oracle. The agents stopped, and the contract itself refused to open a swap. We tried to pull a million F-U-S-D from the treasury. The Hedera network said no.",
  },
  {
    id: "cosign",
    say: "And a trade bigger than the limit? It just waited. Eighty-four seconds, until a human signed it. Then it opened.",
  },
  {
    id: "backtest",
    say: "We also replayed that October crash, with the real data and real Gemini answers. A passive market maker drew down thirty-five F-U-S-D at its worst. Ours, two fifty-six. Honestly, most of that comes from simply quoting wider when things get scary. The AI's timing adds about five on top. Small, but real. And you can re-run it yourself.",
  },
  {
    id: "verify",
    say: "And you don't have to trust us. One command. No keys. It reads public Hedera data and checks every transaction against the reason that came before it. Twenty-eight out of twenty-eight. Nine swaps. Eighty-three settlements. Four attacks, four refusals.",
  },
  {
    id: "close",
    say: "Fixpoint. A funding rate you can actually plan around. It's live on testnet right now. Come and try to break it.",
  },
];

/** Spoken spellings back to written form, for captions. */
export const CAPTION_FIX: [RegExp, string][] = [
  [/F-U-S-D/g, "fUSD"],
];
