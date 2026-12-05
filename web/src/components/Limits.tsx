import { useEffect, useState, type ReactNode } from "react";
import { quote, type Kind, type Quote } from "../lib/guard";
import { gas, mon, pct } from "../lib/format";
import type { Wallet } from "../lib/wallet";

/** The same demo mint in three sizes. */
const SIZES = [3, 10, 30];

type Props = {
  wallet?: Wallet;
  busy: Kind | null;
  refreshKey: number;
  onSend: (kind: Kind, n: number) => void;
  /** The result of the last send, shown right under the buttons. */
  children?: ReactNode;
  /** During the tour only the lit button works; undefined means all of them. */
  allowed?: Kind[];
};

/**
 * The gas limit drawn to scale: what the call needs, then what sits on top of it.
 * Both sides share one scale, so the longer bar is the larger bill.
 */
function LimitBar({ need, limit, scale, extra }: { need: bigint; limit: bigint; scale: bigint; extra: string }) {
  const width = (x: bigint) => `${Number((x * 10_000n) / scale) / 100}%`;
  return (
    <div className="bar-track" role="img" aria-label={`Gaz limiti ${gas(limit)}: ${gas(need)} gereken, ${gas(limit - need)} ${extra}`}>
      <span className="bar-need" style={{ width: width(need) }} />
      <span className="bar-extra" style={{ width: width(limit - need) }} />
    </div>
  );
}

export function Limits({ wallet, busy, refreshKey, onSend, children, allowed }: Props) {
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

  const blocked = !wallet || busy !== null || !q;
  const off = (kind: Kind) => blocked || (allowed !== undefined && !allowed.includes(kind));
  const scale = q ? (q.normalLimit > q.guarded.gas ? q.normalLimit : q.guarded.gas) : 1n;

  return (
    <section className="limits" aria-labelledby="limits-title">
      <div className="limits-head">
        <h2 id="limits-title">Aynı işlem, iki limit</h2>
        <div className="sizes" role="radiogroup" aria-label="İşlem büyüklüğü">
          {SIZES.map((size) => (
            <button
              key={size}
              type="button"
              role="radio"
              aria-checked={n === size}
              className="size"
              onClick={() => setN(size)}
            >
              Mint ×{size}
            </button>
          ))}
        </div>
        <p className="need">
          {q ? <>Bu mint en az {gas(q.need)} gaz istiyor.</> : error ? error : "Gaz ihtiyacı ölçülüyor…"}
        </p>
      </div>

      <div className="sides">
        <div className="side">
          <h3>Normal cüzdan</h3>
          <p className="rule">Limiti ihtiyacın 1,25 katı koyar. Monad limitin tamamını keser.</p>
          <p className="fee">
            <span className="fee-value">{q ? mon(q.normalFee) : "…"}</span> MON
          </p>
          <p className="fee-label">ödenen</p>
          {q && <LimitBar need={q.need} limit={q.normalLimit} scale={scale} extra="fazladan" />}
          <dl className="legend">
            <dt className="key-need">Gereken</dt>
            <dd>{q ? gas(q.need) : "…"}</dd>
            <dt className="key-extra">Fazladan ödenen</dt>
            <dd>{q ? gas(q.normalLimit - q.need) : "…"}</dd>
            <dt>Gaz limiti</dt>
            <dd>{q ? gas(q.normalLimit) : "…"}</dd>
          </dl>
          <button
            type="button"
            className="send"
            data-tour="normal"
            disabled={off("normal")}
            onClick={() => onSend("normal", n)}
          >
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

        <div className="side insured">
          <h3>TightGas</h3>
          <p className="rule">Limiti ihtiyaca göre sıkı tutar. Gaz yetmezse ücreti kasadan geri öder.</p>
          <p className="fee">
            <span className="fee-value">{q ? mon(q.guardedTotal) : "…"}</span> MON
          </p>
          <p className="fee-label">ödenen, {q ? `${mon(q.guarded.premium)} MON prim dahil` : "prim dahil"}</p>
          {q && <LimitBar need={q.need} limit={q.guarded.gas} scale={scale} extra="kasko ek yükü" />}
          <dl className="legend">
            <dt className="key-need">Gereken</dt>
            <dd>{q ? gas(q.need) : "…"}</dd>
            <dt className="key-extra">Kasko ek yükü</dt>
            <dd>{q ? gas(q.guarded.gas - q.need) : "…"}</dd>
            <dt>Gaz limiti</dt>
            <dd>{q ? gas(q.guarded.gas) : "…"}</dd>
          </dl>
          <button
            type="button"
            className="send primary"
            data-tour="guarded"
            disabled={off("guarded")}
            onClick={() => onSend("guarded", n)}
          >
            {busy === "guarded" ? "Gönderiliyor…" : "Kaskolu gönder"}
          </button>
          <button
            type="button"
            className="quiet"
            data-tour="refund"
            disabled={off("refund")}
            onClick={() => onSend("refund", n)}
          >
            {busy === "refund" ? "Gönderiliyor…" : "İadeyi dene: gazı yarıya indir"}
          </button>
        </div>
      </div>
      {children}
    </section>
  );
}
