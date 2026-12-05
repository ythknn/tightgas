import {
  encodeFunctionData,
  hexToBytes,
  parseEventLogs,
  toFunctionSelector,
  type AccessList,
  type Address,
  type Hex,
} from "viem";
import { monadTestnet } from "viem/chains";
import { testnet } from "./chain";
import { mon } from "./format";
import type { Wallet } from "./wallet";
import { deployment, gasHeavyAbi, tightGuardAbi } from "../generated/contracts";

/** Priority fee we pay. The guard refunds tips up to 2 gwei, so the refund covers the whole price. */
export const TIP = 2_000_000_000n;
/** A typical wallet sets the limit to 1.25 × the estimate (median measured on Monad mainnet). */
export const WALLET_PADDING_BPS = 12_500n;

export const MINT = toFunctionSelector("mint(address,uint256)");
/** Quotes run with a balance override, so they work before the wallet is funded or connected. */
const RICH = [{ balance: 10n ** 21n }];
const QUOTE_FROM: Address = "0x5eeD00000000000000000000000000000000A003";

let config: Promise<{ premiumPerGas: bigint; slot: Hex }> | undefined;

/** The demo mint's coverage: its premium per unit of inner gas, and the storage slot that holds it. */
export function guardConfig() {
  config ??= Promise.all([
    testnet
      .readContract({ address: deployment.guard, abi: tightGuardAbi, functionName: "coverage", args: [deployment.heavy, MINT] })
      .then(([on, premiumPerGas]) => {
        if (!on) throw new Error("Demo mint kasko kapsamında değil.");
        return premiumPerGas;
      }),
    testnet.readContract({
      address: deployment.guard,
      abi: tightGuardAbi,
      functionName: "coveredSlot",
      args: [deployment.heavy, MINT],
    }),
  ]).then(([premiumPerGas, slot]) => ({ premiumPerGas, slot }));
  return config;
}

/** Intrinsic calldata cost: 16 gas per non-zero byte, 4 per zero byte. */
export function calldataGas(data: Hex): bigint {
  let gas = 0n;
  for (const b of hexToBytes(data)) gas += b === 0 ? 4n : 16n;
  return gas;
}

export type GuardedCall = { innerGas: bigint; premium: bigint; data: Hex; gas: bigint };

export type Quote = {
  n: number;
  mintData: Hex;
  /** eth_estimateGas for the plain call: the least it can be sent with. */
  need: bigint;
  /** Gas the mint itself uses inside the guard: need minus intrinsic gas. */
  inner: bigint;
  normalLimit: bigint;
  guarded: GuardedCall;
  /** Same call without an access list, for wallets that may drop it. */
  guardedNoAccessList: bigint;
  accessList: AccessList;
  price: bigint;
  normalFee: bigint;
  guardedTotal: bigint;
  savingBps: bigint;
};

async function estimateGuarded(from: Address, mintData: Hex, innerGas: bigint, accessList?: AccessList) {
  const { premiumPerGas } = await guardConfig();
  const premium = innerGas * premiumPerGas;
  const data = encodeFunctionData({
    abi: tightGuardAbi,
    functionName: "execute",
    args: [deployment.heavy, mintData, innerGas],
  });
  const gas = await testnet.estimateGas({
    account: from,
    to: deployment.guard,
    data,
    value: premium,
    accessList,
    stateOverride: [{ address: from, ...RICH[0] }],
  });
  return { innerGas, premium, data, gas };
}

export async function quote(n: number, wallet?: Address): Promise<Quote> {
  const from = wallet ?? QUOTE_FROM;
  const { slot } = await guardConfig();
  const mintData = encodeFunctionData({ abi: gasHeavyAbi, functionName: "mint", args: [from, BigInt(n)] });
  const [need, block] = await Promise.all([
    testnet.estimateGas({
      account: from,
      to: deployment.heavy,
      data: mintData,
      stateOverride: [{ address: from, ...RICH[0] }],
    }),
    testnet.getBlock(),
  ]);
  const inner = need - 21_000n - calldataGas(mintData);
  const accessList: AccessList = [
    { address: deployment.heavy, storageKeys: [] },
    { address: deployment.guard, storageKeys: [slot] },
  ];
  const [guarded, noAccessList] = await Promise.all([
    estimateGuarded(from, mintData, inner, accessList),
    estimateGuarded(from, mintData, inner),
  ]);
  const price = (block.baseFeePerGas ?? 100_000_000_000n) + TIP;
  const normalLimit = (need * WALLET_PADDING_BPS + 9_999n) / 10_000n;
  const normalFee = normalLimit * price;
  const guardedTotal = guarded.gas * price + guarded.premium;
  return {
    n,
    mintData,
    need,
    inner,
    normalLimit,
    guarded,
    guardedNoAccessList: noAccessList.gas,
    accessList,
    price,
    normalFee,
    guardedTotal,
    savingBps: ((normalFee - guardedTotal) * 10_000n) / normalFee,
  };
}

export type Kind = "normal" | "guarded" | "refund";

export type Sent = {
  kind: Kind;
  n: number;
  hash: Hex;
  ok: boolean;
  gasLimit: bigint;
  price: bigint;
  fee: bigint;
  premium: bigint;
  refund: bigint;
  /** What leaves the wallet in the end: fee + premium - refund. */
  total: bigint;
  /** What the same mint costs with a typical wallet limit, at this transaction's price. */
  normalFee: bigint;
  /** Gas the mint needs on its own, measured right before sending. */
  need: bigint;
  outcome: "Passed" | "Reverted" | "Refunded" | "Direct" | "Failed";
};

/** Where a send is: measuring gas, waiting for the wallet to sign, waiting for the block. */
export type Stage = "quote" | "sign" | "wait";

async function sendAndWait(
  wallet: Wallet,
  tx: { to: Address; data: Hex; gas: bigint; value?: bigint; accessList?: AccessList },
  onStage: (stage: Stage, hash?: Hex) => void,
) {
  const [block, balance] = await Promise.all([testnet.getBlock(), testnet.getBalance({ address: wallet.address })]);
  const base = block.baseFeePerGas ?? 100_000_000_000n;
  const maxFeePerGas = base * 2n + TIP;
  // The node reserves gas × maxFeePerGas + value up front and rejects the transaction with a bare
  // "invalid parameters" error if the wallet can't cover it, so check first and say what is missing.
  const reserve = tx.gas * maxFeePerGas + (tx.value ?? 0n);
  if (balance < reserve) {
    throw new Error(
      `Cüzdanda yeterli MON yok: bu işlem gönderilirken ${mon(reserve, 4)} MON ayrılıyor, bakiyen ${mon(balance, 4)} MON. ` +
        `Üstteki “1 MON al” ile test MON'u iste.`,
    );
  }
  onStage("sign");
  const hash = await wallet.client.sendTransaction({
    account: wallet.client.account ?? wallet.address,
    chain: monadTestnet,
    to: tx.to,
    data: tx.data,
    value: tx.value ?? 0n,
    gas: tx.gas,
    accessList: tx.accessList,
    maxFeePerGas,
    maxPriorityFeePerGas: TIP,
  });
  onStage("wait", hash);
  return { hash, receipt: await testnet.waitForTransactionReceipt({ hash }) };
}

/** Quote fresh, then send. Each send re-quotes: the previous mint changed the storage it writes to. */
export async function send(
  wallet: Wallet,
  kind: Kind,
  n: number,
  onStage: (stage: Stage, hash?: Hex) => void = () => undefined,
): Promise<Sent> {
  onStage("quote");
  const q = await quote(n, wallet.address);
  let call: { to: Address; data: Hex; gas: bigint; value?: bigint; accessList?: AccessList };
  if (kind === "normal") {
    call = { to: deployment.heavy, data: q.mintData, gas: q.normalLimit };
  } else {
    const g =
      kind === "guarded"
        ? q.guarded
        : await estimateGuarded(wallet.address, q.mintData, q.inner / 2n, q.accessList);
    // A browser wallet may strip the access list; size the limit so the call still fits without it.
    const gas = wallet.kind === "demo" ? g.gas : g.gas + (q.guardedNoAccessList - q.guarded.gas);
    call = { to: deployment.guard, data: g.data, gas, value: g.premium, accessList: q.accessList };
  }
  const { hash, receipt } = await sendAndWait(wallet, call, onStage);
  const events = parseEventLogs({ abi: tightGuardAbi, logs: receipt.logs });
  const refunded = events.find((e) => e.eventName === "Refunded");
  const refund = refunded && "refund" in refunded.args ? refunded.args.refund : 0n;
  const guardEvent = events.find((e) => ["Passed", "Reverted", "Refunded"].includes(e.eventName));
  const price = receipt.effectiveGasPrice;
  const fee = receipt.gasUsed * price;
  const premium = call.value ?? 0n;
  return {
    kind,
    n,
    hash,
    ok: receipt.status === "success",
    gasLimit: call.gas,
    price,
    fee,
    premium,
    refund,
    total: fee + premium - refund,
    normalFee: q.normalLimit * price,
    need: q.need,
    outcome: receipt.status !== "success" ? "Failed" : ((guardEvent?.eventName as Sent["outcome"]) ?? "Direct"),
  };
}
