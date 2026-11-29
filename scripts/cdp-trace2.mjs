// 终极探针:Page.addScriptToEvaluateOnNewDocument 预埋监视(截获判据 RO 的真实 entry 值),
// reload → 开设置 → 阶跃宽度 → 输出 [RO entry 宽, zoom, 类名] 全时序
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
    const OrigRO = ResizeObserver;
    window.ResizeObserver = class extends OrigRO {
      constructor(cb) { super((entries, obs) => {
        for (const e of entries) {
          const tag = e.target === document.documentElement ? 'HTML' : (e.target?.classList?.contains('sx-settings-main') ? 'MAIN' : 'other');
          window.__log.push('RO[' + tag + '] w=' + Math.round(e.contentRect.width) + ' zoom=' + (document.documentElement.style.zoom || 'unset'));
        }
        return cb(entries, obs);
      }); }
      observe(t, o) { window.__log.push('observe ' + (t === document.documentElement ? 'HTML' : (t?.classList?.contains('sx-settings-main') ? 'MAIN' : 'other'))); return super.observe(t, o); }
      disconnect() { window.__log.push('disconnect'); return super.disconnect(); }
    };
  })()`,
});
await send("Page.reload");
await new Promise(r => setTimeout(r, 4000));
// 开设置
await evalJs(`(() => {
  const gear = [...document.querySelectorAll('button')].find(b => /open settings/i.test(b.getAttribute('aria-label') || ''));
  if (gear) gear.click();
  return gear ? 'opened' : 'no gear';
})()`);
await new Promise(r => setTimeout(r, 800));
// 阶跃
const dpr = await evalJs("devicePixelRatio");
for (const w of [1204, 950, 900, 950, 1204]) {
  await evalJs(`window.__log.push('=== set ${w} (iw=' + innerWidth + ') ===')`);
  await send("Emulation.setDeviceMetricsOverride", { width: w, height: 640, deviceScaleFactor: dpr, mobile: false });
  await new Promise(r => setTimeout(r, 500));
}
const log = await evalJs("window.__log.filter(l => !l.startsWith('RO[MAIN]')).join('\\n')");
console.log(log);
await send("Emulation.clearDeviceMetricsOverride");
ws.close();
process.exit(0);
