import path from "node:path";
import {
  AccountAllowanceApproveTransaction, AccountCreateTransaction, AccountId, Client, Hbar, KeyList, PrivateKey, TokenAssociateTransaction,
  TokenCreateTransaction, TokenId, TokenSupplyType, TokenType, TopicCreateTransaction, TransferTransaction,
} from "@hashgraph/sdk";
import { loadConfig, loadEnvFiles } from "@fixpoint/shared";
import { mergeEnvFile, readEnvFile } from "./src/env-file";

loadEnvFiles();
const ENV_LOCAL = path.join(import.meta.dirname, "..", ".env.local");
const op = loadConfig("operator");
const client = Client.forTestnet().setOperator(AccountId.fromString(op.OPERATOR_ID), PrivateKey.fromStringECDSA(op.OPERATOR_KEY.replace(/^0x/, "")));
const have = readEnvFile(ENV_LOCAL);
const put = (u: Record<string, string>) => { mergeEnvFile(ENV_LOCAL, u); Object.assign(have, u); };

const FUSD = 10n ** 6n;
const MM_FUNDING = 1_000_000n * FUSD;
const HEDGER_ALLOWANCE = 200_000n * FUSD;

async function account(role: string, hbar: number) {
  if (have[`${role}_ID`]) return { id: AccountId.fromString(have[`${role}_ID`]!), key: PrivateKey.fromStringECDSA(have[`${role}_KEY`]!) };
  const key = PrivateKey.generateECDSA();
  const rx = await (await new AccountCreateTransaction().setECDSAKeyWithAlias(key).setInitialBalance(new Hbar(hbar)).execute(client)).getReceipt(client);
  const id = rx.accountId!;
  put({ [`${role}_ID`]: id.toString(), [`${role}_KEY`]: key.toStringRaw(), [`${role}_EVM_ADDRESS`]: "0x" + key.publicKey.toEvmAddress() });
  console.log(`${role}: ${id} 0x${key.publicKey.toEvmAddress()}`);
  return { id, key };
}

async function main() {
  const treasury = await account("TREASURY", 20);
  const bench = await account("BENCHMARK", 50);
  const mm = await account("MM", 100);
  const hedger = await account("HEDGER", 100);
  const human = await account("HUMAN_APPROVER", 20);

  if (!have.FUSD_TOKEN_ID) {
    const tx = await new TokenCreateTransaction()
      .setTokenName("Fixpoint test USD").setTokenSymbol("fUSD").setDecimals(6)
      .setInitialSupply(Number(10_000_000n * FUSD)).setTreasuryAccountId(treasury.id)
      .setTokenType(TokenType.FungibleCommon).setSupplyType(TokenSupplyType.Infinite)
      .setSupplyKey(treasury.key).setAdminKey(treasury.key).freezeWith(client).sign(treasury.key);
    const tokenId = (await (await tx.execute(client)).getReceipt(client)).tokenId!;
    put({ FUSD_TOKEN_ID: tokenId.toString(), FUSD_EVM_ADDRESS: "0x" + tokenId.toSolidityAddress() });
    console.log(`fUSD: ${tokenId}`);

    for (const a of [mm, hedger]) {
      const assoc = await new TokenAssociateTransaction().setAccountId(a.id).setTokenIds([tokenId]).freezeWith(client).sign(a.key);
      await (await assoc.execute(client)).getReceipt(client);
    }
    const fund = await new TransferTransaction()
      .addTokenTransfer(tokenId, treasury.id, -Number(MM_FUNDING)).addTokenTransfer(tokenId, mm.id, Number(MM_FUNDING))
      .freezeWith(client).sign(treasury.key);
    await (await fund.execute(client)).getReceipt(client);
    const allow = await new AccountAllowanceApproveTransaction()
      .approveTokenAllowance(tokenId, treasury.id, hedger.id, Number(HEDGER_ALLOWANCE)).freezeWith(client).sign(treasury.key);
    await (await allow.execute(client)).getReceipt(client);
    console.log(`MM funded ${MM_FUNDING / FUSD} fUSD; hedger allowance ${HEDGER_ALLOWANCE / FUSD} fUSD (HIP-336)`);
  }

  const topics: [string, string, KeyList | PrivateKey][] = [
    ["TOPIC_RATE", "fixpoint RATE", bench.key],
    ["TOPIC_QUOTES", "fixpoint QUOTES", mm.key],
    ["TOPIC_DECISIONS", "fixpoint DECISIONS", new KeyList([mm.key.publicKey, hedger.key.publicKey], 1) as unknown as KeyList],
    ["TOPIC_NEWS", "fixpoint NEWS (demo)", PrivateKey.fromStringECDSA(op.OPERATOR_KEY.replace(/^0x/, ""))],
  ];
  for (const [envKey, memo, submit] of topics) {
    if (have[envKey]) continue;
    const submitKey = submit instanceof PrivateKey ? submit.publicKey : submit;
    const id = (await (await new TopicCreateTransaction().setTopicMemo(memo).setSubmitKey(submitKey).execute(client)).getReceipt(client)).topicId!;
    put({ [envKey]: id.toString() });
    console.log(`${envKey}: ${id} (submit key restricted)`);
  }

  put({ HEDERA_NETWORK: "testnet", MIRROR_URL: "https://testnet.mirrornode.hedera.com", JSON_RPC_URL: "https://testnet.hashio.io/api", CHAIN_ID: "296" });
  console.log(`wrote ${ENV_LOCAL}. Next: pnpm --filter @fixpoint/contracts deploy:testnet (W1)`);
  void TokenId; void human;
}
// @hashgraph/sdk 2.81.0: the Client's gRPC channels keep the process alive, so close it and exit explicitly.
main().then(() => { client.close(); process.exit(0); }).catch((e) => { console.error(e); client.close(); process.exit(1); });
