import { useEffect, useState } from "react";
import { BaseError, type Address, type Hex } from "viem";
import { monadTestnet } from "viem/chains";
import { testnet } from "./chain";
import type { Wallet } from "./wallet";
import { deployment, tightGuardAbi } from "../generated/contracts";

const guard = { address: deployment.guard, abi: tightGuardAbi } as const;

/** tgMON has 21 decimals: 18 for MON plus 3 virtual-share digits. */
export const ONE_SHARE = 10n ** 21n;
const VIRTUAL_SHARES = 1_000n;

export type VaultState = {
  assets: bigint;
  supply: bigint;
  premiumPerGas: bigint;
  shares: bigint;
  /** What the wallet's shares redeem for right now. */
  myAssets: bigint;
  /** MON per 1 tgMON. */
  sharePrice: bigint;
};

export async function vaultState(user: Address): Promise<VaultState> {
  const [assets, supply, premiumPerGas, shares] = await Promise.all([
    testnet.readContract({ ...guard, functionName: "totalAssets" }),
    testnet.readContract({ ...guard, functionName: "totalSupply" }),
    testnet.readContract({ ...guard, functionName: "premiumPerGas" }),
    testnet.readContract({ ...guard, functionName: "balanceOf", args: [user] }),
  ]);
  const toAssets = (s: bigint) => (s * (assets + 1n)) / (supply + VIRTUAL_SHARES);
  return { assets, supply, premiumPerGas, shares, myAssets: toAssets(shares), sharePrice: toAssets(ONE_SHARE) };
}

async function write(wallet: Wallet, functionName: "deposit" | "redeem", args: { value?: bigint; shares?: bigint }) {
  const hash = await wallet.client.writeContract({
    ...guard,
    account: wallet.client.account ?? wallet.address,
    chain: monadTestnet,
    ...(functionName === "deposit"
      ? { functionName: "deposit", value: args.value }
      : { functionName: "redeem", args: [args.shares ?? 0n] }),
  });
  const receipt = await testnet.waitForTransactionReceipt({ hash });
  if (receipt.status !== "success") throw new Error("İşlem zincirde geri alındı.");
  return hash;
}

export const deposit = (wallet: Wallet, value: bigint) => write(wallet, "deposit", { value });
export const redeem = (wallet: Wallet, shares: bigint) => write(wallet, "redeem", { shares });

// ------------------------------------------------------------------------------------------ ledger

export type Entry = {
  key: string;
  block: bigint;
  hash: Hex;
  who: Address;
  kind: "premium" | "refund" | "reverted" | "deposit" | "withdraw";
  /** Effect on the vault's MON: positive in, negative out. */
  delta: bigint;
  /** For refunds: the premium that came in alongside the refund going out. */
  premium?: bigint;
};

/** The testnet RPC answers eth_getLogs for at most 100 blocks at a time. */
const SPAN = 100n;
/** About four minutes of history on load; after that the ledger follows new blocks. */
const BACKFILL = 600n;

async function fetchEntries(from: bigint, to: bigint, premiumPerGas: bigint): Promise<Entry[]> {
  const ranges: [bigint, bigint][] = [];
  for (let a = from; a <= to; a += SPAN) ranges.push([a, a + SPAN - 1n < to ? a + SPAN - 1n : to]);
  const chunks = await Promise.all(
    ranges.map(([fromBlock, toBlock]) => testnet.getContractEvents({ ...guard, fromBlock, toBlock })),
  );
  const entries: Entry[] = [];
  for (const log of chunks.flat()) {
    const base = { key: `${log.transactionHash}-${log.logIndex}`, block: log.blockNumber, hash: log.transactionHash };
    switch (log.eventName) {
      case "Passed":
        entries.push({ ...base, who: log.args.user!, kind: "premium", delta: log.args.innerGas! * premiumPerGas });
        break;
      case "Reverted":
        entries.push({ ...base, who: log.args.user!, kind: "reverted", delta: log.args.innerGas! * premiumPerGas });
        break;
      case "Refunded": {
        const premium = log.args.innerGas! * premiumPerGas;
        entries.push({ ...base, who: log.args.user!, kind: "refund", delta: premium - log.args.refund!, premium });
        break;
      }
      case "Deposit":
        entries.push({ ...base, who: log.args.owner!, kind: "deposit", delta: log.args.assets! });
        break;
      case "Withdraw":
        entries.push({ ...base, who: log.args.owner!, kind: "withdraw", delta: -log.args.assets! });
        break;
    }
  }
  return entries;
}

/** Recent vault events, newest first, kept up to date by polling new blocks. */
export function useLedger(premiumPerGas: bigint | undefined) {
  const [entries, setEntries] = useState<Entry[]>([]);
  const [error, setError] = useState<string>();

  useEffect(() => {
    if (premiumPerGas === undefined) return;
    let live = true;
    let last = 0n;
    let timer: ReturnType<typeof setTimeout>;

    const add = (found: Entry[]) => {
      if (!found.length) return;
      setEntries((old) => {
        const seen = new Set(old.map((e) => e.key));
        const fresh = found.filter((e) => !seen.has(e.key));
        return [...fresh, ...old].sort((a, b) => Number(b.block - a.block)).slice(0, 60);
      });
    };

    const tick = async () => {
      try {
        const head = await testnet.getBlockNumber();
        const from = last === 0n ? head - BACKFILL : last + 1n;
        if (head >= from) {
          const found = await fetchEntries(from, head, premiumPerGas);
          if (!live) return;
          add(found);
          last = head;
        }
        setError(undefined);
      } catch (e) {
        if (live) setError(e instanceof BaseError ? e.shortMessage : e instanceof Error ? e.message : String(e));
      }
      if (live) timer = setTimeout(tick, 3000);
    };
    tick();
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [premiumPerGas]);

  return { entries, error };
}
