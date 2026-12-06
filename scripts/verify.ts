import { loadEnvFiles } from "@fixpoint/shared";
import { verifyEvents } from "./src/verify-core";
import { EXIT, fetchInputs, formatJson, formatReport, MirrorError, IdentityMismatch, parseVerifyArgs, resolveIdentity, USAGE } from "./src/verify-cli";

/**
 * pnpm verify --contract 0x… --rate 0.0.R --quotes 0.0.Q --decisions 0.0.D --benchmark-id 0.0.B --mm-id 0.0.M --hedger-id 0.0.H
 *             [--hedger 0x…] [--mm 0x…] [--mirror URL] [--json] [--no-env]
 * Keyless: reads only the public mirror node. Missing flags fall back to the environment and .env.local (ids only; no key
 * is ever read). --no-env skips .env.local and the environment entirely, the way a judge without the repo's env runs it.
 * Exit codes: 0 PASS · 1 FAIL · 2 usage, id not bound to the contract, or override mismatch · 3 mirror read failed · 4 verify error.
 * `pnpm verify` (pnpm 9) reports every non-zero code as 1; for the distinct codes run `cd scripts && npx tsx verify.ts …`.
 */
const argv = process.argv.slice(2);
if (argv.includes("--help") || argv.includes("-h")) { console.log(USAGE); process.exit(EXIT.pass); }
const noEnv = argv.includes("--no-env");
if (!noEnv) loadEnvFiles();
const { opts, problems } = parseVerifyArgs(argv, noEnv ? {} : process.env);
if (!opts) { console.error(problems.join("\n") + "\n" + USAGE); process.exit(EXIT.usage); }

let ids, data;
try {
  ids = await resolveIdentity(opts);
  data = await fetchInputs(opts);
} catch (e) {
  if (e instanceof IdentityMismatch) { console.error(e.message); process.exit(EXIT.usage); }
  if (e instanceof MirrorError) { console.error(`mirror read failed: ${e.message}`); process.exit(EXIT.mirror); }
  console.error(`verify error: ${String(e)}`); process.exit(EXIT.verifyError);
}

let result;
try { result = verifyEvents({ ...data, payers: opts.payers, hedger: ids.hedger, mm: ids.mm }); }
catch (e) { console.error(`verify error: ${String(e)}`); process.exit(EXIT.verifyError); }
console.log(opts.json ? formatJson(result) : formatReport(opts, ids, result));
if (opts.json) for (const w of result.warnings) console.error(`WARNING: ${w}`);
process.exit(result.ok ? EXIT.pass : EXIT.fail);
