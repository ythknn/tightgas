import type { Address, Hex } from "viem";
import { mainnet } from "./chain";
import { calldataGas } from "./guard";

/** Extra gas the guard adds around a call, measured on testnet with the access list in place. */
export const GUARD_OVERHEAD = 20_394n;

type Tx = Awaited<ReturnType<typeof mainnet.getTransaction>>;

export type Waste = {
  hash: Hex;
  block: bigint;
  from: Address;
  to: Address;
  selector: Hex;
  ok: boolean;
  /** Gas limit, which Monad charges in full. */
  limit: bigint;
  /** eth_estimateGas for the same call on the parent block's state. */
  need?: bigint;
  price: bigint;
  fee: bigint;
  /**
   * padded: succeeded, the limit was above what it needed.
   * outOfGas: failed, and needed more than its limit.
   * reverted: failed for another reason.
   * unknown: the estimate failed or disagrees with the outcome (state changed inside the block).
   */
  kind: "padded" | "outOfGas" | "reverted" | "unknown";
  wastedGas: bigint;
  /** MON paid for gas that bought nothing. */
  wasted: bigint;
  /** What the same call would cost through the guard: tight limit plus premium. */
  guarded?: bigint;
};

async function estimateAtParent(tx: Tx): Promise<bigint | undefined> {
  if (!tx.to || tx.blockNumber === null) return undefined;
  try {
    return await mainnet.estimateGas({
      account: tx.from,
      to: tx.to,
      data: tx.input,
      value: tx.value,
      accessList: tx.accessList?.length ? tx.accessList : undefined,
      blockNumber: tx.blockNumber - 1n,
    });
  } catch {
    return undefined;
  }
}

type Receipt = Awaited<ReturnType<typeof mainnet.getTransactionReceipt>>;

async function analyzeTx(tx: Tx, premiumPerGas: bigint, known?: Receipt): Promise<Waste> {
  if (!tx.to) throw new Error("Kontrat kuran işlemler hesaplanmıyor.");
  const [receipt, need] = await Promise.all([
    known ?? mainnet.getTransactionReceipt({ hash: tx.hash }),
    estimateAtParent(tx),
  ]);
  const price = receipt.effectiveGasPrice;
  const limit = tx.gas;
  const fee = receipt.gasUsed * price;
  const ok = receipt.status === "success";
  const base = {
    hash: tx.hash,
    block: receipt.blockNumber,
    from: tx.from,
    to: tx.to,
    selector: tx.input.slice(0, 10) as Hex,
    ok,
    limit,
    need,
    price,
    fee,
  };

  if (ok && need !== undefined && need <= limit) {
    const inner = need - 21_000n - calldataGas(tx.input);
    const premium = (inner > 0n ? inner : 0n) * premiumPerGas;
    const wastedGas = limit - need;
    return {
      ...base,
      kind: "padded",
      wastedGas,
      wasted: wastedGas * price,
      guarded: (need + GUARD_OVERHEAD) * price + premium,
    };
  }
  if (!ok && need !== undefined && need > limit) {
    return { ...base, kind: "outOfGas", wastedGas: limit, wasted: fee };
  }
  return { ...base, kind: ok ? "unknown" : "reverted", wastedGas: 0n, wasted: 0n };
}

/** Accepts a bare hash or any explorer link that contains one. */
export function parseHash(input: string): Hex | undefined {
  const m = input.match(/0x[0-9a-fA-F]{64}/);
  return m ? (m[0].toLowerCase() as Hex) : undefined;
}

export async function analyzeHash(hash: Hex, premiumPerGas: bigint): Promise<Waste> {
  const tx = await mainnet.getTransaction({ hash });
  return analyzeTx(tx, premiumPerGas);
}

// ------------------------------------------------------------------------------------------ network sample

export type Sample = {
  items: Waste[];
  from: bigint;
  to: bigint;
  /** Successful calls whose need could be measured. */
  padded: Waste[];
  limitGas: bigint;
  wastedGas: bigint;
  fee: bigint;
  wasted: bigint;
  /** Median of limit / need over padded calls. */
  medianRatio: number;
  outOfGas: number;
};

async function pool<T, R>(items: T[], size: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(size, items.length) }, async () => {
      while (next < items.length) {
        const i = next++;
        out[i] = await fn(items[i]);
      }
    }),
  );
  return out;
}

/** Chain system calls go to addresses like 0x0000…1000 and are not user transactions. */
const isSystem = (to: Address) => /^0x0{30}/i.test(to);

/** Recalculate the latest contract calls on mainnet, newest blocks first. */
export async function sampleRecent(
  count: number,
  premiumPerGas: bigint,
  onProgress: (done: number, total: number) => void,
): Promise<Sample> {
  const head = await mainnet.getBlockNumber();
  const picked: [Tx, Receipt][] = [];
  let from = head;
  // One block and its receipts per step: two requests, however many transactions it holds.
  for (let n = head; picked.length < count && n > head - 40n; n--) {
    const [block, receipts] = await Promise.all([
      mainnet.getBlock({ blockNumber: n, includeTransactions: true }),
      mainnet.getBlockReceipts({ blockNumber: n }),
    ]);
    const byHash = new Map(receipts.map((r) => [r.transactionHash, r]));
    for (const tx of block.transactions) {
      const receipt = byHash.get(tx.hash);
      if (tx.to && tx.input.length > 10 && !isSystem(tx.to) && receipt && picked.length < count) {
        picked.push([tx as Tx, receipt]);
      }
    }
    from = n;
  }
  let done = 0;
  onProgress(0, picked.length);
  const items = await pool(picked, 3, async ([tx, receipt]) => {
    const w = await analyzeTx(tx, premiumPerGas, receipt);
    onProgress(++done, picked.length);
    return w;
  });

  const padded = items.filter((w) => w.kind === "padded");
  const sum = (ws: Waste[], f: (w: Waste) => bigint) => ws.reduce((s, w) => s + f(w), 0n);
  const ratios = padded.map((w) => Number(w.limit) / Number(w.need!)).sort((a, b) => a - b);
  const mid = ratios.length >> 1;
  return {
    items,
    from,
    to: head,
    padded,
    limitGas: sum(padded, (w) => w.limit),
    wastedGas: sum(padded, (w) => w.wastedGas),
    fee: sum(padded, (w) => w.fee),
    wasted: sum(items, (w) => w.wasted),
    medianRatio: ratios.length === 0 ? 0 : ratios.length % 2 ? ratios[mid] : (ratios[mid - 1] + ratios[mid]) / 2,
    outOfGas: items.filter((w) => w.kind === "outOfGas").length,
  };
}
