// 判据监视器:patch ResizeObserver 记录 html 观测值;MutationObserver 记录 nav 类名翻转;宽度阶跃扫一遍
import WebSocket from "ws";

const target = process.argv[2];
const ws = new WebSocket(`ws://127.0.0.1:57679/devtools/page/${target}`);
await new Promise((r, j) => { ws.on("open", r); ws.on("error", j); });
let id = 0; const pend = new Map();
ws.on("message", (d) => { const m = JSON.parse(d.toString()); if (m.id && pend.has(m.id)) { pend.get(m.id)(m); pend.delete(m.id); } });
const send = (method, params = {}) => new Promise(res => { const i = ++id; pend.set(i, res); ws.send(JSON.stringify({ id: i, method, params })); });
const evalJs = async (expr) => (await send("Runtime.evaluate", { expression: expr, returnByValue: true, awaitPromise: true })).result?.result?.value;

// 1) 装监视器
await evalJs(`(() => {
  window.__log = [];
  const OrigRO = ResizeObserver;
  window.ResizeObserver = class extends OrigRO {
    constructor(cb) { super((entries, obs) => {
      for (const e of entries) {
        if (e.target === document.documentElement) {
          window.__log.push('RO-html w=' + Math.round(e.contentRect.width) + ' zoomStyle=' + (document.documentElement.style.zoom || 'unset'));
        }
      }
      cb(entries, obs);
    }); }
    observe(t, o) { if (t === document.documentElement) window.__log.push('observe-html'); return super.observe(t, o); }
  };
  const nav = document.querySelector('.sx-settings-menu');
  new MutationObserver(() => {
    window.__log.push(performance.now().toFixed(0) + ' class=' + (nav.className.includes('collapsed') ? 'C' : 'E'));
  }).observe(nav, { attributes: true, attributeFilter: ['class'] });
  return 'installed';
})()`);

// 2) 阶跃:1204 → 950 → 900 → 1204,每档停留 500ms
const dpr = await evalJs("devicePixelRatio");
for (const w of [1204, 950, 900, 1204]) {
  await evalJs(`window.__log.push('=== set ${w} ===')`);
  await send("Emulation.setDeviceMetricsOverride", { width: w, height: 640, deviceScaleFactor: dpr, mobile: false });
  await new Promise(r => setTimeout(r, 500));
}
const log = await evalJs("window.__log.join('\\n')");
console.log(log);
await send("Emulation.clearDeviceMetricsOverride");
ws.close();
process.exit(0);
