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

## Mainnet check: would it have saved money?

Measured 2026-12-05 with `script/mainnet_savings.py`, read-only: 210 successful contract calls from 30
blocks spread over ~5.5 hours of Monad mainnet (blocks 128,062,503 to 128,110,817), 117 distinct senders.
"Need" is `eth_estimateGas` on the parent block's state.

| | |
|---|---:|
| limit / need, median (p25, p75, p90) | 1.30 (1.08, 1.92, 2.80) |
| gas paid for but not used | 45.3% (10.75 of 23.23 MON) |
| through the guard, +5% on the inner gas, 2 gwei premium | 40.1% cheaper in total |
| a plain 1.05× limit, no insurance | 43.6% cheaper in total |
| guard cheaper per call | 117 of 210; below 100k gas only 14 of 50 (−9% in total there) |
| calls that ran out of gas with the senders' own limits | 0 |

The weak point is staleness. A wallet estimates a few seconds before the call lands. Estimated again
10 blocks (~4 s) earlier, 82 of 174 calls needed more gas at inclusion; 65 (37%) needed more than
+5%, and the misses are large (median 3.1× the earlier inner estimate), so a bigger margin barely
helps: 32% still miss at 2×. Most sampled calls look like bots whose work depends on state at
inclusion.

What that does to the vault, counting the failed try's refund and a resend at a fresh estimate:

| margin | calls that miss | refunds / premiums at 2 gwei | break-even premium | users save at break-even |
|---:|---:|---:|---:|---:|
| 1.05 | 37.4% | 9.5× | 19.1 gwei/gas | 30.0% |
| 1.30 | 32.8% | 5.8× | 11.6 gwei/gas | 21.2% |

So the waste is real and tight limits recover most of it, but at 2 gwei per gas the vault pays out
5 to 10 times what it earns on this mix of calls, and about a third of them would fail and need a
resend. Coverage has to stay on calls whose gas is predictable (the `covered` whitelist), with the
premium set per call from its observed miss rate.

Limits of this check: one 5.5-hour sample, dominated by bots; the parent-block estimate approximates
the real need; the 10-block lag is an assumption; resends are assumed to land; the overhead was
measured on testnet.

## Per-call coverage and premiums

The guard now keeps a coverage entry per (target, selector): on or off, and its own premium per unit
of inner gas. `script/price_coverage.py` sets both from a mainnet sample (`script/mainnet_savings.py`
with `OUT=`; this run is in `data/mainnet_sample_2026-12-05.json`: 60 blocks over ~6.7 hours,
513 successful calls, 184 senders, 47 distinct pairs).

Rules: a pair is covered when at least 3 of its calls could be estimated 10 blocks early and at most
10% of those would have run out of gas with +5% on the inner gas. Its premium is the break-even at
its miss rate (1% assumed when none was seen) times 1.25, rounded up to 0.5 gwei. Misses count the
refund and a resend.

| | calls | misses | senders save | vault: premiums in, refunds out |
|---|---:|---:|---:|---:|
| every call, flat 2 gwei | 513 | 143 | 33.9% | +0.352, −6.577 = **−6.225 MON** |
| 9 covered pairs, flat 2 gwei | 114 | 3 | 42.9% | +0.069, −0.241 = −0.173 MON |
| 9 covered pairs, own premium (1.5 to 16 gwei) | 114 | 3 | 40.5% | +0.274, −0.241 = **+0.033 MON** |
| out of sample: 5 pairs chosen on the older 30k blocks, run on the next 29k | 40 | 1 | 47.0% | +0.142, −0.084 = **+0.058 MON** |

The busiest pair (214 of 513 calls, one bot contract) misses 60% of the time and is left out; so are
pairs whose early estimate always failed. What stays covered is 22% of calls, and on those the vault
breaks even while senders still pay 40 to 47% less than with their own limits.

The demo target, `GasHeavy.mint`, uses gas that depends only on `n`, so the 1% floor applies. At the
testnet base fee of 100 gwei its break-even with the margin is 1.74 gwei for `mint(3)` and 1.35 for
`mint(30)`; one rate per pair has to cover the smallest call, so it is priced at 2 gwei
(`price_coverage.py --testnet`). Deployed in guard `0x79E06DD55E37933063a7F18669410BaC82802c59`.

Limits: the out-of-sample check rests on 40 calls and one miss; a pair's gas profile can change when
its contract or its users change, so prices need re-running, which `setCoverage` allows without a
redeploy.
