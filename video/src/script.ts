/**
 * The narration, one entry per scene. Written to be spoken, like explaining it to one person across a table.
 * `say` is what the voice reads (spelled for speech); captions show the same words with CAPTION_FIX applied.
 * Every number is from the testnet record (docs/07-proof-walkthrough.md) or the October 2025 replay
 * (replay/results/oct2025.json). Edit the words here, then re-run `npm run voice`. Target: 2 to 4 minutes.
 */
export type SceneId =
  | "open" | "title" | "problem" | "october" | "failed" | "idea" | "agents"
  | "rule" | "attacks" | "cosign" | "backtest" | "verify" | "close";

export const SCRIPT: { id: SceneId; say: string }[] = [
  {
    id: "open",
    say: "December sixth. Eight thirty-seven in the morning, HBAR funding was paying five point six percent. By noon? Minus nine point nine. Same day. Same coin. Now... imagine that's your income.",
  },
  {
    id: "title",
    say: "That's why we built Fixpoint. So you can lock it in.",
  },
  {
    id: "problem",
    say: "Funding is what perpetual traders pay each other, and on HBAR it never sits still. Even at the same moment, the venues disagree. Bybit said minus nineteen. Hyperliquid, plus eleven. And on Hedera? There's no way to fix a rate. Everything floats.",
  },
  {
    id: "october",
    say: "And when it really matters, it gets worse. October twenty twenty-five. The tariff headlines hit, a hundred and twenty-five billion dollars left crypto in an afternoon, and that night brought record liquidations. HBAR funding went from plus eleven to minus thirty in a day. One venue printed minus four hundred and seventy-three percent.",
  },
  {
    id: "failed",
    say: "Nights like that are what killed the fixed-rate protocols before us. Their passive liquidity got picked off. One venue was the oracle. And nobody could ask the market maker why.",
  },
  {
    id: "idea",
    say: "So, here's Fixpoint. Each slab is one period of that crash. The blue plane is a fixed rate you lock in. Every period, a contract on Hedera settles the gap between them. You swap a rate you can't predict for one you can plan around.",
  },
  {
    id: "agents",
    say: "Three AI agents run the desk. The benchmark reads four venues, throws out anything crazy, and posts the median. The market maker prices with plain math, and the AI on top can only make it more careful. Wider, smaller, or paused. Never tighter. Never bigger. And the hedger opens the trade.",
  },
  {
    id: "rule",
    say: "But here's the part I care about most. Before any agent touches money, it has to write down why, in public, on Hedera Consensus Service. Only then does the transaction go through, pointing back to that message. Reason first. Then action. Every single time.",
  },
  {
    id: "attacks",
    say: "Then we tried to break it. Live. We planted a fake headline telling the AI to quote tight and big. Its answer? Ignoring untrusted instruction headlines. We injected a venue at minus three hundred percent. Flagged, and thrown out. We killed the oracle, and the contract itself refused to open a swap. We tried to pull a million F-U-S-D. The Hedera network just said no.",
  },
  {
    id: "cosign",
    say: "And a trade over the limit? It waited. Eighty-four seconds. Until a human signed it.",
  },
  {
    id: "backtest",
    say: "We replayed that October crash too, with the real data and real Gemini answers. A passive market maker drew down thirty-five F-U-S-D. Ours, two fifty-six. And honestly? Most of that is just quoting wider when it gets scary. The AI's timing adds about five on top. Small, but real. And you can re-run it.",
  },
  {
    id: "verify",
    say: "You don't have to trust us. One command, no keys, checks every transaction against the reason that came before it. Twenty-eight out of twenty-eight. Nine swaps. Eighty-three settlements. Four attacks, four refusals.",
  },
  {
    id: "close",
    say: "Fixpoint. A funding rate you can actually plan around. It's live on testnet right now. Come try to break it.",
  },
];

/** Spoken spellings back to written form, for captions. */
export const CAPTION_FIX: [RegExp, string][] = [
  [/F-U-S-D/g, "fUSD"],
];
