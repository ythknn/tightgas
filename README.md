# TightGas

**Gaz ücretine kasko.** Gas fee insurance for Monad.

[Türkçe](#türkçe) | [English](#english) | [Geliştiriciler için / For developers](#geliştiriciler-için--for-developers)

| | |
|---|---|
| Canlı demo / Live demo | **https://tightgas.vercel.app** (yedek / backup: https://tightgas.onrender.com) |
| Akıllı kontrat / Smart contract | [`TightGuard` on Monad testnet](https://testnet.monadvision.com/address/0x79E06DD55E37933063a7F18669410BaC82802c59) |
| Ölçümler / Measurements | [`contracts/MEASUREMENTS.md`](contracts/MEASUREMENTS.md) |

---

## Türkçe

### Tek cümlede

Monad’da gönderdiğin her işlemde, cüzdanının koyduğu gaz limitinin **tamamını** ödersin. TightGas bu limiti
ihtiyaca göre sıkı tutar; gaz yine de yetmezse ücretini **aynı işlemde** geri öder.

### Sorun ne?

- Blokzincirde her işlemin yaptığı iş “gaz” ile ölçülür. İşlemi gönderirken bir üst sınır koyarsın: **gaz limiti**.
- Ethereum’da yalnızca kullandığın gazı ödersin. **Monad’da limitin tamamını ödersin**, kullanmasan bile.
- Cüzdanlar işlem yarıda kalmasın diye limiti şişirir. Şişirilen kısım boşa gider ve parasını sen ödersin.

Bunu gerçek veriyle ölçtük. Monad ana ağında yaklaşık 5 saat içinde gönderilmiş **513 kontrat çağrısı**:

| | |
|---|---:|
| Cüzdanların koyduğu limit, ihtiyaca göre (ortanca) | **1,5 kat** |
| Her 10 çağrıdan 1’inde limit | 2,9 katın üstünde |
| Ödenen gazın hiç kullanılmayan kısmı | **%43,2** |
| Boşa giden para | 40,06 MON’un **17,48 MON**’u |

### TightGas ne yapıyor?

1. **Ölçer.** İşlemi göndermeden hemen önce zincirde deneyerek ne kadar gaz istediğini öğrenir.
2. **Sıkı limitle gönderir.** Limiti ihtiyaca göre koyar (küçük bir güvenlik payıyla) ve üstüne küçük bir
   **kasko primi** ekler.
3. **Gaz yetmezse geri öder.** İşlem yine de yarıda kalırsa `TightGuard` kontratı ödediğin ücreti aynı
   işlemde kasadan geri gönderir. Başvuru yok, bekleme yok.

```
                Normal cüzdan                       TightGas
Limit           ihtiyaç × 1,25 (ya da fazlası)      ihtiyaç + küçük bir ek yük
Ödediğin        limitin tamamı                      sıkı limit + kasko primi
Gaz yetmezse    ücret yanar, işlem olmaz            ücret aynı işlemde geri gelir
```

**Kasa nedir?** Primler kontratın içindeki bir kasada birikir, iadeler buradan ödenir. Kasaya MON yatıran herkes
karşılığında **tgMON** payı alır ve primlerden pay kazanır.

**Prim herkese aynı mı?** Hayır. Her çağrı türünün (hangi kontrat, hangi fonksiyon) gaz ihtiyacı ne kadar
oynuyorsa primi ona göre belirlenir. Gaz ihtiyacı tahmin edilemeyen türler kapsama alınmaz; yoksa kasa
batardı. Demo’daki mint için prim gaz başına 2 gwei, yani ücretin yaklaşık %2’si.

### Denedik: gerçek sonuçlar

Monad testnet’te aynı işlem (`mint ×10`) üç kez gönderildi:

| | Ödenen | Sonuç |
|---|---:|---|
| Normal cüzdan (limit ihtiyacın 1,25 katı) | 0,028341 MON | 55.573 gaz hiç kullanılmadı ama ödendi (0,005668 MON) |
| TightGas, kasko primi dahil | 0,025320 MON | **%10,7 daha ucuz** |
| TightGas, gaz bilerek yarıya indirildi | 0,015338 MON ödendi, 0,014463 MON geri geldi | **%94,3 geri geldi**, net maliyet 0,000875 MON |

Ana ağ verisiyle hesap: kapsamaya alınan 9 çağrı türünde gönderenler kendi limitleriyle ödediklerinden
**%40,5 daha az** öder ve kasa yine kârda kalır (+0,033 MON). Kuralları eski bloklarla kurup yeni bloklarda
denediğimizde de sonuç tuttu: %47 tasarruf, kasa +0,058 MON. Ayrıntılar:
[`contracts/MEASUREMENTS.md`](contracts/MEASUREMENTS.md).

### Nerede çalışıyor?

| Parça | Nerede | Adres |
|---|---|---|
| `TightGuard`: koruma ve kasa | Monad testnet (zincir 10143) | [`0x79E06DD5…2c59`](https://testnet.monadvision.com/address/0x79E06DD55E37933063a7F18669410BaC82802c59) |
| `GasHeavy`: demo’daki mint’in kontratı | Monad testnet | [`0x8068A383…7299`](https://testnet.monadvision.com/address/0x8068A38323C31644636f71792dCEafafb48f7299) |
| Web sitesi | Vercel, yedek kopyası Render’da | https://tightgas.vercel.app, https://tightgas.onrender.com |

Akıllı kontrat bir sunucuda değil, **blokzincirin kendisinde** çalışır. Web sitesi yalnızca arayüzdür: tarayıcın
kontratla doğrudan Monad’ın herkese açık RPC’si üzerinden konuşur. Arada bizim bir sunucumuz yok.

### 2 dakikada dene

1. Siteyi aç. Tarayıcında senin için bir **demo cüzdanı** oluşur. Anahtarı yalnızca bu tarayıcıda durur ve
   sadece test içindir.
2. **“Üç adımda dene”**ye bas. Rehber ekranı karartır ve sıradaki butonu ışıklandırır:
   - Cüzdan boşsa önce **“1 MON al”**. Test MON’u ücretsizdir, gerçek para değildir.
   - **Normal gönder:** Sıradan bir cüzdan gibi gönderirsin. Hiç kullanılmayan gazı da ödediğini görürsün.
   - **Kaskolu gönder:** Aynı işlem TightGas’la. Ne kadar ucuza geldiğini görürsün.
   - **İadeyi dene:** Gazı bilerek yarıya indiririz, işlem yarıda kalır. Ücretin geri gelir.
3. Sonunda büyük bir sonuç ekranı ve her işlem için bir **fiş** çıkar. Fişteki bağlantıyla işlemi blok
   gezgininde görebilirsin.

Sitede bunlar da var:
- **Gaz fişi:** Ana ağın son işlemlerinde ne kadar gazın boşa ödendiğini gösterir. Herhangi bir ana ağ işlem
  hash’ini yapıştırırsan o işlemin fişini basar.
- **Kasa:** MON yatır, tgMON al; primler, iadeler ve yatırma/çekme hareketleri canlı akar.
- **“Neden TightGas?”**: Projenin neden var olduğunu anlatan kısa bir hikâye.
- Demo cüzdanı yerine kendi cüzdanını (MetaMask vb.) da bağlayabilirsin.

### Sözlük

| Terim | Anlamı |
|---|---|
| Gaz | Bir işlemin zincirde yaptığı iş miktarı. |
| Gaz limiti | İşlem için koyduğun üst sınır. Monad’da ödenen ücret = gaz limiti × gaz fiyatı. |
| Gwei | MON’un milyarda biri. Gaz fiyatı bu birimle söylenir. |
| Gaz yetmedi (out of gas) | Limit dolunca işlem yarıda kalır; normalde ücret yine kesilir. |
| Kasko primi | Sıkı limitin riskine karşı ödenen küçük ücret, gaz başına hesaplanır. |
| Kasa (vault) | Primlerin biriktiği, iadelerin ödendiği havuz. |
| tgMON | Kasadaki payını gösteren jeton. |
| Testnet | Deneme ağı. Oradaki MON’un parasal değeri yoktur. |

### Dürüst sınırlar

- **Yalnızca testnet.** Kontratlar bir güvenlik denetiminden (audit) geçmedi. Gerçek varlıkla kullanma.
- Primler tek bir ~5 saatlik ana ağ örneğinden hesaplandı. Zamanla yeniden fiyatlanmalı; bunun için
  `setCoverage` var, yeniden deploy gerekmez.
- Gaz ihtiyacı anlık duruma bağlı çağrılar (çoğu bot işlemi) kapsanmaz. Ana ağ örneğinde çağrıların %22’si
  kapsamda.
- Demo cüzdanının anahtarı tarayıcının `localStorage`’ında durur. Yalnızca test içindir.

---

## English

### In one sentence

On Monad you pay for the **whole** gas limit your wallet sets, used or not. TightGas keeps that limit tight and,
if the gas still runs out, refunds the fee **in the same transaction**.

### The problem

- Every transaction’s work is measured in “gas”. When you send one, you set a cap: the **gas limit**.
- On Ethereum you pay only for the gas you use. **On Monad you pay for the full limit**, used or not.
- Wallets pad the limit so the transaction doesn’t fail. The padding is wasted, and you pay for it.

We measured it on real data: **513 contract calls** sent on Monad mainnet over about 5 hours.

| | |
|---|---:|
| Limit wallets set, relative to what the call needed (median) | **1.5×** |
| One call in ten had a limit above | 2.9× |
| Share of the gas paid for that was never used | **43.2%** |
| Money wasted | **17.48 MON** of 40.06 MON |

### What TightGas does

1. **Measures.** Right before sending, it simulates the call on chain to see how much gas it needs.
2. **Sends with a tight limit.** It sets the limit to the need (plus a small safety margin) and adds a small
   **insurance premium**.
3. **Refunds if the gas runs out.** If the call still runs out of gas, the `TightGuard` contract sends your fee
   back from the vault in the same transaction. No claim, no waiting.

```
                 Normal wallet                       TightGas
Limit            need × 1.25 (or more)               need + a small overhead
You pay          the whole limit                     the tight limit + premium
Out of gas       fee is lost, nothing happens        fee comes back in the same transaction
```

**What is the vault?** Premiums collect in a vault inside the contract, and refunds are paid from it. Anyone who
deposits MON gets **tgMON** shares and earns a share of the premiums.

**Is the premium the same for everyone?** No. Each call type (which contract, which function) is priced by how
much its gas need moves between the estimate and inclusion. Call types whose need can’t be predicted are not
covered; otherwise the vault would go broke. The demo mint pays 2 gwei per gas, about 2% of the fee.

### We tried it: real results

The same call (`mint ×10`) sent three times on Monad testnet:

| | Paid | Result |
|---|---:|---|
| Normal wallet (limit 1.25× the need) | 0.028341 MON | 55,573 gas never used, still paid for (0.005668 MON) |
| TightGas, premium included | 0.025320 MON | **10.7% cheaper** |
| TightGas, gas cut in half on purpose | 0.015338 MON paid, 0.014463 MON back | **94.3% refunded**, net cost 0.000875 MON |

On mainnet data: across the 9 call types that qualify for cover, senders pay **40.5% less** than with their own
limits and the vault still ends up ahead (+0.033 MON). Set up on older blocks and checked on newer ones, it held:
47% saved, vault +0.058 MON. Details: [`contracts/MEASUREMENTS.md`](contracts/MEASUREMENTS.md).

### Where does it run?

| Part | Where | Address |
|---|---|---|
| `TightGuard`: the guard and the vault | Monad testnet (chain 10143) | [`0x79E06DD5…2c59`](https://testnet.monadvision.com/address/0x79E06DD55E37933063a7F18669410BaC82802c59) |
| `GasHeavy`: the demo mint’s contract | Monad testnet | [`0x8068A383…7299`](https://testnet.monadvision.com/address/0x8068A38323C31644636f71792dCEafafb48f7299) |
| Website | Vercel, with a backup copy on Render | https://tightgas.vercel.app, https://tightgas.onrender.com |

The smart contract does not run on a server; it runs **on the blockchain itself**. The website is only the
interface: your browser talks to the contract directly through Monad’s public RPC. There is no server of ours
in between.

### Try it in 2 minutes

1. Open the site. A **demo wallet** is created in your browser. Its key stays in this browser only and is for
   testing.
2. Press **“Üç adımda dene”** (“Try it in three steps”). The guide dims the page and lights up the next button:
   - If the wallet is empty, first **“1 MON al”** (get 1 MON). Test MON is free and has no real value.
   - **Normal gönder** (send normally): like an ordinary wallet. You see that you paid for gas you never used.
   - **Kaskolu gönder** (send insured): the same call through TightGas. You see how much cheaper it is.
   - **İadeyi dene** (try the refund): we cut the gas in half on purpose, the call runs out. Your fee comes back.
3. At the end you get a big result screen and a **receipt** for each send, with a link to the block explorer.

Also on the site:
- **Gaz fişi** (gas receipt): how much gas recent mainnet transactions paid for and never used. Paste any mainnet
  transaction hash to print its own receipt.
- **Kasa** (vault): deposit MON for tgMON; premiums, refunds, deposits and withdrawals stream in live.
- **“Neden TightGas?”** (why TightGas?): a short story on why the project exists.
- You can connect your own wallet (MetaMask etc.) instead of the demo wallet. The interface is in Turkish.

### Glossary

| Term | Meaning |
|---|---|
| Gas | How much work a transaction does on chain. |
| Gas limit | The cap you set for a transaction. On Monad, fee = gas limit × gas price. |
| Gwei | One billionth of a MON. Gas prices are quoted in it. |
| Out of gas | The limit runs out and the call stops halfway; normally the fee is still charged. |
| Premium | A small fee for the risk of a tight limit, charged per unit of gas. |
| Vault | The pool premiums go into and refunds come out of. |
| tgMON | The token for your share of the vault. |
| Testnet | A test network. Its MON has no monetary value. |

### Honest limits

- **Testnet only.** The contracts have not been audited. Do not use them with real assets.
- Premiums come from a single ~5-hour mainnet sample. They need re-pricing over time; `setCoverage` does that
  without a redeploy.
- Calls whose gas need depends on state at inclusion (most bot traffic) are not covered. In the mainnet sample,
  22% of calls qualify.
- The demo wallet’s key lives in the browser’s `localStorage`. It is for testing only.

---

## Geliştiriciler için / For developers

### Klasörler / Layout

```
contracts/                 Foundry project
  src/TightGuard.sol       guard + vault: execute(), deposit(), redeem(), setCoverage(), premiumFor()
  src/GasHeavy.sol         demo target; its gas need grows with n
  test/TightGuard.t.sol    19 tests
  script/Deploy.s.sol      deploys to Monad testnet and turns on cover for GasHeavy.mint
  script/*.py              measurements (no dependencies beyond Python 3)
  deployments/10143.json   testnet addresses and coverage
  data/                    the 513-call mainnet sample
  MEASUREMENTS.md          every number in this README, with how it was measured
web/                       the dApp: Vite, React, viem (interface in Turkish)
  src/lib/guard.ts         quote, tight limit, premium, send
  src/components/          Limits, Tour, Verdict, Receipt, GasAudit, Vault, Story …
web/vercel.json, render.yaml   static hosting for web/
```

### Kontrat nasıl çağrılır / Calling the contract

```solidity
// msg.value >= premiumFor(target, selector, innerGas)
guard.execute{value: premium}(target, calldata, innerGas);
```

- `innerGas`: gas forwarded to the target. The transaction’s gas limit must cover it plus the guard’s own
  overhead (about 20k with an access list).
- Send an access list with the target and `coveredSlot(target, selector)`; it saves about 11k gas.
- Events: `Passed`, `Reverted` (the target reverted: no refund) and `Refunded` (out of gas: fee paid back).
- Only `(target, selector)` pairs turned on with `setCoverage` are covered; others revert with `NotCovered`.

### Çalıştır / Run

```bash
# kontrat testleri / contract tests
cd contracts && forge test -vv

# web sitesi / website (Node 22.12+, pnpm)
cd web && pnpm install && pnpm dev     # http://localhost:5173
```

The web app reads the ABIs and addresses from `web/src/generated/contracts.ts`. After changing the contracts or
redeploying, run `forge build` and then `pnpm abi` in `web/` to regenerate it.

### Ölçümleri tekrarla / Re-run the measurements

```bash
cd contracts
python3 script/measure_override.py                     # guard overhead on testnet, nothing deployed
OUT=data/sample.json python3 script/mainnet_savings.py # sample mainnet calls (read-only)
python3 script/price_coverage.py data/mainnet_sample_2026-12-05.json --testnet   # which calls to cover, at what premium
```

### Kontratı deploy et / Deploy the contracts

Put a **throwaway** testnet key in `.env` (see `.env.example`). Never commit it; `.env` is in `.gitignore`.

```bash
cd contracts
set -a; source ../.env; set +a
forge script script/Deploy.s.sol --rpc-url monad_testnet --broadcast --private-key $PRIVATE_KEY
```

Then update `deployments/10143.json` and run `pnpm abi` in `web/`.

### Siteyi yayınla / Deploy the website

The site is fully static (`web/dist`); it needs no server and no secrets.

- **Vercel:** Import this repository with Root Directory `web` (Vercel picks it on its own). `web/vercel.json`
  sets the install and build commands and the output folder.
- **Render:** New → Blueprint, pick this repository. `render.yaml` creates a static site with the same build.

## Lisans / License

[MIT](LICENSE). Kodu kullanabilir, değiştirebilir ve dağıtabilirsin; lisans metnini koruman yeterli.
You may use, change and share the code; just keep the license notice.
