// CDP 探针:读设置页收图标判据的实时面(html 宽/zoom/nav 类与宽/判据阈值)
import WebSocket from "ws";

const target = process.argv[2] ?? "CCD8F8E5225B5BEE054982F0BDBACD10";
const expr = process.argv[3];
const ws = new WebSocket(`ws://127.0.0.1:57679/devtools/page/${target}`);
await new Promise((r, j) => { ws.on("open", r); ws.on("error", j); });
let id = 0; const pend = new Map();
ws.on("message", (d) => { const m = JSON.parse(d.toString()); if (m.id && pend.has(m.id)) { pend.get(m.id)(m); pend.delete(m.id); } });
const send = (method, params = {}) => new Promise(res => { const i = ++id; pend.set(i, res); ws.send(JSON.stringify({ id: i, method, params })); });
const r = await send("Runtime.evaluate", { expression: expr, returnByValue: true });
console.log(JSON.stringify(r.result?.result?.value ?? r.result?.result, null, 1));
ws.close();
process.exit(0);
