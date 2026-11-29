// trace3:预埋 RO 监视+类名监视,阶跃宽度,对齐「重挂载」与「类名翻转」时间轴
import WebSocket from "ws";

const target = process.argv[2];
const ws = new WebSocket(`ws://127.0.0.1:57679/devtools/page/${target}`);
await new Promise((r, j) => { ws.on("open", r); ws.on("error", j); });
let id = 0; const pend = new Map();
ws.on("message", (d) => { const m = JSON.parse(d.toString()); if (m.id && pend.has(m.id)) { pend.get(m.id)(m); pend.delete(m.id); } });
const send = (method, params = {}) => new Promise(res => { const i = ++id; pend.set(i, res); ws.send(JSON.stringify({ id: i, method, params })); });
const evalJs = async (expr) => (await send("Runtime.evaluate", { expression: expr, returnByValue: true, awaitPromise: true })).result?.result?.value;

await send("Page.enable");
await send("Page.addScriptToEvaluateOnNewDocument", {
  source: `(() => {
    window.__log = [];
    const stamp = () => performance.now().toFixed(0);
    const OrigRO = ResizeObserver;
    window.ResizeObserver = class extends OrigRO {
      constructor(cb) { super((entries, obs) => {
        for (const e of entries) {
          if (e.target === document.documentElement) window.__log.push(stamp() + ' RO[HTML] w=' + Math.round(e.contentRect.width));
        }
        return cb(entries, obs);
      }); }
      observe(t, o) { if (t === document.documentElement) window.__log.push(stamp() + ' **observe HTML(挂载/重挂)**'); return super.observe(t, o); }
      disconnect() { window.__log.push(stamp() + ' ~~disconnect HTML(卸载)'); return super.disconnect(); }
    };
  })()`,
});
await send("Page.reload");
await new Promise(r => setTimeout(r, 4000));
await evalJs(`(() => {
  const gear = [...document.querySelectorAll('button')].find(b => /open settings/i.test(b.getAttribute('aria-label') || ''));
  if (gear) gear.click();
})()`);
await new Promise(r => setTimeout(r, 800));
// 装类名监视(设置已开,nav 存在;重挂载后 nav 换新实例 → 用 document 级委托)
await evalJs(`(() => {
  new MutationObserver((muts) => {
    for (const m of muts) {
      const nav = document.querySelector('.sx-settings-menu');
      window.__log.push(performance.now().toFixed(0) + ' class=' + (nav ? (nav.className.includes('collapsed') ? 'C' : 'E') : '(none)'));
    }
  }).observe(document.body, { subtree: true, attributes: true, attributeFilter: ['class'] });
  return 'class watcher on';
})()`);
const dpr = await evalJs("devicePixelRatio");
for (const w of [1204, 950, 900, 1204, 900, 900]) {
  await evalJs(`window.__log.push('=== set ${w} ===')`);
  await send("Emulation.setDeviceMetricsOverride", { width: w, height: 640, deviceScaleFactor: dpr, mobile: false });
  await new Promise(r => setTimeout(r, 600));
}
const log = await evalJs("window.__log.join('\\n')");
console.log(log);
await send("Emulation.clearDeviceMetricsOverride");
ws.close();
process.exit(0);
