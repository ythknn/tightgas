import { createPublicClient, http } from "viem";
import { monad, monadTestnet } from "viem/chains";

export const testnet = createPublicClient({ chain: monadTestnet, transport: http() });
export const mainnet = createPublicClient({ chain: monad, transport: http() });

export const explorerTx = (hash: string) => `https://testnet.monadvision.com/tx/${hash}`;
export const explorerAddress = (address: string) => `https://testnet.monadvision.com/address/${address}`;
