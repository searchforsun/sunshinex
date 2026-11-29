// 折叠态齿轮/分隔线专项测量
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
  const navIcon = document.querySelector('.sx-settings-nav-item svg');
  const gearBtn = document.querySelector('.sx-settings-menu .sx-menu-foot .sx-iconbtn');
  const gearIcon = gearBtn?.querySelector('svg');
  const nb = navIcon?.getBoundingClientRect(); const gb = gearIcon?.getBoundingClientRect();
  const lines = [...document.querySelectorAll('.sx-settings-group')].map(g => { const c = getComputedStyle(g, '::before'); return Math.round(parseFloat(c.width)) + 'px op=' + c.opacity; });
  return JSON.stringify({
    collapsed: nav.className.includes('collapsed'),
    navIconCx: nb ? (nb.left + nb.width / 2).toFixed(1) : null,
    gearIconCx: gb ? (gb.left + gb.width / 2).toFixed(1) : null,
    footRect: (() => { const f = document.querySelector('.sx-settings-menu > .sx-menu-foot').getBoundingClientRect(); return { left: Math.round(f.left), w: Math.round(f.width) }; })(),
    dividers: lines,
  });
})()`);
console.log('COLLAPSED gear/dividers:', s);
await send("Emulation.clearDeviceMetricsOverride");
ws.close();
process.exit(0);
