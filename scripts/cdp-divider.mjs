// 折叠态分隔线位置验证:每组的 ::before 落点是否在 48px 栏内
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
await new Promise(r => setTimeout(r, 400));
const s = await evalJs(`(() => {
  const nav = document.querySelector('.sx-settings-menu');
  const lines = [...document.querySelectorAll('.sx-settings-group')].map(g => {
    const b = g.getBoundingClientRect();
    const c = getComputedStyle(g, '::before');
    const leftPx = parseFloat(c.left);
    return { groupLeft: Math.round(b.left), pseudoLeft: Math.round(leftPx), inRail: leftPx >= 0 && leftPx + 24 <= 48, w: c.width, op: c.opacity };
  });
  return JSON.stringify({ collapsed: nav.className.includes('collapsed'), lines });
})()`);
console.log('DIVIDERS:', s);
await send("Emulation.clearDeviceMetricsOverride");
ws.close();
process.exit(0);
