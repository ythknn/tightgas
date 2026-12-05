import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { BaseError } from "viem";
import { explorerMainnetTx } from "../lib/chain";
import { gas, mon, pct, short } from "../lib/format";
import { guardConfig } from "../lib/guard";
import { analyzeHash, parseHash, sampleRecent, type Sample, type Waste } from "../lib/waste";

const SAMPLE_SIZE = 20;

const gwei = (wei: bigint) => (Number(wei) / 1e9).toLocaleString("tr-TR", { maximumFractionDigits: 1 });
const ratio = (x: number) => x.toLocaleString("tr-TR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

function message(e: unknown): string {
  if (e instanceof BaseError) return e.shortMessage;
  if (e instanceof Error) return e.message;
  return String(e);
}

function note(w: Waste): string {
  switch (w.kind) {
    case "padded":
      return w.wastedGas === 0n
        ? "Limit tam ihtiyaç kadarmış. Bu işlemde fazla ödeme yok."
        : "İşlem başarılı. Kullanılmayan limit de ücrete dahil edildi.";
    case "outOfGas":
      return "Gaz yetmedi, işlem gerçekleşmedi. Ücretin tamamı kesildi. TightGas bu ücreti aynı işlemde kasadan geri öderdi.";
    case "reverted":
      return "Hedef kontrat işlemi reddetti. Bu gaz yetmezliği değil.";
    case "unknown":
      return "Gereken gaz ölçülemedi: işlemden önce aynı blokta durum değişmiş. Fazla ödeme hesaba katılmadı.";
  }
}

function AuditReceipt({ w }: { w: Waste }) {
  const saving = w.guarded !== undefined ? w.fee - w.guarded : undefined;
  return (
    <article className="receipt audit-receipt" aria-label="Ana ağ gaz fişi">
      <header>
        <strong>Gaz fişi</strong>
        <span>Monad ana ağı, blok {gas(w.block)}</span>
      </header>
      <dl>
        <dt>İşlem</dt>
        <dd>{short(w.hash)}</dd>
        <dt>Hedef</dt>
        <dd>{short(w.to)}</dd>
        <dt>Fonksiyon</dt>
        <dd>{w.selector}</dd>
        <dt>Gaz limiti</dt>
        <dd>{gas(w.limit)}</dd>
        <dt>Gereken gaz</dt>
        <dd>{w.need === undefined ? "ölçülemedi" : `~${gas(w.need)}`}</dd>
        {w.kind === "padded" && (
          <>
            <dt>Kullanılmayan</dt>
            <dd>
              {gas(w.wastedGas)} ({pct((w.wastedGas * 10_000n) / w.limit)})
            </dd>
          </>
        )}
        <dt>Gaz fiyatı</dt>
        <dd>{gwei(w.price)} gwei</dd>
        <dt>Ödenen</dt>
        <dd>{mon(w.fee)} MON</dd>
        <dt className="total">Boşa giden</dt>
        <dd className="total">{mon(w.wasted)} MON</dd>
      </dl>
      {saving !== undefined && w.guarded !== undefined && (
        <p className="compare">
          {saving > 0n
            ? `TightGas ile yaklaşık ${mon(w.guarded)} MON olurdu, prim dahil. ${mon(saving)} MON cebinde kalırdı.`
            : "İşlem küçük: TightGas'ın ek yükü ve primi kazancı geçerdi. Kasko burada kârsız."}
        </p>
      )}
      <p className="note">{note(w)}</p>
      <a href={explorerMainnetTx(w.hash)} target="_blank" rel="noreferrer">
        İşlemi gezginde aç
      </a>
    </article>
  );
}

export function GasAudit({ onSample }: { onSample?: (s: Sample) => void }) {
  const [sample, setSample] = useState<Sample>();
  const [progress, setProgress] = useState<[number, number]>();
  const [sampleError, setSampleError] = useState<string>();
  const [input, setInput] = useState("");
  const [selected, setSelected] = useState<Waste>();
  const [looking, setLooking] = useState(false);
  const [error, setError] = useState<string>();

  const runSample = useCallback(async () => {
    setSampleError(undefined);
    setProgress([0, SAMPLE_SIZE]);
    try {
      const { premiumPerGas } = await guardConfig();
      const s = await sampleRecent(SAMPLE_SIZE, premiumPerGas, (done, total) => setProgress([done, total]));
      setSample(s);
      onSample?.(s);
    } catch (e) {
      setSampleError(message(e));
    } finally {
      setProgress(undefined);
    }
  }, [onSample]);

  // Once per page load: development mode runs effects twice, and each run is ~50 mainnet requests.
  const started = useRef(false);
  const slot = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    runSample();
  }, [runSample]);

  // On narrow screens the receipt prints below the list; bring it into view.
  useEffect(() => {
    if (selected) slot.current?.scrollIntoView({ block: "nearest" });
  }, [selected]);

  async function onLookup(e: FormEvent) {
    e.preventDefault();
    const hash = parseHash(input);
    if (!hash) {
      setError("0x ile başlayan 66 karakterlik bir işlem hash'i ya da gezgin bağlantısı yapıştır.");
      return;
    }
    setError(undefined);
    setLooking(true);
    try {
      const { premiumPerGas } = await guardConfig();
      setSelected(await analyzeHash(hash, premiumPerGas));
    } catch (e) {
      const m = message(e);
      setError(
        /could not be found|not found/i.test(m)
          ? "Bu hash Monad ana ağında bulunamadı. Testnet işlemleri burada hesaplanmaz."
          : m,
      );
    } finally {
      setLooking(false);
    }
  }

  const top = sample
    ? [...sample.items].filter((w) => w.kind === "padded" || w.kind === "outOfGas").sort((a, b) => (b.wasted > a.wasted ? 1 : -1)).slice(0, 8)
    : [];

  return (
    <section className="audit" aria-labelledby="audit-title">
      <div className="audit-main">
        <h2 id="audit-title">Gaz fişi</h2>
        <p className="audit-intro">
          Ana ağdaki son işlemler tek tek yeniden hesaplanır: her işlemin gerçekten gerektirdiği gaz, bir önceki bloğun
          durumunda tahmin edilir ve kesilen limitle karşılaştırılır.
        </p>

        {sample ? (
          <>
            <dl className="figures">
              <div>
                <dt>Kullanılmayan gaz</dt>
                <dd>{sample.limitGas > 0n ? pct((sample.wastedGas * 10_000n) / sample.limitGas) : "…"}</dd>
              </div>
              <div>
                <dt>Boşa ödenen</dt>
                <dd>{mon(sample.wasted, 4)} MON</dd>
              </div>
              <div>
                <dt>Ortanca limit</dt>
                <dd>ihtiyacın {ratio(sample.medianRatio)} katı</dd>
              </div>
              <div>
                <dt>Gazı yetmeyen</dt>
                <dd>{sample.outOfGas} işlem</dd>
              </div>
            </dl>
            <p className="audit-scope">
              Son {sample.items.length} kontrat çağrısı, blok {gas(sample.from)}–{gas(sample.to)}.{" "}
              {sample.items.length - sample.padded.length - sample.outOfGas > 0 &&
                `${sample.items.length - sample.padded.length - sample.outOfGas} işlem ölçülemedi ya da reddedildi; hesaba katılmadı.`}
            </p>
          </>
        ) : (
          <p className="audit-scope" role="status">
            {sampleError
              ? `Ana ağ okunamadı: ${sampleError}`
              : progress
                ? `Ana ağdaki son işlemler hesaplanıyor: ${progress[0]}/${progress[1]}`
                : "…"}
          </p>
        )}
        <button type="button" className="quiet dark" onClick={runSample} disabled={progress !== undefined}>
          {progress ? "Hesaplanıyor…" : "Son işlemlerle yeniden hesapla"}
        </button>

        <form className="deposit" onSubmit={onLookup}>
          <label htmlFor="hash">Kendi işleminin fişi</label>
          <div className="deposit-row">
            <input
              id="hash"
              autoComplete="off"
              spellCheck={false}
              placeholder="İşlem hash'i ya da gezgin bağlantısı"
              value={input}
              onChange={(e) => setInput(e.target.value)}
            />
            <button type="submit" className="solid" disabled={looking}>
              {looking ? "Hesaplanıyor…" : "Fişi bas"}
            </button>
          </div>
        </form>
        {error && (
          <p className="notice error" role="alert">
            {error}
          </p>
        )}

        {top.length > 0 && (
          <div className="ledger audit-list">
            <h3>En çok boşa gidenler</h3>
            <p className="ledger-sub">Birine tıkla, fişi basılsın.</p>
            <ol>
              {top.map((w) => (
                <li key={w.hash}>
                  <button type="button" onClick={() => setSelected(w)} aria-pressed={selected?.hash === w.hash}>
                    {short(w.hash)}
                  </button>
                  <span className="who">
                    {w.kind === "outOfGas" ? "gaz yetmedi" : `${ratio(Number(w.limit) / Number(w.need!))}×`}
                  </span>
                  <span className="out">−{mon(w.wasted)}</span>
                </li>
              ))}
            </ol>
          </div>
        )}
      </div>

      <div className="audit-slot" aria-live="polite" ref={slot}>
        {selected ? (
          <AuditReceipt key={selected.hash} w={selected} />
        ) : (
          <p className="empty">Bir işlem seç ya da hash yapıştır; fişi burada basılır.</p>
        )}
      </div>
    </section>
  );
}
