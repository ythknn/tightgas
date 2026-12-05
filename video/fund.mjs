// Makes (or reuses) a throwaway testnet key for the demo recording and tops it up from the deployer.
// Usage: set -a; source .env; set +a; node video/fund.mjs <keyfile>
// Prints only the burner's address and balance, never a key.
import { createRequire } from "node:module";
import { existsSync, readFileSync, writeFileSync } from "node:fs";

const require = createRequire(new URL("../web/package.json", import.meta.url));
const { createPublicClient, createWalletClient, http, parseEther, formatEther } = require("viem");
const { generatePrivateKey, privateKeyToAccount } = require("viem/accounts");
const { monadTestnet } = require("viem/chains");

const file = process.argv[2];
if (!file) throw new Error("usage: node video/fund.mjs <keyfile>");
if (!existsSync(file)) writeFileSync(file, generatePrivateKey(), { mode: 0o600 });
const burner = privateKeyToAccount(readFileSync(file, "utf8").trim());

const pub = createPublicClient({ chain: monadTestnet, transport: http(process.env.RPC_URL) });
const want = parseEther(process.argv[3] ?? "0.4");
const have = await pub.getBalance({ address: burner.address });
if (have < want) {
  const deployer = privateKeyToAccount(process.env.PRIVATE_KEY);
  const wallet = createWalletClient({ account: deployer, chain: monadTestnet, transport: http(process.env.RPC_URL) });
  const hash = await wallet.sendTransaction({ to: burner.address, value: want - have });
  await pub.waitForTransactionReceipt({ hash });
  console.log("topped up:", hash);
}
console.log("burner", burner.address, formatEther(await pub.getBalance({ address: burner.address })), "MON");
