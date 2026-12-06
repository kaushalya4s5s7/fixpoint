export const topicMsgLink = (mirror: string, topic: string, seq: number | bigint) => `${mirror}/api/v1/topics/${topic}/messages/${seq}`;
export const evmTxLink = (mirror: string, hash: string) => `${mirror}/api/v1/contracts/results/${hash}`;
export const hederaTxLink = (mirror: string, txId: string) => `${mirror}/api/v1/transactions/${txId.replace("@", "-").replace(/\.(\d+)$/, "-$1")}`;
/** HashScan resolves a transaction by its consensus timestamp ("seconds.nanos"). */
export const hashscanTx = (ts: string) => `https://hashscan.io/testnet/transaction/${ts}`;
