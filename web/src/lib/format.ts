import { BaseError, formatEther } from "viem";

const tr = new Intl.NumberFormat("tr-TR");

/** 256775n -> "256.775" */
export const gas = (n: bigint) => tr.format(n);

/** wei -> "0,026684" (fixed decimals, Turkish decimal comma) */
export function mon(wei: bigint, decimals = 6): string {
  const [whole, frac = ""] = formatEther(wei < 0n ? -wei : wei).split(".");
  const s = `${tr.format(BigInt(whole))},${frac.padEnd(decimals, "0").slice(0, decimals)}`;
  return wei < 0n ? `-${s}` : s;
}

/** 1263n (basis points) -> "%12,6" */
export const pct = (bps: bigint) => `%${(Number(bps) / 100).toLocaleString("tr-TR", { maximumFractionDigits: 1 })}`;

export const short = (address: string) => `${address.slice(0, 6)}…${address.slice(-4)}`;

/** A short, readable message for a failed call or send. */
export function errorMessage(e: unknown): string {
  if (e instanceof BaseError) {
    // Monad answers an underfunded send with code -32602, which viem words as "invalid parameters".
    if (/insufficient (balance|funds)/i.test(e.details ?? "")) {
      return "Cüzdanda bu işlem için yeterli MON yok. Üstteki “1 MON al” ile test MON'u iste.";
    }
    return e.shortMessage;
  }
  if (e instanceof Error) return e.message;
  return String(e);
}
