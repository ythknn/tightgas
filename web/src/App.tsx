import { useCallback, useEffect, useState } from "react";
import { testnet } from "./lib/chain";
import { errorMessage, mon, pct, short } from "./lib/format";
import { send, type Sent } from "./lib/guard";
import type { Sample } from "./lib/waste";
import { demoWallet, injectedWallet, requestFaucet, type Wallet } from "./lib/wallet";
import { Limits } from "./components/Limits";
import { Receipt } from "./components/Receipt";
import { SendResult, type Sending } from "./components/SendResult";
import { GasAudit } from "./components/GasAudit";
import { HowItWorks } from "./components/HowItWorks";
import { Story } from "./components/Story";
import { Vault } from "./components/Vault";

const STORY_SEEN = "tightgas.storySeen";

export function App() {
  const [wallet, setWallet] = useState<Wallet>(() => demoWallet());
  const [balance, setBalance] = useState<bigint>();
  const [sending, setSending] = useState<Sending>();
  const [funding, setFunding] = useState(false);
  const [receipts, setReceipts] = useState<Sent[]>([]);
  const [error, setError] = useState<string>();
  const [sendError, setSendError] = useState<string>();
  const [refreshKey, setRefreshKey] = useState(0);
  const [sample, setSample] = useState<Sample>();
  const [story, setStory] = useState(() => localStorage.getItem(STORY_SEEN) !== "1");

  const closeStory = () => {
    localStorage.setItem(STORY_SEEN, "1");
    setStory(false);
  };
  const tryIt = () => {
    closeStory();
    requestAnimationFrame(() => document.getElementById("limits-title")?.scrollIntoView());
  };

  const loadBalance = useCallback(() => {
    testnet.getBalance({ address: wallet.address }).then(setBalance, () => undefined);
  }, [wallet.address]);

  useEffect(() => {
    setBalance(undefined);
    loadBalance();
    const id = setInterval(loadBalance, 6000);
    return () => clearInterval(id);
  }, [loadBalance]);

  async function connectInjected() {
    setError(undefined);
    try {
      setWallet(await injectedWallet());
    } catch (e) {
      setError(errorMessage(e));
    }
  }

  async function fund() {
    setError(undefined);
    setFunding(true);
    try {
      const hash = await requestFaucet(wallet.address);
      await testnet.waitForTransactionReceipt({ hash });
      loadBalance();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setFunding(false);
    }
  }

  async function onSend(kind: Sending["kind"], n: number) {
    setSendError(undefined);
    setSending({ kind, n, stage: "quote" });
    try {
      const r = await send(wallet, kind, n, (stage, hash) => setSending({ kind, n, stage, hash }));
      setReceipts((list) => [r, ...list]);
    } catch (e) {
      setSendError(errorMessage(e));
    } finally {
      setSending(undefined);
      loadBalance();
      setRefreshKey((k) => k + 1);
    }
  }

  const empty = balance !== undefined && balance < 10n ** 16n;

  return (
    <>
      <header className="bar">
        <span className="wordmark">TightGas</span>
        <nav className="jump" aria-label="Bölümler">
          <a href="#how-title">Nasıl çalışır</a>
          <a href="#limits-title">Gönder</a>
          <a href="#audit-title">Gaz fişi</a>
          <a href="#vault-title">Kasa</a>
        </nav>
        <button type="button" className="chip story-open" onClick={() => setStory(true)}>
          Neden TightGas?
        </button>
        <div className="wallet">
          <span className="net">Monad testnet</span>
          <span className="who" title={wallet.address}>
            {wallet.kind === "demo" ? "Demo cüzdanı" : "Cüzdanın"} {short(wallet.address)}
          </span>
          <span className="bal">{balance === undefined ? "…" : `${mon(balance, 3)} MON`}</span>
          {wallet.kind === "demo" ? (
            <>
              <button type="button" className="chip" onClick={fund} disabled={funding}>
                {funding ? "MON geliyor…" : "1 MON al"}
              </button>
              <button type="button" className="chip" onClick={connectInjected}>
                Kendi cüzdanını bağla
              </button>
            </>
          ) : (
            <button type="button" className="chip" onClick={() => setWallet(demoWallet())}>
              Demo cüzdanına dön
            </button>
          )}
        </div>
      </header>

      <main className="page">
        <section className="hero">
          <h1>Gaz ücretine kasko.</h1>
          <p>
            Monad, işlemin kullandığı gazı değil, gaz limitinin tamamını keser. Cüzdanlar takılmamak için limiti
            şişirir ve fazlasını sen ödersin. TightGas limiti ihtiyaca göre sıkı tutar. Gaz yine de yetmezse
            ücretini aynı işlemde kasadan geri öder.
          </p>
          {sample && sample.limitGas > 0n && (
            <p className="live">
              Ana ağda şu an: son {sample.items.length} kontrat çağrısı, kesilen gazın{" "}
              {pct((sample.wastedGas * 10_000n) / sample.limitGas)} kadarını hiç kullanmadı ve{" "}
              {mon(sample.wasted, 4)} MON boşa gitti. <a href="#audit-title">Fişlerine bak</a>
            </p>
          )}
        </section>

        <HowItWorks onStory={() => setStory(true)} />

        {empty && (
          <p className="notice">
            Bu cüzdanda MON yok. Göndermek için önce “1 MON al” ile testnet MON’u iste.
          </p>
        )}
        {error && (
          <p className="notice error" role="alert">
            {error}
          </p>
        )}

        <Limits wallet={wallet} busy={sending?.kind ?? null} refreshKey={refreshKey} onSend={onSend}>
          <SendResult sending={sending} last={receipts[0]} error={sendError} sent={receipts} />
        </Limits>

        <section className="receipts" aria-labelledby="receipts-title">
          <h2 id="receipts-title">Fişlerin</h2>
          {receipts.length === 0 ? (
            <p className="empty">Gönderdiğin her işlemin fişi burada basılır, en yenisi başta.</p>
          ) : (
            <div className="receipt-row">
              {receipts.map((r) => (
                <Receipt key={r.hash} r={r} />
              ))}
            </div>
          )}
        </section>

        <GasAudit onSample={setSample} />

        <Vault wallet={wallet} refreshKey={refreshKey} onChanged={loadBalance} />
      </main>

      {story && <Story sample={sample} onClose={closeStory} onTry={tryIt} />}
    </>
  );
}
