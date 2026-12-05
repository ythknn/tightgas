import { explorerTx } from "../lib/chain";
import { gas, mon, pct } from "../lib/format";
import type { Sent } from "../lib/guard";

const TITLE: Record<Sent["kind"], string> = {
  normal: "Normal işlem",
  guarded: "Kaskolu işlem",
  refund: "İade denemesi",
};

/** The rubber stamp across the top corner: what happened, at a glance. */
function stamp(r: Sent): string | undefined {
  if (!r.ok || r.outcome === "Reverted") return "Geri alındı";
  if (r.outcome === "Refunded") return "Geri ödendi";
  if (r.kind !== "normal") return "Kaskolu";
  return undefined;
}

/** The one line that matters most on this receipt. */
function lead(r: Sent): string | undefined {
  if (!r.ok || r.outcome === "Reverted") return undefined;
  if (r.outcome === "Refunded") {
    const paid = r.fee + r.premium;
    return `Geri gelen ${mon(r.refund)} MON, ödenenin ${pct((r.refund * 10_000n) / paid)} kadarı.`;
  }
  if (r.kind === "normal") {
    const unused = r.gasLimit > r.need ? r.gasLimit - r.need : 0n;
    return `${gas(unused)} gaz kullanılmadı, ${mon(unused * r.price)} MON boşa gitti.`;
  }
  const saved = r.normalFee - r.total;
  // Subtract the printed amounts, so this line agrees with the totals above it.
  const printed = r.normalFee - (r.normalFee % 10n ** 12n) - (r.total - (r.total % 10n ** 12n));
  return saved > 0n
    ? `Normal cüzdana göre ${mon(printed)} MON (${pct((saved * 10_000n) / r.normalFee)}) cebinde.`
    : undefined;
}

function note(r: Sent): string {
  if (!r.ok) return "İşlem zincirde geri alındı. Ücret yine de kesildi.";
  switch (r.outcome) {
    case "Refunded":
      return "Gaz yetmedi, mint gerçekleşmedi. Ücret aynı işlemde kasadan geri ödendi.";
    case "Reverted":
      return "Hedef kontrat işlemi reddetti. Bu gaz yetmezliği değil, iade yok.";
    case "Passed":
      return `Mint gerçekleşti. Normal cüzdanla ${mon(r.normalFee)} MON olurdu.`;
    default:
      return "Mint gerçekleşti. Kullanılmayan limit de ücrete dahil.";
  }
}

export function Receipt({ r }: { r: Sent }) {
  const mark = stamp(r);
  const line = lead(r);
  return (
    <article id={`receipt-${r.hash}`} className={`receipt ${r.kind}`} aria-label={TITLE[r.kind]}>
      <header>
        <strong>TightGas fişi</strong>
        <span>{TITLE[r.kind]}</span>
      </header>
      {mark && (
        <span className={`stamp${r.outcome === "Refunded" ? " back" : ""}`} aria-hidden="true">
          {mark}
        </span>
      )}
      <dl>
        <dt>İşlem</dt>
        <dd>Mint ×{r.n}</dd>
        <dt>Gaz limiti</dt>
        <dd>{gas(r.gasLimit)}</dd>
        <dt>Gaz ücreti</dt>
        <dd>{mon(r.fee)}</dd>
        {r.kind !== "normal" && (
          <>
            <dt>Kasko primi</dt>
            <dd>{mon(r.premium)}</dd>
            <dt>İade</dt>
            <dd className={r.refund > 0n ? "back" : undefined}>{r.refund > 0n ? `-${mon(r.refund)}` : mon(0n)}</dd>
          </>
        )}
        <dt className="total">Toplam</dt>
        <dd className="total">{mon(r.total)} MON</dd>
      </dl>
      {line && (
        <p className="lead">
          <span>{line}</span>
        </p>
      )}
      <p className="note">{note(r)}</p>
      <a href={explorerTx(r.hash)} target="_blank" rel="noreferrer">
        İşlemi gezginde aç
      </a>
    </article>
  );
}
