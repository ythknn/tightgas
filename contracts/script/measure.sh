#!/usr/bin/env bash
# Measures TightGuard's gas overhead on Monad testnet with eth_estimateGas and eth_call.
# Needs HEAVY, GUARD and FROM (any funded address) in the environment, plus cast on PATH.
#
# For each workload n:
#   direct   = estimateGas(heavy.mint)                     - what the call needs on its own
#   inner    = smallest innerGas with which execute() returns ok=true (binary search, eth_call)
#   guarded  = estimateGas(guard.execute(..., inner))      - tx limit needed through the guard
#   overhead = guarded - direct                             - billed on every guarded tx
set -euo pipefail

RPC="${RPC:-https://testnet-rpc.monad.xyz}"
: "${HEAVY:?set HEAVY}" "${GUARD:?set GUARD}" "${FROM:?set FROM}"
NS="${NS:-1 3 10 30 60}"

fresh() { python3 -c 'import os; print("0x" + os.urandom(20).hex())'; }

# eth_estimateGas through raw JSON-RPC so an access list can be attached. $1=to $2=data $3=accessList JSON (optional)
estimate() {
  python3 - "$RPC" "$FROM" "$1" "$2" "${3:-}" <<'PY'
import json, sys, urllib.request
rpc, frm, to, data, al = sys.argv[1:6]
tx = {"from": frm, "to": to, "data": data}
if al:
    tx["accessList"] = json.loads(al)
req = urllib.request.Request(rpc, json.dumps({"jsonrpc": "2.0", "id": 1, "method": "eth_estimateGas", "params": [tx]}).encode(),
                             {"content-type": "application/json"})
r = json.load(urllib.request.urlopen(req, timeout=30))
if "error" in r:
    sys.exit(f"estimate failed: {r['error']}")
print(int(r["result"], 16))
PY
}

guard_ok() { # $1=inner calldata $2=innerGas -> prints true/false
  local out
  out=$(cast call "$GUARD" "execute(address,bytes,uint256)(bool)" "$HEAVY" "$1" "$2" \
    --from "$FROM" --gas-limit 30000000 --rpc-url "$RPC" 2>/dev/null || echo "error")
  echo "$out"
}

# Access list for a guarded call: the target account and the guard's `covered` slot for
# (target, selector). On Monad a listed entry costs far less than a cold access during execution.
covered_slot() { # $1=selector (0x + 8 hex)
  local inner
  inner=$(cast index address "$HEAVY" 0)
  cast index bytes4 "$1" "$inner"
}
ACCESS_LIST="[{\"address\":\"$HEAVY\",\"storageKeys\":[]},{\"address\":\"$GUARD\",\"storageKeys\":[\"$(covered_slot 0x40c10f19)\"]}]"

printf "%-5s %10s %10s %10s %10s %8s %10s %10s\n" n direct inner guarded overhead ovh/dir guarded+AL overhead+AL
for n in $NS; do
  to=$(fresh)
  data=$(cast calldata "mint(address,uint256)" "$to" "$n")
  direct=$(estimate "$HEAVY" "$data")

  lo=1000; hi=$((direct * 2))
  while [ "$lo" -lt "$hi" ]; do
    mid=$(((lo + hi) / 2))
    if [ "$(guard_ok "$data" "$mid")" = "true" ]; then hi=$mid; else lo=$((mid + 1)); fi
  done
  inner=$lo

  gdata=$(cast calldata "execute(address,bytes,uint256)" "$HEAVY" "$data" "$inner")
  guarded=$(estimate "$GUARD" "$gdata")
  guarded_al=$(estimate "$GUARD" "$gdata" "$ACCESS_LIST")
  check=$(cast call "$GUARD" "execute(address,bytes,uint256)(bool)" "$HEAVY" "$data" "$inner" \
    --from "$FROM" --gas-limit "$guarded" --rpc-url "$RPC")
  [ "$check" = "true" ] || echo "  warning: n=$n succeeds at estimate only with inner OOG ($check)"

  overhead=$((guarded - direct))
  printf "%-5s %10s %10s %10s %10s %7s%% %10s %10s\n" "$n" "$direct" "$inner" "$guarded" "$overhead" \
    "$(python3 -c "print(round(100*$overhead/$direct,1))")" "$guarded_al" "$((guarded_al - direct))"
done

# Out-of-gas path: innerGas far too small, so the refund branch runs.
to=$(fresh)
data=$(cast calldata "mint(address,uint256)" "$to" 30)
gdata=$(cast calldata "execute(address,bytes,uint256)" "$HEAVY" "$data" 50000)
oog=$(estimate "$GUARD" "$gdata")
echo "oog path (innerGas=50000): estimate=$oog"
