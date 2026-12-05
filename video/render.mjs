// Renders the layers in video/overlays.html to transparent 1920×1080 PNGs with headless Chrome.
// Usage: node video/render.mjs <outDir> <qr.png>
import { spawn } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { setTimeout as sleep } from "node:timers/promises";

const [OUT, QR] = process.argv.slice(2);
const page = new URL("overlays.html", import.meta.url).href;
const qr = `data:image/png;base64,${readFileSync(QR).toString("base64")}`;

const chrome = spawn(
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  ["--headless=new", "--remote-debugging-port=0", `--user-data-dir=${OUT}/render-profile`, "--hide-scrollbars", "--force-color-profile=srgb", "about:blank"],
  { stdio: ["ignore", "ignore", "pipe"] },
);
const port = await new Promise((resolve) => {
  let buf = "";
  chrome.stderr.on("data", (d) => {
    buf += d;
    const m = buf.match(/DevTools listening on ws:\/\/[^:]+:(\d+)\//);
    if (m) resolve(m[1]);
  });
});
const target = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()).find((t) => t.type === "page");
const ws = new WebSocket(target.webSocketDebuggerUrl);
await new Promise((r) => ws.addEventListener("open", r, { once: true }));
let seq = 0;
const pending = new Map();
ws.addEventListener("message", (e) => {
  const m = JSON.parse(e.data);
  if (m.id) (m.error ? pending.get(m.id).reject(new Error(m.error.message)) : pending.get(m.id).resolve(m.result));
});
const send = (method, params = {}) =>
  new Promise((resolve, reject) => {
    const id = ++seq;
    pending.set(id, { resolve, reject });
    ws.send(JSON.stringify({ id, method, params }));
  });
const evaluate = async (expression) =>
  (await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true })).result.value;

await send("Emulation.setDeviceMetricsOverride", { width: 1920, height: 1080, deviceScaleFactor: 1, mobile: false });
await send("Emulation.setDefaultBackgroundColorOverride", { color: { r: 0, g: 0, b: 0, a: 0 } });
for (const layer of ["card", "qr", "badge"]) {
  await send("Page.navigate", { url: `${page}#${layer}` });
  await sleep(300);
  await evaluate(`(async () => {
    document.body.dataset.layer = ${JSON.stringify(layer)};
    const img = document.querySelector("#qr img");
    img.src = ${JSON.stringify(qr)};
    await img.decode();
    await document.fonts.ready;
  })()`);
  await sleep(300);
  const { data } = await send("Page.captureScreenshot", { format: "png" });
  writeFileSync(`${OUT}/layer-${layer}.png`, Buffer.from(data, "base64"));
  console.log("rendered", layer);
}
ws.close();
chrome.kill();
