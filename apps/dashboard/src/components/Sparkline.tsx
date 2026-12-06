"use client";
import { Line, LineChart, ResponsiveContainer, Tooltip, YAxis } from "recharts";

/** One series (posted benchmark APR); the panel title names it, so no legend. */
export function Sparkline({ data }: { data: { period: number; apr: number }[] }) {
  const rows = data.map((d) => ({ period: d.period, apr: d.apr * 100 }));
  return (
    <div className="h-16 w-full" role="img" aria-label={`Posted benchmark APR over the last ${rows.length} periods`}>
      <ResponsiveContainer width="100%" height="100%">
        <LineChart data={rows} margin={{ top: 4, right: 4, bottom: 4, left: 4 }}>
          <YAxis hide domain={["dataMin - 0.5", "dataMax + 0.5"]} />
          <Tooltip
            cursor={{ stroke: "var(--color-rule)" }}
            contentStyle={{ background: "var(--color-raised)", border: "1px solid var(--color-rule)", borderRadius: 4, fontSize: 12 }}
            labelFormatter={(_, p) => `period ${p?.[0]?.payload?.period ?? ""}`}
            formatter={(v) => [`${Number(v).toFixed(2)}%`, "benchmark"]}
          />
          <Line type="monotone" dataKey="apr" stroke="var(--color-series-1)" strokeWidth={2} dot={false} isAnimationActive={false} />
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}
