import { useEffect, useState, type FormEvent } from "react";
import { BaseError, parseEther } from "viem";
import { explorerTx } from "../lib/chain";
import { mon, short } from "../lib/format";
import { deposit, redeem, useLedger, vaultState, type Entry, type VaultState } from "../lib/vault";
import type { Wallet } from "../lib/wallet";

const LABEL: Record<Entry["kind"], string> = {
  premium: "Kasko primi",
  reverted: "Prim, hedef reddetti",
  refund: "Gaz iadesi",
  deposit: "Yatırma",
  withdraw: "Çekme",
};

type Props = { wallet: Wallet; refreshKey: number; onChanged: () => void };

export function Vault({ wallet, refreshKey, onChanged }: Props) {
  const [state, setState] = useState<VaultState>();
  const [amount, setAmount] = useState("");
  const [busy, setBusy] = useState<"deposit" | "redeem" | null>(null);
  const [error, setError] = useState<string>();
  const [tick, setTick] = useState(0);
  const { entries, error: ledgerError } = useLedger(state?.premiumPerGas);

  useEffect(() => {
    let live = true;
    vaultState(wallet.address).then((s) => live && setState(s), () => undefined);
    const id = setTimeout(() => setTick((t) => t + 1), 6000);
    return () => {
      live = false;
      clearTimeout(id);
    };
  }, [wallet.address, refreshKey, tick]);

  async function run(kind: "deposit" | "redeem", action: () => Promise<unknown>) {
    setError(undefined);
    setBusy(kind);
    try {
      await action();
      setAmount("");
      setTick((t) => t + 1);
      onChanged();
    } catch (e) {
      setError(e instanceof BaseError ? e.shortMessage : e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  }

  function onDeposit(e: FormEvent) {
    e.preventDefault();
    let value: bigint;
    try {
      value = parseEther(amount.trim().replace(",", "."));
    } catch {
      setError("Tutarı 0,1 gibi bir sayı olarak yaz.");
      return;
    }
    if (value <= 0n) {
      setError("Sıfırdan büyük bir tutar yaz.");
      return;
    }
    run("deposit", () => deposit(wallet, value));
  }

  return (
    <section className="vault" aria-labelledby="vault-title">
      <div className="vault-main">
        <h2 id="vault-title">Kasa</h2>
        <p className="vault-intro">
          İadeler bu kasadan ödenir. MON yatıran kasadan pay alır (tgMON). Kaskolu her işlemin primi kasaya, yani
          pay sahiplerine kalır; gaz iadesi çıktıkça kasa küçülür.
        </p>

        <dl className="figures">
          <div>
            <dt>Kasadaki MON</dt>
            <dd>{state ? `${mon(state.assets, 4)} MON` : "…"}</dd>
          </div>
          <div>
            <dt>1 tgMON değeri</dt>
            <dd>{state ? `${mon(state.sharePrice, 6)} MON` : "…"}</dd>
          </div>
          <div>
            <dt>Prim, gaz başına</dt>
            <dd>{state ? `${Number(state.premiumPerGas) / 1e9} gwei` : "…"}</dd>
          </div>
          <div>
            <dt>Senin payın</dt>
            <dd>{state ? `${mon(state.myAssets, 6)} MON` : "…"}</dd>
          </div>
        </dl>

        <form className="deposit" onSubmit={onDeposit}>
          <label htmlFor="amount">Yatırılacak MON</label>
          <div className="deposit-row">
            <input
              id="amount"
              inputMode="decimal"
              autoComplete="off"
              placeholder="0,1"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
            />
            <button type="submit" className="solid" disabled={busy !== null}>
              {busy === "deposit" ? "Yatırılıyor…" : "Kasaya yatır"}
            </button>
          </div>
        </form>
        <button
          type="button"
          className="quiet dark"
          disabled={busy !== null || !state || state.shares === 0n}
          onClick={() => state && run("redeem", () => redeem(wallet, state.shares))}
        >
          {busy === "redeem" ? "Çekiliyor…" : "Payımın hepsini çek"}
        </button>
        {error && (
          <p className="notice error" role="alert">
            {error}
          </p>
        )}
      </div>

      <div className="ledger">
        <h3>Kasa defteri</h3>
        <p className="ledger-sub">Son dakikalar, yeni bloklar geldikçe yazılır.</p>
        {ledgerError && <p className="ledger-sub" title={ledgerError}>Defter şu an okunamıyor, birkaç saniyede bir yeniden deneniyor.</p>}
        {entries.length === 0 ? (
          <p className="ledger-empty">Henüz kayıt yok. Kaskolu bir işlem gönderince primi buraya düşer.</p>
        ) : (
          <ol>
            {entries.map((e) => (
              <li key={e.key}>
                <a href={explorerTx(e.hash)} target="_blank" rel="noreferrer">
                  {LABEL[e.kind]}
                </a>
                <span className="who">{e.who.toLowerCase() === wallet.address.toLowerCase() ? "sen" : short(e.who)}</span>
                <span className={e.delta < 0n ? "out" : "in"}>
                  {e.delta < 0n ? "−" : "+"}
                  {mon(e.delta < 0n ? -e.delta : e.delta)}
                </span>
              </li>
            ))}
          </ol>
        )}
      </div>
    </section>
  );
}
