import { useEffect, useRef, useState, type CSSProperties, type PointerEvent, type ReactNode } from "react";
import type { Sample } from "../lib/waste";

/** Measured on 2026-12-05 by contracts/script/mainnet_savings.py: 513 calls over ~5 hours of mainnet
 *  (contracts/data/mainnet_sample_2026-12-05.json). */
const MEASURED = {
  unused: 43.2,
  median: 1.5,
  p90: 2.9,
  max: 7.4,
  wasted: 17_483_333_158_354_667_405n,
  count: 513,
};

type Card = { hash: string; limit: bigint; need: bigint; wasted: bigint };

/** The five calls in that run that paid the most for gas they never used. */
const CARDS: Card[] = [
  { hash: "0xe0cfaa73c81d5edfadabcef2ffe852076e3167b152db0323416179599869bfd7", limit: 500_000n, need: 296_239n, wasted: 547_099_287_261_848_171n },
  { hash: "0x35a3ae518c898b32b684183d0e5d42c20c923d0293dd1deec67d8a3cc90c29c7", limit: 3_939_000n, need: 1_210_421n, wasted: 491_144_220_000_000_000n },
  { hash: "0xed42630c087cbe45d193a0fbf34d2e5eb762869152bf583073b958a2d0d46df7", limit: 4_902_236n, need: 1_940_161n, wasted: 302_131_650_000_000_000n },
  { hash: "0xddb749d021113584e6ac6ddcb81dfba42e45ce37ba49646bc7dde86ba3033fdf", limit: 3_282_500n, need: 1_020_483n, wasted: 248_821_870_000_000_000n },
  { hash: "0xcac60701c12d2583775545fe5e0da4dcfbb39a3f4df497904ea22b7664fe4b72", limit: 3_282_500n, need: 1_020_531n, wasted: 248_816_590_000_000_000n },
];

const reduced = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;
const tr = (x: number, digits: number) =>
  x.toLocaleString("tr-TR", { minimumFractionDigits: digits, maximumFractionDigits: digits });
const monTr = (wei: bigint) => {
  const x = Number(wei) / 1e18;
  return tr(x, x >= 1 ? 2 : x >= 0.01 ? 3 : 5);
};
const gasTr = (g: bigint) => Number(g).toLocaleString("tr-TR");
const shortHash = (h: string) => `${h.slice(0, 6)}…${h.slice(-4)}`;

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

/** Comet streaks flying out of the centre, fixed so every visit draws the same burst. */
const STREAKS = Array.from({ length: 18 }, (_, i) => ({
  "--a": `${(i * 137.5) % 360}deg`,
  "--delay": `${-((i * 0.31) % 1.8).toFixed(2)}s`,
  "--len": `${70 + ((i * 53) % 120)}px`,
  "--w": `${3 + (i % 3) * 1.6}px`,
}));

function Fx({ kind }: { kind: Slide["fx"] }) {
  if (kind === "warp") {
    return (
      <div className="fx fx-warp" aria-hidden="true">
        {STREAKS.map((s, k) => (
          <span key={k} className="streak" style={s as CSSProperties} />
        ))}
      </div>
    );
  }
  return <div className={`fx fx-${kind}`} aria-hidden="true" />;
}

/** A thermal-camera field: fractal noise mapped through a dark, green, red, violet, aqua, white palette. */
function Thermal({ seed }: { seed: number }) {
  const id = `thermal-${seed}`;
  return (
    <svg className="thermal" viewBox="0 0 300 180" preserveAspectRatio="none" aria-hidden="true">
      <filter id={id} x="0" y="0" width="100%" height="100%">
        <feTurbulence type="fractalNoise" baseFrequency="0.009 0.014" numOctaves="2" seed={seed} />
        <feColorMatrix values="0.4 0.4 0.2 0 0  0.4 0.4 0.2 0 0  0.4 0.4 0.2 0 0  0 0 0 0 1" />
        <feComponentTransfer>
          <feFuncR type="linear" slope="3.4" intercept="-1.4" />
          <feFuncG type="linear" slope="3.4" intercept="-1.4" />
          <feFuncB type="linear" slope="3.4" intercept="-1.4" />
        </feComponentTransfer>
        <feComponentTransfer>
          <feFuncR type="table" tableValues="0.08 0.08 0.36 1 0.52 0.55 0.97" />
          <feFuncG type="table" tableValues="0.07 0.07 0.78 0.34 0.43 0.94 1" />
          <feFuncB type="table" tableValues="0.11 0.11 0.27 0.36 1 0.9 0.97" />
        </feComponentTransfer>
      </filter>
      <rect width="300" height="180" filter={`url(#${id})`} />
    </svg>
  );
}

/** Need against limit as a ring: the lit arc is what the call used, the hatched rest was paid for nothing. */
function Gauge({ used, children }: { used: number; children: ReactNode }) {
  return (
    <span className="gauge" style={{ "--used": used } as CSSProperties}>
      <span className="gauge-face">{children}</span>
    </span>
  );
}

function WasteCard({ card, rank, depth }: { card: Card; rank: number; depth: number }) {
  const used = Number(card.need) / Number(card.limit);
  return (
    <span className={depth > 0 ? "wcard behind" : "wcard"} style={{ "--depth": depth } as CSSProperties}>
      <span className="wcard-body">
        <Gauge used={used}>
          <b>{tr(Number(card.limit) / Number(card.need), 1)}×</b>
          <small>ihtiyacın</small>
        </Gauge>
        <span className="wcard-name">{shortHash(card.hash)}</span>
        <span className="wcard-stats">
          <span>
            <small>Boşa giden</small>
            <b>{monTr(card.wasted)}</b>
            <em>MON</em>
          </span>
          <span>
            <small>Gaz limiti</small>
            <b>{gasTr(card.limit)}</b>
            <em>{gasTr(card.need)} yeterdi</em>
          </span>
        </span>
      </span>
      <span className="wcard-tab">
        <span className="tab-brand">TightGas 2026</span>
        <span className="tab-rank">{rank}. en çok boşa ödeyen</span>
      </span>
    </span>
  );
}

/** A foil pack: drag across it (or press it) to tear it open, then tap through the cards. */
function Pack({ cards, onDone }: { cards: Card[]; onDone: () => void }) {
  const [phase, setPhase] = useState<"sealed" | "torn" | "open">("sealed");
  const [tear, setTear] = useState(0);
  const [k, setK] = useState(0);
  const [gone, setGone] = useState<number | null>(null);
  const drag = useRef<{ x: number; moved: boolean } | null>(null);
  const dragged = useRef(false);

  const open = () => {
    if (phase !== "sealed") return;
    setTear(1);
    setPhase("torn");
    window.setTimeout(() => setPhase("open"), reduced() ? 0 : 620);
  };

  const onDown = (e: PointerEvent<HTMLButtonElement>) => {
    drag.current = { x: e.clientX, moved: false };
    e.currentTarget.setPointerCapture(e.pointerId);
  };
  const onMove = (e: PointerEvent<HTMLButtonElement>) => {
    const d = drag.current;
    if (!d) return;
    const dx = Math.abs(e.clientX - d.x);
    if (dx > 6) d.moved = true;
    setTear(Math.min(1, dx / (e.currentTarget.offsetWidth * 0.6)));
  };
  const onUp = () => {
    const d = drag.current;
    drag.current = null;
    if (!d?.moved) return; // a plain press: onClick opens it
    dragged.current = true;
    if (tear > 0.45) open();
    else setTear(0);
  };
  const onClick = () => {
    if (dragged.current) {
      dragged.current = false;
      return;
    }
    open();
  };

  if (phase !== "open") {
    return (
      <div className="pack-scene">
        <h2 className="s-head">Beş işlem kullanmadığı gaza herkesten çok ödedi.</h2>
        <p className="s-text">Hepsi bu pakette.</p>
        <button
          type="button"
          className={`pack ${phase}`}
          style={{ "--tear": tear } as CSSProperties}
          onPointerDown={onDown}
          onPointerMove={onMove}
          onPointerUp={onUp}
          onPointerCancel={() => {
            drag.current = null;
            setTear(0);
          }}
          onClick={onClick}
          aria-label="Paketi aç"
        >
          <span className="pack-strip" />
          <span className="pack-title">Boşa en çok ödeyenler</span>
          <span className="pack-side">2026 gaz özeti</span>
          <span className="pack-foot">
            <span>İşlem kartları</span>
            <span>1–{cards.length}</span>
          </span>
        </button>
        <p className="s-hint">
          Açmak için üstünden yırt
          <br />
          <i>*cırrt*</i>
        </p>
      </div>
    );
  }

  const last = k === cards.length - 1;
  const advance = () => {
    if (last) {
      onDone();
      return;
    }
    setGone(k);
    setK(k + 1);
  };

  return (
    <div className="deck-scene">
      <p className="deck-rank" key={k}>
        {k + 1}.
      </p>
      <button type="button" className="deck" onClick={advance} aria-label={last ? "Devam et" : "Sonraki kart"}>
        {cards
          .slice(k, k + 4)
          .map((c, j) => <WasteCard key={c.hash} card={c} rank={k + j + 1} depth={j} />)
          .reverse()}
        {gone !== null && (
          <span className="wcard-leaving" key={`gone-${gone}`} onAnimationEnd={() => setGone(null)}>
            <WasteCard card={cards[gone]} rank={gone + 1} depth={0} />
          </span>
        )}
        <span className="spark s1" />
        <span className="spark s2" />
        <span className="spark s3" />
        <span className="spark s4" />
      </button>
      <p className="s-hint">{last ? "Devam etmek için dokun" : "Sonraki kart için dokun"}</p>
    </div>
  );
}

type Slide = {
  hue: "lime" | "lilac" | "coral";
  fx: "ripple" | "glow" | "warp";
  /** 0: waits for the viewer instead of moving on by itself. */
  ms: number;
  body: ReactNode;
};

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
      hue: "lime",
      fx: "ripple",
      ms: 0,
      body: (
        <>
          <h2 className="s-head s-hero">Monad gaz özetin hazır</h2>
          <p className="s-text">
            5 Aralık'ta ana ağda {MEASURED.count} işleme baktık. Cüzdanların gaz için ne ödediğini birlikte görelim.
          </p>
          <button type="button" className="pill lime" onClick={() => setI(1)}>
            İzlemeye başla
          </button>
        </>
      ),
    },
    {
      hue: "lilac",
      fx: "glow",
      ms: 7000,
      body: (
        <>
          <h2 className="s-head">Monad, gaz limitinin tamamını keser.</h2>
          <p className="s-text">İşlemin kullandığı kadarını değil, cüzdanın koyduğu tavanın hepsini.</p>
          <div className="s-bar" aria-hidden="true">
            <span className="s-bar-used" />
            <span className="s-bar-extra" />
          </div>
          <p className="s-legend" aria-hidden="true">
            <span>kullanılan</span>
            <span>yine de ödenen</span>
          </p>
        </>
      ),
    },
    {
      hue: "coral",
      fx: "ripple",
      ms: 6500,
      body: (
        <>
          <p className="s-kicker">{MEASURED.count} işlem, 5 saat</p>
          <p className="s-mega">
            <CountUp to={MEASURED.unused} format={(x) => `%${tr(x, 1)}`} />
          </p>
          <p className="s-text">Ana ağda ödenen gazın bu kadarı hiç kullanılmadı.</p>
        </>
      ),
    },
    {
      hue: "lilac",
      fx: "glow",
      ms: 7000,
      body: (
        <>
          <p className="s-kicker">Ne kadar şişiriyorlar?</p>
          <p className="s-mega">
            <CountUp to={MEASURED.median} format={(x) => `${tr(x, 1)}×`} />
          </p>
          <p className="s-text">
            Cüzdanlar limiti ortanca olarak ihtiyacın <b>{tr(MEASURED.median, 1)} katı</b> koyuyor. Her on işlemden
            birinde bu oran <b>{tr(MEASURED.p90, 1)} katı</b> geçiyor.
          </p>
        </>
      ),
    },
    {
      hue: "lilac",
      fx: "glow",
      ms: 0,
      body: <Pack cards={CARDS} onDone={() => setI((k) => k + 1)} />,
    },
    {
      hue: "lime",
      fx: "ripple",
      ms: 7000,
      body: live ? (
        <>
          <p className="s-kicker">Şu an, son {live.items.length} işlem</p>
          <p className="s-mega s-mon">
            <CountUp to={wastedMon} format={(x) => tr(x, 4)} />
            <span>MON</span>
          </p>
          <p className="s-text">Bu birkaç blokta kullanılmayan gaza ödendi. Sen bunu okurken de devam ediyor.</p>
        </>
      ) : (
        <>
          <p className="s-kicker">{MEASURED.count} işlemin toplamı</p>
          <p className="s-mega s-mon">
            <CountUp to={wastedMon} format={(x) => tr(x, 2)} />
            <span>MON</span>
          </p>
          <p className="s-text">Bu işlemlerde kullanılmayan gaza ödendi.</p>
        </>
      ),
    },
    {
      hue: "coral",
      fx: "glow",
      ms: 6500,
      body: (
        <>
          <p className="s-kicker">Peki neden şişiriyorlar?</p>
          <h2 className="s-head">Gaz yetmezse işlem düşer, ücret yine kesilir.</h2>
          <p className="s-text">Cüzdanlar bu riske karşı limiti büyük tutar. Aradaki farkı sen ödersin.</p>
        </>
      ),
    },
    {
      hue: "lilac",
      fx: "warp",
      ms: 8500,
      body: (
        <>
          <h2 className="s-head">Bir şey daha var…</h2>
          <p className="s-text">
            TightGas limiti ihtiyaca göre koyar. Gaz yetmezse ücreti kasadan, aynı işlemde geri öder.
          </p>
          <p className="s-text s-quiet">
            Karşılığında işlem türüne göre küçük bir prim kasaya gider. Kasaya MON yatıranlar bu primlerden pay alır.
          </p>
        </>
      ),
    },
    {
      hue: "coral",
      fx: "glow",
      ms: 0,
      body: (
        <div className="sum">
          <h2 className="sum-title">Gaz yolculuğun</h2>
          <div className="sum-card">
            <div className="sum-art">
              <Thermal seed={11} />
              <Gauge used={1 - MEASURED.unused / 100}>
                <b>%{tr(MEASURED.unused, 0)}</b>
                <small>boşa</small>
              </Gauge>
            </div>
            <dl className="sum-stats">
              <div>
                <dt>Kullanılmayan gaz</dt>
                <dd>%{tr(MEASURED.unused, 1)}</dd>
              </div>
              <div>
                <dt>Ortanca şişirme</dt>
                <dd>{tr(MEASURED.median, 1)}×</dd>
              </div>
              <div>
                <dt>Boşa giden</dt>
                <dd>{tr(Number(MEASURED.wasted) / 1e18, 2)} MON</dd>
              </div>
              <div>
                <dt>En şişkin limit</dt>
                <dd>{tr(MEASURED.max, 1)}×</dd>
              </div>
            </dl>
            <div className="sum-foot">
              <span className="sum-logo" aria-hidden="true">
                T
              </span>
              <span lang="en">tightgas · monad</span>
            </div>
          </div>
          <div className="s-actions">
            <button type="button" className="pill lime" onClick={onTry}>
              Denemeye başla
            </button>
            <button type="button" className="pill" onClick={() => setI(0)}>
              Baştan izle
            </button>
          </div>
        </div>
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
        className={`story hue-${slide.hue}`}
        role="dialog"
        aria-modal="true"
        aria-label="Neden TightGas"
        tabIndex={-1}
      >
        <Fx kind={slide.fx} key={`fx-${i}`} />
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
        <div className="story-top">
          <button type="button" className="round" onClick={onClose} aria-label="Kapat">
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <path d="M6 6l12 12M18 6L6 18" />
            </svg>
          </button>
          <span className="story-mark">
            TightGas <span>
              {i + 1}/{slides.length}
            </span>
          </span>
          <button
            type="button"
            className="round"
            onClick={() => setPaused((p) => !p)}
            disabled={slide.ms === 0}
            aria-label={paused ? "Oynat" : "Durdur"}
          >
            <svg viewBox="0 0 24 24" aria-hidden="true">
              {paused ? <path className="solid" d="M8 5.5v13l10.5-6.5z" /> : <path d="M9 6v12M15 6v12" />}
            </svg>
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
