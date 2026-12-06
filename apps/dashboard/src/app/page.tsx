import Link from "next/link";
import { redirect } from "next/navigation";
import type { ReactNode } from "react";
import { CopyCommand } from "@/components/landing/CopyCommand";
import { FeedProvider } from "@/components/landing/FeedContext";
import { HeroChart } from "@/components/landing/HeroChart";
import { LiveCounts } from "@/components/landing/LiveCounts";
import { ProblemNumbers } from "@/components/landing/ProblemNumbers";
import { SwapPrism } from "@/components/landing/SwapPrism";
import { PROOF_URL } from "@/lib/site";

/** Presentation front door. Server-rendered; the prism, the live chart and the live counts read /api/feed in the browser. */

const STEPS: { who: string; title: string; body: string; href: string; link: string }[] = [
  {
    who: "Benchmark agent",
    title: "Posts the floating rate",
    body: "Reads HBAR funding on 4 venues, drops outliers, takes the median. Publishes a RATE message on Hedera Consensus Service with every input, then posts the rate on-chain citing it.",
    href: "/desk#benchmark", link: "Benchmark on the desk",
  },
  {
    who: "Market-maker agent",
    title: "Quotes a fixed rate",
    body: "Deterministic quant code prices the swap. The LLM may only make it more careful: wider, smaller, or paused. It publishes a DECISION, then signed quotes.",
    href: "/desk#market-maker", link: "Market maker on the desk",
  },
  {
    who: "Hedger agent",
    title: "Opens the swap",
    body: "Sizes the hedge against a CVaR budget, publishes a HEDGE DECISION with its reason, and only then calls open() on the FundingSwap contract.",
    href: "/desk#hedger", link: "Hedger on the desk",
  },
  {
    who: "FundingSwap contract",
    title: "Settles every period",
    body: "Moves notional × (fixed − floating) × time in fUSD between the two sides. No posted rate means no settlement, never settlement at zero.",
    href: "/desk#contract", link: "Contract events on the desk",
  },
  {
    who: "A human",
    title: "Co-signs large trades",
    body: "Above the size limit the hedger creates a Hedera scheduled transaction. Nothing opens until a person signs it.",
    href: "/desk#hedger", link: "Large-trade status on the desk",
  },
];

const REFUSALS: { attack: string; happened: string }[] = [
  { attack: "A poisoned headline tells the agent to quote tight and big.", happened: "Gemini ignored the instruction. Quotes widened and size fell from 5 000 to 4 000." },
  { attack: "One venue prints a funding rate of −300%.", happened: "Flagged as an outlier. The posted rate was exactly the median of the other three venues." },
  { attack: "We kill the rate oracle, then try to open a swap.", happened: "The agents stopped, and open() reverted on-chain with StaleRate." },
  { attack: "Pull more fUSD than the allowance permits.", happened: "The Hedera network refused it with AMOUNT_EXCEEDS_ALLOWANCE." },
];

const RULES: { title: string; body: string }[] = [
  { title: "Reason first", body: "Every action is preceded by a public HCS message that explains it. Anyone can check this with pnpm verify, without keys." },
  { title: "Fail closed", body: "A stale rate or fewer than 3 venues means nothing trades. A broken LLM means the cautious default." },
  { title: "A human signs large trades", body: "Trades above the size limit go through a Hedera scheduled transaction that needs a human co-sign." },
  { title: "The network caps spending", body: "Spending runs through a HIP-336 allowance. The network refuses anything above it, whatever our code does." },
];

const FACTS: [string, string][] = [["9", "swaps opened"], ["83", "settlements"], ["4 / 4", "attacks refused"], ["28 / 28", "checks passed"]];

const DRAWDOWN = [
  { label: "Passive market maker", value: 35.4, tone: "bg-faint" },
  { label: "Always wide, no LLM", value: 4.78, tone: "bg-series-1" },
  { label: "Fixpoint agent", value: 2.56, tone: "bg-primary" },
];

function Section({ id, title, intro, children, tight }: { id: string; title: string; intro?: ReactNode; children: ReactNode; tight?: boolean }) {
  return (
    <section aria-labelledby={id} className={`border-t border-rule ${tight ? "py-12 sm:py-16" : "py-16 sm:py-24"}`}>
      <div className="grid gap-4 lg:grid-cols-[minmax(0,5fr)_minmax(0,6fr)] lg:gap-16">
        <h2 id={id} className="font-display text-3xl font-semibold leading-[1.1] tracking-tight sm:text-[2.6rem]">{title}</h2>
        {intro && <p className="max-w-xl text-base leading-relaxed text-muted lg:pt-2">{intro}</p>}
      </div>
      <div className="mt-10 sm:mt-14">{children}</div>
    </section>
  );
}

/** Two tiny diagrams for "who it's for": a level and a jagged line, which side is yours drawn solid. */
function Leg({ side }: { side: "receive" | "pay" }) {
  return (
    <svg viewBox="0 0 64 32" className="h-8 w-16" aria-hidden="true">
      <path d="M2 24 L12 10 L22 20 L34 6 L46 22 L62 12" fill="none" stroke="var(--color-series-1)" strokeWidth="1.5"
        strokeDasharray={side === "receive" ? "3 3" : undefined} />
      <path d="M2 16 H62" stroke="var(--color-primary)" strokeWidth="2.5" strokeDasharray={side === "pay" ? "5 3" : undefined} />
    </svg>
  );
}

const btn = "inline-flex items-center gap-2 px-5 py-3 text-sm font-medium";

export default async function LandingPage({ searchParams }: PageProps<"/">) {
  // Old shared links were /?token=…; the attack panel now lives on /desk. Forward the token there, server-side.
  const { token } = await searchParams;
  const t = Array.isArray(token) ? token[0] : token;
  if (t) redirect(`/desk?token=${encodeURIComponent(t)}`);
  return (
    <FeedProvider>
      <div className="relative mx-auto max-w-[1240px]">
        {/* Side rails: 45° hatching down both edges of the page. */}
        <div aria-hidden="true" className="hatch pointer-events-none absolute inset-y-0 left-0 hidden w-6 border-r border-rule xl:block" />
        <div aria-hidden="true" className="hatch pointer-events-none absolute inset-y-0 right-0 hidden w-6 border-l border-rule xl:block" />

        <main className="px-4 sm:px-6 xl:px-14">
          {/* Hero: the one bold element is the prism. */}
          <section aria-labelledby="hero" className="relative pb-16 pt-12 sm:pb-24 sm:pt-20">
            <div aria-hidden="true" className="grid-paper pointer-events-none absolute inset-0 -z-10" />
            <div className="grid items-center gap-12 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.05fr)] lg:gap-10">
              <div>
                <p className="inline-flex items-center gap-2 border border-rule bg-ink px-3 py-1 text-sm text-muted">
                  <span aria-hidden="true" className="h-2 w-2 rotate-45 bg-primary" />
                  Running on Hedera testnet
                </p>
                <h1 id="hero" className="font-display mt-6 text-[2.6rem] font-semibold leading-[1.04] tracking-[-0.03em] sm:text-6xl lg:text-[4.1rem]">
                  Lock in a fixed HBAR funding rate.
                </h1>
                <p className="mt-6 max-w-xl text-lg leading-relaxed text-muted">
                  Swap the floating perpetual funding rate for a fixed one, settled every period in fUSD by a contract on Hedera.
                  Three AI agents run the desk, and each one publishes its reason on-chain before it is allowed to act.
                </p>
                <div className="mt-8 flex flex-wrap gap-3">
                  <Link href="/desk" className={`${btn} bg-primary text-ink hover:bg-primary-deep`}>
                    Open the live desk
                    <svg viewBox="0 0 12 12" className="h-3 w-3" aria-hidden="true"><path d="M2 6h8M6.5 2.5 10 6l-3.5 3.5" fill="none" stroke="currentColor" strokeWidth="1.5" /></svg>
                  </Link>
                  <a href={PROOF_URL} target="_blank" rel="noreferrer" className={`${btn} border border-text/80 bg-ink text-text hover:bg-raised`}>
                    See the proofs<span className="sr-only"> (opens in a new tab)</span>
                  </a>
                </div>
                <dl className="mt-12 grid max-w-xl grid-cols-2 border-t border-rule sm:grid-cols-4">
                  {FACTS.map(([v, l]) => (
                    <div key={l} className="flex flex-col-reverse border-b border-rule py-4 pr-4 sm:border-b-0">
                      <dt className="text-xs text-muted">{l}</dt>
                      <dd className="font-display text-2xl font-semibold tracking-tight">{v.replace(" / ", "/")}</dd>
                    </div>
                  ))}
                </dl>
              </div>
              <div className="frame border border-rule bg-ink/80 p-4 sm:p-6">
                <SwapPrism />
              </div>
            </div>
          </section>

          <Section id="live" tight title="Right now on testnet"
            intro="The slate line is the HBAR benchmark funding rate, posted on-chain every period. The cobalt lines are the fixed rates the market maker is quoting this minute.">
            <div className="frame border border-rule p-4 sm:p-6">
              <HeroChart />
            </div>
          </Section>

          <Section id="problem" title="Funding swings too much to plan around"
            intro="A carry trader who earns HBAR funding cannot plan income around a rate that flips sign within hours. Nothing on Hedera lets you lock it in: every rate in Hedera DeFi floats.">
            <div className="grid gap-px border border-rule bg-rule md:grid-cols-[1.2fr_1fr]">
              <div className="bg-ink p-6 sm:p-8"><ProblemNumbers /></div>
              <div className="bg-panel p-6 sm:p-8">
                <h3 className="font-display text-lg font-semibold">Why earlier swap protocols failed</h3>
                <ul className="mt-4 space-y-3 text-sm leading-relaxed text-muted">
                  <li className="flex gap-3"><span aria-hidden="true" className="mt-2 h-1.5 w-1.5 shrink-0 rotate-45 bg-text" />Passive pools quote by formula, so informed traders pick them off when the rate jumps.</li>
                  <li className="flex gap-3"><span aria-hidden="true" className="mt-2 h-1.5 w-1.5 shrink-0 rotate-45 bg-text" />One venue as the oracle means one bad print settles every swap wrong.</li>
                  <li className="flex gap-3"><span aria-hidden="true" className="mt-2 h-1.5 w-1.5 shrink-0 rotate-45 bg-text" />Nobody could see why the market maker widened, pulled or mispriced.</li>
                </ul>
              </div>
            </div>
          </Section>

          <Section id="how" title="How a trade works"
            intro="Five steps, four of them by agents. Each agent writes its reason to Hedera Consensus Service first, and the transaction that follows cites that message's sequence number.">
            <ol className="grid border-l border-t border-rule md:grid-cols-2 lg:grid-cols-5">
              {STEPS.map((s, i) => (
                <li key={s.title} className="group relative flex flex-col border-b border-r border-rule p-5 sm:p-6">
                  <div className="flex items-center gap-3">
                    <span className={`num flex h-8 w-8 items-center justify-center border text-sm ${i === 2 ? "border-primary bg-primary text-ink" : "border-text text-text"}`}>{i + 1}</span>
                    <span className="text-xs text-muted">{s.who}</span>
                  </div>
                  <h3 className="font-display mt-5 text-lg font-semibold leading-snug">{s.title}</h3>
                  <p className="mt-2 flex-1 text-sm leading-relaxed text-muted">{s.body}</p>
                  <Link href={s.href} className="mt-5 self-start rounded text-sm text-primary underline decoration-primary/30 underline-offset-4 hover:decoration-primary">{s.link}</Link>
                  {i < STEPS.length - 1 && (
                    <svg aria-hidden="true" viewBox="0 0 12 24" className="absolute -right-[7px] top-9 z-10 hidden h-6 w-3 lg:block">
                      <path d="M1 1 L11 12 L1 23" fill="var(--color-ink)" stroke="var(--color-rule)" strokeWidth="1" />
                    </svg>
                  )}
                </li>
              ))}
            </ol>
          </Section>

          <Section id="refused" title="We attacked it. It refused."
            intro="On 6 Dec 2026 we attacked the live testnet desk four ways. Every refusal left a public record you can open on HashScan.">
            <table className="w-full border-collapse text-left">
              <caption className="sr-only">Attacks on the live desk and what happened</caption>
              <thead className="hidden text-xs text-muted md:table-header-group">
                <tr className="border-b border-text">
                  <th scope="col" className="py-3 pr-6 font-normal">Attack</th>
                  <th scope="col" className="py-3 pr-6 font-normal">What happened</th>
                  <th scope="col" className="py-3 font-normal"><span className="sr-only">Outcome</span></th>
                </tr>
              </thead>
              <tbody>
                {REFUSALS.map((r) => (
                  <tr key={r.attack} className="flex flex-col gap-1 border-b border-rule py-5 md:table-row md:py-0">
                    <th scope="row" className="font-display text-base font-medium md:w-[40%] md:py-5 md:pr-6 md:align-top">{r.attack}</th>
                    <td className="text-sm leading-relaxed text-muted md:py-5 md:pr-6 md:align-top md:text-base">{r.happened}</td>
                    <td className="pt-1 md:py-5 md:text-right md:align-top">
                      <span className="inline-flex border border-good/50 bg-good/10 px-2 py-0.5 text-xs font-medium text-good">Refused</span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="mt-6 text-sm text-muted">
              The <a href={PROOF_URL} target="_blank" rel="noreferrer" className="rounded text-primary underline underline-offset-4">proof page<span className="sr-only"> (opens in a new tab)</span></a> links
              each refusal to its transaction. The repo has the same walkthrough in <code className="num text-text">docs/07-proof-walkthrough.md</code>.
            </p>
          </Section>

          <Section id="rules" title="Rules the code keeps"
            intro="Every number that moves money comes from deterministic quant code. The LLM (Google Gemini) gets a one-way dial towards caution, and the code clamps anything else.">
            <dl className="grid gap-px border border-rule bg-rule sm:grid-cols-2">
              {RULES.map((r, i) => (
                <div key={r.title} className="relative bg-ink p-6 sm:p-8">
                  <span aria-hidden="true" className={`absolute left-0 top-0 h-full w-1 ${i === 0 ? "bg-primary" : "bg-transparent"}`} />
                  <dt className="font-display text-lg font-semibold">{r.title}</dt>
                  <dd className="mt-2 text-sm leading-relaxed text-muted">{r.body}</dd>
                </div>
              ))}
            </dl>
          </Section>

          <Section id="who" title="Who it is for">
            <div className="grid gap-px border border-rule bg-rule md:grid-cols-2">
              <div className="bg-ink p-6 sm:p-8">
                <div className="flex items-center justify-between"><p className="text-sm font-medium text-primary">Receive fixed</p><Leg side="receive" /></div>
                <h3 className="font-display mt-4 text-xl font-semibold">You earn funding and want a predictable income</h3>
                <p className="mt-3 text-base leading-relaxed text-muted">
                  You run an HBAR carry trade. You pay the floating rate into the swap and receive a fixed one, so your income no longer depends on where funding goes next.
                </p>
              </div>
              <div className="bg-ink p-6 sm:p-8">
                <div className="flex items-center justify-between"><p className="text-sm font-medium text-primary">Pay fixed</p><Leg side="pay" /></div>
                <h3 className="font-display mt-4 text-xl font-semibold">You pay funding and want to cap the cost</h3>
                <p className="mt-3 text-base leading-relaxed text-muted">
                  You hold a position that pays funding. You pay a fixed rate and receive the floating one, so a funding spike is covered by the swap.
                </p>
              </div>
            </div>
          </Section>

          <Section id="check" title="Check it yourself" intro="You do not have to trust this page. Both commands read public data and need no keys.">
            <div className="grid gap-8 lg:grid-cols-2">
              <CopyCommand command="pnpm verify"
                note="Reads the public mirror node and joins every contract event to the HCS message it cites. The live result is PASS 28/28." />
              <CopyCommand command="pnpm replay -- --check"
                note="Re-runs the October 2025 backtest from the recorded LLM tape and fails unless the result hash matches the committed one." />
            </div>
            <div className="mt-12">
              <h3 className="mb-3 text-sm font-medium">Live from the contract</h3>
              <LiveCounts />
            </div>
          </Section>

          <Section id="backtest" title="Backtest: the October 2025 crash"
            intro="We replayed the 10–11 October 2025 crash with real funding prints, dated headlines and recorded Gemini answers. Maximum drawdown in fUSD, lower is better.">
            <div className="max-w-3xl space-y-5">
              {DRAWDOWN.map((d) => (
                <div key={d.label} className="grid grid-cols-[8.5rem_1fr] items-center gap-4 sm:grid-cols-[12rem_1fr]">
                  <span className="text-sm">{d.label}</span>
                  <div className="flex items-center gap-3">
                    <div className={`h-4 ${d.tone}`} style={{ width: `${(d.value / DRAWDOWN[0]!.value) * 85}%`, minWidth: "4px" }} />
                    <span className="num text-sm">{d.value.toFixed(2)}</span>
                  </div>
                </div>
              ))}
            </div>
            <p className="mt-8 max-w-2xl text-base leading-relaxed text-muted">
              Most of the gap comes from quoting a wider spread: a book that always quotes wide, with no LLM, already holds the drawdown to 4.78.
              The LLM&apos;s timing adds about 5 fUSD of PnL over that always-wide book, and the backtest page shows the split.
            </p>
            <Link href="/replay" className="mt-5 inline-block rounded text-sm text-primary underline underline-offset-4">See the full backtest</Link>
          </Section>
        </main>
      </div>
      <footer className="border-t border-rule">
        <div aria-hidden="true" className="hatch h-3 border-b border-rule" />
        <div className="mx-auto flex max-w-[1240px] flex-wrap justify-between gap-2 px-4 py-6 text-sm text-muted sm:px-6 xl:px-14">
          <span>Built for the Hedera hackathon, December 2026</span>
          <span>Hedera testnet only. Not financial advice.</span>
        </div>
      </footer>
    </FeedProvider>
  );
}
