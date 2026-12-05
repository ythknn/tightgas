#!/usr/bin/env python3
"""Measure TightGuard's gas overhead on Monad testnet without deploying anything.

The guard and the demo target are placed at made-up addresses with eth_call state overrides, so the
numbers come from Monad's own gas schedule (cold access 10,100, storage pages, ...), not Ethereum's.

    forge script script/Runtime.s.sol            # prints runtime code; this script runs it itself
    python3 script/measure_override.py

For each workload n it reports, all as transaction gas limits found by binary search on eth_call:
    direct     smallest limit for heavy.mint(n) called directly
    inner      smallest innerGas for which guard.execute(...) returns true
    guarded    smallest limit for guard.execute(heavy, mint(n), inner) returning true
    guarded_al the same with an access list (target account + the guard's `coverage` slot)
"""
import json
import os
import re
import subprocess
import sys
import urllib.request

RPC = os.environ.get("RPC", "https://testnet-rpc.monad.xyz")
HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)

HEAVY = "0x5eed00000000000000000000000000000000a001"
GUARD = "0x5eed00000000000000000000000000000000a002"
USER = "0x5eed00000000000000000000000000000000a003"
GAS_PRICE = 102 * 10**9  # what eth_gasPrice returned on testnet; only the refund amount depends on it
MINT = "0x40c10f19"  # mint(address,uint256)


def sh(*args: str) -> str:
    return subprocess.check_output(args, cwd=ROOT, text=True).strip()


def runtime_code() -> tuple[str, str]:
    out = sh("forge", "script", "script/Runtime.s.sol")
    codes = re.findall(r"0x[0-9a-f]{200,}", out)
    return codes[0], codes[1]


def rpc(method: str, params: list):
    body = json.dumps({"jsonrpc": "2.0", "id": 1, "method": method, "params": params}).encode()
    req = urllib.request.Request(RPC, body, {"content-type": "application/json", "user-agent": "tightgas-measure/0.1"})
    return json.load(urllib.request.urlopen(req, timeout=30))


HEAVY_CODE, GUARD_CODE = runtime_code()


def guard_view(sig: str, *args: str) -> str:
    """Read a pure/immutable value from the guard's code, before any storage is overridden."""
    data = sh("cast", "calldata", sig, *args)
    return rpc("eth_call", [{"to": GUARD, "data": data}, "latest", {GUARD: {"code": GUARD_CODE}}])["result"]


COVERED_SLOT = guard_view("coveredSlot(address,bytes4)", HEAVY, MINT)
PREMIUM = int(os.environ.get("PREMIUM_PER_GAS", str(2 * 10**9)))
COVERAGE_WORD = "0x" + ((PREMIUM << 8) | 1).to_bytes(32, "big").hex()  # Coverage{on: true, premiumPerGas}
OVERRIDES = {
    HEAVY: {"code": HEAVY_CODE},
    GUARD: {"code": GUARD_CODE, "balance": hex(10 * 10**18), "stateDiff": {COVERED_SLOT: COVERAGE_WORD}},
    USER: {"balance": hex(1000 * 10**18)},
}
ACCESS_LIST = [{"address": HEAVY, "storageKeys": []}, {"address": GUARD, "storageKeys": [COVERED_SLOT]}]


def call(to: str, data: str, gas: int, access_list=None, value: int = 0) -> dict:
    # EIP-1559 fields, not gasPrice: with gasPrice the RPC treats the call as a legacy transaction
    # and silently drops the access list.
    tx = {"from": USER, "to": to, "data": data, "gas": hex(gas), "value": hex(value),
          "maxFeePerGas": hex(GAS_PRICE), "maxPriorityFeePerGas": hex(2 * 10**9)}
    if access_list:
        tx["accessList"] = access_list
    return rpc("eth_call", [tx, "latest", OVERRIDES])


def returns_true(r: dict) -> bool:
    return "result" in r and r["result"] != "0x" and int(r["result"], 16) == 1


def succeeds(r: dict) -> bool:
    return "result" in r


def search(pred, lo: int, hi: int) -> int:
    """Smallest x in [lo, hi] with pred(x) true; pred must be monotonic."""
    if not pred(hi):
        raise RuntimeError(f"predicate false even at {hi}")
    while lo < hi:
        mid = (lo + hi) // 2
        if pred(mid):
            hi = mid
        else:
            lo = mid + 1
    return lo


def mint_data(n: int) -> str:
    return sh("cast", "calldata", "mint(address,uint256)", "0x" + os.urandom(20).hex(), str(n))


def execute_data(inner_data: str, inner_gas: int) -> str:
    return sh("cast", "calldata", "execute(address,bytes,uint256)", HEAVY, inner_data, str(inner_gas))


def main() -> None:
    probe = rpc("eth_call", [{"to": GUARD, "data": sh("cast", "calldata", "premiumFor(address,bytes4,uint256)", HEAVY, MINT, "1")},
                             "latest", OVERRIDES])
    if "result" not in probe or int(probe["result"], 16) != PREMIUM:
        sys.exit(f"state override not honoured: {probe}")
    payout = int(rpc("eth_call", [{"to": GUARD, "data": sh("cast", "sig", "payoutGas()")}, "latest", OVERRIDES])["result"], 16)
    print(f"Monad testnet, state overrides, payoutGas={payout}, premium={PREMIUM / 1e9:g} gwei per inner gas")
    print(f"{'n':>4} {'direct':>9} {'inner':>9} {'guarded':>9} {'overhead':>9} {'guarded_al':>10} {'overhead_al':>11}")

    rows = []
    for n in [int(x) for x in os.environ.get("NS", "1 3 10 30 60").split()]:
        data = mint_data(n)
        direct = search(lambda g: succeeds(call(HEAVY, data, g)), 21_000, 30_000_000)
        inner = search(lambda g: returns_true(call(GUARD, execute_data(data, g), 30_000_000, value=g * PREMIUM)),
                       1_000, 2 * direct)
        gdata = execute_data(data, inner)
        fee = inner * PREMIUM
        guarded = search(lambda g: returns_true(call(GUARD, gdata, g, value=fee)), 21_000, 30_000_000)
        guarded_al = search(lambda g: returns_true(call(GUARD, gdata, g, ACCESS_LIST, fee)), 21_000, 30_000_000)
        rows.append({"n": n, "direct": direct, "inner": inner, "guarded": guarded, "guarded_al": guarded_al})
        print(f"{n:>4} {direct:>9} {inner:>9} {guarded:>9} {guarded - direct:>9} {guarded_al:>10} {guarded_al - direct:>11}")

    # Out-of-gas path. Find the smallest limit that passes the GasTooLow check, then see whether the
    # refund completes at exactly that limit (if not, payoutGas is too small for Monad).
    gas_too_low = sh("cast", "sig", "GasTooLow()")
    oog = execute_data(mint_data(30), 50_000)

    def passes_check(g: int) -> bool:
        r = call(GUARD, oog, g, value=50_000 * PREMIUM)
        if succeeds(r):
            return True
        data = r.get("error", {}).get("data") or ""
        return not data.startswith(gas_too_low) and g > 60_000

    threshold = search(passes_check, 21_000, 5_000_000)
    at_threshold = call(GUARD, oog, threshold, value=50_000 * PREMIUM)
    full = search(lambda g: succeeds(call(GUARD, oog, g, value=50_000 * PREMIUM)), 21_000, 5_000_000)
    print(f"oog path (innerGas=50000): check passes at {threshold}, "
          f"refund completes there: {'yes' if succeeds(at_threshold) else 'NO'}, smallest limit that completes: {full}")
    json.dump({"payoutGas": payout, "rows": rows, "oog": {"threshold": threshold, "complete": full}},
              open(os.path.join(HERE, "..", "out", "measure_override.json"), "w"), indent=2)


if __name__ == "__main__":
    main()
