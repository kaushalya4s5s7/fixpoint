import dotenv from "dotenv";
import fs from "node:fs";
import path from "node:path";
import solc from "solc";
import { AccountCreateTransaction, AccountId, Client, Hbar, PrivateKey } from "@hashgraph/sdk";
import { ethers } from "ethers";

// Load the repo-root .env explicitly: pnpm --filter runs with CWD scripts/.
dotenv.config({ path: path.resolve(import.meta.dirname, "../../.env") });

export const OUT = path.join(import.meta.dirname, ".out");
fs.mkdirSync(OUT, { recursive: true });

export function env(name: string): string {
  const v = process.env[name];
  if (!v) throw new Error(`missing env ${name}`);
  return v;
}
export const MIRROR = process.env.MIRROR_URL ?? "https://testnet.mirrornode.hedera.com";
export const RPC = process.env.JSON_RPC_URL ?? "https://testnet.hashio.io/api";

export function operatorClient(): Client {
  const c = Client.forTestnet();
  const raw = env("OPERATOR_KEY").replace(/^0x/, "");
  c.setOperator(AccountId.fromString(env("OPERATOR_ID")), PrivateKey.fromStringECDSA(raw));
  return c;
}

/** Create an ECDSA account with an EVM alias so ethers wallets map onto it. */
export async function newEcdsaAccount(client: Client, hbar = 20) {
  const key = PrivateKey.generateECDSA();
  const tx = await new AccountCreateTransaction()
    .setECDSAKeyWithAlias(key)
    .setInitialBalance(new Hbar(hbar))
    .execute(client);
  const id = (await tx.getReceipt(client)).accountId!;
  return { id, key, evm: "0x" + key.publicKey.toEvmAddress() };
}

export function wallet(key: PrivateKey) {
  return new ethers.Wallet("0x" + key.toStringRaw(), new ethers.JsonRpcProvider(RPC));
}

export function compile(source: string, name: string) {
  const input = {
    language: "Solidity",
    sources: { "C.sol": { content: source } },
    settings: { evmVersion: "paris", optimizer: { enabled: true, runs: 200 }, outputSelection: { "*": { "*": ["abi", "evm.bytecode.object"] } } },
  };
  const out = JSON.parse(solc.compile(JSON.stringify(input)));
  if (out.errors?.some((e: any) => e.severity === "error")) throw new Error(JSON.stringify(out.errors, null, 2));
  const c = out.contracts["C.sol"][name];
  return { abi: c.abi, bytecode: "0x" + c.evm.bytecode.object };
}

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
export function save(name: string, data: unknown) {
  fs.writeFileSync(path.join(OUT, name), JSON.stringify(data, null, 2));
}
export function load<T>(name: string): T {
  return JSON.parse(fs.readFileSync(path.join(OUT, name), "utf8")) as T;
}
