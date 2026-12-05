import { useEffect, useState } from "react";
import { quote, type Kind, type Quote } from "../lib/guard";
import { gas, lcdMon, mon, pct } from "../lib/format";
import type { Wallet } from "../lib/wallet";
import { SevenSeg } from "./SevenSeg";

/** Workloads offered like fuel grades: the same demo mint, three sizes. */
const GRADES = [
  { n: 3, name: "Mint ×3" },
  { n: 10, name: "Mint ×10" },
  { n: 30, name: "Mint ×30" },
];

type Props = {
  wallet?: Wallet;
  busy: Kind | null;
  refreshKey: number;
  onSend: (kind: Kind, n: number) => void;
};

export function Pump({ wallet, busy, refreshKey, onSend }: Props) {
  const [n, setN] = useState(10);
  const [q, setQ] = useState<Quote>();
  const [error, setError] = useState<string>();

  useEffect(() => {
    let live = true;
    setQ(undefined);
    setError(undefined);
    quote(n, wallet?.address)
      .then((r) => live && setQ(r))
      .catch((e: Error) => live && setError(e.message));
    return () => {
      live = false;
    };
  }, [n, wallet?.address, refreshKey]);

  const disabled = !wallet || busy !== null || !q;

  return (
    <section className="pump" aria-labelledby="pump-title">
      <div className="pump-head">
        <h2 id="pump-title">Aynı işlem, iki pompa</h2>
        <div className="grades" role="radiogroup" aria-label="İşlem büyüklüğü">
          {GRADES.map((g) => (
            <button
              key={g.n}
              type="button"
              role="radio"
              aria-checked={n === g.n}
              className="grade"
              onClick={() => setN(g.n)}
            >
              {g.name}
            </button>
          ))}
        </div>
        <p className="need">
          {q ? <>Bu mint en az {gas(q.need)} gaz istiyor.</> : error ? error : "Gaz ihtiyacı ölçülüyor…"}
        </p>
      </div>

      <div className="dispensers">
        <div className="dispenser">
          <h3>Normal cüzdan</h3>
          <p className="rule">Limiti ihtiyacın 1,25 katı koyar. Monad limitin tamamını keser.</p>
          <div className="lcd">
            <SevenSeg value={q ? q.normalLimit.toString() : "-------"} digits={7} label="Gaz limiti" />
            <span className="lcd-label">gaz limiti</span>
            <SevenSeg value={q ? lcdMon(q.normalFee) : "--------"} digits={8} label="Ödenen MON" />
            <span className="lcd-label">ödenen MON</span>
          </div>
          <button type="button" className="nozzle" disabled={disabled} onClick={() => onSend("normal", n)}>
            {busy === "normal" ? "Gönderiliyor…" : "Normal gönder"}
          </button>
        </div>

        <div className="saving" aria-live="polite">
          {q && q.savingBps > 0n ? (
            <>
              <span className="saving-value">{pct(q.savingBps)}</span>
              <span className="saving-label">daha az</span>
            </>
          ) : null}
        </div>

        <div className="dispenser insured">
          <h3>TightGas</h3>
          <p className="rule">Limiti ihtiyaca göre sıkı tutar. Gaz yetmezse ücreti kasadan geri öder.</p>
          <div className="lcd">
            <SevenSeg value={q ? q.guarded.gas.toString() : "-------"} digits={7} label="Gaz limiti" />
            <span className="lcd-label">gaz limiti</span>
            <SevenSeg value={q ? lcdMon(q.guardedTotal) : "--------"} digits={8} label="Ödenen MON" />
            <span className="lcd-label">ödenen MON, {q ? `${mon(q.guarded.premium)} prim dahil` : "prim dahil"}</span>
          </div>
          <button type="button" className="nozzle primary" disabled={disabled} onClick={() => onSend("guarded", n)}>
            {busy === "guarded" ? "Gönderiliyor…" : "Kaskolu gönder"}
          </button>
          <button type="button" className="quiet" disabled={disabled} onClick={() => onSend("refund", n)}>
            {busy === "refund" ? "Gönderiliyor…" : "İadeyi dene: gazı yarıya indir"}
          </button>
        </div>
      </div>
    </section>
  );
}
