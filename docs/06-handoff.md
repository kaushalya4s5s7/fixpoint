# 06 · Handoff to the implementation session

## Start the fresh session like this

1. Open Claude Code in `~/Desktop/TUM/fixpoint`. `CLAUDE.md` loads automatically.
2. Say: *"Read `docs/superpowers/specs/2026-12-06-fixpoint-design.md` and write the implementation plan with the writing-plans skill, organised by the workstreams W0–W8 in section 12, for parallel agent development."*
3. After approving the plan, run W0 first (it freezes the interfaces), then dispatch W1, W2, W6 and W7 in parallel, then W3–W5, then W8.

## What the plan must include

- **Crux checks C1–C5 as the first tasks** (`docs/04-cruxes.md`). Their results may change D1/D3/D8 or the contract design. Re-read the spec after them.
- For every workstream: files owned, the frozen interface it uses, tests that prove it done, and the command that shows it working.
- File ownership rules for parallel agents. Only W0 edits `packages/shared` after the freeze; others request changes. Each workstream owns its folder.
- The parity fixture task: a Python script (run with `nautilus_lab/.venv`) that writes `packages/quant/test/fixtures/*.json` from `hedges.py`.
- The e2e script and the `verify` CLI as acceptance gates for "done".

## Done means

- `pnpm test` is green across the workspace.
- `pnpm verify` prints PASS on testnet data.
- `pnpm replay` prints the same hash twice, plus the passive-versus-agent numbers.
- The dashboard is hosted and all 4 attack buttons produce visible refusals.
- The README has the judge path, the honesty table and the friction log, and `docs/02-demo-script.md` has the real numbers filled in.

## Skills worth loading in that session

- `superpowers:writing-plans` → `superpowers:subagent-driven-development` or `superpowers:dispatching-parallel-agents`.
- LLM perception is Gemini `gemini-3.5-flash-lite` via REST `fetch` (D20, amended); no SDK skill needed.
- `superpowers:test-driven-development` for the quant and contract workstreams.
- `superpowers:verification-before-completion` before claiming anything works.
