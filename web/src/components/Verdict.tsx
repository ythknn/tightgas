import { useEffect, useRef, useState } from "react";
import { gas, mon } from "../lib/format";
import type { Kind, Sent } from "../lib/guard";

const still = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/** A percentage that counts up from zero once it lands. */
function CountUp({ to, delay }: { to: number; delay: number }) {
  const [value, setValue] = useState(() => (still() ? to : 0));
  useEffect(() => {
    if (still()) return;
    let id = 0;
    const start = performance.now() + delay;
    const tick = (now: number) => {
      const t = Math.min(1, Math.max(0, (now - start) / 900));
      setValue(to * (1 - (1 - t) ** 3));
      if (t < 1) id = requestAnimationFrame(tick);
    };
    id = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(id);
  }, [to, delay]);
  return <>{value.toLocaleString("tr-TR", { minimumFractionDigits: 1, maximumFractionDigits: 1 })}</>;
}

const ratio = (part: bigint, whole: bigint) => (whole > 0n ? Number((part * 10_000n) / whole) / 100 : 0);
const label = (x: number) => `%${x.toLocaleString("tr-TR", { maximumFractionDigits: 1 })}`;

type Props = {
  results: Partial<Record<Kind, Sent>>;
  onReceipts: () => void;
  onAgain: () => void;
  onClose: () => void;
};

/** The end of the tour: what the three sends proved, too big to miss. */
export function Verdict({ results, onReceipts, onAgain, onClose }: Props) {
  const first = useRef<HTMLButtonElement>(null);
  const { normal, guarded, refund } = results;

  useEffect(() => {
    first.current?.focus();
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = overflow;
    };
  }, [onClose]);

  const saved = guarded && guarded.ok && guarded.outcome !== "Reverted" ? guarded.normalFee - guarded.total : 0n;
  const back = refund && refund.outcome === "Refunded" ? refund : undefined;
  const unused = normal && normal.gasLimit > normal.need ? normal.gasLimit - normal.need : 0n;
  const n = (guarded ?? normal ?? refund)?.n;

  const figures = [];
  if (guarded && saved > 0n) {
    const p = ratio(saved, guarded.normalFee);
    figures.push(
      <section className="fig" key="saved" style={{ ["--delay" as string]: "250ms" }}>
        <p className="fig-big" aria-label={label(p)}>
          <span aria-hidden="true">
            <span className="fig-pct">%</span>
            <CountUp to={p} delay={250} />
          </span>
        </p>
        <p className="fig-label">daha ucuz</p>
        <p className="fig-detail">
          Normal cüzdan <s>{mon(guarded.normalFee)} MON</s> keserdi. TightGas’la <b>{mon(guarded.total)} MON</b> ödedin,
          kasko primi dahil.
        </p>
      </section>,
    );
  }
  if (back) {
    const p = ratio(back.refund, back.fee + back.premium);
    figures.push(
      <section className="fig" key="back" style={{ ["--delay" as string]: "850ms" }}>
        <p className="fig-big" aria-label={label(p)}>
          <span aria-hidden="true">
            <span className="fig-pct">%</span>
            <CountUp to={p} delay={850} />
          </span>
        </p>
        <p className="fig-label">geri geldi</p>
        <p className="fig-detail">
          Gaz yetmedi, mint olmadı. Kaskosuz <s>{mon(back.fee)} MON</s> yanardı; sana maliyeti{" "}
          <b>{mon(back.total)} MON</b>.
        </p>
      </section>,
    );
  }

  return (
    <div className="verdict" role="dialog" aria-modal="true" aria-labelledby="verdict-title">
      <div className="verdict-inner">
        <h2 id="verdict-title" className="verdict-title">
          {n ? `Aynı mint ×${n}, üç deneme.` : "Üç deneme."}
        </h2>
        {figures.length > 0 ? (
          <div className="verdict-figs">{figures}</div>
        ) : (
          <p className="fig-detail">Bu denemelerden karşılaştırılacak bir sonuç çıkmadı. Fişlerine bak.</p>
        )}
        {normal && unused > 0n && (
          <p className="verdict-waste">
            Normal gönderide {gas(unused)} gaz hiç kullanılmadı ama {mon(unused * normal.price)} MON’u kesildi. TightGas
            limiti sıkı tutar; fazlası yerine küçük bir prim ödersin, gaz yetmezse de paran geri gelir.
          </p>
        )}
        <div className="verdict-actions">
          <button ref={first} type="button" className="verdict-primary" onClick={onReceipts}>
            Fişlerime bak
          </button>
          <button type="button" className="verdict-secondary" onClick={onAgain}>
            Bir daha dene
          </button>
          <button type="button" className="verdict-secondary" onClick={onClose}>
            Kapat
          </button>
        </div>
      </div>
    </div>
  );
}
