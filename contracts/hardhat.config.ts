import type { HardhatUserConfig } from "hardhat/config";
import "@nomicfoundation/hardhat-toolbox";
import * as dotenv from "dotenv";
dotenv.config({ path: ["../.env.local", "../.env"] });

const key = process.env.OPERATOR_KEY?.replace(/^0x/, "");
const config: HardhatUserConfig = {
  solidity: { version: "0.8.24", settings: { evmVersion: "paris", optimizer: { enabled: true, runs: 200 } } },
  networks: {
    hederaTestnet: { url: process.env.JSON_RPC_URL ?? "https://testnet.hashio.io/api", chainId: 296, accounts: key ? [`0x${key}`] : [] },
  },
  mocha: { timeout: 60_000 },
};
export default config;
