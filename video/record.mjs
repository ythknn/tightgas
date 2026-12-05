// Records the demo flow on the live site with headless Chrome over the DevTools protocol.
// Hero → "Neden TightGas?" story → guided tour (normal, kaskolu, iade) → verdict → receipts printing.
// Usage: node video/record.mjs <outDir> <burnerKeyFile> [url]
// Writes <outDir>/frames/*.jpg (screencast at DSF× the 1280×720 viewport) and <outDir>/log.json (frame times and event marks).
import { spawn } from "node:child_process";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { setTimeout as sleep } from "node:timers/promises";

const [OUT, KEYFILE, SITE = "https://tightgas.vercel.app"] = process.argv.slice(2);
if (!OUT || !KEYFILE) throw new Error("usage: node video/record.mjs <outDir> <burnerKeyFile> [url]");
const KEY = readFileSync(KEYFILE, "utf8").trim();
const CHROME = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const W = 1280;
const H = 720;
/** Device pixels per CSS pixel: 2 gives 2560×1440 frames, room to zoom in on a 1080p cut. */
const DSF = Number(process.env.DSF ?? 2);

rmSync(`${OUT}/frames`, { recursive: true, force: true });
mkdirSync(`${OUT}/frames`, { recursive: true });

const chrome = spawn(
  CHROME,
  [
    "--headless=new",
    "--remote-debugging-port=0",
    `--user-data-dir=${OUT}/profile`,
    "--no-first-run",
    "--no-default-browser-check",
    "--hide-scrollbars",
    "--force-color-profile=srgb",
    "--autoplay-policy=no-user-gesture-required",
    `--window-size=${W},${H}`,
    "about:blank",
  ],
  { stdio: ["ignore", "ignore", "pipe"] },
);
const port = await new Promise((resolve, reject) => {
  let buf = "";
  chrome.stderr.on("data", (d) => {
    buf += d;
    const m = buf.match(/DevTools listening on ws:\/\/[^:]+:(\d+)\//);
    if (m) resolve(m[1]);
  });
  chrome.on("exit", () => reject(new Error("chrome exited")));
});
const targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
const page = targets.find((t) => t.type === "page");

// Minimal CDP client.
const ws = new WebSocket(page.webSocketDebuggerUrl);
await new Promise((r) => ws.addEventListener("open", r, { once: true }));
let seq = 0;
const pending = new Map();
const handlers = new Map();
ws.addEventListener("message", (e) => {
  const m = JSON.parse(e.data);
  if (m.id) {
    const p = pending.get(m.id);
    pending.delete(m.id);
    if (m.error) p.reject(new Error(`${p.method}: ${m.error.message}`));
    else p.resolve(m.result);
  } else for (const h of handlers.get(m.method) ?? []) h(m.params);
});
const send = (method, params = {}) =>
  new Promise((resolve, reject) => {
    const id = ++seq;
    pending.set(id, { resolve, reject, method });
    ws.send(JSON.stringify({ id, method, params }));
  });
const on = (method, h) => handlers.set(method, [...(handlers.get(method) ?? []), h]);

const evaluate = async (expression) => {
  const r = await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
  if (r.exceptionDetails) throw new Error(`${expression}: ${r.exceptionDetails.exception?.description}`);
  return r.result.value;
};
const waitFor = async (expression, timeout = 90_000) => {
  const t0 = Date.now();
  for (;;) {
    if (await evaluate(expression).catch(() => false)) return;
    if (Date.now() - t0 > timeout) throw new Error(`timed out waiting for ${expression}`);
    await sleep(100);
  }
};

// The log: frame times and named moments, all in seconds of wall time.
const t0 = Date.now() / 1000;
const marks = [];
const frames = [];
const mark = (name, extra = {}) => {
  const t = Date.now() / 1000 - t0;
  marks.push({ name, t, ...extra });
  console.log(t.toFixed(2).padStart(7), name);
};

// A visible cursor with a click ripple, since headless frames carry no pointer.
const inject = `(() => {
  localStorage.setItem("tightgas.demoKey", ${JSON.stringify(KEY)});
  localStorage.setItem("tightgas.storySeen", "1");
  addEventListener("DOMContentLoaded", () => {
    const s = document.createElement("style");
    s.textContent = \`
      #__cur{position:fixed;left:0;top:0;width:30px;height:30px;z-index:2147483647;pointer-events:none;
        filter:drop-shadow(0 3px 4px rgba(0,0,0,.35));transition:opacity .25s}
      #__cur svg{width:100%;height:100%;display:block}
      .__rip{position:fixed;z-index:2147483646;pointer-events:none;width:56px;height:56px;margin:-28px 0 0 -28px;
        border-radius:50%;border:4px solid #d4f56c;box-shadow:0 0 0 2px rgba(17,17,17,.4);animation:__rip 560ms ease-out forwards}
      @keyframes __rip{from{transform:scale(.2);opacity:1}to{transform:scale(1.5);opacity:0}}\`;
    document.head.append(s);
    const c = document.createElement("div");
    c.id = "__cur";
    c.innerHTML = '<svg viewBox="0 0 24 24"><path d="M4 2.5v17.2l4.6-4.3 3 6.6 3-1.4-3-6.4 6.3-.4z" fill="#fff" stroke="#111" stroke-width="1.5" stroke-linejoin="round"/></svg>';
    document.body.append(c);
    let x = ${W / 2}, y = ${H + 40};
    const at = (px, py) => \`translate(\${px - 5}px, \${py - 3}px)\`;
    c.style.transform = at(x, y);
    window.__cursor = {
      move(nx, ny, ms) {
        c.animate([{ transform: at(x, y) }, { transform: at(nx, ny) }], { duration: ms, easing: "cubic-bezier(.45,.05,.2,1)", fill: "forwards" });
        x = nx; y = ny;
      },
      tap() {
        const r = document.createElement("div");
        r.className = "__rip"; r.style.left = x + "px"; r.style.top = y + "px";
        document.body.append(r); setTimeout(() => r.remove(), 700);
        c.animate([{ scale: 1 }, { scale: 0.8 }, { scale: 1 }], { duration: 240 });
      },
      show(v) { c.style.opacity = v ? 1 : 0; },
    };
  });
})();`;

await send("Page.enable");
await send("Runtime.enable");
await send("Emulation.setDeviceMetricsOverride", { width: W, height: H, deviceScaleFactor: DSF, mobile: false });
await send("Page.addScriptToEvaluateOnNewDocument", { source: inject });

on("Page.screencastFrame", async ({ data, metadata, sessionId }) => {
  const n = frames.length;
  frames.push({ n, t: metadata.timestamp - t0, recv: Date.now() / 1000 - t0 });
  writeFileSync(`${OUT}/frames/${String(n).padStart(6, "0")}.jpg`, Buffer.from(data, "base64"));
  send("Page.screencastFrameAck", { sessionId }).catch(() => {});
});

const mouse = (type, x, y, extra = {}) =>
  send("Input.dispatchMouseEvent", { type, x, y, button: "left", clickCount: 1, ...extra });

let cx = W / 2;
let cy = H + 40;
async function glide(x, y, ms = 650) {
  await evaluate(`window.__cursor.move(${x}, ${y}, ${ms})`);
  const steps = Math.max(1, Math.round(ms / 60));
  for (let i = 1; i <= steps; i++) {
    await mouse("mouseMoved", cx + ((x - cx) * i) / steps, cy + ((y - cy) * i) / steps, { button: "none" });
    await sleep(ms / steps);
  }
  cx = x;
  cy = y;
}
async function tap(name) {
  await evaluate("window.__cursor.tap()");
  await mouse("mousePressed", cx, cy);
  await sleep(70);
  await mouse("mouseReleased", cx, cy);
  mark(`click:${name}`);
}
/** Where an element sits once scrolling has stopped. */
async function settled(selector) {
  let last = "";
  for (let i = 0; i < 80; i++) {
    const r = await evaluate(
      `(() => { const r = document.querySelector(${JSON.stringify(selector)})?.getBoundingClientRect(); return r ? [r.x, r.y, r.width, r.height].map(Math.round).join(",") : ""; })()`,
    );
    if (r && r === last) {
      const [x, y, w, h] = r.split(",").map(Number);
      return { x: x + w / 2, y: y + h / 2, w, h, left: x, top: y };
    }
    last = r;
    await sleep(120);
  }
  throw new Error(`no settled rect for ${selector}`);
}
async function clickOn(selector, name, ms = 650) {
  // Bring it on screen first, the way a person would scroll to it.
  await evaluate(`(() => {
    const el = document.querySelector(${JSON.stringify(selector)});
    const r = el.getBoundingClientRect();
    if (r.top < 0 || r.bottom > innerHeight) el.scrollIntoView({ behavior: "smooth", block: "center" });
  })()`);
  const r = await settled(selector);
  await glide(r.x, r.y, ms);
  await sleep(160);
  await tap(name);
}
async function key(k, code, vk) {
  await send("Input.dispatchKeyEvent", { type: "keyDown", key: k, code, windowsVirtualKeyCode: vk });
  await send("Input.dispatchKeyEvent", { type: "keyUp", key: k, code, windowsVirtualKeyCode: vk });
}
const nextSlide = async (name) => {
  await key("ArrowRight", "ArrowRight", 39);
  mark(`slide:${name}`);
};
const tourPrimary = (text) =>
  `[...document.querySelectorAll(".tour-card .tour-primary")].some(b => b.textContent.startsWith(${JSON.stringify(text)}))`;
const enabled = (kind) => `!!document.querySelector('[data-tour="${kind}"]:not(:disabled)')`;

try {
  await send("Page.navigate", { url: SITE });
  await waitFor(`document.readyState === "complete" && !!window.__cursor`);
  await waitFor(`!!document.querySelector(".bal") && !document.querySelector(".bal").textContent.includes("…")`);
  await waitFor(enabled("normal"));
  await waitFor(`document.fonts.status === "loaded"`);
  await sleep(1500);

  await send("Page.startScreencast", { format: "jpeg", quality: 90, maxWidth: W * DSF, maxHeight: H * DSF, everyNthFrame: 1 });
  await sleep(400);
  mark("hero");
  await sleep(1200);
  await glide(820, 420, 900);
  await sleep(500);
  await clickOn(".story-open", "story", 750);

  // The Wrapped story.
  await waitFor(`!!document.querySelector(".story")`);
  mark("slide:intro");
  await sleep(1700);
  await clickOn(".story .pill.lime", "start", 600);
  mark("slide:limit");
  await evaluate("window.__cursor.show(false)");
  await sleep(3300);
  await nextSlide("unused");
  await sleep(3000);
  await nextSlide("inflate");
  await sleep(3300);
  await nextSlide("pack");
  await sleep(1800);

  // Tear the pack open with a drag, then flick through the five cards.
  await evaluate("window.__cursor.show(true)");
  const pack = await settled(".pack");
  await glide(pack.left + pack.w * 0.15, pack.top + pack.h * 0.12, 600);
  await sleep(200);
  await mouse("mousePressed", cx, cy);
  mark("tear:start");
  const from = cx;
  for (let i = 1; i <= 14; i++) {
    const x = from + (pack.w * 0.75 * i) / 14;
    await evaluate(`window.__cursor.move(${x}, ${cy}, 40)`);
    await mouse("mouseMoved", x, cy, { buttons: 1 });
    await sleep(40);
  }
  cx = from + pack.w * 0.75;
  await mouse("mouseReleased", cx, cy);
  mark("tear:done");
  await waitFor(`!!document.querySelector(".deck")`);
  mark("deck");
  await sleep(1400);
  const deck = await settled(".deck");
  await glide(deck.x + deck.w * 0.2, deck.y + deck.h * 0.1, 500);
  for (let k = 1; k <= 5; k++) {
    await sleep(k === 1 ? 300 : 900);
    await tap(`card${k}`);
  }
  mark("slide:total");
  await evaluate("window.__cursor.show(false)");
  await sleep(3000);
  await nextSlide("why");
  await sleep(3300);
  await nextSlide("twist");
  await sleep(4000);
  await nextSlide("summary");
  await sleep(2800);

  // Close the story and settle on "Aynı işlem, iki limit", so both limits are on screen before the tour.
  await evaluate("window.__cursor.show(true)");
  await clickOn(".story .story-top .round", "close", 700);
  await waitFor(`!document.querySelector(".story")`);
  await sleep(400);
  await evaluate(`(() => {
    const y = document.querySelector("#limits-title").getBoundingClientRect().top + scrollY - 84;
    scrollTo({ top: y, behavior: "smooth" });
  })()`);
  mark("limits");
  await sleep(3200);
  await clickOn(".result-start .cta", "try", 800);

  // The guided tour on "Aynı işlem, iki limit".
  for (const [kind, next] of [
    ["normal", "Devam"],
    ["guarded", "Devam"],
    ["refund", "Sonucu gör"],
  ]) {
    await waitFor(`!!document.querySelector(".tour-spot.waiting")`);
    await waitFor(enabled(kind));
    mark(`ask:${kind}`);
    await sleep(2200);
    await clickOn(`[data-tour="${kind}"]`, kind, 700);
    await waitFor(`!!document.querySelector(".result-busy")`, 20_000).catch(() => {});
    mark(`sending:${kind}`);
    await waitFor(tourPrimary(next), 120_000);
    mark(`done:${kind}`);
    await sleep(3400);
    await clickOn(".tour-card .tour-primary", `next:${kind}`, 600);
  }

  await waitFor(`!!document.querySelector(".verdict")`);
  mark("verdict");
  await sleep(4600);
  await clickOn(".verdict-primary", "receipts", 650);
  await waitFor(`!document.querySelector(".verdict")`);
  await sleep(1300);
  await evaluate("window.__cursor.show(false)");
  await sleep(300);

  // Print the three receipts again, one after another, so the printing shows on camera.
  // Turning animation-name off and back on starts a CSS animation over; cancel() would drop it instead.
  const order = await evaluate(`(() => {
    const list = [...document.querySelectorAll(".receipt-row .receipt")];
    for (const el of list) {
      for (const x of [el, ...el.querySelectorAll("*")]) x.style.animationName = "none";
      el.style.visibility = "hidden";
    }
    return list.map((el) => el.className);
  })()`);
  await sleep(600);
  for (let i = 0; i < order.length; i++) {
    await evaluate(`(() => {
      const el = document.querySelectorAll(".receipt-row .receipt")[${i}];
      el.style.visibility = "";
      for (const x of [el, ...el.querySelectorAll("*")]) x.style.animationName = "";
    })()`);
    mark(`print:${order[i]}`);
    await sleep(1300);
  }
  await sleep(3500);
  mark("end");
} catch (e) {
  mark("error", { message: String(e.message ?? e) });
  await send("Page.captureScreenshot", { format: "png" })
    .then(({ data }) => writeFileSync(`${OUT}/error.png`, Buffer.from(data, "base64")))
    .catch(() => {});
  process.exitCode = 1;
} finally {
  await send("Page.stopScreencast").catch(() => {});
  await sleep(300);
  writeFileSync(`${OUT}/log.json`, JSON.stringify({ site: SITE, width: W, height: H, marks, frames }, null, 1));
  const span = frames.length ? frames.at(-1).t - frames[0].t : 0;
  console.log(`${frames.length} frames over ${span.toFixed(1)} s (${(frames.length / span).toFixed(1)} fps avg)`);
  ws.close();
  chrome.kill();
}
