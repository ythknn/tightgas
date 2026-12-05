import type { Hex } from "viem";
import { explorerTx } from "../lib/chain";
import { gas, mon, pct } from "../lib/format";
import type { Kind, Sent, Stage } from "../lib/guard";

export type Sending = { kind: Kind; n: number; stage: Stage; hash?: Hex };

const NAME: Record<Kind, string> = {
  normal: "Normal işlem",
  guarded: "Kaskolu işlem",
  refund: "İade denemesi",
};

/** The order a first-time visitor should try the three buttons in. */
const ORDER: { kind: Kind; label: string }[] = [
  { kind: "normal", label: "Normal gönder" },
  { kind: "guarded", label: "Kaskolu gönder" },
  { kind: "refund", label: "İadeyi dene" },
];

const STAGE: Record<Stage, string> = {
  quote: "Gaz ölçülüyor",
  sign: "Cüzdan imzalıyor",
  wait: "Zincire yazılıyor",
};

type Term = { label: string; value: bigint; mark?: "gain" | "loss" };

/** Cut to the six decimals mon() shows, so the three amounts in a line add up as printed. */
const six = (wei: bigint) => wei - (wei % 10n ** 12n);

/** Scroll to a receipt and flash it, on every click (an anchor only fires :target once). */
function jumpTo(hash: Hex) {
  const el = document.getElementById(`receipt-${hash}`);
  if (!el) return;
  const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  el.scrollIntoView({ behavior: still ? "auto" : "smooth", block: "center" });
  if (!still) el.animate([{ background: "#d4f56c" }, { background: "#f7f8fb" }], { duration: 1600, easing: "ease-out" });
}

/** Three amounts and the sign between them: the whole result in one line. */
function Sum({ a, op, b, result }: { a: Term; op: "−" | "+"; b: Term; result: Term }) {
  const term = (t: Term) => (
    <span className={`term${t.mark ? ` ${t.mark}` : ""}`}>
      <span className="term-label">{t.label}</span>
      <span className="term-value">{mon(t.value)}</span>
    </span>
  );
  return (
    <p className="equation">
      {term(a)}
      <span className="op" aria-label={op === "−" ? "eksi" : "artı"}>
        {op}
      </span>
      {term(b)}
      <span className="op" aria-label="eşittir">
        =
      </span>
      {term(result)}
      <span className="unit">MON</span>
    </p>
  );
}

function Done({ r }: { r: Sent }) {
  if (!r.ok || r.outcome === "Reverted") {
    return (
      <>
        <p className="headline">{r.ok ? "Hedef kontrat işlemi reddetti." : "İşlem zincirde geri alındı."}</p>
        <p className="explain">
          {mon(r.total)} MON ödendi. Bu bir gaz yetmezliği değil, kasko bunu ödemez.
        </p>
      </>
    );
  }

  if (r.kind === "normal") {
    const unused = r.gasLimit > r.need ? r.gasLimit - r.need : 0n;
    const wasted = six(unused * r.price);
    return (
      <>
        <p className="headline">{gas(unused)} gaz hiç kullanılmadı, yine de ödedin.</p>
        <Sum
          a={{ label: "Mint için gereken", value: six(r.fee) - wasted }}
          op="+"
          b={{ label: "Kullanılmayan limit", value: wasted, mark: "loss" }}
          result={{ label: "Ödediğin", value: r.fee }}
        />
        <p className="explain">Monad, gaz limitinin tamamını keser. Aynı mint’i şimdi kaskolu gönder, farkı gör.</p>
      </>
    );
  }

  if (r.outcome === "Refunded") {
    const paid = r.fee + r.premium;
    return (
      <>
        <p className="headline">Gaz yetmedi, ücretin geri geldi.</p>
        <Sum
          a={{ label: "Ödediğin", value: six(r.total) + six(r.refund) }}
          op="−"
          b={{ label: "Kasadan geri gelen", value: r.refund, mark: "gain" }}
          result={{ label: "Net maliyet", value: r.total }}
        />
        <p className="explain">
          Gazı bilerek yarıya indirdik, mint yarıda kaldı. Kasa ödediğinin {pct((r.refund * 10_000n) / paid)} kadarını
          aynı işlemde cüzdanına geri gönderdi. Normal bir cüzdanda bu ücretin tamamı yanardı.
        </p>
      </>
    );
  }

  const saved = r.normalFee - r.total;
  return (
    <>
      <p className="headline">
        {saved > 0n ? `Normal cüzdandan ${pct((saved * 10_000n) / r.normalFee)} ucuz.` : "Mint gerçekleşti."}
      </p>
      <Sum
        a={{ label: "Normal cüzdan keserdi", value: r.normalFee }}
        op="−"
        b={{ label: "Kaskolu ödediğin", value: r.total }}
        result={{ label: "Cebinde kalan", value: six(r.normalFee) - six(r.total), mark: "gain" }}
      />
      <p className="explain">
        Mint gerçekleşti. Ödediğine {mon(r.premium)} MON kasko primi dahil; gaz yetmeseydi ücret geri gelecekti.
        {r.kind === "guarded" ? " Bunu görmek için “İadeyi dene”ye bas." : ""}
      </p>
    </>
  );
}

type Props = {
  sending?: Sending;
  last?: Sent;
  error?: string;
  sent: Sent[];
  /** Starts the guided tour; left out while the tour runs. */
  onTour?: () => void;
};

/** What the last click did, right under the buttons that did it. */
export function SendResult({ sending, last, error, sent, onTour }: Props) {
  const tried = new Set(sent.filter((r) => r.ok).map((r) => r.kind));
  const next = ORDER.find((o) => !tried.has(o.kind));

  let body;
  if (sending) {
    body = (
      <div className="result-busy">
        <p className="result-kind">
          {NAME[sending.kind]}, mint ×{sending.n}
        </p>
        <ol className="stages">
          {(Object.keys(STAGE) as Stage[]).map((s, i, all) => {
            const at = all.indexOf(sending.stage);
            return (
              <li key={s} className={i < at ? "past" : i === at ? "now" : ""}>
                {STAGE[s]}
              </li>
            );
          })}
        </ol>
        {sending.hash && (
          <a href={explorerTx(sending.hash)} target="_blank" rel="noreferrer">
            İşlemi gezginde izle
          </a>
        )}
      </div>
    );
  } else if (error) {
    body = (
      <p className="result-error" role="alert">
        {error}
      </p>
    );
  } else if (last) {
    body = (
      <div className={`result-done ${last.kind}`} key={last.hash}>
        <p className="result-kind">
          {NAME[last.kind]}, mint ×{last.n}
        </p>
        <Done r={last} />
        <p className="result-links">
          <a
            href={`#receipt-${last.hash}`}
            onClick={(e) => {
              e.preventDefault();
              jumpTo(last.hash);
            }}
          >
            Fişine git
          </a>
          <a href={explorerTx(last.hash)} target="_blank" rel="noreferrer">
            Gezginde aç
          </a>
        </p>
      </div>
    );
  } else {
    body = (
      <div className="result-start">
        <p>Üçünü sırayla dene. Her birinin sonucu burada, fişi aşağıda çıkar.</p>
        {onTour && (
          <button type="button" className="cta small" onClick={onTour}>
            Adım adım göster
          </button>
        )}
      </div>
    );
  }

  return (
    <div className="result" data-tour="result" aria-live="polite">
      {body}
      <ol className="tries" aria-label="Deneme sırası">
        {ORDER.map((o) => (
          <li key={o.kind} className={tried.has(o.kind) ? "done" : o === next ? "next" : ""}>
            {o.label}
          </li>
        ))}
      </ol>
    </div>
  );
}
