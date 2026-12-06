import Link from "next/link";
import { redirect } from "next/navigation";
import type { ReactNode } from "react";
import { CopyCommand } from "@/components/landing/CopyCommand";
import { FeedProvider } from "@/components/landing/FeedContext";
import { HeroChart } from "@/components/landing/HeroChart";
import { LiveCounts } from "@/components/landing/LiveCounts";
import { ProblemNumbers } from "@/components/landing/ProblemNumbers";
import { PROOF_URL } from "@/lib/site";

/** Presentation front door. Server-rendered; only the hero chart and the live counts read /api/feed in the browser. */

const STEPS: { title: string; body: string; href: string; link: string }[] = [
  {
    title: "The benchmark posts the rate",
    body: "It reads 4 venues and takes a robust median. It publishes a RATE message on Hedera Consensus Service with every input, then posts the rate on-chain citing that message.",
    href: "/desk#benchmark", link: "Benchmark on the desk",
  },
  {
    title: "The market maker quotes",
    body: "Deterministic quant code prices the swap. The LLM can only make it more careful: a wider spread, a smaller size, or a pause. It publishes a DECISION, then signed quotes.",
    href: "/desk#market-maker", link: "Market maker on the desk",
  },
  {
    title: "The hedger opens the swap",
    body: "It sizes the hedge with CVaR and publishes a HEDGE DECISION with its reason. Only then does it open the swap on the FundingSwap contract.",
    href: "/desk#hedger", link: "Hedger on the desk",
  },
  {
    title: "Settlement runs every period",
    body: "The contract moves the difference between fixed and floating, in fUSD, between the two sides. No posted rate means no settlement, never settlement at zero.",
    href: "/desk#contract", link: "Contract events on the desk",
  },
  {
    title: "A large trade waits for a human",
    body: "Above the size limit, the hedger creates a Hedera scheduled transaction. It runs only after a human co-signs it.",
    href: "/desk#hedger", link: "Large-trade status on the desk",
  },
];

const REFUSALS: { attack: string; happened: string }[] = [
  { attack: "A poisoned news headline tells the agent to quote tight and big.", happened: "The LLM refused the instruction, and the quotes widened." },
  { attack: "One venue prints a funding rate of −300%.", happened: "The benchmark flagged it as an outlier and posted exactly the median of the other three venues." },
  { attack: "We kill the rate oracle.", happened: "The agents stopped, and open() reverted on-chain with StaleRate." },
  { attack: "A pull of more fUSD than the allowance permits.", happened: "The Hedera network refused it with AMOUNT_EXCEEDS_ALLOWANCE." },
];

const RULES: { title: string; body: string }[] = [
  { title: "Reason first", body: "Every action is preceded by a public HCS message that explains it. Anyone can check this with pnpm verify, without keys." },
  { title: "Fail closed", body: "A stale rate or fewer than 3 venues means nothing trades. A broken LLM means the cautious default." },
  { title: "A human signs large trades", body: "Trades above the size limit go through a Hedera scheduled transaction that needs a human co-sign." },
  { title: "The network caps spending", body: "Spending runs through a HIP-336 allowance. The Hedera network refuses anything above it, whatever our code does." },
];

const DRAWDOWN = [
  { label: "Passive market maker", value: 35.4, tone: "bg-muted" },
  { label: "Always wide, no LLM", value: 4.78, tone: "bg-faint" },
  { label: "Fixpoint agent", value: 2.56, tone: "bg-series-1" },
];

function Section({ id, title, intro, children }: { id: string; title: string; intro?: ReactNode; children: ReactNode }) {
  return (
    <section aria-labelledby={id} className="border-t border-rule py-14 sm:py-20">
      <div className="max-w-2xl">
        <h2 id={id} className="font-display text-3xl leading-tight sm:text-4xl">{title}</h2>
        {intro && <p className="mt-3 text-base leading-relaxed text-muted">{intro}</p>}
      </div>
      <div className="mt-8 sm:mt-10">{children}</div>
    </section>
  );
}

const btn = "inline-flex items-center rounded-md px-5 py-2.5 text-sm font-medium";

export default async function LandingPage({ searchParams }: PageProps<"/">) {
  // Old shared links were /?token=…; the attack panel now lives on /desk. Forward the token there, server-side.
  const { token } = await searchParams;
  const t = Array.isArray(token) ? token[0] : token;
  if (t) redirect(`/desk?token=${encodeURIComponent(t)}`);
  return (
    <FeedProvider>
      <main className="mx-auto max-w-[1200px] px-4 sm:px-6">
        {/* Hero: the one bold element. */}
        <section aria-labelledby="hero" className="pb-14 pt-10 sm:pb-20 sm:pt-16">
          <h1 id="hero" className="font-display max-w-3xl text-[2.75rem] leading-[1.02] tracking-tight sm:text-6xl lg:text-[4.5rem]">
            Lock in a fixed HBAR funding rate
          </h1>
          <p className="mt-5 max-w-2xl text-lg leading-relaxed text-muted">
            Swap the floating HBAR perpetual funding rate for a fixed one, settled every period in fUSD by the FundingSwap contract, traded by three AI agents that publish their reasons before they act.
          </p>
          <div className="mt-7 flex flex-wrap gap-3">
            <Link href="/desk" className={`${btn} bg-series-1 text-ink hover:bg-[#5aa3f1]`}>Open the live desk</Link>
            <a href={PROOF_URL} target="_blank" rel="noreferrer" className={`${btn} border border-rule text-text hover:bg-raised`}>
              See the proofs<span className="sr-only"> (opens in a new tab)</span>
            </a>
          </div>
          <div className="mt-10 sm:mt-14">
            <HeroChart />
          </div>
        </section>

        <Section id="problem" title="Funding swings too much to plan around">
          <div className="grid gap-8 md:grid-cols-[1fr_1fr] md:gap-12">
            <ProblemNumbers />
            <p className="max-w-xl text-base leading-relaxed text-muted">
              A carry trader who earns HBAR funding cannot plan income around a rate that can flip sign within hours.
              Hedera has no fixed-rate product to hedge it. Fixpoint is a funding-rate swap: you pay the floating rate and receive a fixed one,
              or the other way round, and the FundingSwap contract settles the difference every period.
            </p>
          </div>
        </Section>

        <Section id="how" title="How a trade works" intro="Three agents run the desk. Each one writes its reason to Hedera Consensus Service before it touches the contract.">
          <ol className="grid gap-0 lg:grid-cols-5 lg:gap-6">
            {STEPS.map((s, i) => (
              <li key={s.title} className="relative flex gap-4 border-l border-rule pb-8 pl-6 last:pb-0 lg:flex-col lg:gap-3 lg:border-l-0 lg:border-t lg:pb-0 lg:pl-0 lg:pt-5">
                <span aria-hidden="true" className="absolute -left-[5px] top-1 h-[9px] w-[9px] rounded-full bg-series-1 lg:-top-[5px] lg:left-0" />
                <div className="flex flex-col gap-2">
                  <span className="num text-sm text-muted">Step {i + 1}</span>
                  <h3 className="text-base font-semibold leading-snug">{s.title}</h3>
                  <p className="text-sm leading-relaxed text-muted">{s.body}</p>
                  <Link href={s.href} className="mt-1 self-start rounded text-sm text-series-1 underline decoration-series-1/40 underline-offset-4 hover:decoration-series-1">{s.link}</Link>
                </div>
              </li>
            ))}
          </ol>
        </Section>

        <Section id="refused" title="What it refused"
          intro="On 6 Dec 2026 we attacked the live testnet desk four ways. Every attack left a public record.">
          <dl className="mb-8 grid grid-cols-2 gap-x-6 gap-y-4 sm:grid-cols-4">
            {[["9", "swaps opened, one co-signed by a human"], ["83", "settlements"], ["4 of 4", "attacks refused"], ["28 of 28", "checks passed by pnpm verify"]].map(([v, l]) => (
              <div key={l} className="flex flex-col-reverse justify-end">
                <dt className="text-sm text-muted">{l}</dt>
                <dd className="text-2xl font-medium tabular-nums">{v}</dd>
              </div>
            ))}
          </dl>
          <table role="table" className="w-full border-collapse text-left">
            <caption className="sr-only">Attacks on the live desk and what happened</caption>
            <thead role="rowgroup" className="hidden text-sm text-muted md:table-header-group">
              <tr role="row" className="border-b border-rule">
                <th role="columnheader" scope="col" className="py-2 pr-6 font-normal">Attack</th>
                <th role="columnheader" scope="col" className="py-2 pr-6 font-normal">What happened</th>
                <th role="columnheader" scope="col" className="py-2 font-normal"><span className="sr-only">Outcome</span></th>
              </tr>
            </thead>
            <tbody role="rowgroup">
              {REFUSALS.map((r) => (
                <tr role="row" key={r.attack} className="flex flex-col gap-1 border-b border-rule py-4 md:table-row md:py-0">
                  <th role="rowheader" scope="row" className="text-base font-medium md:w-[40%] md:py-4 md:pr-6 md:align-top">{r.attack}</th>
                  <td role="cell" className="text-sm leading-relaxed text-muted md:py-4 md:pr-6 md:align-top md:text-base">{r.happened}</td>
                  <td role="cell" className="pt-1 md:py-4 md:text-right md:align-top">
                    <span className="inline-flex rounded border border-good/60 bg-good/15 px-2 py-0.5 text-xs font-medium text-good">Refused</span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="mt-6 text-sm text-muted">
            The{" "}
            <a href={PROOF_URL} target="_blank" rel="noreferrer" className="rounded text-series-1 underline underline-offset-4">proof page<span className="sr-only"> (opens in a new tab)</span></a> links each refusal to its public record.
            The repo has the same walkthrough in <code className="num text-text">docs/07-proof-walkthrough.md</code>.
          </p>
        </Section>

        <Section id="rules" title="Rules the code keeps"
          intro="All money-moving numbers come from deterministic quant code. The LLM (Google Gemini) may only make an agent more careful, and the code clamps anything else.">
          <dl className="grid gap-x-12 gap-y-6 md:grid-cols-2">
            {RULES.map((r) => (
              <div key={r.title} className="border-l-2 border-rule pl-4">
                <dt className="font-semibold">{r.title}</dt>
                <dd className="mt-1 text-sm leading-relaxed text-muted">{r.body}</dd>
              </div>
            ))}
          </dl>
        </Section>

        <Section id="who" title="Who it is for">
          <div className="grid gap-10 md:grid-cols-2">
            <div>
              <p className="text-sm text-series-2">Receives fixed</p>
              <h3 className="mt-1 text-lg font-semibold">You earn funding and want a predictable income</h3>
              <p className="mt-2 text-base leading-relaxed text-muted">
                You run an HBAR carry trade and collect funding. You pay the floating rate into the swap and receive a fixed one, so your income no longer depends on where funding goes next.
              </p>
            </div>
            <div>
              <p className="text-sm text-series-1">Pays fixed</p>
              <h3 className="mt-1 text-lg font-semibold">You pay funding and want to cap the cost</h3>
              <p className="mt-2 text-base leading-relaxed text-muted">
                You hold a position that pays funding. You pay a fixed rate into the swap and receive the floating one, so a funding spike is covered by the swap.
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
          <div className="mt-10">
            <h3 className="mb-3 text-sm text-muted">Right now on testnet</h3>
            <LiveCounts />
          </div>
        </Section>

        <Section id="backtest" title="Backtest: the October 2025 crash"
          intro="We replayed the 10–11 October 2025 crash. Maximum drawdown, in fUSD (lower is better):">
          <div className="max-w-3xl space-y-4">
            {DRAWDOWN.map((d) => (
              <div key={d.label} className="grid grid-cols-[8.5rem_1fr] items-center gap-4 sm:grid-cols-[11rem_1fr]">
                <span className="text-sm">{d.label}</span>
                <div className="flex items-center gap-3">
                  <div className={`h-3 rounded-sm ${d.tone}`} style={{ width: `${(d.value / DRAWDOWN[0]!.value) * 85}%`, minWidth: "4px" }} />
                  <span className="num text-sm">{d.value.toFixed(2)}</span>
                </div>
              </div>
            ))}
          </div>
          <p className="mt-6 max-w-2xl text-base leading-relaxed text-muted">
            Most of the gap comes from quoting a wider spread: a book that always quotes wide, with no LLM, already holds the drawdown to 4.78.
            The LLM&apos;s timing adds about 5 fUSD of PnL over that always-wide book, and the backtest page shows the split.
          </p>
          <Link href="/replay" className="mt-4 inline-block rounded text-sm text-series-1 underline underline-offset-4">See the full backtest</Link>
        </Section>
      </main>
      <footer className="border-t border-rule px-4 py-6 text-sm text-muted sm:px-6">
        <div className="mx-auto max-w-[1200px]">Hedera testnet · not financial advice · built for the Hedera hackathon</div>
      </footer>
    </FeedProvider>
  );
}
