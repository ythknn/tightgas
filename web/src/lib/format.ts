import { formatEther } from "viem";

const tr = new Intl.NumberFormat("tr-TR");

/** 256775n -> "256.775" */
export const gas = (n: bigint) => tr.format(n);

/** wei -> "0,026684" (fixed decimals, Turkish decimal comma) */
export function mon(wei: bigint, decimals = 6): string {
  const [whole, frac = ""] = formatEther(wei < 0n ? -wei : wei).split(".");
  const s = `${tr.format(BigInt(whole))},${frac.padEnd(decimals, "0").slice(0, decimals)}`;
  return wei < 0n ? `-${s}` : s;
}

/** wei -> "0.026684" for the seven-segment display, which only knows digits and a point */
export function lcdMon(wei: bigint, decimals = 6): string {
  const [whole, frac = ""] = formatEther(wei).split(".");
  return `${whole}.${frac.padEnd(decimals, "0").slice(0, decimals)}`;
}

/** 1263n (basis points) -> "%12,6" */
export const pct = (bps: bigint) => `%${(Number(bps) / 100).toLocaleString("tr-TR", { maximumFractionDigits: 1 })}`;

export const short = (address: string) => `${address.slice(0, 6)}…${address.slice(-4)}`;
