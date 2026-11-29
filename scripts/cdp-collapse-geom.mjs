// 折叠态几何测量:收起后读 ← / 首图标 / 组头 / 分隔线 / 各项 pitch,与展开态对齐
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
const collapsed = await evalJs(`(() => {
  const nav = document.querySelector('.sx-settings-menu');
  const back = document.querySelector('.sx-settings-head .sx-new-chat');
  const backIcon = back?.querySelector('svg');
  const rail = nav.getBoundingClientRect();
  const items = [...document.querySelectorAll('.sx-settings-nav-item')].slice(0, 6).map(it => {
    const ic = it.querySelector('svg');
    const b = it.getBoundingClientRect(); const ib = ic?.getBoundingClientRect();
    return { itemX: Math.round(b.left), itemW: Math.round(b.width), iconX: ib ? Math.round(ib.left) : null, iconCx: ib ? Math.round(ib.left + ib.width/2) : null, y: Math.round(b.top) };
  });
  const heads = [...document.querySelectorAll('.sx-settings-group')].slice(0, 4).map(g => {
    const b = g.getBoundingClientRect(); const line = getComputedStyle(g, '::before');
    return { y: Math.round(b.top), h: Math.round(b.height), lineW: line.width, lineVisible: line.opacity };
  });
  return JSON.stringify({
    railW: Math.round(rail.width),
    backIconCx: (() => { const b = backIcon?.getBoundingClientRect(); return b ? Math.round(b.left + b.width/2) : null; })(),
    items, heads,
  });
})()`);
console.log('COLLAPSED:', collapsed);
await send("Emulation.clearDeviceMetricsOverride");
await new Promise(r => setTimeout(r, 400));
const expanded = await evalJs(`(() => {
  const back = document.querySelector('.sx-settings-head .sx-new-chat');
  const backIcon = back?.querySelector('svg');
  const items = [...document.querySelectorAll('.sx-settings-nav-item')].slice(0, 6).map(it => {
    const ic = it.querySelector('svg');
    const b = it.getBoundingClientRect(); const ib = ic?.getBoundingClientRect();
    return { iconX: ib ? Math.round(ib.left) : null, iconCx: ib ? Math.round(ib.left + ib.width/2) : null, y: Math.round(b.top) };
  });
  const heads = [...document.querySelectorAll('.sx-settings-group')].slice(0, 4).map(g => {
    const b = g.getBoundingClientRect();
    return { y: Math.round(b.top), h: Math.round(b.height) };
  });
  return JSON.stringify({ backIconCx: (() => { const b = backIcon?.getBoundingClientRect(); return b ? Math.round(b.left + b.width/2) : null; })(), items, heads });
})()`);
console.log('EXPANDED:', expanded);
ws.close();
process.exit(0);
