import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as http from 'http';
import * as os from 'os';
import * as path from 'path';
import { WebSocket, WebSocketServer } from 'ws';
import { BuiltinFacade, needsShowInactive } from './cdp-facade';

/** 假「真实 CDP 端点」:HTTP /json/list 双 target(GUI 自身=blocked + 侧栏 webview=allowed)
 *  + ws 端点回显 getTargets 应答/attachedToTarget 事件(含 blocked)/createTarget 应答 */
/** 假真实端点收到的全部命令(含 facade 自发命令),供断言 */
const realReceived: Array<{ method: string; params?: Record<string, unknown>; sessionId?: string }> = [];
function startFakeReal(): Promise<{ httpPort: number; wsPort: number; stop: () => void }> {
  const targets = [
    { targetId: 'gui-1', type: 'page', url: 'http://127.0.0.1:57677/?token=x', title: 'Sunshinex' },
    { targetId: 'wv-7', type: 'webview', url: 'https://www.baidu.com/', title: '百度', browserContextId: 'ctx-a' },
    { targetId: 'wv-9', type: 'webview', url: 'https://example.org/', title: 'B', browserContextId: 'ctx-b' },
  ];
  const httpSrv = http.createServer((req, res) => {
    if ((req.url ?? '').startsWith('/json/version')) {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ Browser: 'fake' }));
      return;
    }
    if ((req.url ?? '').startsWith('/json/list')) {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify(targets));
      return;
    }
    res.writeHead(404); res.end();
  });
  const wss = new WebSocketServer({ noServer: true });
  httpSrv.on('upgrade', (req, socket, head) => {
    wss.handleUpgrade(req, socket, head, (ws) => {
      let seq = 0;
      ws.on('message', (raw) => {
        const m = JSON.parse(String(raw)) as { id: number; method: string; params?: Record<string, unknown> };
        realReceived.push(m as { method: string; params?: Record<string, unknown>; sessionId?: string });
        if (m.method === 'Target.setAutoAttach') {
          // 真实 Chrome:自动附加既有 target 到本连接(各带 sessionId,waitingForDebugger)
          ws.send(JSON.stringify({ id: m.id, result: {} }));
          for (const t of targets) ws.send(JSON.stringify({ method: 'Target.attachedToTarget', params: { sessionId: `auto.${t.targetId}`, targetInfo: t, waitingForDebugger: true } }));
          return;
        }
        if (m.method === 'Target.getTargets') {
          ws.send(JSON.stringify({ id: m.id, result: { targetInfos: targets } }));
        } else if (m.method === 'Target.attachToTarget') {
          const sid = `fake.${++seq}.${m.params?.targetId}`;
          ws.send(JSON.stringify({ id: m.id, result: { sessionId: sid } }));
          ws.send(JSON.stringify({ method: 'Target.attachedToTarget', params: { sessionId: sid, targetInfo: targets.find(t => t.targetId === m.params?.targetId) ?? targets[0] } }));
        } else {
          ws.send(JSON.stringify({ id: m.id, result: {} }));
        }
      });
    });
  });
  return new Promise((resolve) => {
    httpSrv.listen(0, '127.0.0.1', () => {
      const addr = httpSrv.address() as { port: number };
      resolve({
        httpPort: addr.port,
        wsPort: addr.port, // ws 升级面与 HTTP 同端口(真实 CDP 同构)
        stop: () => { httpSrv.close(); wss.close(); },
      });
    });
  });
}

let facade: BuiltinFacade | undefined;
let fake: { httpPort: number; wsPort: number; stop: () => void } | undefined;
let tmpDir: string | undefined;

beforeEach(() => { facade = undefined; fake = undefined; });
afterEach(() => { facade?.stop(); fake?.stop(); if (tmpDir !== undefined) fs.rmSync(tmpDir, { recursive: true, force: true }); });

/** 装 DevToolsActivePort 指向假真实端点(首行=端口,次行=browser 路径,真实形态同构) */
const prepareEndpointFile = (): void => {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'facade-test-'));
  fs.writeFileSync(path.join(tmpDir, 'DevToolsActivePort'), `${fake!.httpPort}\n/devtools/browser\n`);
};

test('过滤闸:/json/list 摘 GUI 自身 target;ws getTargets 应答同滤;createTarget 拒面', async () => {
  fake = await startFakeReal();
  prepareEndpointFile();
  facade = new BuiltinFacade({ userDataDir: tmpDir!, localOriginPrefix: 'http://127.0.0.1:57677' });
  await facade.start();

  // HTTP 面(GUI /app/cdp-targets 消费形态):仅 webview
  const httpBase = facade.endpoint.replace(/^ws/, 'http').replace(/\/devtools\/browser$/, '');
  const list = JSON.parse(await (await fetch(`${httpBase}/json/list`)).text()) as Array<{ targetId?: string; url?: string }>;
  assert.deepEqual(list.map((t) => t.targetId), ['wv-7', 'wv-9']);
  assert.equal((list[0] as { type?: string }).type, 'page');

  // ws 面:playwright getTargets 应答同滤
  const ws = new WebSocket(facade.endpoint);
  await new Promise((r) => ws.on('open', r));
  const pending = new Map<number, (v: unknown) => void>();
  let seq = 0;
  ws.on('message', (raw) => {
    const m = JSON.parse(String(raw)) as { id?: number };
    if (typeof m.id === 'number' && pending.has(m.id)) { pending.get(m.id)!(m); pending.delete(m.id); }
  });
  const send = (method: string, params?: Record<string, unknown>): Promise<{ id: number; result?: Record<string, unknown>; error?: { message: string } }> => {
    const id = ++seq;
    return new Promise((resolve) => { pending.set(id, resolve as (v: unknown) => void); ws.send(JSON.stringify({ id, method, params })); });
  };
  const targets = await send('Target.getTargets');
  assert.deepEqual((targets.result!.targetInfos as Array<{ targetId: string }>).map((t) => t.targetId), ['wv-7', 'wv-9']);
  // 侧栏 webview 对外改报 page(Playwright 只认 page,否则插件看不到侧栏页签)
  assert.equal(((targets.result!.targetInfos as Array<{ type: string }>)[0]!).type, 'page');
  // createTarget 拒面(页签生命周期归 GUI)
  const deny = await send('Target.createTarget', { url: 'https://example.com' });
  // 错误文案英文单语(§15:CDP 错误经 Playwright→MCP 工具结果回流进模型面)
  assert.match(String(deny.error!.message), /sidebar browser tabs are managed by the GUI/);
  ws.close();
});

test('closeTarget 交 GUI 关页签;Input.insertText 前后聚焦/归还侧栏 webview(未聚焦 guest 收不到文本)', async () => {
  fake = await startFakeReal();
  prepareEndpointFile();
  const closed: string[] = [];
  const focus: string[] = [];
  facade = new BuiltinFacade({
    userDataDir: tmpDir!,
    localOriginPrefix: 'http://127.0.0.1:57677',
    closeTab: (tid) => { closed.push(tid); return tid === 'wv-7'; },
    focusTab: (tid, phase) => { focus.push(`${phase}:${tid}`); return true; },
  });
  await facade.start();
  const ws = new WebSocket(facade.endpoint);
  await new Promise((r) => ws.on('open', r));
  const pending = new Map<number, (v: unknown) => void>();
  let seq = 0;
  ws.on('message', (raw) => {
    const m = JSON.parse(String(raw)) as { id?: number };
    if (typeof m.id === 'number' && pending.has(m.id)) { pending.get(m.id)!(m); pending.delete(m.id); }
  });
  const send = (method: string, params?: Record<string, unknown>, sessionId?: string): Promise<{ result?: Record<string, unknown>; error?: { message: string } }> => {
    const id = ++seq;
    return new Promise((resolve) => { pending.set(id, resolve as (v: unknown) => void); ws.send(JSON.stringify({ id, method, params, ...(sessionId !== undefined ? { sessionId } : {}) })); });
  };
  const ok = await send('Target.closeTarget', { targetId: 'wv-7' });
  assert.deepEqual(ok.result, { success: true });
  const bad = await send('Target.closeTarget', { targetId: 'nope' });
  assert.ok(bad.error !== undefined);
  assert.deepEqual(closed, ['wv-7', 'nope']);
  // attach 建立 sessionId→targetId 映射后,insertText 前聚焦、应答后归还
  const att = await send('Target.attachToTarget', { targetId: 'wv-7', flatten: true });
  const sid = String(att.result!.sessionId);
  await new Promise((r) => setTimeout(r, 20));
  const ins = await send('Input.insertText', { text: 'hi' }, sid);
  assert.ok(ins.error === undefined);
  assert.deepEqual(focus, ['begin:wv-7', 'end:wv-7']);
  ws.close();
});

test('agent 驱动型命令切侧栏页签:同页连续操作只切一次;求值类命令不切', async () => {
  fake = await startFakeReal();
  prepareEndpointFile();
  const activated: string[] = [];
  facade = new BuiltinFacade({ userDataDir: tmpDir!, localOriginPrefix: 'http://127.0.0.1:57677', activateTab: (tid) => activated.push(tid) });
  await facade.start();
  const ws = new WebSocket(facade.endpoint);
  await new Promise((r) => ws.on('open', r));
  const pending = new Map<number, (v: unknown) => void>();
  let seq = 0;
  ws.on('message', (raw) => {
    const m = JSON.parse(String(raw)) as { id?: number };
    if (typeof m.id === 'number' && pending.has(m.id)) { pending.get(m.id)!(m); pending.delete(m.id); }
  });
  const send = (method: string, params?: Record<string, unknown>, sessionId?: string): Promise<{ result?: Record<string, unknown> }> => {
    const id = ++seq;
    return new Promise((resolve) => { pending.set(id, resolve as (v: unknown) => void); ws.send(JSON.stringify({ id, method, params, ...(sessionId !== undefined ? { sessionId } : {}) })); });
  };
  const att = await send('Target.attachToTarget', { targetId: 'wv-7', flatten: true });
  const sid = String(att.result!.sessionId);
  await new Promise((r) => setTimeout(r, 20));
  await send('Runtime.evaluate', { expression: '1' }, sid);
  assert.deepEqual(activated, []);
  await send('Page.navigate', { url: 'https://example.com' }, sid);
  await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: 1, y: 1 }, sid);
  assert.deepEqual(activated, ['wv-7']);
  ws.close();
});

test('DevToolsActivePort 指向死端口(旧实例残留)时拒绝启动——不代理到死端口让插件每轮拿 502', async () => {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'facade-test-'));
  const probe = http.createServer();
  await new Promise<void>((r) => probe.listen(0, '127.0.0.1', () => r()));
  const deadPort = (probe.address() as { port: number }).port;
  await new Promise<void>((r) => probe.close(() => r()));
  fs.writeFileSync(path.join(tmpDir, 'DevToolsActivePort'), `${deadPort}
/devtools/browser/x
`);
  facade = new BuiltinFacade({ userDataDir: tmpDir, localOriginPrefix: 'http://127.0.0.1:57677' });
  await assert.rejects(facade.start(), /unreachable/);
  facade = undefined;
});

test('会话连接(/session/<key>?seat=):只见本会话分区的 target;建页开在该会话座位;关浏览器/建删上下文拒绝', async () => {
  fake = await startFakeReal();
  prepareEndpointFile();
  const opened: Array<{ url: string; seat?: string; key?: string }> = [];
  facade = new BuiltinFacade({
    userDataDir: tmpDir!,
    localOriginPrefix: 'http://127.0.0.1:57677',
    belongs: (tid, key) => (key === 'jid-a' && tid === 'wv-7') || (key === 'jid-b' && tid === 'wv-9'),
    openTab: (url, scope) => { opened.push({ url, seat: scope?.seat, key: scope?.key }); },
  });
  await facade.start();
  const base = facade.endpoint.replace(/\/devtools\/browser$/, '');
  const ws = new WebSocket(`${base}/session/jid-b?seat=sun-2`);
  await new Promise((r) => ws.on('open', r));
  const pending = new Map<number, (v: unknown) => void>();
  let seq = 0;
  ws.on('message', (raw) => {
    const m = JSON.parse(String(raw)) as { id?: number };
    if (typeof m.id === 'number' && pending.has(m.id)) { pending.get(m.id)!(m); pending.delete(m.id); }
  });
  const send = (method: string, params?: Record<string, unknown>): Promise<{ result?: Record<string, unknown>; error?: { message: string } }> => {
    const id = ++seq;
    return new Promise((resolve) => { pending.set(id, resolve as (v: unknown) => void); ws.send(JSON.stringify({ id, method, params })); });
  };
  const targets = await send('Target.getTargets');
  assert.deepEqual((targets.result!.targetInfos as Array<{ targetId: string }>).map((t) => t.targetId), ['wv-9'], '只见本会话分区');
  for (const m of ['Browser.close', 'Target.createBrowserContext', 'Target.disposeBrowserContext']) {
    assert.match(String((await send(m, {})).error?.message), /not allowed/, m);
  }
  // createTarget:GUI 开页带本会话座位+键(fake 不会真出新 target,10s 超时前已记下调用即可)
  void send('Target.createTarget', { url: 'https://example.com' });
  await new Promise((r) => setTimeout(r, 300));
  assert.deepEqual(opened, [{ url: 'https://example.com', seat: 'sun-2', key: 'jid-b' }]);
  ws.close();
});

test('会话连接被自动附加到不可见 target 时代为放行并脱附(否则他会话页面卡在等调试器——第二个会话导航必超时)', async () => {
  fake = await startFakeReal();
  prepareEndpointFile();
  realReceived.length = 0;
  facade = new BuiltinFacade({
    userDataDir: tmpDir!,
    localOriginPrefix: 'http://127.0.0.1:57677',
    belongs: (tid, key) => key === 'jid-b' && tid === 'wv-9',
  });
  await facade.start();
  const base = facade.endpoint.replace(/\/devtools\/browser$/, '');
  const ws = new WebSocket(`${base}/session/jid-b?seat=s`);
  await new Promise((r) => ws.on('open', r));
  const seen: string[] = [];
  ws.on('message', (raw) => {
    const m = JSON.parse(String(raw)) as { method?: string; params?: { targetInfo?: { targetId?: string } } };
    if (m.method === 'Target.attachedToTarget') seen.push(String(m.params?.targetInfo?.targetId));
  });
  ws.send(JSON.stringify({ id: 1, method: 'Target.setAutoAttach', params: { autoAttach: true, waitForDebuggerOnStart: true, flatten: true } }));
  await new Promise((r) => setTimeout(r, 300));
  assert.deepEqual(seen, ['wv-9'], '客户端只见本会话 target');
  const own = realReceived.filter((m) => m.sessionId === 'auto.wv-7' || m.params?.sessionId === 'auto.wv-7').map((m) => m.method);
  assert.deepEqual(own, ['Runtime.runIfWaitingForDebugger', 'Target.detachFromTarget'], '他会话 target 被放行并脱附');
  assert.equal(realReceived.some((m) => m.sessionId === 'auto.gui-1' && m.method === 'Runtime.runIfWaitingForDebugger'), true, 'GUI 自身页同样放行');
  ws.close();
});

test('needsShowInactive:最小化/隐藏(close 驻留)均须 showInactive 还原,正常可见不打扰', () => {
  assert.equal(needsShowInactive({ isMinimized: () => true, isVisible: () => true }), true);
  assert.equal(needsShowInactive({ isMinimized: () => false, isVisible: () => false }), true);
  assert.equal(needsShowInactive({ isMinimized: () => false, isVisible: () => true }), false);
});
