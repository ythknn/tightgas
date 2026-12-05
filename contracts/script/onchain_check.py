#!/usr/bin/env python3
"""Send real transactions on Monad testnet and compare what each one actually cost.

    set -a; source ../.env; set +a
    HEAVY=0x... GUARD=0x... python3 script/onchain_check.py

1. direct:  heavy.mint(n) with a wallet-style limit (estimate x 1.25)
2. guarded: guard.execute(heavy, mint(n), tight innerGas) with an access list and the smallest limit
3. oog:     guard.execute with innerGas far too small, so the call runs out of gas and gets refunded

For each it prints the gas limit, the receipt's gasUsed, and the fee taken from the sender's balance,
which shows whether Monad bills the limit or the gas used.
"""
import json
import os
import subprocess
import urllib.request

RPC = os.environ.get("RPC_URL", "https://testnet-rpc.monad.xyz")
HEAVY = os.environ["HEAVY"]
GUARD = os.environ["GUARD"]
KEY = os.environ["PRIVATE_KEY"]
ME = os.environ["DEPLOYER"]
N = int(os.environ.get("N", "10"))
WALLET_PADDING = 1.25  # median limit / need ratio measured on mainnet
TIP = 2 * 10**9
MINT = "0x40c10f19"
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


def sh(*args: str) -> str:
    return subprocess.check_output(args, cwd=ROOT, text=True).strip()


def rpc(method: str, params: list):
    body = json.dumps({"jsonrpc": "2.0", "id": 1, "method": method, "params": params}).encode()
    req = urllib.request.Request(RPC, body, {"content-type": "application/json", "user-agent": "tightgas-measure/0.1"})
    r = json.load(urllib.request.urlopen(req, timeout=30))
    if "error" in r:
        raise RuntimeError(f"{method}: {r['error']}")
    return r["result"]


def balance(block: str = "latest") -> int:
    return int(rpc("eth_getBalance", [ME, block]), 16)


COVERED_SLOT = sh("cast", "index", "bytes4", MINT, sh("cast", "index", "address", HEAVY, "0"))
ACCESS_LIST = [{"address": HEAVY, "storageKeys": []}, {"address": GUARD, "storageKeys": [COVERED_SLOT]}]


def tx(to: str, data: str, gas: int | None = None, access_list=None) -> dict:
    t = {"from": ME, "to": to, "data": data, "maxFeePerGas": hex(300 * 10**9), "maxPriorityFeePerGas": hex(TIP)}
    if gas:
        t["gas"] = hex(gas)
    if access_list:
        t["accessList"] = access_list
    return t


def estimate(to: str, data: str, access_list=None) -> int:
    return int(rpc("eth_estimateGas", [tx(to, data, None, access_list), "latest"]), 16)


def returns_true(to: str, data: str, gas: int) -> bool:
    # No fee fields: with a price set, the node checks gas x price against the sender's balance, and a
    # 30M-gas probe would fail for lack of funds rather than for lack of gas.
    try:
        out = rpc("eth_call", [{"from": ME, "to": to, "data": data, "gas": hex(gas)}, "latest"])
    except RuntimeError:
        return False
    return out != "0x" and int(out, 16) == 1


def send(label: str, to: str, data: str, gas: int, access_list=None) -> dict:
    args = ["cast", "send", to, data, "--rpc-url", RPC, "--private-key", KEY, "--gas-limit", str(gas),
            "--priority-gas-price", str(TIP), "--json"]
    if access_list:
        args += ["--access-list", json.dumps(access_list)]
    receipt = json.loads(sh(*args))
    block = int(receipt["blockNumber"], 16)
    fee = balance(hex(block - 1)) - balance(hex(block))
    used = int(receipt["gasUsed"], 16)
    price = int(receipt["effectiveGasPrice"], 16)
    row = {"label": label, "tx": receipt["transactionHash"], "status": int(receipt["status"], 16), "gasLimit": gas,
           "gasUsed": used, "price_gwei": price / 1e9, "fee_MON": fee / 1e18,
           "limit_x_price_MON": gas * price / 1e18, "logs": len(receipt["logs"])}
    print(f"{label:<8} limit={gas:>8} gasUsed={used:>8} price={price / 1e9:.1f} gwei  "
          f"balance change={fee / 1e18:.6f} MON  limit*price={gas * price / 1e18:.6f} MON  status={row['status']}")
    return row


def mint_data(n: int) -> str:
    return sh("cast", "calldata", "mint(address,uint256)", "0x" + os.urandom(20).hex(), str(n))


def execute_data(inner_data: str, inner_gas: int) -> str:
    return sh("cast", "calldata", "execute(address,bytes,uint256)", HEAVY, inner_data, str(inner_gas))


def main() -> None:
    # The fee check reads balances at the receipt block and the block before, so make sure only one of
    # our transactions lands per block: send them one after another and wait for each receipt.
    rows = []

    data = mint_data(N)
    need = estimate(HEAVY, data)
    rows.append(send("direct", HEAVY, data, int(need * WALLET_PADDING)))

    data = mint_data(N)
    lo, hi = 1_000, 2 * need
    while lo < hi:
        mid = (lo + hi) // 2
        if returns_true(GUARD, execute_data(data, mid), 30_000_000):
            hi = mid
        else:
            lo = mid + 1
    gdata = execute_data(data, lo)
    limit = estimate(GUARD, gdata, ACCESS_LIST)
    rows.append(send("guarded", GUARD, gdata, limit, ACCESS_LIST) | {"innerGas": lo})

    data = mint_data(N)
    oog_inner = lo // 2
    gdata = execute_data(data, oog_inner)
    limit = estimate(GUARD, gdata, ACCESS_LIST)
    rows.append(send("oog", GUARD, gdata, limit, ACCESS_LIST) | {"innerGas": oog_inner})

    direct, guarded = rows[0]["fee_MON"], rows[1]["fee_MON"]
    print(f"guarded vs direct: {guarded:.6f} vs {direct:.6f} MON, {100 * (1 - guarded / direct):.1f}% cheaper")
    print(f"oog: paid {rows[2]['limit_x_price_MON']:.6f} MON, net after refund {rows[2]['fee_MON']:.6f} MON")
    os.makedirs(os.path.join(ROOT, "out"), exist_ok=True)
    json.dump(rows, open(os.path.join(ROOT, "out", "onchain_check.json"), "w"), indent=2)


if __name__ == "__main__":
    main()
