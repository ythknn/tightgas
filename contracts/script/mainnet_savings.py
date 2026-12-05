#!/usr/bin/env python3
"""Would TightGas have saved money on real Monad mainnet transactions?

Samples contract calls from blocks spread over the last few hours of mainnet and, for each one,
compares what the sender actually paid with what the same call would have cost through the guard.
Only reads; nothing is sent.

    python3 script/mainnet_savings.py            # ~30 blocks, up to 8 calls each
    BLOCKS=40 PER_BLOCK=10 SPAN=60000 python3 script/mainnet_savings.py

For each successful call:
    need     eth_estimateGas on the parent block's state: the least gas the call needs
    paid     what the sender paid (Monad charges the whole gas limit)
    guard    (need + overhead) * price + inner * premiumPerGas, inner = need - intrinsic gas
    guard5   the same with a 5% margin on the inner gas, as a real oracle would add
    tight5   a wallet that just sets the limit to 1.05 * need, with no insurance
Staleness: a wallet estimates a few seconds before the call lands. The call is estimated again
LAG blocks earlier; if it then needed less than it finally did, a limit set from that older estimate
would have run out of gas, and the guard would have paid a refund.
"""
import json
import os
import statistics
import sys
import time
import urllib.error
import urllib.request

RPC = os.environ.get("RPC", "https://rpc.monad.xyz")
BLOCKS = int(os.environ.get("BLOCKS", "30"))
PER_BLOCK = int(os.environ.get("PER_BLOCK", "8"))
SPAN = int(os.environ.get("SPAN", "50000"))  # blocks back from head the sample is spread over (~5.5 h)
LAG = int(os.environ.get("LAG", "10"))  # blocks between a wallet's estimate and inclusion (~4 s)

OVERHEAD = 20_394  # guard overhead with access list, measured on testnet (MEASUREMENTS.md)
FIXED_GAS = 36_000
PREMIUM_PER_GAS = 2 * 10**9
MAX_TIP = 2 * 10**9
GWEI = 10**9
SPACING = 0.2  # seconds between requests: stay well under the public RPC's rate limit

_last = 0.0


def rpc(method: str, params: list):
    global _last
    body = json.dumps({"jsonrpc": "2.0", "id": 1, "method": method, "params": params}).encode()
    for attempt in range(6):
        wait = _last + SPACING - time.time()
        if wait > 0:
            time.sleep(wait)
        _last = time.time()
        req = urllib.request.Request(RPC, body, {"content-type": "application/json", "user-agent": "tightgas-measure/0.1"})
        try:
            out = json.load(urllib.request.urlopen(req, timeout=30))
        except urllib.error.HTTPError as e:
            if e.code == 429:
                time.sleep(2 * 2**attempt)
                continue
            raise
        if "error" in out:
            raise RuntimeError(out["error"].get("message", str(out["error"])))
        return out["result"]
    raise RuntimeError("rate limited")


def calldata_gas(data: str) -> int:
    b = bytes.fromhex(data[2:])
    return sum(4 if x == 0 else 16 for x in b)


def access_list_gas(al) -> int:
    return sum(2400 + 1900 * len(e.get("storageKeys", [])) for e in al or [])


def estimate(tx: dict, block: int):
    call = {"from": tx["from"], "to": tx["to"], "data": tx["input"], "value": tx["value"]}
    if tx.get("accessList"):
        call["accessList"] = tx["accessList"]
    try:
        return int(rpc("eth_estimateGas", [call, hex(block)]), 16)
    except RuntimeError:
        return None


def mon(wei: int) -> str:
    return f"{wei / 1e18:.4f}"


def main():
    head = int(rpc("eth_blockNumber", []), 16)
    step = SPAN // BLOCKS
    rows, skipped = [], {"estimate_failed_or_moved": 0, "reverted_logic": 0}
    for i in range(BLOCKS):
        n = head - 5 - i * step
        block = rpc("eth_getBlockByNumber", [hex(n), True])
        receipts = {r["transactionHash"]: r for r in rpc("eth_getBlockReceipts", [hex(n)])}
        base = int(block["baseFeePerGas"], 16)
        picked = [
            t for t in block["transactions"]
            if t.get("to") and len(t["input"]) > 10 and not t["to"].lower().startswith("0x" + "0" * 30)
        ][:PER_BLOCK]
        for tx in picked:
            r = receipts[tx["hash"]]
            limit, price = int(tx["gas"], 16), int(r["effectiveGasPrice"], 16)
            paid = int(r["gasUsed"], 16) * price
            ok = r["status"] == "0x1"
            need = estimate(tx, n - 1)
            row = {"hash": tx["hash"], "from": tx["from"].lower(), "to": tx["to"].lower(), "selector": tx["input"][:10],
                   "block": n, "limit": limit, "used": int(r["gasUsed"], 16),
                   "price": price, "base": base, "paid": paid, "ok": ok, "need": need}
            if not ok:
                if need is not None and need > limit:
                    row["kind"] = "out_of_gas"
                    rows.append(row)
                else:
                    skipped["reverted_logic"] += 1
                continue
            if need is None or need > limit:
                skipped["estimate_failed_or_moved"] += 1
                continue
            row["kind"] = "ok"
            row["earlier"] = estimate(tx, n - 1 - LAG)
            intrinsic = 21_000 + calldata_gas(tx["input"]) + access_list_gas(tx.get("accessList"))
            inner = max(need - intrinsic, 0)
            inner5 = inner * 105 // 100
            row["inner"] = inner
            row["guard"] = (need + OVERHEAD) * price + inner * PREMIUM_PER_GAS
            row["guard5"] = (need + (inner5 - inner) + OVERHEAD) * price + inner5 * PREMIUM_PER_GAS
            row["tight5"] = need * 105 // 100 * price
            row["inner5"] = inner5
            row["intrinsic"] = intrinsic
            row["refund_if_oog"] = (inner5 + FIXED_GAS) * min(price, base + MAX_TIP)
            rows.append(row)
        print(f"block {n}: {len(picked)} calls, {len(rows)} kept so far", file=sys.stderr)

    ok = [r for r in rows if r["kind"] == "ok"]
    oog = [r for r in rows if r["kind"] == "out_of_gas"]
    paid = sum(r["paid"] for r in ok)
    guard = sum(r["guard"] for r in ok)
    guard5 = sum(r["guard5"] for r in ok)
    tight5 = sum(r["tight5"] for r in ok)
    ratios = sorted(r["limit"] / r["need"] for r in ok)
    pct = lambda a, b: f"{100 * (a - b) / a:.1f}%"

    print(f"\nMonad mainnet, blocks {head - 5 - (BLOCKS - 1) * step}..{head - 5}, {len(rows)} calls kept")
    print(f"skipped: {skipped}")
    print(f"limit / need: median {statistics.median(ratios):.2f}, p25 {ratios[len(ratios) // 4]:.2f}, "
          f"p75 {ratios[3 * len(ratios) // 4]:.2f}, p90 {ratios[9 * len(ratios) // 10]:.2f}")
    print(f"limit unused: {pct(sum(r['limit'] for r in ok), sum(r['need'] for r in ok))} of gas paid for")
    print(f"\nsuccessful calls: {len(ok)}")
    print(f"  paid by senders          {mon(paid)} MON")
    print(f"  through guard, exact     {mon(guard)} MON  saves {pct(paid, guard)}")
    print(f"  through guard, +5% inner {mon(guard5)} MON  saves {pct(paid, guard5)}")
    print(f"  just a 1.05x limit       {mon(tight5)} MON  saves {pct(paid, tight5)} (no insurance)")
    wins = [r for r in ok if r["guard5"] < r["paid"]]
    print(f"  guard (+5%) cheaper for  {len(wins)} of {len(ok)} calls")

    print("\nby size (need), guard +5%:")
    for lo, hi in [(0, 100_000), (100_000, 300_000), (300_000, 1_000_000), (1_000_000, 10**12)]:
        g = [r for r in ok if lo <= r["need"] < hi]
        if g:
            p, c = sum(r["paid"] for r in g), sum(r["guard5"] for r in g)
            w = sum(1 for r in g if r["guard5"] < r["paid"])
            print(f"  {lo:>9,}-{hi if hi < 10**12 else '':<9}  {len(g):>4} calls  saves {pct(p, c):>7}  cheaper for {w}/{len(g)}")

    senders = {}
    for r in ok:
        senders[r["from"]] = senders.get(r["from"], 0) + 1
    top = sorted(senders.items(), key=lambda kv: -kv[1])[:5]
    top_set = {a for a, _ in top}
    rest = [r for r in ok if r["from"] not in top_set]
    if rest:
        p, c = sum(r["paid"] for r in rest), sum(r["guard5"] for r in rest)
        print(f"\nsenders: {len(senders)} distinct; top 5 send {sum(c for _, c in top)} of {len(ok)} calls")
        print(f"  without the top 5: {len(rest)} calls, guard +5% saves {pct(p, c)}")

    measured = [r for r in ok if r.get("earlier")]
    stale = [r for r in measured if r["need"] > r["earlier"]]
    stale5 = [r for r in measured if r["inner"] > (r["earlier"] - (r["need"] - r["inner"])) * 105 // 100]
    premiums = sum(r["inner"] * 105 // 100 * PREMIUM_PER_GAS for r in ok)
    refunds = sum(r["refund_if_oog"] for r in stale5)
    print(f"\nstaleness, estimate {LAG} blocks before inclusion ({len(measured)} calls measured):")
    print(f"  needed more than the earlier estimate: {len(stale)}")
    print(f"  would run out of gas even with +5%:    {len(stale5)}")
    print(f"  vault: premiums in {mon(premiums)} MON, refunds out {mon(refunds)} MON")
    print(f"\ncalls that ran out of gas with today's wallets: {len(oog)}, paid {mon(sum(r['paid'] for r in oog))} MON for nothing")

    out = os.environ.get("OUT")  # optional: write every row as JSON
    if out:
        with open(out, "w") as f:
            json.dump({"head": head, "rows": rows, "skipped": skipped}, f, indent=1)


if __name__ == "__main__":
    main()
