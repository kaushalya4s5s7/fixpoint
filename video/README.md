# Fixpoint demo video

A 5-minute walkthrough, written as code with [Remotion](https://www.remotion.dev). Every number, chart and headline comes from the testnet record (`docs/07-proof-walkthrough.md`) or the October 2025 replay (`replay/results/oct2025.json`). The screenshots are real HashScan pages.

```bash
npm install
npm run dev        # preview in Remotion Studio
npm run voice      # narration via ElevenLabs (ELEVENLABS_API_KEY in the repo's .env), with word timings
npm run render     # out/fixpoint-demo.mp4
npm run shots      # re-capture HashScan and app screenshots
```

- `src/script.ts`: the narration. Edit the words, then `npm run voice`.
- `src/vo-timing.json`: word-level timings. Captions and animations cue off the spoken words.
- `public/music.mp3`: an ambient bed synthesised with ffmpeg sine tones, so there are no licensing questions.
