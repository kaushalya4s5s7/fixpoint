# dashboard (W7)
Next.js: live HCS panels, 4 attack buttons, replay tab. Hosted on Vercel. Spec §5.8.

## Run locally

```bash
# Mock mode: fixtures only, no keys, no network writes. Attack buttons return "MOCK:" refusals after 3 s.
MOCK=1 pnpm --filter @fixpoint/dashboard dev      # http://localhost:3000 (overview), /desk (live desk) and /replay

# Live mode: reads the mirror node and JSON-RPC with loadConfig("dashboard") from the repo-root .env.local / .env.
pnpm --filter @fixpoint/dashboard dev
```

- `pnpm --filter @fixpoint/dashboard test` (vitest, pure + mocked; nothing reaches testnet), `typecheck` (`next typegen && tsc`), `lint`, `build`.
- `/replay` reads `replay/results/oct2025.json` at build time (`force-static`). Until W6 writes it, it shows "not generated yet", or a clearly labelled mock curve when `MOCK=1`.
- Server env (never `NEXT_PUBLIC_`): the `dashboard` role in `packages/shared/src/config.ts`, i.e. the base keys plus `NEWS_POSTER_*`, `HEDGER_*`, `TREASURY_ID`, `HEDGER_EVM_ADDRESS`. Never `OPERATOR_*` (D24). `ATTACK_TOKEN` is required in live mode: unset means every attack is refused (403). POSTs need `x-attack-token` (401 if missing or wrong); open the desk once as `/desk?token=<ATTACK_TOKEN>`, and the UI moves the token to `sessionStorage` and drops it from the URL. Cooldowns: 120 s per attack per instance, plus 120 s across instances from the latest NEWS message (429). Optional public `NEXT_PUBLIC_REPO_URL` for the footer link.
