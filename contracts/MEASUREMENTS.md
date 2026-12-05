# Guard overhead on Monad testnet

Measured 2026-12-05 with `script/measure_override.py`: eth_call binary search on Monad testnet, with
the contracts placed by state override. Monad's own gas schedule applies: cold account 10,100, cold
storage page 8,100. Settings: `payoutGas = 11,000`. All figures are transaction gas limits.

| n (fresh slots) | direct | through guard | overhead | through guard + access list | overhead + access list |
|---:|---:|---:|---:|---:|---:|
| 1  |    79,475 |   111,018 | 31,543 |    99,718 | 20,243 |
| 3  |   114,343 |   145,898 | 31,555 |   134,598 | 20,255 |
| 10 |   236,381 |   267,936 | 31,555 |   256,636 | 20,255 |
| 30 |   585,061 |   616,616 | 31,555 |   605,316 | 20,255 |
| 60 | 1,108,081 | 1,146,077 | 37,996 | 1,134,777 | 26,696 |

- With the vault and premium added the overhead is 20,394 with an access list and 31,694 without
  (+139 gas for the premium check); the refund still completes at `payoutGas = 11,000`.
- The overhead is flat: about 9.3k plus `max(payoutGas, innerGas / 63)`, so it only grows above
  ~690k inner gas. With real (non-zero-heavy) addresses, calldata adds roughly 200 to 400 more.
- An access list (target account + the guard's `covered` slot) cuts about 11.3k. Always send one.
- Refund path after the gas check needs 9,734 gas on Monad. `payoutGas = 11,000` leaves ~13% margin;
  at 9,000 the refund runs out of gas and the whole transaction reverts.

## Break-even

A wallet sets the limit to `r × need`. Through the guard the limit is `need + overhead`, plus the
oracle's margin on the inner call. With overhead ≈ 20.5k:

| wallet padding r | guard saves gas when the call needs more than |
|---:|---:|
| 1.25 (mainnet median) | ~82k (exact oracle) / ~103k (oracle +5%) |
| 1.5 | ~41k / ~46k |
| 2.69 (mainnet p90) | ~12k |

Example, n = 10 (236k): a 1.25× wallet sets 295.5k, the guard 256.6k: 13% cheaper.
At n = 30 (585k): 731k vs 605k, 17% cheaper.

## Gotchas found on the way

- `pop(extcodesize(x))` is deleted by the optimizer. The guard must use the result
  (`target.code.length == 0` check), or the cold access lands inside the refund reserve.
- eth_call with `gasPrice` is treated as a legacy transaction and drops the access list. Use
  `maxFeePerGas` / `maxPriorityFeePerGas`.
- Foundry tests run on Ethereum's schedule, so local overhead numbers are about 10k too low.

## Real transactions on testnet

Contracts (with vault and premium): GasHeavy `0x8068A38323C31644636f71792dCEafafb48f7299`,
TightGuard `0x9d9156EC7D3335Dd2838cD623c9C662c2A11eF7B` (see `deployments/10143.json`). Sent with
`script/onchain_check.py`, n = 10, 102 gwei, premium 2 gwei per inner gas.

| tx | gas limit | gas fee | premium | total taken from balance |
|---|---:|---:|---:|---:|
| [direct, wallet-style 1.25× limit](https://testnet.monadvision.com/tx/0x159417b0c818634306fff00a98f5ec9ddc952d88f1ad043b070bd63a54379b93) | 299,280 | 0.030527 | – | 0.030527 MON |
| [through guard, tight limit + access list](https://testnet.monadvision.com/tx/0x73843a8e5d07fe0b09e0c732ee2a1f9e952ac4cf61462d6ef6bfe0a5a06ca746) | 257,395 | 0.026254 | 0.000430 | 0.026684 MON (12.6% less) |
| [through guard, innerGas too small (out of gas)](https://testnet.monadvision.com/tx/0x53ceedb9158e4b016eb01278a461d1145e7716bb2e9e3767041c77984f68e56c) | 150,624 | 0.015364 | 0.000215 | 0.000951 MON after refund |

- Monad testnet bills `gas_limit × price`: every receipt's gasUsed equals its limit, and the balance
  drops by exactly `limit × price` (plus the premium, minus any refund).
- Through the guard the user pays 12.6% less, premium included.
- On out of gas the vault refunded 94% of what the user paid, in the same transaction.
- The first spike deploy (no vault) gave 14.0% and 95% on the same workload; the premium accounts for
  the difference.
