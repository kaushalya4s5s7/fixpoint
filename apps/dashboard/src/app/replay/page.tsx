import fs from "node:fs";
import path from "node:path";
import { ReplayCharts } from "@/components/ReplayCharts";
import { mockReplay } from "@/lib/mock";
import { replayRows, type ReplayFile } from "@/lib/replay";
import { isMock } from "@/lib/server/env";

export const dynamic = "force-static";

const REPLAY_DIR = path.join(process.cwd(), "..", "..", "replay");

export default function ReplayPage() {
  const p = path.join(REPLAY_DIR, "results", "oct2025.json");
  const real = fs.existsSync(p);
  if (!real && !isMock()) {
    return <main className="p-6 text-sm text-muted">Replay results not generated yet (run <code className="num text-text">pnpm replay</code>).</main>;
  }
  const r: ReplayFile = real ? JSON.parse(fs.readFileSync(p, "utf8")) : mockReplay();
  const tapePath = path.join(REPLAY_DIR, "llm-tape.json");
  const tapeModel = fs.existsSync(tapePath) ? String((JSON.parse(fs.readFileSync(tapePath, "utf8")) as { model?: unknown }).model ?? "unknown") : null;
  return <ReplayCharts rows={replayRows(r)} summary={r.summary} meta={{ ...r.meta, hash: r.hash, tapeModel }} mock={!real} />;
}
