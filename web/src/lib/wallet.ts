import { createWalletClient, custom, http, type Address, type WalletClient } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { monadTestnet } from "viem/chains";

export type Wallet = { kind: "demo" | "injected"; address: Address; client: WalletClient };

const DEMO_KEY = "tightgas.demoKey";

/** A throwaway testnet key kept in this browser. Signs locally, so access lists always reach the chain. */
export function demoWallet(): Wallet {
  let key = localStorage.getItem(DEMO_KEY) as `0x${string}` | null;
  if (!key) {
    key = generatePrivateKey();
    localStorage.setItem(DEMO_KEY, key);
  }
  const account = privateKeyToAccount(key);
  return {
    kind: "demo",
    address: account.address,
    client: createWalletClient({ account, chain: monadTestnet, transport: http() }),
  };
}

type Eip1193 = { request(args: { method: string; params?: unknown[] }): Promise<unknown> };

declare global {
  interface Window {
    ethereum?: Eip1193;
  }
}

export async function injectedWallet(): Promise<Wallet> {
  const eth = window.ethereum;
  if (!eth) throw new Error("Bu tarayıcıda cüzdan eklentisi yok. Demo cüzdanıyla devam edebilirsin.");
  const [address] = (await eth.request({ method: "eth_requestAccounts" })) as Address[];
  const chainId = `0x${monadTestnet.id.toString(16)}`;
  try {
    await eth.request({ method: "wallet_switchEthereumChain", params: [{ chainId }] });
  } catch {
    await eth.request({
      method: "wallet_addEthereumChain",
      params: [
        {
          chainId,
          chainName: "Monad Testnet",
          nativeCurrency: { name: "MON", symbol: "MON", decimals: 18 },
          rpcUrls: monadTestnet.rpcUrls.default.http,
          blockExplorerUrls: ["https://testnet.monadvision.com"],
        },
      ],
    });
  }
  return {
    kind: "injected",
    address,
    client: createWalletClient({ account: address, chain: monadTestnet, transport: custom(eth) }),
  };
}

/** 1 testnet MON from the devnads agent faucet (10 requests per address per day). */
export async function requestFaucet(address: Address): Promise<`0x${string}`> {
  const res = await fetch("https://agents.devnads.com/v1/faucet", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ chainId: monadTestnet.id, address }),
  });
  const body = (await res.json().catch(() => ({}))) as { txHash?: `0x${string}`; error?: string; message?: string };
  if (!res.ok || !body.txHash) {
    throw new Error(`Faucet MON göndermedi: ${body.error ?? body.message ?? `HTTP ${res.status}`}`);
  }
  return body.txHash;
}
