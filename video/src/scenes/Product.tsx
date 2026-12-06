import { AbsoluteFill, interpolate, useCurrentFrame } from "remotion";
import { C, F } from "../theme";
import { FadeIn, Label, MaskUp, pct, prog, Ticks, useCue, WordsIn } from "../lib";
import data from "../replay-data.json";

type Period = { t: string; apr: number | null };
/** 9 Oct 00:00 to 12 Oct 16:00 UTC: the crash, period by period, with the one period no rate could be posted. */
const SLABS = (data.crash as Period[]).filter((p) => p.t >= "2025-10-09T00" && p.t <= "2025-10-12T16");
/** The agent's receive-fixed quote at 10 Oct 16:00 UTC, the last period before the crash (replay/results/oct2025.json). */
const K = 0.024749;

/* Scene 6. The product, in isometric 3D: floating slabs, a cobalt fixed plane, and the gap that settles. */
export const Idea = () => {
  const frame = useCurrentFrame();
  const cue = useCue();
  const tSlab = cue("each slab", 2), tPlane = cue("the blue plane", 6), tGap = cue("settles the gap", 11), tTrade = cue("you swap", 16);

  const C30 = Math.cos(Math.PI / 6), S30 = 0.5, U = 54, WD = 0.42, DP = 1.3, HS = 880;
  const OX = 300, OY = 380;
  const P = (a: number, d: number, h: number): [number, number] => [OX + (a - d) * C30 * U, OY + (a + d) * S30 * U - h * HS];
  const pts = (p: [number, number][]) => p.map((q) => q.join(",")).join(" ");
  const n = SLABS.length;
  const a0 = -0.5, a1 = n - 1 + WD + 0.5, d0 = -0.35, d1 = DP + 0.35;
  const plane = (h: number) => [P(a0, d0, h), P(a1, d0, h), P(a1, d1, h), P(a0, d1, h)];

  const planeP = prog(frame, tPlane, 34);
  const planeH = interpolate(planeP, [0, 1], [0.2, K]);
  const slabRise = (i: number) => prog(frame, tSlab + i * 4, 22);

  const slab = (i: number, lo: number, hi: number, deep: boolean) => {
    if (hi - lo < 1e-9) return null;
    const s = i, e = i + WD;
    const f = deep ? ["#aab3c2", "#7f8ba0", "#d3d8e1"] : ["#c3cad6", "#94a0b2", "#e6e9ef"];
    return (
      <g key={`${i}${deep}`}>
        <polygon points={pts([P(s, DP, lo), P(e, DP, lo), P(e, DP, hi), P(s, DP, hi)])} fill={f[0]} stroke="#7a8699" strokeWidth={0.8} />
        <polygon points={pts([P(e, 0, lo), P(e, DP, lo), P(e, DP, hi), P(e, 0, hi)])} fill={f[1]} stroke="#6b778b" strokeWidth={0.8} />
        <polygon points={pts([P(s, 0, hi), P(e, 0, hi), P(e, DP, hi), P(s, DP, hi)])} fill={f[2]} stroke="#7a8699" strokeWidth={0.8} />
      </g>
    );
  };
  const hs = SLABS.map((p, i) => (p.apr === null ? null : p.apr * slabRise(i)));
  const planeOn = planeP > 0;
  const under = hs.map((v, i) => v === null ? null : slab(i, Math.min(0, v), planeOn ? Math.min(Math.max(0, v), planeH) : Math.max(0, v), true));
  const over = hs.map((v, i) => v === null || !planeOn ? null : slab(i, Math.max(Math.min(0, v), planeH), Math.max(0, v), false));
  const gapP = prog(frame, tGap, 30);

  return (
    <AbsoluteFill style={{ fontFamily: F.sans, color: C.ink }}>
      <svg width={1920} height={1080} style={{ position: "absolute", inset: 0 }}>
        <defs>
          <pattern id="fh" width="9" height="9" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><line x1="0" y1="0" x2="0" y2="9" stroke="#d5dae2" strokeWidth="1.2" /></pattern>
          <pattern id="nh" width="9" height="9" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><line x1="0" y1="0" x2="0" y2="9" stroke={C.critical} strokeWidth="1.5" /></pattern>
        </defs>
        <g opacity={prog(frame, 0, 20)}>
          <polygon points={pts(plane(0))} fill="url(#fh)" stroke="#b9c1cd" strokeWidth={1.2} />
        </g>
        {/* Empty slot: the period with no posted rate. */}
        {SLABS.map((p, i) => p.apr === null && (
          <polygon key={i} points={pts([P(i, 0, 0), P(i + WD, 0, 0), P(i + WD, DP, 0), P(i, DP, 0)])} fill="url(#nh)" stroke={C.critical} strokeWidth={1.2} opacity={slabRise(i)} />
        ))}
        {under}
        {planeOn && (
          <g opacity={planeP}>
            <polygon points={pts(plane(planeH))} fill={C.primary} fillOpacity={0.14} stroke={C.primary} strokeWidth={2.5} />
            <line x1={plane(planeH)[0]![0]} y1={plane(planeH)[0]![1]} x2={plane(planeH)[1]![0]} y2={plane(planeH)[1]![1]} stroke={C.primary} strokeWidth={5} />
          </g>
        )}
        {over}
        {/* The gap that settles each period: plane to slab top, at the slab's front edge. */}
        {gapP > 0 && SLABS.map((p, i) => {
          if (p.apr === null) return null;
          const [gx, gy0] = P(i + WD, 0, K);
          const [, gy1] = P(i + WD, 0, p.apr);
          const yy = gy0 + (gy1 - gy0) * prog(frame, tGap + i * 2, 16);
          return <line key={i} x1={gx + 6} x2={gx + 6} y1={gy0} y2={yy} stroke={p.apr > K ? C.slate : C.critical} strokeWidth={3} />;
        })}
      </svg>

      <div style={{ position: "absolute", left: 160, top: 96, width: 900 }}>
        <MaskUp start={4}><div style={{ fontFamily: F.display, fontSize: 76, fontWeight: 600, letterSpacing: "-0.03em" }}>Floating in. Fixed out.</div></MaskUp>
      </div>

      <div style={{ position: "absolute", right: 140, top: 250, width: 560, display: "flex", flexDirection: "column", gap: 34 }}>
        <FadeIn start={tSlab}>
          <div style={{ display: "flex", alignItems: "center", gap: 14 }}><div style={{ width: 26, height: 26, background: "#c3cad6", border: "1px solid #7a8699" }} /><Label color={C.ink}>Floating: one slab per 8-hour period</Label></div>
          <div style={{ fontSize: 26, color: C.muted, marginTop: 6 }}>HBAR funding, 9 to 12 Oct 2025, from +10.95% to −29.96%</div>
        </FadeIn>
        <FadeIn start={tPlane + 10}>
          <div style={{ display: "flex", alignItems: "center", gap: 14 }}><div style={{ width: 26, height: 26, background: "rgba(29,63,216,0.16)", border: `3px solid ${C.primary}` }} /><Label color={C.primary}>Fixed: {pct(K, 2)}, locked</Label></div>
          <div style={{ fontSize: 26, color: C.muted, marginTop: 6 }}>The agent&apos;s quote at 10 Oct 16:00, just before the crash</div>
        </FadeIn>
        <FadeIn start={tGap + 6}>
          <Label color={C.ink}>Each period the contract settles</Label>
          <div style={{ fontFamily: F.mono, fontSize: 30, marginTop: 10, padding: "14px 18px", background: C.panel, border: `1px solid ${C.rule}` }}>notional × (fixed − floating) × time</div>
          <div style={{ fontSize: 26, color: C.muted, marginTop: 8 }}>in fUSD, by the FundingSwap contract on Hedera</div>
        </FadeIn>
        <FadeIn start={cue("each slab", 2) + 60}>
          <div style={{ display: "flex", alignItems: "center", gap: 14 }}><div style={{ width: 26, height: 26, background: "url(#nh)", border: `2px solid ${C.critical}`, backgroundImage: `repeating-linear-gradient(135deg, ${C.critical} 0 2px, transparent 2px 7px)` }} /><span style={{ fontSize: 26, color: C.muted }}>No rate posted (venues broke): nothing settles</span></div>
        </FadeIn>
      </div>

      <div style={{ position: "absolute", left: 160, top: 196 }}>
        <WordsIn text="A rate you can plan around." start={tTrade + 20} stagger={4} style={{ fontFamily: F.display, fontSize: 46, fontWeight: 600, color: C.primary }} />
      </div>
    </AbsoluteFill>
  );
};

/* Scene 7. Three agents; the AI's one-way dial on the market maker. */
export const Agents = () => {
  const frame = useCurrentFrame();
  const cue = useCue();
  const cols = [
    { name: "Benchmark", line: "Reads 4 venues, drops outliers, posts the median.", t: cue("the benchmark", 2), icon: "bench" },
    { name: "Market maker", line: "Prices quotes with deterministic math.", t: cue("the market maker", 8), icon: "mm" },
    { name: "Hedger", line: "Sizes the trade with a CVaR budget, then opens it.", t: cue("and the hedger", 22), icon: "hedge" },
  ] as const;
  const knobs = [
    { k: "Wider", ok: true, t: cue("wider", 15) },
    { k: "Smaller", ok: true, t: cue("smaller", 16) },
    { k: "Pause", ok: true, t: cue("paused", 17) },
    { k: "Tighter", ok: false, t: cue("never tighter", 18) },
    { k: "Bigger", ok: false, t: cue("never bigger", 19) },
  ];
  const Icon = ({ kind, p }: { kind: string; p: number }) => (
    <svg width="140" height="90" viewBox="0 0 140 90" style={{ opacity: p }}>
      {kind === "bench" && (<>
        {[[20, 50], [50, 40], [80, 46], [110, 10]].map(([cx, cy], i) => (
          <rect key={i} x={cx! - 7} y={cy! - 7} width={14} height={14} transform={`rotate(45 ${cx} ${cy})`} fill={i === 3 ? "none" : C.slate} stroke={i === 3 ? C.critical : C.slate} strokeWidth={2} />
        ))}
        <path d="M100 0 L120 20 M120 0 L100 20" stroke={C.critical} strokeWidth={2.5} />
        <line x1={0} x2={140} y1={45} y2={45} stroke={C.primary} strokeWidth={4} strokeDasharray={140} strokeDashoffset={140 * (1 - p)} />
      </>)}
      {kind === "mm" && (<>
        <line x1={10} x2={130} y1={45 - 12 - 14 * p} y2={45 - 12 - 14 * p} stroke={C.ink} strokeWidth={3} />
        <line x1={10} x2={130} y1={45 + 12 + 14 * p} y2={45 + 12 + 14 * p} stroke={C.ink} strokeWidth={3} />
        <line x1={10} x2={130} y1={45} y2={45} stroke={C.primary} strokeWidth={3} strokeDasharray="6 6" />
      </>)}
      {kind === "hedge" && (<>
        <rect x={45} y={20} width={50} height={50} transform="rotate(45 70 45)" fill="none" stroke={C.ink} strokeWidth={3} />
        <line x1={20} x2={120} y1={45} y2={45} stroke={C.primary} strokeWidth={4} />
      </>)}
    </svg>
  );
  return (
    <AbsoluteFill style={{ fontFamily: F.sans, color: C.ink }}>
      <div style={{ position: "absolute", left: 160, top: 96 }}>
        <WordsIn text="Three agents run the desk" start={2} stagger={4} style={{ fontFamily: F.display, fontSize: 76, fontWeight: 600, letterSpacing: "-0.03em" }} />
      </div>
      <div style={{ position: "absolute", left: 160, right: 160, top: 260, display: "grid", gridTemplateColumns: "1fr 1.25fr 1fr", gap: 0, borderLeft: `1px solid ${C.rule}`, borderTop: `1px solid ${C.rule}` }}>
        {cols.map((c) => {
          const p = prog(frame, c.t, 22);
          const idx = cols.findIndex((k) => k.name === c.name);
          const active = frame >= c.t && (idx === cols.length - 1 || frame < cols[idx + 1]!.t);
          return (
            <div key={c.name} style={{ position: "relative", padding: "36px 36px 40px", borderRight: `1px solid ${C.rule}`, borderBottom: `1px solid ${C.rule}`, background: C.paper, opacity: 0.25 + 0.75 * p, minHeight: 560 }}>
              {active && <Ticks color={C.primary} />}
              <Icon kind={c.icon} p={p} />
              <div style={{ fontFamily: F.display, fontSize: 50, fontWeight: 600, marginTop: 20 }}>{c.name}</div>
              <div style={{ fontSize: 30, color: C.muted, marginTop: 10, lineHeight: 1.35 }}>{c.line}</div>
              {c.icon === "mm" && (
                <div style={{ marginTop: 30 }}>
                  <FadeIn start={cue("the ai on top", 11)}><Label color={C.ink}>What the AI may change</Label></FadeIn>
                  <div style={{ display: "flex", flexWrap: "wrap", gap: 12, marginTop: 14 }}>
                    {knobs.map((k) => {
                      const q = prog(frame, k.t, 12);
                      return (
                        <div key={k.k} style={{
                          display: "flex", alignItems: "center", gap: 8, padding: "8px 16px", fontSize: 28, fontWeight: 500,
                          border: `2px solid ${k.ok ? C.primary : C.critical}`, color: k.ok ? C.primary : C.critical,
                          opacity: q, scale: `${0.8 + 0.2 * q}`, textDecoration: k.ok ? undefined : "line-through",
                        }}>
                          {k.ok ? "✓" : "✕"} {k.k}
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          );
        })}
      </div>
    </AbsoluteFill>
  );
};

/* Scene 8. The rule: the reason is published on HCS first, then the transaction cites it. Real pair: DECISION #18 → swap #3. */
export const Rule = () => {
  const frame = useCurrentFrame();
  const cue = useCue();
  const tWhy = cue("write down why", 4), tThen = cue("only then", 9), tRF = cue("reason first", 14), tGap = cue("then action", 18);
  const AX0 = 260, AX1 = 1660, AY = 720;
  const tx = (s: number) => AX0 + ((s - 20) / 7) * (AX1 - AX0); // seconds past 09:14:20
  const A = 22.02, B = 24.47;
  const pA = prog(frame, tWhy, 22), pB = prog(frame, tThen, 22), pG = prog(frame, tGap, 20);
  return (
    <AbsoluteFill style={{ fontFamily: F.sans, color: C.ink }}>
      <div style={{ position: "absolute", left: 160, top: 110, display: "flex", gap: 30, alignItems: "baseline" }}>
        <MaskUp start={tRF}><span style={{ fontFamily: F.display, fontSize: 110, fontWeight: 600, letterSpacing: "-0.04em", color: C.primary }}>Reason first.</span></MaskUp>
        <MaskUp start={tRF + 18}><span style={{ fontFamily: F.display, fontSize: 110, fontWeight: 600, letterSpacing: "-0.04em" }}>Then action.</span></MaskUp>
      </div>
      <FadeIn start={4} style={{ position: "absolute", left: 160, top: 260 }}><Label>A real pair from 6 Dec 2026, 09:14 UTC</Label></FadeIn>

      {/* Time axis. */}
      <div style={{ position: "absolute", left: AX0, top: AY, width: AX1 - AX0, height: 3, background: C.ink, scale: `${prog(frame, 6, 30)} 1`, transformOrigin: "0 0" }} />
      {[20, 21, 22, 23, 24, 25, 26, 27].map((s) => (
        <div key={s} style={{ position: "absolute", left: tx(s) - 60, top: AY + 18, width: 120, textAlign: "center", fontFamily: F.mono, fontSize: 22, color: C.faint, opacity: prog(frame, 14) }}>09:14:{s}</div>
      ))}

      {/* A: the HCS message. */}
      <div style={{ position: "absolute", left: tx(A), top: AY, opacity: pA }}>
        <div style={{ position: "absolute", left: -12, top: -12, width: 24, height: 24, rotate: "45deg", background: C.primary }} />
        <div style={{ position: "absolute", left: -1, top: -150 + (1 - pA) * -40, width: 2, height: 140, background: C.primary }} />
        <div style={{ position: "absolute", left: -460, top: -330 + (1 - pA) * -40, width: 520, padding: "20px 24px", border: `2px solid ${C.primary}`, background: C.paper }}>
          <div style={{ fontSize: 24, color: C.primary, fontWeight: 600 }}>Hedera Consensus Service</div>
          <div style={{ fontFamily: F.display, fontSize: 38, fontWeight: 600, marginTop: 4 }}>HEDGE DECISION #18</div>
          <div style={{ fontSize: 24, color: C.muted, marginTop: 6 }}>Rate, size, which quote, and why</div>
        </div>
      </div>
      {/* B: the transaction citing it. */}
      <div style={{ position: "absolute", left: tx(B), top: AY, opacity: pB }}>
        <div style={{ position: "absolute", left: -12, top: -12, width: 24, height: 24, background: C.ink }} />
        <div style={{ position: "absolute", left: -1, top: -150 + (1 - pB) * -40, width: 2, height: 140, background: C.ink }} />
        <div style={{ position: "absolute", left: -40, top: -330 + (1 - pB) * -40, width: 540, padding: "20px 24px", border: `2px solid ${C.ink}`, background: C.paper }}>
          <div style={{ fontSize: 24, color: C.muted, fontWeight: 600 }}>FundingSwap contract</div>
          <div style={{ fontFamily: F.display, fontSize: 38, fontWeight: 600, marginTop: 4 }}>open() swap #3</div>
          <div style={{ fontFamily: F.mono, fontSize: 24, color: C.primary, marginTop: 6 }}>decisionSeq = 18</div>
        </div>
      </div>
      {/* The lead. */}
      <div style={{ position: "absolute", left: tx(A), top: AY + 66, width: (tx(B) - tx(A)) * pG, height: 26, borderBottom: `3px solid ${C.ink}`, borderLeft: `3px solid ${C.ink}`, borderRight: pG > 0.97 ? `3px solid ${C.ink}` : undefined, opacity: pG }} />
      <div style={{ position: "absolute", left: (tx(A) + tx(B)) / 2 - 150, width: 300, top: AY + 100, textAlign: "center", fontFamily: F.display, fontSize: 44, fontWeight: 600, opacity: pG }}>2.45 s</div>
      <FadeIn start={cue("every single time", 22)} style={{ position: "absolute", right: 160, top: 840, textAlign: "right" }}>
        <div style={{ fontFamily: F.display, fontSize: 48, fontWeight: 600 }}>28 of 28 transactions</div>
        <div style={{ fontSize: 28, color: C.muted }}>preceded by their reason, checked from public data</div>
      </FadeIn>
    </AbsoluteFill>
  );
};

