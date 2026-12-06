import { AbsoluteFill, interpolate, useCurrentFrame } from "remotion";
import { C, F } from "../theme";
import { clamp, FadeIn, Label, pct, prog, useCue, WordsIn } from "../lib";
import data from "../replay-data.json";

type Period = { t: string; apr: number | null; status: string; passive: number; agent: number };
const CRASH = (data.crash as Period[]).filter((p) => p.t >= "2025-10-03" && p.t < "2025-10-17");
const HEADLINES = data.headlines as { ts: string; text: string; source: string }[];
const pick = (needle: string) => HEADLINES.find((h) => h.text.includes(needle))!;

const CARDS = [
  { h: pick("crosses $125,000"), cue: "bitcoin had", fb: 4 },
  { h: pick("sheds $125 billion"), cue: "tariff", fb: 9 },
  { h: pick("Additional 100% China Tariff"), cue: "that night", fb: 14 },
  { h: pick("Record Liquidations"), cue: "record", fb: 17 },
];

const day = (ts: string) => new Date(ts).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" }) + ", " + ts.slice(11, 16) + " UTC";
const src = (s: string) => s.replace(/\s*\(via.*\)/, "");

/* Scene 4. October 2025: real headlines stack up while the real HBAR funding benchmark draws in and breaks. */
export const October = () => {
  const frame = useCurrentFrame();
  const cue = useCue();
  const tFell = cue("hbar funding", 24), tVenue = cue("one venue", 30);

  // Chart geometry.
  const CX = 1010, CY = 330, CW = 740, CH = 440, lo = -0.35, hi = 0.15;
  const x = (i: number) => CX + (i / (CRASH.length - 1)) * CW;
  const y = (v: number) => CY + ((hi - v) / (hi - lo)) * CH;
  const crashIdx = CRASH.findIndex((p) => p.t === "2025-10-11T16");
  // The line draws to just before the crash with the narration, then through it when the fall is spoken.
  const reveal = interpolate(frame, [10, tFell - 6, tFell + 40], [0, (crashIdx - 3) / (CRASH.length - 1), 1], { ...clamp });
  const segs: string[] = [];
  let d = "";
  CRASH.forEach((p, i) => {
    if (p.apr === null) { if (d) segs.push(d); d = ""; return; }
    d += `${d ? "L" : "M"}${x(i).toFixed(1)} ${y(p.apr).toFixed(1)} `;
  });
  if (d) segs.push(d);
  const clipW = reveal * CW;
  const peak = CRASH.findIndex((p) => p.t === "2025-10-10T16");
  const gapIdx = CRASH.findIndex((p) => p.apr === null);
  const pFell = prog(frame, tFell + 30, 18);
  const pVenue = prog(frame, tVenue, 20);

  return (
    <AbsoluteFill style={{ fontFamily: F.sans, color: C.ink }}>
      <div style={{ position: "absolute", left: 160, top: 96 }}>
        <WordsIn text="October 2025" start={cue("october", 3) - 4} stagger={4} style={{ fontFamily: F.display, fontSize: 84, fontWeight: 600, letterSpacing: "-0.03em" }} />
      </div>

      {/* Headlines: each new one lands on top of the stack; older ones step back. */}
      <div style={{ position: "absolute", left: 160, top: 250, width: 720, display: "flex", flexDirection: "column", gap: 14 }}>
        {CARDS.map((c, i) => {
          const t0 = cue(c.cue, c.fb);
          const p = prog(frame, t0, 20);
          const later = CARDS.filter((k, j) => j > i && frame >= cue(k.cue, k.fb)).length;
          const back = interpolate(later, [0, 3], [0, 3]);
          return (
            <div key={i} style={{
              width: 700, padding: "16px 24px", marginLeft: back * 10,
              background: C.paper, border: `1px solid ${C.rule}`, boxShadow: "0 16px 40px rgba(14,23,38,0.10)",
              opacity: p * (1 - back * 0.2), translate: `${(1 - p) * -60}px 0`, rotate: `${(1 - p) * -2}deg`,
              borderLeft: `5px solid ${i >= 1 ? C.critical : C.ink}`,
            }}>
              <div style={{ fontSize: 22, color: C.muted, display: "flex", justifyContent: "space-between" }}><span>{src(c.h.source)}</span><span style={{ fontFamily: F.mono }}>{day(c.h.ts)}</span></div>
              <div style={{ fontFamily: F.display, fontSize: 26, fontWeight: 600, lineHeight: 1.25, marginTop: 6 }}>{c.h.text}</div>
            </div>
          );
        })}
      </div>

      {/* HBAR funding benchmark, 8-hour periods, 3 to 17 Oct 2025. */}
      <div style={{ position: "absolute", left: CX - 20, top: 120, opacity: prog(frame, 6) }}>
        <Label>HBAR funding benchmark, 8-hour periods</Label>
        <div style={{ fontSize: 20, color: C.faint, marginTop: 4 }}>Binance, Bybit, Hyperliquid prints. Headlines as published.</div>
      </div>
      <svg width={1920} height={1080} style={{ position: "absolute", inset: 0 }}>
        <defs><clipPath id="rev"><rect x={CX - 10} y={0} width={clipW + 20} height={1080} /></clipPath></defs>
        {[0.1, 0, -0.1, -0.2, -0.3].map((t) => (
          <g key={t} opacity={prog(frame, 8)}>
            <line x1={CX} x2={CX + CW} y1={y(t)} y2={y(t)} stroke={C.rule} strokeWidth={t === 0 ? 2 : 1} strokeDasharray={t === 0 ? undefined : "3 6"} />
            <text x={CX + CW + 16} y={y(t) + 8} fontFamily={F.mono} fontSize={22} fill={C.faint}>{t === 0 ? "0%" : pct(t, 0)}</text>
          </g>
        ))}
        <g clipPath="url(#rev)">
          {segs.map((s, i) => <path key={i} d={s} fill="none" stroke={C.slate} strokeWidth={4} strokeLinejoin="round" />)}
          {gapIdx > 0 && <rect x={x(gapIdx) - 10} y={CY} width={20} height={CH} fill="url(#hatch)" opacity={0.6} />}
        </g>
        <defs>
          <pattern id="hatch" width="8" height="8" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><line x1="0" y1="0" x2="0" y2="8" stroke={C.critical} strokeWidth="2" /></pattern>
        </defs>
        {/* Before and after. */}
        <g opacity={pFell}>
          <circle cx={x(peak)} cy={y(CRASH[peak]!.apr!)} r={9} fill={C.ink} />
          <text x={x(peak) - 16} y={y(CRASH[peak]!.apr!) - 22} textAnchor="end" fontFamily={F.display} fontWeight={600} fontSize={34} fill={C.ink}>{pct(CRASH[peak]!.apr!, 2)}</text>
          <text x={x(peak) - 16} y={y(CRASH[peak]!.apr!) - 62} textAnchor="end" fontFamily={F.sans} fontSize={22} fill={C.muted}>10 Oct, 16:00</text>
          <circle cx={x(crashIdx)} cy={y(CRASH[crashIdx]!.apr!)} r={10} fill={C.critical} />
          <text x={x(crashIdx) + 20} y={y(CRASH[crashIdx]!.apr!) + 12} fontFamily={F.display} fontWeight={600} fontSize={44} fill={C.critical}>{pct(CRASH[crashIdx]!.apr!, 2)}</text>
          <text x={x(crashIdx) + 20} y={y(CRASH[crashIdx]!.apr!) + 46} fontFamily={F.sans} fontSize={22} fill={C.muted}>11 Oct, 16:00</text>
        </g>
        {/* The venue that broke. */}
        <g opacity={pVenue}>
          <line x1={x(gapIdx)} x2={x(gapIdx)} y1={y(lo) - 20} y2={y(lo) + 70 * pVenue} stroke={C.critical} strokeWidth={3} markerEnd="" />
          <path d={`M${x(gapIdx) - 12} ${y(lo) + 58 * pVenue} L${x(gapIdx)} ${y(lo) + 76 * pVenue} L${x(gapIdx) + 12} ${y(lo) + 58 * pVenue}`} fill="none" stroke={C.critical} strokeWidth={3} />
        </g>
      </svg>
      <FadeIn start={tVenue + 8} style={{ position: "absolute", left: CX - 20, top: y(lo) + 90, width: 860 }}>
        <div style={{ fontFamily: F.display, fontSize: 40, fontWeight: 600, color: C.critical }}>Bybit printed −473.6%</div>
        <div style={{ fontSize: 26, color: C.muted }}>11 Oct, 00:00 UTC. Off the chart. No rate posted that period.</div>
      </FadeIn>

    </AbsoluteFill>
  );
};

/* Scene 5. Why the earlier fixed-rate protocols died. Three causes; each is struck through as it's named. */
export const Failed = () => {
  const frame = useCurrentFrame();
  const cue = useCue();
  const rows = [
    { t: "Passive liquidity", s: "Whoever saw the move first picked it off.", c: cue("passive", 4) },
    { t: "One venue as the oracle", s: "One bad print settles every swap wrong.", c: cue("oracle", 9) },
    { t: "A black-box market maker", s: "Nobody could ask why it did what it did.", c: cue("nobody", 13) },
  ];
  return (
    <AbsoluteFill style={{ fontFamily: F.sans, color: C.ink }}>
      <div style={{ position: "absolute", left: 160, top: 130 }}>
        <WordsIn text="Why fixed-rate protocols died" start={4} stagger={4} style={{ fontFamily: F.display, fontSize: 84, fontWeight: 600, letterSpacing: "-0.03em" }} />
      </div>
      <div style={{ position: "absolute", left: 160, right: 160, top: 360, display: "flex", flexDirection: "column", gap: 0 }}>
        {rows.map((r, i) => {
          const p = prog(frame, r.c, 20);
          const strike = prog(frame, r.c + 34, 22);
          return (
            <div key={i} style={{ display: "flex", alignItems: "baseline", gap: 40, padding: "34px 0", borderTop: `1px solid ${C.rule}`, opacity: p, translate: `${(1 - p) * 40}px 0` }}>
              <div style={{ width: 16, height: 16, background: C.ink, rotate: "45deg", flexShrink: 0, translate: "0 -10px" }} />
              <div style={{ position: "relative", fontFamily: F.display, fontSize: 60, fontWeight: 600, width: 860 }}>
                <span style={{ color: interpolate(strike, [0, 1], [0, 1]) > 0.5 ? C.muted : C.ink }}>{r.t}</span>
                <div style={{ position: "absolute", left: 0, top: "52%", height: 5, width: `${strike * 100}%`, maxWidth: 820, background: C.critical }} />
              </div>
              <div style={{ fontSize: 36, color: C.muted }}>{r.s}</div>
            </div>
          );
        })}
      </div>
    </AbsoluteFill>
  );
};
