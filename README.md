# TightGas

Gas fee insurance for Monad.

Monad bills `gas_limit × price`, not the gas a transaction actually used. Wallets pad the limit to avoid
out-of-gas failures, so users overpay on almost every transaction. TightGas sends the call with a tight
limit and, if it ever runs out of gas, refunds the fee in the same transaction from an insurance vault.
Each call pays a small premium (2 gwei per gas, about 2% of the fee); LPs who fund the vault earn it.

## Layout

- `contracts/`: Foundry project
  - `src/TightGuard.sol`: runs the call with a tight inner gas limit, refunds on out-of-gas; also the
    insurance vault (deposit MON, get tgMON shares, earn premiums)
  - `src/GasHeavy.sol`: demo target whose gas need grows with `n`
  - `script/Deploy.s.sol`: deploys both to Monad testnet
  - `script/measure_override.py`: measures the guard's gas overhead on Monad testnet without deploying
  - `script/onchain_check.py`: sends real direct / guarded / out-of-gas transactions and compares fees
  - `deployments/10143.json`: testnet addresses
  - `MEASUREMENTS.md`: results

## Run

```bash
cd contracts
forge test -vv
```

Measure on Monad testnet, nothing deployed:

```bash
cd contracts
python3 script/measure_override.py
```

Deploy to Monad testnet (chain 10143). Put a throwaway key in `.env` (see `.env.example`):

```bash
cd contracts
set -a; source ../.env; set +a
forge script script/Deploy.s.sol --rpc-url monad_testnet --broadcast --private-key $PRIVATE_KEY
HEAVY=0x... GUARD=0x... python3 script/onchain_check.py
```
