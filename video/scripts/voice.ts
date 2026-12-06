// Generates the narration with ElevenLabs, one MP3 per scene, plus word timings for captions and animation cues.
// Reads ELEVENLABS_API_KEY from the repo's .env (never printed). Optional: ELEVENLABS_VOICE_ID, ELEVENLABS_MODEL.
// Usage: node scripts/voice.ts            (all scenes)
//        node scripts/voice.ts open idea  (just these)
// Without a key, `node scripts/voice.ts --estimate` writes estimated timings so the video can be previewed silent.
import { readFileSync, writeFileSync, mkdirSync, existsSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { SCRIPT, CAPTION_FIX } from "../src/script.ts";

const ROOT = new URL("../", import.meta.url).pathname;
const TIMING = `${ROOT}src/vo-timing.json`;
type Word = { w: string; s: number; e: number };
type Timing = Record<string, { dur: number; words: Word[]; audio: boolean }>;

const caption = (t: string) => CAPTION_FIX.reduce((acc, [re, to]) => acc.replace(re, to), t);
const timing: Timing = existsSync(TIMING) ? JSON.parse(readFileSync(TIMING, "utf8")) : {};

function estimate(id: string, text: string) {
  // About 2.55 spoken words per second, plus a little for sentence pauses.
  const words = caption(text).split(/\s+/);
  let t = 0;
  const out: Word[] = words.map((w) => {
    const d = 0.3 + w.length * 0.035 + (/[.,?!]$/.test(w) ? 0.28 : 0);
    const r = { w, s: t, e: t + d };
    t += d;
    return r;
  });
  timing[id] = { dur: t, words: out, audio: false };
}

function keyFromEnv(): string | undefined {
  if (process.env.ELEVENLABS_API_KEY) return process.env.ELEVENLABS_API_KEY;
  for (const f of [`${ROOT}../.env`, `${ROOT}../.env.local`]) {
    if (!existsSync(f)) continue;
    const m = readFileSync(f, "utf8").match(/^ELEVENLABS_API_KEY=(.+)$/m);
    if (m) return m[1]!.trim().replace(/^["']|["']$/g, "");
  }
}

const args = process.argv.slice(2);
if (args.includes("--estimate")) {
  for (const s of SCRIPT) if (!timing[s.id]?.audio) estimate(s.id, s.say);
  writeFileSync(TIMING, JSON.stringify(timing, null, 1));
  console.log("wrote estimated timings");
  process.exit(0);
}

const key = keyFromEnv();
if (!key) { console.error("ELEVENLABS_API_KEY is not set in .env. Run with --estimate for a silent preview."); process.exit(1); }
const VOICE = process.env.ELEVENLABS_VOICE_ID ?? "nPczCjzI2devNBz1zQrb"; // "Brian": calm, warm, conversational
const MODEL = process.env.ELEVENLABS_MODEL ?? "eleven_multilingual_v2";
mkdirSync(`${ROOT}public/vo`, { recursive: true });

const only = args.filter((a) => !a.startsWith("--"));
for (let i = 0; i < SCRIPT.length; i++) {
  const s = SCRIPT[i]!;
  if (only.length && !only.includes(s.id)) continue;
  const res = await fetch(`https://api.elevenlabs.io/v1/text-to-speech/${VOICE}/with-timestamps?output_format=mp3_44100_128`, {
    method: "POST",
    headers: { "xi-api-key": key, "content-type": "application/json" },
    body: JSON.stringify({
      text: s.say,
      model_id: MODEL,
      previous_text: SCRIPT[i - 1]?.say,
      next_text: SCRIPT[i + 1]?.say,
      voice_settings: { stability: 0.34, similarity_boost: 0.78, style: 0.5, use_speaker_boost: true, speed: 1.0 },
    }),
  });
  if (!res.ok) { console.error(`${s.id}: HTTP ${res.status} ${(await res.text()).slice(0, 300)}`); process.exit(1); }
  const j = (await res.json()) as { audio_base64: string; alignment: { characters: string[]; character_start_times_seconds: number[]; character_end_times_seconds: number[] } };
  const file = `${ROOT}public/vo/${s.id}.mp3`;
  writeFileSync(file, Buffer.from(j.audio_base64, "base64"));

  // Characters → words, with start/end times.
  const { characters: ch, character_start_times_seconds: st, character_end_times_seconds: en } = j.alignment;
  const words: Word[] = [];
  let cur: Word | null = null;
  for (let k = 0; k < ch.length; k++) {
    if (/\s/.test(ch[k]!)) { if (cur) { words.push(cur); cur = null; } continue; }
    if (!cur) cur = { w: "", s: st[k]!, e: en[k]! };
    cur.w += ch[k];
    cur.e = en[k]!;
  }
  if (cur) words.push(cur);
  for (const w of words) w.w = caption(w.w);
  const dur = Number(execFileSync("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", file]).toString().trim());
  timing[s.id] = { dur, words, audio: true };
  writeFileSync(TIMING, JSON.stringify(timing, null, 1));
  console.log(`${s.id}: ${dur.toFixed(2)} s, ${words.length} words`);
}
const total = SCRIPT.reduce((a, s) => a + (timing[s.id]?.dur ?? 0), 0);
console.log(`narration total ${total.toFixed(1)} s`);
// Whole video = narration + per-scene lead/tail − transition overlaps (see src/Video.tsx). Must land in 2 to 4 minutes.
const video = total + SCRIPT.length * (0.5 + 0.7) - (SCRIPT.length - 1) * (14 / 30);
console.log(`video length ${Math.floor(video / 60)}:${String(Math.round(video % 60)).padStart(2, "0")}`);
if (video < 120 || video > 240) { console.error("OUT OF RANGE: the video must be 2 to 4 minutes. Trim or extend src/script.ts."); process.exit(2); }
