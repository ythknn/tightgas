#!/usr/bin/env python3
"""Which calls should the guard cover, and at what premium?

Reads the rows mainnet_savings.py writes (OUT=...) and, for each (target, selector) pair, counts how often
a limit set from an estimate LAG blocks old would have run out of gas even with a 5% margin. That miss rate
prices the cover. Per call the vault collects  inner5 * premiumPerGas  and expects to pay
rate * (inner5 + fixedGas) * refundPrice, so the break-even premium per unit of inner gas is

    rate * sum(refund_if_oog) / sum(inner5)        over the type's calls

A type is covered when at least MIN_CALLS of its calls were measured and it missed in at most MAX_MISS of
them. Its premium is the break-even at max(rate, FLOOR_MISS), times MARGIN, rounded up to STEP.

    python3 script/price_coverage.py data/mainnet_sample_2026-12-05.json
    python3 script/price_coverage.py data/mainnet_sample_2026-12-05.json --testnet   # also price the demo mint
"""
import json
import math
import os
import sys
import urllib.request

OVERHEAD = 20_394
FIXED_GAS = 36_000
MAX_TIP = 2 * 10**9
GWEI = 10**9

MIN_CALLS = int(os.environ.get("MIN_CALLS", "3"))
MAX_MISS = float(os.environ.get("MAX_MISS", "0.10"))
FLOOR_MISS = float(os.environ.get("FLOOR_MISS", "0.01"))
MARGIN = float(os.environ.get("MARGIN", "1.25"))
STEP = int(float(os.environ.get("STEP_GWEI", "0.5")) * GWEI)
FLAT = 2 * GWEI  # the single premium the first guard charged everyone


def missed(r: dict) -> bool:
    """A limit set from the earlier estimate (+5% on the inner gas) would have run out of gas."""
    intrinsic = r.get("intrinsic", r["need"] - r["inner"])
    return r["inner"] > (r["earlier"] - intrinsic) * 105 // 100


def round_up(x: float) -> int:
    return max(STEP, math.ceil(x / STEP) * STEP)


def guard_cost(r: dict, premium: int) -> int:
    """What the sender pays through the guard: tight limit with +5% inner gas, overhead, premium."""
    return (r["need"] + (r["inner5"] - r["inner"]) + OVERHEAD) * r["price"] + r["inner5"] * premium


def price(rows: list) -> list:
    types = {}
    for r in rows:
        if r["kind"] == "ok" and r.get("to") and r.get("inner5"):
            types.setdefault((r["to"], r["selector"]), []).append(r)
    out = []
    for (to, sel), calls in types.items():
        measured = [r for r in calls if r.get("earlier")]
        misses = sum(1 for r in measured if missed(r))
        rate = misses / len(measured) if measured else None
        refunds = sum(r["refund_if_oog"] for r in calls)
        inner = sum(r["inner5"] for r in calls)
        breakeven = max(rate or 0, FLOOR_MISS) * refunds / inner if inner else 0
        if len(measured) < MIN_CALLS:
            verdict = "too few calls"
        elif rate > MAX_MISS:
            verdict = "misses too often"
        else:
            verdict = "cover"
        out.append({"to": to, "selector": sel, "calls": calls, "measured": len(measured), "misses": misses,
                    "rate": rate, "breakeven": breakeven, "premium": round_up(breakeven * MARGIN), "verdict": verdict})
    return sorted(out, key=lambda t: -len(t["calls"]))


def book(types: list, flat: bool) -> dict:
    """Premiums in, refunds out and sender cost over the given types, at FLAT or at each type's own premium."""
    p = {"calls": 0, "paid": 0, "guard": 0, "premiums": 0, "refunds": 0, "misses": 0}
    for t in types:
        premium = FLAT if flat else t["premium"]
        for r in t["calls"]:
            cost = guard_cost(r, premium)
            p["calls"] += 1
            p["paid"] += r["paid"]
            p["premiums"] += r["inner5"] * premium
            if r.get("earlier") and missed(r):
                # Runs out of gas, the vault refunds it, the sender sends it again.
                p["misses"] += 1
                p["refunds"] += r["refund_if_oog"]
                p["guard"] += 2 * cost - r["refund_if_oog"]
            else:
                p["guard"] += cost
    return p


def mon(wei: int) -> str:
    return f"{wei / 1e18:.4f}"


def report(label: str, p: dict) -> None:
    saves = 100 * (p["paid"] - p["guard"]) / p["paid"] if p["paid"] else 0
    net = p["premiums"] - p["refunds"]
    print(f"  {label:<34} {p['calls']:>4} calls  {p['misses']:>3} misses  senders save {saves:5.1f}%  "
          f"vault +{mon(p['premiums'])} -{mon(p['refunds'])} = {'+' if net >= 0 else ''}{mon(net)} MON")


def testnet_mint_premium() -> None:
    """Price the demo target, GasHeavy.mint, on testnet: its gas need depends only on n, so FLOOR_MISS applies."""
    dep = json.load(open(os.path.join(os.path.dirname(__file__), "..", "deployments", "10143.json")))
    rpc = os.environ.get("TESTNET_RPC", "https://testnet-rpc.monad.xyz")

    def call(method, params):
        body = json.dumps({"jsonrpc": "2.0", "id": 1, "method": method, "params": params}).encode()
        req = urllib.request.Request(rpc, body, {"content-type": "application/json", "user-agent": "tightgas-measure/0.1"})
        return json.load(urllib.request.urlopen(req, timeout=30))["result"]

    base = int(call("eth_getBlockByNumber", ["latest", False])["baseFeePerGas"], 16)
    refund_price = base + MAX_TIP
    who = dep["deployer"][2:].lower().rjust(64, "0")
    print(f"\ntestnet GasHeavy.mint, base fee {base / GWEI:.1f} gwei, miss rate {FLOOR_MISS:.0%} (deterministic gas):")
    for n in (3, 10, 30):
        data = "0x40c10f19" + who + hex(n)[2:].rjust(64, "0")
        need = int(call("eth_estimateGas", [{"from": dep["deployer"], "to": dep["GasHeavy"], "data": data}]), 16)
        calldata = sum(4 if b == 0 else 16 for b in bytes.fromhex(data[2:]))
        inner5 = (need - 21_000 - calldata) * 105 // 100
        breakeven = FLOOR_MISS * (inner5 + FIXED_GAS) * refund_price / inner5
        print(f"  mint x{n:<3} inner {inner5:>9,}  break-even {breakeven / GWEI:.2f} gwei  "
              f"with margin {breakeven * MARGIN / GWEI:.2f} gwei  -> {round_up(breakeven * MARGIN) / GWEI:g} gwei")


def main() -> None:
    rows = json.load(open(sys.argv[1]))["rows"]
    types = price(rows)
    ok = sum(len(t["calls"]) for t in types)
    print(f"{ok} successful calls, {len(types)} distinct (target, selector) pairs")
    print(f"rules: >= {MIN_CALLS} measured calls, misses <= {MAX_MISS:.0%}, "
          f"floor {FLOOR_MISS:.0%}, margin x{MARGIN}, rounded up to {STEP / GWEI:g} gwei\n")
    print(f"  {'target':<14}{'selector':<12}{'calls':>6}{'misses':>8}{'rate':>7}{'break-even':>12}{'premium':>9}  verdict")
    for t in types:
        if len(t["calls"]) < 2 and t["verdict"] == "too few calls":
            continue
        rate = f"{t['rate']:.0%}" if t["rate"] is not None else "-"
        print(f"  {t['to'][:8]}…{t['to'][-4:]} {t['selector']:<12}{len(t['calls']):>5}{t['misses']:>6}/{t['measured']:<3}"
              f"{rate:>5}{t['breakeven'] / GWEI:>10.2f} gw{t['premium'] / GWEI:>7g} gw  {t['verdict']}")
    singles = sum(1 for t in types if len(t["calls"]) < 2)
    print(f"  … and {singles} pairs seen only once (too few calls)")

    covered = [t for t in types if t["verdict"] == "cover"]
    print("\nwhat the vault and the senders get:")
    report(f"every call, flat {FLAT / GWEI:g} gwei", book(types, flat=True))
    report("covered pairs, flat premium", book(covered, flat=True))
    report("covered pairs, priced premium", book(covered, flat=False))
    share = sum(len(t["calls"]) for t in covered)
    print(f"\ncovered: {len(covered)} pairs, {share} of {ok} calls ({100 * share / ok:.0f}%)")

    # The lines above judge the rules on the same calls that set them. Out of sample: choose and price
    # the pairs on the older half of the blocks, then see how those choices do on the newer half.
    blocks = sorted({r["block"] for r in rows if "block" in r})
    if len(blocks) >= 4:
        cut = blocks[len(blocks) // 2]
        older = price([r for r in rows if r.get("block", 0) < cut])
        newer = price([r for r in rows if r.get("block", 0) >= cut])
        chosen = {(t["to"], t["selector"]): t["premium"] for t in older if t["verdict"] == "cover"}
        held = [{**t, "premium": chosen[(t["to"], t["selector"])]} for t in newer if (t["to"], t["selector"]) in chosen]
        print(f"\nout of sample: {len(chosen)} pairs chosen and priced on blocks {blocks[0]}..{cut - 1}, "
              f"checked on {blocks[-1] - cut + 1:,} blocks after:")
        report("chosen pairs, their own premium", book(held, flat=False))
        report("every call, flat premium", book(newer, flat=True))

    if "--testnet" in sys.argv:
        testnet_mint_premium()


if __name__ == "__main__":
    main()
