import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { mon, pct } from "../lib/format";
import type { Kind, Sent } from "../lib/guard";

/** The three sends, in the order the tour asks for them. */
export const TOUR: Kind[] = ["normal", "guarded", "refund"];

export type TourState = {
  /** Index into TOUR. */
  step: number;
  /** fund: the demo wallet needs test MON first. click: waiting for the lit button. */
  phase: "fund" | "click" | "sending" | "done" | "error";
  results: Partial<Record<Kind, Sent>>;
  error?: string;
};

const BUTTON: Record<Kind, string> = {
  normal: "Normal gönder",
  guarded: "Kaskolu gönder",
  refund: "İadeyi dene",
};

const ASK: Record<Kind, string> = {
  normal:
    "Önce sıradan bir cüzdan gibi gönder. Limit, mint’in ihtiyacının 1,25 katı; Monad bu limitin tamamını keser.",
  guarded:
    "Şimdi aynı mint’i TightGas’la gönder. Limit ihtiyaca göre sıkı tutulur, üstüne küçük bir kasko primi eklenir.",
  refund:
    "Bu sefer gazı bilerek yarıya indiriyoruz, mint yarıda kalacak. Ücretine ne olduğuna bak.",
};

const still = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/** Where the target is on screen, followed every frame so scrolling and layout shifts keep the light on it. */
function useRect(selector: string) {
  const [rect, setRect] = useState<DOMRect | null>(null);
  useEffect(() => {
    let id = 0;
    let last = "";
    const tick = () => {
      const r = document.querySelector(selector)?.getBoundingClientRect() ?? null;
      const key = r ? `${Math.round(r.x)},${Math.round(r.y)},${Math.round(r.width)},${Math.round(r.height)}` : "";
      if (key !== last) {
        last = key;
        setRect(r);
      }
      id = requestAnimationFrame(tick);
    };
    tick();
    return () => cancelAnimationFrame(id);
  }, [selector]);
  return rect;
}

function doneCopy(r: Sent | undefined): { title: string; text: string } {
  if (!r) return { title: "Gönderildi", text: "Sonuç aşağıdaki panelde." };
  if (!r.ok || r.outcome === "Reverted") {
    return { title: "İşlem geri alındı", text: "Bu bir gaz yetmezliği değil, kasko bunu ödemez. Sonuç panelde." };
  }
  if (r.kind === "normal") {
    const unused = r.gasLimit > r.need ? r.gasLimit - r.need : 0n;
    return {
      title: `Normal cüzdan: ${mon(r.fee)} MON`,
      text: `Bunun ${mon(unused * r.price)} MON’u hiç kullanılmayan gaz için kesildi. Sırada aynı mint’in kaskolusu var.`,
    };
  }
  if (r.outcome === "Refunded") {
    return {
      title: `${pct((r.refund * 10_000n) / (r.fee + r.premium))} geri geldi`,
      text: "Gaz yetmedi, mint olmadı. Kasa ücretini aynı işlemde cüzdanına geri gönderdi.",
    };
  }
  const saved = r.normalFee - r.total;
  return {
    title: saved > 0n ? `${pct((saved * 10_000n) / r.normalFee)} daha ucuz` : "Mint gerçekleşti",
    text: `Aynı mint TightGas’la ${mon(r.total)} MON, prim dahil. Normal cüzdan ${mon(r.normalFee)} MON keserdi.`,
  };
}

type Props = {
  tour: TourState;
  /** The demo wallet can ask the faucet for MON; a browser wallet can't. */
  canFund: boolean;
  funding: boolean;
  onFund: () => void;
  onRetry: () => void;
  onNext: () => void;
  onClose: () => void;
};

/** Dims the page, lights the one thing to look at next, and says what it does. */
export function Tour({ tour, canFund, funding, onFund, onRetry, onNext, onClose }: Props) {
  const kind = TOUR[tour.step];
  const selector =
    tour.phase === "fund"
      ? '[data-tour="fund"]'
      : tour.phase === "sending" || tour.phase === "done"
        ? '[data-tour="result"]'
        : `[data-tour="${kind}"]`;
  const rect = useRect(selector);
  const box = useRef<HTMLDivElement>(null);
  const primary = useRef<HTMLButtonElement>(null);
  const [height, setHeight] = useState(0);

  // Bring the target into view and put the keyboard on whatever comes next.
  useEffect(() => {
    const el = document.querySelector<HTMLElement>(selector);
    el?.scrollIntoView({ behavior: still() ? "auto" : "smooth", block: "center" });
    if (primary.current) primary.current.focus({ preventScroll: true });
    else if (tour.phase === "click") el?.focus({ preventScroll: true });
  }, [selector, tour.phase]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  useLayoutEffect(() => {
    const h = box.current?.offsetHeight ?? 0;
    if (h !== height) setHeight(h);
  });

  let kicker = `Adım ${tour.step + 1} / ${TOUR.length}`;
  let title: string;
  let text: ReactNode;
  let actions: ReactNode = null;
  switch (tour.phase) {
    case "fund":
      kicker = "Hazırlık";
      title = "Önce test MON al";
      text =
        "Bu demo cüzdanı tarayıcında duruyor ve şu an neredeyse boş. Test MON ücretsizdir, gerçek para değildir; 1 MON üç deneme için fazlasıyla yeter.";
      actions = (
        <button ref={primary} type="button" className="tour-primary" onClick={onFund} disabled={funding}>
          {funding ? "MON geliyor…" : "1 MON al"}
        </button>
      );
      break;
    case "click":
      title = BUTTON[kind];
      text = (
        <>
          {ASK[kind]} <strong>Işıklı butona bas.</strong>
        </>
      );
      break;
    case "sending":
      title = "Gönderiliyor";
      text = "Aşamaları ışıklı panelde izle. Monad’da onay bir iki saniye sürer.";
      break;
    case "done": {
      const c = doneCopy(tour.results[kind]);
      title = c.title;
      text = c.text;
      const last = tour.step === TOUR.length - 1;
      actions = (
        <button ref={primary} type="button" className="tour-primary" onClick={onNext}>
          {last ? "Sonucu gör" : `Devam: ${BUTTON[TOUR[tour.step + 1]]}`}
        </button>
      );
      break;
    }
    case "error":
      title = "Gönderilemedi";
      text = tour.error;
      actions = (
        <>
          {canFund && (
            <button type="button" className="tour-secondary" onClick={onFund} disabled={funding}>
              {funding ? "MON geliyor…" : "1 MON al"}
            </button>
          )}
          <button ref={primary} type="button" className="tour-primary" onClick={onRetry}>
            Tekrar dene
          </button>
        </>
      );
      break;
  }

  // Place the callout under the target, else above it, else at the bottom of the screen.
  const PAD = 8;
  const GAP = 16;
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const width = Math.min(380, vw - 32);
  let top = vh - height - 16;
  let side: "below" | "above" | "over" = "over";
  let left = (vw - width) / 2;
  let arrow = width / 2;
  if (rect) {
    if (rect.bottom + PAD + GAP + height <= vh - 12) {
      top = rect.bottom + PAD + GAP;
      side = "below";
    } else if (rect.top - PAD - GAP - height >= 12) {
      top = rect.top - PAD - GAP - height;
      side = "above";
    }
    const center = rect.left + rect.width / 2;
    left = Math.min(Math.max(center - width / 2, 16), vw - width - 16);
    arrow = Math.min(Math.max(center - left, 24), width - 24);
  }

  return (
    <>
      <div
        className={`tour-spot${tour.phase === "click" ? " waiting" : ""}${rect ? "" : " none"}`}
        style={
          rect
            ? {
                top: rect.top - PAD,
                left: rect.left - PAD,
                width: rect.width + 2 * PAD,
                height: rect.height + 2 * PAD,
              }
            : undefined
        }
        aria-hidden="true"
      />
      <div
        ref={box}
        className={`tour-card ${side}`}
        style={{ top, left, width, ["--arrow" as string]: `${arrow}px` }}
        role="dialog"
        aria-labelledby="tour-title"
        aria-describedby="tour-text"
        aria-live="polite"
      >
        <div className="tour-top">
          <span className="tour-kicker">{kicker}</span>
          <ol className="tour-dots" aria-hidden="true">
            {TOUR.map((k, i) => (
              <li
                key={k}
                className={
                  i < tour.step || (i === tour.step && tour.phase === "done") ? "done" : i === tour.step ? "now" : ""
                }
              />
            ))}
          </ol>
        </div>
        <p id="tour-title" className="tour-title">
          {title}
        </p>
        <p id="tour-text" className="tour-text">
          {text}
        </p>
        <div className="tour-actions">
          <button type="button" className="tour-close" onClick={onClose}>
            Rehberi kapat
          </button>
          {actions}
        </div>
      </div>
    </>
  );
}
