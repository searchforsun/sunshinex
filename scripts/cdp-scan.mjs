// 视口宽度扫描(Emulation.setDeviceMetricsOverride;RO 真实触发):定位收图标判定断点
import WebSocket from "ws";

const target = process.argv[2];
const exprFile = process.argv[3];
const ws = new WebSocket(`ws://127.0.0.1:57679/devtools/page/${target}`);
await new Promise((r, j) => { ws.on("open", r); ws.on("error", j); });
let id = 0; const pend = new Map();
ws.on("message", (d) => { const m = JSON.parse(d.toString()); if (m.id && pend.has(m.id)) { pend.get(m.id)(m); pend.delete(m.id); } });
const send = (method, params = {}) => new Promise(res => { const i = ++id; pend.set(i, res); ws.send(JSON.stringify({ id: i, method, params })); });
const evalJs = async (expr) => {
  const r = await send("Runtime.evaluate", { expression: expr, returnByValue: true });
  return r.result?.result?.value;
};

const dpr = await evalJs("devicePixelRatio");
for (const w of [1203, 1150, 1122, 1090, 1040, 1002, 990, 980, 950, 900, 980, 1040, 1090, 1122, 1150, 1203, 1400]) {
  await send("Emulation.setDeviceMetricsOverride", { width: w, height: 640, deviceScaleFactor: dpr, mobile: false });
  await new Promise(r => setTimeout(r, 250));
  const s = await evalJs(`(() => {
    const nav = document.querySelector('.sx-settings-menu');
    return { iw: Math.round(innerWidth), collapsed: nav ? nav.className.includes('collapsed') : null, navW: nav ? Math.round(nav.getBoundingClientRect().width) : null };
  })()`);
  const expect = s.iw >= 1122 ? false : s.iw < 1002 ? true : "band";
  console.log(`set=${w}  iw=${s.iw}  collapsed=${s.collapsed}  navW=${s.navW}  expect=${expect}  ${s.collapsed === expect || expect === "band" ? "OK" : "<<< WRONG"}`);
}
await send("Emulation.clearDeviceMetricsOverride");
ws.close();
process.exit(0);
