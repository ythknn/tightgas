# TightGas

Gas fee insurance for Monad.

Monad bills `gas_limit × price`, not the gas a transaction actually used. Wallets pad the limit to avoid
out-of-gas failures, so users overpay on almost every transaction. TightGas sends the call with a tight
limit and, if it ever runs out of gas, refunds the fee in the same transaction from an insurance vault.
Each call pays a small premium that LPs who fund the vault earn. The premium is set per call type (target
and function) from how often that call's gas need moves between estimate and inclusion, and only call types
whose need is predictable are covered. The demo mint pays 2 gwei per gas, about 2% of the fee.

## Layout

- `contracts/`: Foundry project
  - `src/TightGuard.sol`: runs the call with a tight inner gas limit, refunds on out-of-gas; also the
    insurance vault (deposit MON, get tgMON shares, earn premiums)
  - `src/GasHeavy.sol`: demo target whose gas need grows with `n`
  - `script/Deploy.s.sol`: deploys both to Monad testnet
  - `script/measure_override.py`: measures the guard's gas overhead on Monad testnet without deploying
  - `script/onchain_check.py`: sends real direct / guarded / out-of-gas transactions and compares fees
  - `script/mainnet_savings.py`: re-estimates sampled mainnet calls to see what the guard would have saved
  - `script/price_coverage.py`: from that sample, decides which call types to cover and at what premium
  - `deployments/10143.json`: testnet addresses
  - `MEASUREMENTS.md`: results
- `web/`: the dApp (Vite, React, viem), in Turkish
  - Two limits: the same mint sent with a wallet-style 1.25× limit and through the guard, side by side, each
    limit drawn to scale (what the call needs, then the padding or the guard's overhead), with a printed
    receipt per send; a third button underfunds the call on purpose to show the refund
  - Gas receipt: re-estimates the latest mainnet contract calls on their parent block's state and shows how
    much of the charged limit went unused; paste any mainnet hash or explorer link for its own receipt
  - Vault: deposit and redeem MON, live ledger of premiums, refunds, deposits and withdrawals
  - Story: a recap-style onboarding on why the project exists, built from the mainnet measurement, with a
    foil pack of the calls that paid most for unused gas
  - Demo wallet: a throwaway key in the browser's localStorage, funded from the devnads faucet; any
    injected wallet works too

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

Web app (reads `contracts/deployments/10143.json` and the Foundry ABIs through `pnpm abi`):

```bash
cd web
pnpm install
pnpm dev
```

Deploy to Monad testnet (chain 10143). Put a throwaway key in `.env` (see `.env.example`):

```bash
cd contracts
set -a; source ../.env; set +a
forge script script/Deploy.s.sol --rpc-url monad_testnet --broadcast --private-key $PRIVATE_KEY
HEAVY=0x... GUARD=0x... python3 script/onchain_check.py
```
