import { createPublicClient, http } from "viem";
import { monad, monadTestnet } from "viem/chains";

/**
 * Queue fetches so a burst of reads stays under a public RPC's rate limit:
 * at most `concurrent` requests in flight, and starts at least `spacingMs` apart.
 */
function throttledFetch(concurrent: number, spacingMs: number): typeof fetch {
  const queue: (() => void)[] = [];
  let active = 0;
  let last = 0;
  const next = () => {
    if (active >= concurrent || queue.length === 0) return;
    const wait = last + spacingMs - Date.now();
    if (wait > 0) {
      setTimeout(next, wait);
      return;
    }
    last = Date.now();
    active++;
    queue.shift()!();
    next();
  };
  return (input, init) =>
    new Promise<Response>((resolve, reject) => {
      queue.push(() =>
        fetch(input, init)
          .then(resolve, reject)
          .finally(() => {
            active--;
            next();
          }),
      );
      next();
    });
}

/** The page polls testnet from several places at once (pump quotes, vault, ledger, balance). */
export const testnet = createPublicClient({
  chain: monadTestnet,
  transport: http(undefined, { fetchFn: throttledFetch(4, 60), retryCount: 4, retryDelay: 600 }),
});
/** Mainnet is only read, in bursts, by the gas receipt; the public RPC answers 429 when pushed. */
export const mainnet = createPublicClient({
  chain: monad,
  transport: http(undefined, { fetchFn: throttledFetch(3, 150), retryCount: 4, retryDelay: 800 }),
});

export const explorerTx = (hash: string) => `https://testnet.monadvision.com/tx/${hash}`;
export const explorerAddress = (address: string) => `https://testnet.monadvision.com/address/${address}`;
export const explorerMainnetTx = (hash: string) => `https://monadvision.com/tx/${hash}`;
