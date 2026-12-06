import { loadEnvFiles } from "@fixpoint/shared";
import { formatJson, formatReport, parseVerifyArgs, runVerify, USAGE } from "./src/verify-cli";

/**
 * pnpm verify --contract 0x… --rate 0.0.R --quotes 0.0.Q --decisions 0.0.D --benchmark-id 0.0.B --mm-id 0.0.M --hedger-id 0.0.H
 *             [--hedger 0x…] [--mirror URL] [--json] [--no-env]
 * Keyless: reads only the public mirror node. Missing flags fall back to the environment and .env.local (ids only; no key
 * is ever read). --no-env skips .env.local entirely, the way a judge without the repo's env runs it.
 * Exit 0 = PASS, 1 = FAIL, 2 = usage, 3 = mirror error.
 */
const argv = process.argv.slice(2);
if (argv.includes("--help") || argv.includes("-h")) { console.log(USAGE); process.exit(0); }
if (!argv.includes("--no-env")) loadEnvFiles();
const { opts, problems } = parseVerifyArgs(argv, argv.includes("--no-env") ? {} : process.env);
if (!opts) { console.error(problems.join("\n") + "\n" + USAGE); process.exit(2); }

let result;
try { result = await runVerify(opts); }
catch (e) { console.error(`mirror read failed: ${String(e)}`); process.exit(3); }
console.log(opts.json ? formatJson(result) : formatReport(opts, result));
process.exit(result.ok ? 0 : 1);
