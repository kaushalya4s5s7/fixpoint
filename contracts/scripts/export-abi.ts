import fs from "node:fs";
import path from "node:path";

const artifact = JSON.parse(fs.readFileSync(path.join(__dirname, "../artifacts/contracts/IFundingSwap.sol/IFundingSwap.json"), "utf8"));
const out = path.join(__dirname, "../../packages/shared/src/abi/IFundingSwap.json");
fs.mkdirSync(path.dirname(out), { recursive: true });
fs.writeFileSync(out, JSON.stringify(artifact.abi, null, 2) + "\n");
console.log(`wrote ${artifact.abi.length} ABI entries to ${out}`);
