import { explorerTx } from "../lib/chain";
import { gas, mon, pct } from "../lib/format";
import type { Sent } from "../lib/guard";

const TITLE: Record<Sent["kind"], string> = {
  normal: "Normal işlem",
  guarded: "Kaskolu işlem",
  refund: "İade denemesi",
};

function note(r: Sent): string {
  if (!r.ok) return "İşlem zincirde geri alındı. Ücret yine de kesildi.";
  switch (r.outcome) {
    case "Refunded": {
      const paid = r.fee + r.premium;
      return `Gaz yetmedi, mint gerçekleşmedi. Ödediğinin ${pct((r.refund * 10_000n) / paid)} kadarı aynı işlemde geri geldi.`;
    }
    case "Reverted":
      return "Hedef kontrat işlemi reddetti. Bu gaz yetmezliği değil, iade yok.";
    case "Passed":
      return "Mint gerçekleşti.";
    default:
      return "Mint gerçekleşti. Kullanılmayan limit de ücrete dahil.";
  }
}

export function Receipt({ r }: { r: Sent }) {
  const saved = r.normalFee - r.total;
  return (
    <article className="receipt" aria-label={TITLE[r.kind]}>
      <header>
        <strong>TightGas fişi</strong>
        <span>{TITLE[r.kind]}</span>
      </header>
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
            <dd>{r.refund > 0n ? `-${mon(r.refund)}` : mon(0n)}</dd>
          </>
        )}
        <dt className="total">Toplam</dt>
        <dd className="total">{mon(r.total)} MON</dd>
      </dl>
      {r.kind === "guarded" && (
        <p className="compare">
          Normal cüzdanla {mon(r.normalFee)} MON olurdu.{" "}
          {saved > 0n ? `${mon(saved)} MON (${pct((saved * 10_000n) / r.normalFee)}) cebinde.` : ""}
        </p>
      )}
      <p className="note">{note(r)}</p>
      <a href={explorerTx(r.hash)} target="_blank" rel="noreferrer">
        İşlemi gezginde aç
      </a>
    </article>
  );
}
