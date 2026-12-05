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

Contracts: GasHeavy `0x7DB6232392b815f74344099082E15c1D059C1147`, TightGuard
`0x16258016f6d98235890e15De64ffdbe4fB1A7db0` (see `deployments/10143.json`). Sent with
`script/onchain_check.py`, n = 10, 102 gwei.

| tx | gas limit | receipt gasUsed | fee taken from balance |
|---|---:|---:|---:|
| [direct, wallet-style 1.25× limit](https://testnet.monadvision.com/tx/0x42bbf3fac699c570b477ff60eef0b660ee644e2063d6b6fbfd20b0bb71178a47) | 299,280 | 299,280 | 0.030527 MON |
| [through guard, tight limit + access list](https://testnet.monadvision.com/tx/0x046636c82b5d310097ff53db117633b72c295ccc79286ba047fb2de3c67b3ed9) | 257,418 | 257,418 | 0.026257 MON (14.0% less) |
| [through guard, innerGas too small (out of gas)](https://testnet.monadvision.com/tx/0xfd78768b24ed01facafe1d946a1dcbf17dc0f1b2385f823a834e85eeab88387c) | 150,484 | 150,484 | 0.015349 paid, 0.000722 MON after refund |

- Monad testnet bills `gas_limit × price`: the receipt's gasUsed equals the limit and the balance
  drops by exactly `limit × price`.
- On out of gas the guard refunded 95% of the fee in the same transaction.
