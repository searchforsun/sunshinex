// 时序探针:固定宽度 900,连续 3s 每 100ms 读 nav 状态 → 看是否自发翻转
import WebSocket from "ws";

const target = process.argv[2];
const ws = new WebSocket(`ws://127.0.0.1:57679/devtools/page/${target}`);
await new Promise((r, j) => { ws.on("open", r); ws.on("error", j); });
let id = 0; const pend = new Map();
ws.on("message", (d) => { const m = JSON.parse(d.toString()); if (m.id && pend.has(m.id)) { pend.get(m.id)(m); pend.delete(m.id); } });
const send = (method, params = {}) => new Promise(res => { const i = ++id; pend.set(i, res); ws.send(JSON.stringify({ id: i, method, params })); });
const evalJs = async (expr) => (await send("Runtime.evaluate", { expression: expr, returnByValue: true, awaitPromise: true })).result?.result?.value;

const dpr = await evalJs("devicePixelRatio");
await send("Emulation.setDeviceMetricsOverride", { width: 900, height: 640, deviceScaleFactor: dpr, mobile: false });
const log = await evalJs(`new Promise(res => {
  const nav = document.querySelector('.sx-settings-menu');
  const t0 = performance.now();
  const samples = [];
  const iv = setInterval(() => {
    samples.push(Math.round(performance.now() - t0) + 'ms:' + (nav.className.includes('collapsed') ? 'C' : 'E'));
    if (samples.length >= 30) { clearInterval(iv); res(samples.join(' ')); }
  }, 100);
})`);
console.log('width=900 sample(100ms x30):', log);
await send("Emulation.clearDeviceMetricsOverride");
ws.close();
process.exit(0);
