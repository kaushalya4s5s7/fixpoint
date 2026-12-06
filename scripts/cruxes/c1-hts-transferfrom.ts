import { TokenCreateTransaction, TokenSupplyType, TokenType } from "@hashgraph/sdk";
import { ethers } from "ethers";
import { compile, newEcdsaAccount, operatorClient, save, wallet } from "./lib";

const SRC = `
pragma solidity ^0.8.24;
interface IERC20 { function transferFrom(address,address,uint256) external returns (bool); function balanceOf(address) external view returns (uint256); }
interface IHTS { function associateToken(address account, address token) external returns (int64); }
contract C1 {
  address public immutable token;
  event Pinged(address indexed sender, uint64 x);
  constructor(address t) { token = t; }
  function associate() external { int64 rc = IHTS(address(0x167)).associateToken(address(this), token); require(rc == 22, "assoc failed"); }
  function pull(uint256 amt) external { require(IERC20(token).transferFrom(msg.sender, address(this), amt), "tf false"); }
  function bal() external view returns (uint256) { return IERC20(token).balanceOf(address(this)); }
  function ping(uint64 x) external { emit Pinged(msg.sender, x); }
}`;

const ERC20 = ["function approve(address,uint256) returns (bool)", "function allowance(address,address) view returns (uint256)"];

async function main() {
  const client = operatorClient();
  const user = await newEcdsaAccount(client, 30);
  console.log("user", user.id.toString(), user.evm);

  const tokenTx = await new TokenCreateTransaction()
    .setTokenName("fUSD crux").setTokenSymbol("fUSDc").setDecimals(6)
    .setInitialSupply(1_000_000_000).setTreasuryAccountId(user.id)
    .setTokenType(TokenType.FungibleCommon).setSupplyType(TokenSupplyType.Infinite)
    .setSupplyKey(user.key).setAdminKey(user.key)
    .freezeWith(client).sign(user.key);
  const tokenId = (await (await tokenTx.execute(client)).getReceipt(client)).tokenId!;
  const tokenEvm = "0x" + tokenId.toSolidityAddress();
  console.log("token", tokenId.toString(), tokenEvm);

  const w = wallet(user.key);
  const { abi, bytecode } = compile(SRC, "C1");
  const c1 = await new ethers.ContractFactory(abi, bytecode, w).deploy(tokenEvm, { gasLimit: 3_000_000 });
  await c1.waitForDeployment();
  const addr = await c1.getAddress();
  console.log("C1", addr);

  await (await (c1 as any).associate({ gasLimit: 1_000_000 })).wait();
  console.log("associated");

  const token = new ethers.Contract(tokenEvm, ERC20, w);
  await (await token.approve!(addr, 1000n, { gasLimit: 1_000_000 })).wait();
  console.log("allowance", await token.allowance!(user.evm, addr));

  await (await (c1 as any).pull(1000n, { gasLimit: 1_000_000 })).wait();
  const bal = await (c1 as any).bal();
  console.log("contract balance after pull", bal);

  let overRejected = false;
  try { await (await (c1 as any).pull(10_000n, { gasLimit: 1_000_000 })).wait(); } catch (e) { overRejected = true; console.log("over-allowance revert:", (e as Error).message.slice(0, 160)); }

  save("c1.json", { user: { id: user.id.toString(), key: user.key.toStringRaw(), evm: user.evm }, tokenId: tokenId.toString(), tokenEvm, contract: addr, abi });
  const pass = bal === 1000n && overRejected;
  console.log(pass ? "C1 PASS" : "C1 FAIL");
  process.exit(pass ? 0 : 1);
}
main().catch((e) => { console.error(e); process.exit(1); });
