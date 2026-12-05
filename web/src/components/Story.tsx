import { useEffect, useRef, useState, type CSSProperties, type PointerEvent, type ReactNode } from "react";
import type { Sample } from "../lib/waste";

/** Measured on 2026-12-05 by contracts/script/mainnet_savings.py: 210 calls over ~5.5 hours of mainnet. */
const MEASURED = { unused: 45.3, median: 1.3, p90: 2.8, wasted: 10_752_473_331_217_950_000n, count: 210 };

const reduced = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;
const tr = (x: number, digits: number) =>
  x.toLocaleString("tr-TR", { minimumFractionDigits: digits, maximumFractionDigits: digits });

/** Counts up to `to` once, when the slide appears. */
function CountUp({ to, format }: { to: number; format: (x: number) => string }) {
  const [x, setX] = useState(() => (reduced() ? to : 0));
  useEffect(() => {
    if (reduced()) {
      setX(to);
      return;
    }
    let raf = 0;
    const t0 = performance.now();
    const tick = (t: number) => {
      const k = Math.min(1, (t - t0) / 1100);
      setX(to * (1 - (1 - k) ** 3));
      if (k < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [to]);
  return <>{format(x)}</>;
}

type Slide = { tone: "ink" | "violet" | "paper" | "deep" | "light"; ms: number; body: ReactNode };

type Props = { sample?: Sample; onClose: () => void; onTry: () => void };

export function Story({ sample, onClose, onTry }: Props) {
  const [i, setI] = useState(0);
  const [paused, setPaused] = useState(false);
  const dialog = useRef<HTMLDivElement>(null);
  const hold = useRef<{ timer: number; held: boolean }>({ timer: 0, held: false });

  const live = sample && sample.wasted > 0n ? sample : undefined;
  const wastedMon = Number(live ? live.wasted : MEASURED.wasted) / 1e18;

  const slides: Slide[] = [
    {
      tone: "ink",
      ms: 5500,
      body: (
        <>
          <p className="s-small s-brand">TightGas</p>
          <h2 className="s-big">Monad gaz özetin hazır.</h2>
          <p className="s-text">Ana ağda cüzdanların gaz için ne ödediğine birlikte bakalım. Ekrana dokunarak ilerle.</p>
        </>
      ),
    },
    {
      tone: "violet",
      ms: 7000,
      body: (
        <>
          <p className="s-small">Önce kural</p>
          <h2 className="s-big">Monad, gaz limitinin tamamını keser.</h2>
          <p className="s-text">İşlemin kullandığı kadarını değil, cüzdanın koyduğu tavanın hepsini.</p>
          <div className="s-bar" aria-hidden="true">
            <span className="s-bar-used" />
            <span className="s-bar-extra" />
          </div>
          <p className="s-legend">
            <span>kullanılan</span>
            <span>yine de ödenen</span>
          </p>
        </>
      ),
    },
    {
      tone: "paper",
      ms: 6500,
      body: (
        <>
          <p className="s-small">5 Aralık, 5,5 saat, {MEASURED.count} işlem</p>
          <p className="s-number">
            <CountUp to={MEASURED.unused} format={(x) => `%${tr(x, 1)}`} />
          </p>
          <p className="s-text">Ana ağda ödenen gazın bu kadarı hiç kullanılmadı.</p>
        </>
      ),
    },
    {
      tone: "deep",
      ms: 7000,
      body: (
        <>
          <p className="s-small">Ne kadar şişiriyorlar?</p>
          <p className="s-number">
            <CountUp to={MEASURED.median} format={(x) => `${tr(x, 2)}×`} />
          </p>
          <p className="s-text">
            Cüzdanlar limiti ortanca olarak ihtiyacın {tr(MEASURED.median, 1)} katı koyuyor. Her on işlemden birinde
            bu oran {tr(MEASURED.p90, 1)} katı geçiyor.
          </p>
        </>
      ),
    },
    {
      tone: "ink",
      ms: 7000,
      body: live ? (
        <>
          <p className="s-small">Şu an, son {live.items.length} işlem</p>
          <p className="s-number s-mon">
            <CountUp to={wastedMon} format={(x) => tr(x, 4)} /> <span>MON</span>
          </p>
          <p className="s-text">Bu birkaç blokta kullanılmayan gaza ödenen MON. Sen bunu okurken de devam ediyor.</p>
        </>
      ) : (
        <>
          <p className="s-small">{MEASURED.count} işlemin toplamı</p>
          <p className="s-number s-mon">
            <CountUp to={wastedMon} format={(x) => tr(x, 2)} /> <span>MON</span>
          </p>
          <p className="s-text">Bu işlemlerde kullanılmayan gaza ödenen MON.</p>
        </>
      ),
    },
    {
      tone: "light",
      ms: 6500,
      body: (
        <>
          <p className="s-small">Peki neden şişiriyorlar?</p>
          <h2 className="s-big">Gaz yetmezse işlem düşer, ücret yine kesilir.</h2>
          <p className="s-text">Cüzdanlar bu riske karşı limiti büyük tutar. Aradaki farkı sen ödersin.</p>
        </>
      ),
    },
    {
      tone: "violet",
      ms: 8500,
      body: (
        <>
          <p className="s-small s-brand-on">TightGas</p>
          <h2 className="s-big">Limit ihtiyaca göre. Yetmezse ücret geri.</h2>
          <ol className="s-steps">
            <li>Gereken gaz, göndermeden hemen önce ölçülür.</li>
            <li>Limit buna yakın konur, küçük bir prim kasaya gider.</li>
            <li>Gaz yetmezse ücret aynı işlemde kasadan geri ödenir.</li>
          </ol>
        </>
      ),
    },
    {
      tone: "paper",
      ms: 7000,
      body: (
        <>
          <p className="s-small">Kasayı kim dolduruyor?</p>
          <h2 className="s-big">MON yatıran herkes.</h2>
          <p className="s-text">
            Yatıran, tgMON payı alır. Primler kasada kalır, iadeler oradan çıkar. Aradaki fark pay sahiplerinin.
          </p>
        </>
      ),
    },
    {
      tone: "ink",
      ms: 0,
      body: (
        <>
          <h2 className="s-big">Kendin dene.</h2>
          <p className="s-text">Testnet'te bedava MON al, aynı işlemi iki limitle gönder, farkı fişte gör.</p>
          <div className="s-actions">
            <button type="button" className="s-cta" onClick={onTry}>
              Denemeye başla
            </button>
            <button type="button" className="s-again" onClick={() => setI(0)}>
              Baştan izle
            </button>
          </div>
        </>
      ),
    },
  ];

  const last = slides.length - 1;
  const next = () => setI((k) => Math.min(k + 1, last));
  const prev = () => setI((k) => Math.max(k - 1, 0));

  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    dialog.current?.focus();
    return () => {
      document.body.style.overflow = overflow;
      before?.focus?.();
    };
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
      else if (e.key === "ArrowRight") next();
      else if (e.key === "ArrowLeft") prev();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  // Tap the left third to go back, anywhere else to go on; press and hold to pause.
  const onDown = (e: PointerEvent) => {
    if ((e.target as Element).closest("button, a")) return;
    hold.current.held = false;
    hold.current.timer = window.setTimeout(() => {
      hold.current.held = true;
      setPaused(true);
    }, 220);
  };
  const onUp = (e: PointerEvent) => {
    if ((e.target as Element).closest("button, a")) return;
    clearTimeout(hold.current.timer);
    if (hold.current.held) {
      setPaused(false);
      return;
    }
    const box = e.currentTarget.getBoundingClientRect();
    if (e.clientX - box.left < box.width / 3) prev();
    else next();
  };

  const slide = slides[i];

  return (
    <div className="story-backdrop">
      <div
        ref={dialog}
        className={`story tone-${slide.tone}`}
        role="dialog"
        aria-modal="true"
        aria-label="Neden TightGas"
        tabIndex={-1}
      >
        <div className="story-progress" aria-hidden="true">
          {slides.map((s, k) => (
            <span key={k} className="seg">
              <span
                key={`${k}-${k === i ? i : "x"}`}
                className={`fill ${k < i ? "done" : k === i && s.ms > 0 ? "run" : k === i ? "done" : ""}`}
                style={{ "--ms": `${s.ms}ms`, animationPlayState: paused ? "paused" : "running" } as CSSProperties}
                onAnimationEnd={k === i ? next : undefined}
              />
            </span>
          ))}
        </div>
        <div className="story-bar">
          <span className="story-count">
            {i + 1}/{slides.length}
          </span>
          <button type="button" onClick={() => setPaused((p) => !p)} disabled={slide.ms === 0}>
            {paused ? "Oynat" : "Durdur"}
          </button>
          <button type="button" onClick={onClose}>
            Kapat
          </button>
        </div>
        <div className="story-stage" onPointerDown={onDown} onPointerUp={onUp} aria-live="polite">
          <div key={i} className="story-slide">
            {slide.body}
          </div>
        </div>
      </div>
    </div>
  );
}
