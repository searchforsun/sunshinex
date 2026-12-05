import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fakeSpawn, URL_LINE, waitFor, type FakeProc } from './expose-test-utils';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { WebSocket } from 'ws';
import { GuiDaemon } from './daemon';
import { ScriptedAdapter } from '../model/adapter';
import { EXPOSE_COOKIE, loadExposeState } from './expose';
import type { ExposeSnapshot, SpawnFn } from './expose';

/** Task 4 expose REST 四端点 + WS 隧道 cookie 鉴权 + ExposeFrame 广播（远程暴露批 A 收官）：
 *  - GET /expose/status 真实快照包络 {snapshot}（Task 3 空壳退役），running 且 token 在场附 token
 *  - POST /expose/enable|disable|token/refresh 薄委托 ExposeManager，统一 {snapshot} 包络
 *  - ExposeManager onChange→wsHub.broadcastFrame——WS 全连接实时收 {kind:'expose',snapshot} 帧
 *  - WS upgrade 隧道 cookie 路径：cf-ray 在场必须过 sx_expose cookie（daemon 无 token 亦拒——判别钉），
 *    本机 Bearer/子协议两路一字不动、免鉴权档放行保持
 *  helper 形态照 daemon.expose-auth.test.ts 惯例自包含：SUNSHINEX_DATA_DIR 钉 tmp、staticRoot 指向
 *  不存在目录保静态面不挂载；spawn 注入走 GuiDaemonOpts.exposeSpawn（透传 ExposeManager deps.spawn，
 *  不真下载/不真拉 cloudflared）。测试内无模型调用 */

interface Ctx {
  daemon: GuiDaemon;
  http: string;
  ws: string;
  /** daemon 数据目录（SUNSHINEX_DATA_DIR 钉的 tmp 子目录）——loadExposeState 同参落位 */
  dataDir: string;
}

/** 装配样板：opts.token 缺省不传 = daemon 免鉴权档（G10 缺省形态）；opts.exposeSpawn 注入 fake spawn */
async function withDaemon(fn: (ctx: Ctx) => Promise<void>, opts: { token?: string; exposeSpawn?: SpawnFn } = {}): Promise<void> {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sunshinex-serve-expose-'));
  const dataDir = path.join(tmp, 'data');
  const prevData = process.env.SUNSHINEX_DATA_DIR;
  process.env.SUNSHINEX_DATA_DIR = dataDir;
  try {
    const daemon = new GuiDaemon({
      model: new ScriptedAdapter([]),
      staticRoot: path.join(tmp, 'dist-gui-absent'),
      ...(opts.exposeSpawn !== undefined ? { exposeSpawn: opts.exposeSpawn } : {}),
    });
    const s = await daemon.start(opts.token !== undefined ? { port: 0, token: opts.token } : { port: 0 });
    try {
      await fn({ daemon, http: `http://127.0.0.1:${s.port}`, ws: `ws://127.0.0.1:${s.port}`, dataDir });
    } finally {
      await s.close();
    }
  } finally {
    if (prevData === undefined) delete process.env.SUNSHINEX_DATA_DIR;
    else process.env.SUNSHINEX_DATA_DIR = prevData;
    try {
      fs.rmSync(tmp, { recursive: true, force: true });
    } catch {
      // win32：收口后偶发目录锁（watcher/句柄迟滞），不挡断言
    }
  }
}

/** WS 升级被拒断言（同 daemon.ws.test.ts ③ 形态）：401 手写响应在客户端表现为 error 且无 open */
async function assertUpgradeRejected(url: string, headers: Record<string, string>, msg: string): Promise<void> {
  let sawOpen = false;
  let sawError = false;
  await new Promise<void>((resolve) => {
    const w = new WebSocket(url, { headers });
    w.on('open', () => { sawOpen = true; resolve(); });
    w.on('error', () => { sawError = true; });
    w.on('close', () => resolve());
  });
  assert.equal(sawOpen, false, msg);
  assert.equal(sawError, true, `${msg}（客户端 error 形态）`);
}

interface WsFrame { kind: string; snapshot?: ExposeSnapshot }

/** 开 WS 连接并同步挂帧收集器（message 监听须构造后立刻挂——同 daemon.ws.test.ts 惯例，防丢同段帧） */
function openCollecting(url: string, headers?: Record<string, string>): Promise<{ ws: WebSocket; frames: WsFrame[] }> {
  return new Promise((resolve, reject) => {
    const w = new WebSocket(url, headers !== undefined ? { headers } : undefined);
    const frames: WsFrame[] = [];
    w.on('message', (d) => frames.push(JSON.parse(d.toString()) as WsFrame));
    w.once('open', () => resolve({ ws: w, frames }));
    w.once('error', reject);
  });
}

test('① GET /expose/status 真实快照：未启用 {snapshot:{status:"off"}}（Task 3 空壳退役）；enable→running 快照+url，running 且 token 在场附 token 字段', async () => {
  const sp = fakeSpawn((p) => { queueMicrotask(() => p.stdout.emit('data', Buffer.from(URL_LINE))); });
  await withDaemon(async ({ http }) => {
    const off = await fetch(`${http}/expose/status`);
    assert.equal(off.status, 200);
    assert.deepEqual(await off.json(), { snapshot: { status: 'off' }, phoneConnected: false }, '未启用：off 快照包络、无 token 字段、手机未连接');

    const en = await fetch(`${http}/expose/enable`, { method: 'POST' });
    assert.equal(en.status, 200);
    const enableBody = (await en.json()) as { snapshot: ExposeSnapshot };
    assert.deepEqual(enableBody.snapshot, { status: 'running', url: 'https://demo-test.trycloudflare.com' }, 'enable→running+url 包络');

    const running = await fetch(`${http}/expose/status`);
    assert.equal(running.status, 200);
    const runningBody = (await running.json()) as { snapshot: ExposeSnapshot; token?: string };
    assert.deepEqual(runningBody.snapshot, { status: 'running', url: 'https://demo-test.trycloudflare.com' }, 'status 跟随真实快照（非恒 off 空壳）');
    assert.ok(typeof runningBody.token === 'string' && runningBody.token.length > 0, 'running 且 token 在场 → 附 token 字段（gui 拼 /auth/exchange 链接，预检裁定）');
  }, { exposeSpawn: sp.fn });
});

test('② POST /expose/enable（fake spawn）后 WS 连接实时收 ExposeFrame：starting→running（running 帧带 url）', async () => {
  const sp = fakeSpawn((p) => { queueMicrotask(() => p.stdout.emit('data', Buffer.from(URL_LINE))); });
  await withDaemon(async ({ http, ws }) => {
    // 连接在先（broadcastFrame 零连接丢帧）：免鉴权档 token undefined 升级放行
    const { ws: client, frames } = await openCollecting(ws);
    try {
      const en = await fetch(`${http}/expose/enable`, { method: 'POST' });
      assert.equal(en.status, 200);
      await waitFor(() => frames.some((f) => f.kind === 'expose' && f.snapshot?.status === 'running'), 3000);
      const starting = frames.find((f) => f.kind === 'expose' && f.snapshot?.status === 'starting');
      const running = frames.find((f) => f.kind === 'expose' && f.snapshot?.status === 'running');
      assert.ok(starting !== undefined, 'onChange 全迁移广播：starting 帧先于 running');
      assert.equal(running!.snapshot!.url, 'https://demo-test.trycloudflare.com', 'running ExposeFrame 带 url 快照');
    } finally {
      client.close();
    }
  }, { exposeSpawn: sp.fn });
});

test('③ POST /expose/disable → off 快照（url 摘除）；持久态 enabled:false（token 保留）；kill 不触发重启', async () => {
  const sp = fakeSpawn((p) => { queueMicrotask(() => p.stdout.emit('data', Buffer.from(URL_LINE))); });
  await withDaemon(async ({ http, dataDir }) => {
    const en = await fetch(`${http}/expose/enable`, { method: 'POST' });
    assert.equal(en.status, 200);
    const dis = await fetch(`${http}/expose/disable`, { method: 'POST' });
    assert.equal(dis.status, 200);
    assert.deepEqual(await dis.json(), { snapshot: { status: 'off' } }, 'disable→off 包络');
    assert.equal(sp.procs.length, 1, 'enable→disable 只 spawn 一次（主动 kill 以引用身份识别，不计崩溃不重启）');
    assert.equal(loadExposeState(dataDir)?.enabled, false, '持久态落 enabled:false');
    assert.ok(loadExposeState(dataDir)?.token !== undefined, 'token 保留（disabled 不清 token）');
    const status = await fetch(`${http}/expose/status`);
    assert.deepEqual(await status.json(), { snapshot: { status: 'off' }, phoneConnected: false }, 'status 跟随 off（token/连接态字段不在场）');
  }, { exposeSpawn: sp.fn });
});

test('④ POST /expose/token/refresh：换 token 后旧 cookie 隧道面 401；新 token 经 /auth/exchange 换 cookie 放行；进程不重启', async () => {
  const sp = fakeSpawn((p) => { queueMicrotask(() => p.stdout.emit('data', Buffer.from(URL_LINE))); });
  await withDaemon(async ({ http }) => {
    const en = await fetch(`${http}/expose/enable`, { method: 'POST' });
    assert.equal(en.status, 200);
    const tk1 = ((await (await fetch(`${http}/expose/status`)).json()) as { token: string }).token;
    // 基线：tk1 经 /auth/exchange 换双 cookie（单消费槽：token+消费端身份）→ 隧道面放行
    const ex1 = await fetch(`${http}/auth/exchange`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ tk: tk1 }) });
    assert.equal(ex1.status, 200);
    const cookie1 = ex1.headers.getSetCookie().map((c) => c.split(';')[0]!).join('; ');
    assert.equal((await fetch(`${http}/expose/status`, { headers: { 'cf-ray': 'x', cookie: cookie1 } })).status, 200, '旧 cookie 基线放行');

    const rf = await fetch(`${http}/expose/token/refresh`, { method: 'POST' });
    assert.equal(rf.status, 200);
    assert.deepEqual((await rf.json()) as { snapshot: ExposeSnapshot }, { snapshot: { status: 'running', url: 'https://demo-test.trycloudflare.com' } }, 'refresh 不动隧道（running 快照原样）');

    // 旧 cookie → 401（daemon 鉴权面已热载新 token——变更型路由 handler 单点同步）
    const stale = await fetch(`${http}/expose/status`, { headers: { 'cf-ray': 'x', cookie: cookie1 } });
    assert.equal(stale.status, 401, 'refresh 后旧 cookie 401');

    const tk2 = ((await (await fetch(`${http}/expose/status`)).json()) as { token: string }).token;
    assert.notEqual(tk2, tk1, 'status.token 已是新值');
    const ex2 = await fetch(`${http}/auth/exchange`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ tk: tk2 }) });
    assert.equal(ex2.status, 200);
    const cookie2 = ex2.headers.getSetCookie().map((c) => c.split(';')[0]!).join('; ');
    assert.equal((await fetch(`${http}/expose/status`, { headers: { 'cf-ray': 'x', cookie: cookie2 } })).status, 200, '新 token 换得 cookie 放行');
    assert.equal(sp.procs.length, 1, 'refresh 不重启 cloudflared');
  }, { exposeSpawn: sp.fn });
});

test('⑤ WS 隧道升级双 cookie 两分支：cf-ray+exchange 双 cookie→连上；无/错 cookie/裸 token（无消费端身份）→401（daemon 无 token 亦拒——免鉴权档对隧道不生效判别钉）；本机免鉴权升级不受影响', async () => {
  // 判别钉字面：daemon 无 token（从未启用）+ cf-ray + 无 cookie → WS 401
  await withDaemon(async ({ ws }) => {
    await assertUpgradeRejected(ws, { 'cf-ray': 'x' }, '无 token 档 + cf-ray + 无 cookie → 401');
  });
  // enable 后 daemon 有 token：exchange 正规流双 cookie 连上；无 cookie/错 cookie/裸 token 拒
  const sp = fakeSpawn((p) => { queueMicrotask(() => p.stdout.emit('data', Buffer.from(URL_LINE))); });
  await withDaemon(async ({ http, ws }) => {
    assert.equal((await fetch(`${http}/expose/enable`, { method: 'POST' })).status, 200);
    const tk = ((await (await fetch(`${http}/expose/status`)).json()) as { token: string }).token;
    const r = await fetch(`${http}/auth/exchange`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ tk }) });
    const both = (r.headers.getSetCookie()).map((c) => c.split(';')[0]!).join('; ');
    await new Promise<void>((resolve, reject) => {
      const w = new WebSocket(ws, { headers: { 'cf-ray': 'x', cookie: both } });
      w.once('open', () => { w.close(); resolve(); });
      w.once('error', reject);
    });
    await assertUpgradeRejected(ws, { 'cf-ray': 'x' }, '有 token 档 + cf-ray + 无 cookie → 401');
    await assertUpgradeRejected(ws, { 'cf-ray': 'x', cookie: `${EXPOSE_COOKIE}=wrong` }, 'cf-ray + 错 cookie → 401');
    await assertUpgradeRejected(ws, { 'cf-ray': 'x', cookie: `${EXPOSE_COOKIE}=${tk}` }, 'cf-ray + 裸 token（无消费端身份）→ 401（单消费槽闸）');
  }, { exposeSpawn: sp.fn });
  // 本机零变化钉：免鉴权档无任何凭证直连升级照常 open（原语义一字不动）
  await withDaemon(async ({ ws }) => {
    await new Promise<void>((resolve, reject) => {
      const w = new WebSocket(ws);
      w.once('open', () => { w.close(); resolve(); });
      w.once('error', reject);
    });
  });
});

test('⑤b 单消费槽踢线（反馈轮 2026-11-29）：消费端 A 的隧道 WS 在 B exchange 接管后被服务端 4001 关闭；A 重连升级被拒', async () => {
  const sp = fakeSpawn((p) => { queueMicrotask(() => p.stdout.emit('data', Buffer.from(URL_LINE))); });
  await withDaemon(async ({ http, ws }) => {
    assert.equal((await fetch(`${http}/expose/enable`, { method: 'POST' })).status, 200);
    const tk = ((await (await fetch(`${http}/expose/status`)).json()) as { token: string }).token;
    const ex = async (): Promise<string> => {
      const r = await fetch(`${http}/auth/exchange`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ tk }) });
      return r.headers.getSetCookie().map((c) => c.split(';')[0]!).join('; ');
    };
    const bothA = await ex();
    // A 的隧道 WS 在座
    const a = await openCollecting(ws, { 'cf-ray': 'x', cookie: bothA });
    // B exchange 接管 → A 被踢（4001 superseded）
    const bothB = await ex();
    assert.notEqual(bothA, bothB, 'B 为新消费端身份');
    const closeCode = await new Promise<number>((resolve) => {
      a.ws.once('close', (code) => resolve(code));
    });
    assert.equal(closeCode, 4001, '旧消费端 WS 被服务端 4001 关闭（客户端据此显示「链接已在其他设备打开」）');
    // A 持旧身份重连 → 升级拒（槽位已属 B）
    await assertUpgradeRejected(ws, { 'cf-ray': 'x', cookie: bothA }, '旧消费端 A 重连 → 401');
    // B 的连接不受牵连（本例 B 未连 WS——用新连接验证 B 身份放行）
    await new Promise<void>((resolve, reject) => {
      const w = new WebSocket(ws, { headers: { 'cf-ray': 'x', cookie: bothB } });
      w.once('open', () => { w.close(); resolve(); });
      w.once('error', reject);
    });
  }, { exposeSpawn: sp.fn });
});

test('⑥ daemon 启动 restore：持久态 enabled:true 自动拉起隧道（spawn 注入被调、--url 指向实际监听端口、status→starting）；enabled:false 不拉起', async () => {
  const mk = async (enabled: boolean, fn: (ctx: { port: number; calls: { cmd: string; args: string[] }[]; procs: FakeProc[] } ) => Promise<void>): Promise<void> => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sunshinex-serve-expose-restore-'));
    const dataDir = path.join(tmp, 'data');
    const prevData = process.env.SUNSHINEX_DATA_DIR;
    process.env.SUNSHINEX_DATA_DIR = dataDir;
    const sp = fakeSpawn();
    try {
      // 种档先于构造（ctor 读 token + start() restore 同参读档）；data 目录就地建（mkdtemp 只建 tmp 根）
      fs.mkdirSync(dataDir, { recursive: true });
      fs.writeFileSync(path.join(dataDir, 'expose-state.json'), JSON.stringify({ enabled, token: 'seed-token' }), 'utf8');
      const daemon = new GuiDaemon({ model: new ScriptedAdapter([]), staticRoot: path.join(tmp, 'dist-gui-absent'), exposeSpawn: sp.fn });
      const s = await daemon.start({ port: 0 });
      try {
        await fn({ port: s.port, calls: sp.calls, procs: sp.procs });
      } finally {
        await s.close();
      }
    } finally {
      if (prevData === undefined) delete process.env.SUNSHINEX_DATA_DIR;
      else process.env.SUNSHINEX_DATA_DIR = prevData;
      try {
        fs.rmSync(tmp, { recursive: true, force: true });
      } catch {
        // win32 收口迟滞不挡断言
      }
    }
  };
  await mk(true, async ({ port, calls, procs }) => {
    assert.equal(procs.length, 1, '持久态 enabled:true → restore 自动 spawn（fake 注入面）');
    assert.deepEqual(calls[0]?.args, ['tunnel', '--protocol', 'http2', '--url', `http://127.0.0.1:${port}`, '--no-autoupdate'], '隧道 --url 指向实际监听端口（ctor 占位 0 → start 回填钉）');
  });
  await mk(false, async ({ procs }) => {
    assert.equal(procs.length, 0, '持久态 enabled:false → restore 不拉起');
  });
});

test('⑧ 坏档不击穿 daemon 启动（终审 P1 回归钉）：expose-state.json 截断 JSON（断电半写）时 start 正常返回、healthz 活、restore 坏档=未启用不拉起', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sunshinex-serve-expose-bad-'));
  const dataDir = path.join(tmp, 'data');
  const prevData = process.env.SUNSHINEX_DATA_DIR;
  process.env.SUNSHINEX_DATA_DIR = dataDir;
  const sp = fakeSpawn();
  try {
    // 半写档先于构造/启动（restore 在 start() 内同步读档——修复前此处 SyntaxError 直接崩启动）
    fs.mkdirSync(dataDir, { recursive: true });
    fs.writeFileSync(path.join(dataDir, 'expose-state.json'), '{"enabled":true,"token":"half-wr', 'utf8');
    const daemon = new GuiDaemon({ model: new ScriptedAdapter([]), staticRoot: path.join(tmp, 'dist-gui-absent'), exposeSpawn: sp.fn });
    const s = await daemon.start({ port: 0 });
    try {
      const hz = await fetch(`http://127.0.0.1:${s.port}/healthz`);
      assert.equal(hz.status, 200, 'healthz 活——坏档未击穿启动');
      assert.deepEqual(await hz.json(), { ok: true });
      const st = await fetch(`http://127.0.0.1:${s.port}/expose/status`);
      assert.deepEqual(await st.json(), { snapshot: { status: 'off' }, phoneConnected: false }, '坏档语义=未启用：restore 不拉起（off 快照）');
      assert.equal(sp.procs.length, 0, 'spawn 未被调（不自动重拉隧道）');
    } finally {
      await s.close();
    }
  } finally {
    if (prevData === undefined) delete process.env.SUNSHINEX_DATA_DIR;
    else process.env.SUNSHINEX_DATA_DIR = prevData;
    try {
      fs.rmSync(tmp, { recursive: true, force: true });
    } catch {
      // win32 收口迟滞不挡断言
    }
  }
});

test('⑦ daemon teardown 收割 expose 隧道（Task 4 批 B 评审阻断项）：fake cloudflared 进程收到 kill；持久态 enabled 保持 true（shutdown ≠ disable 语义）', async () => {
  const sp = fakeSpawn((p) => { queueMicrotask(() => p.stdout.emit('data', Buffer.from(URL_LINE))); });
  await withDaemon(async ({ daemon, http, dataDir }) => {
    assert.equal((await fetch(`${http}/expose/enable`, { method: 'POST' })).status, 200);
    assert.equal(sp.procs.length, 1);
    await daemon.close(); // teardown 路径（幂等：finally 的 s.close() 落同一 closePromise）
    assert.equal(sp.kills.length, 1, 'teardown 调 shutdown：fake 进程收到 kill（不再泄漏孤儿隧道进程）');
    assert.equal(loadExposeState(dataDir)?.enabled, true, '持久期望态 enabled:true 原样——下次启动 restore() 按档重拉');
    assert.ok(loadExposeState(dataDir)?.url !== undefined, '档内 url 原样（shutdown 不落盘）');
    assert.equal(sp.procs.length, 1, '收口 kill 以引用身份识别，不计崩溃不触发重启');
  }, { exposeSpawn: sp.fn });
});

test('⑧ POST /expose/config 自定义域名隧道（2026-12-02）：host+token 归一落档且默认关闭、status 附 customHost、非法 400；开开关后 enable 走命名 spawn（--no-autoupdate 在 run 前，无 --url）+Registered 横幅→url=https://主机名；清除回快速', async () => {
  const NAMED_READY = '2026-12-02T06:00:00Z INF Registered tunnel connection connIndex=0';
  const sp = fakeSpawn((p, i) => { queueMicrotask(() => p.stderr.emit('data', Buffer.from(i === 0 ? NAMED_READY : URL_LINE))); });
  await withDaemon(async ({ http, dataDir }) => {
    // 配置（scheme/大小写/尾斜杠归一；保存后默认关闭，不联动开关）
    const cfg = await fetch(`${http}/expose/config`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ host: 'https://Phone.Example.COM/', token: ' tk-cf ' }) });
    assert.equal(cfg.status, 200);
    const cfgBody = (await cfg.json()) as { customHost?: string; snapshot: ExposeSnapshot };
    assert.equal(cfgBody.customHost, 'phone.example.com');
    assert.equal(cfgBody.snapshot.customEnabled, false, '保存配置默认关闭');
    assert.equal(((await (await fetch(`${http}/expose/status`)).json()) as { customHost?: string }).customHost, 'phone.example.com', 'status 附 customHost');
    assert.equal(loadExposeState(dataDir)?.customHost, 'phone.example.com', '配置落档');
    assert.equal(loadExposeState(dataDir)?.customToken, 'tk-cf');
    assert.equal(loadExposeState(dataDir)?.customEnabled, false);
    // 非法 host 400（配置不变）；host 有值 token 缺 400
    assert.equal((await fetch(`${http}/expose/config`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ host: 'bad_host', token: 't' }) })).status, 400);
    assert.equal((await fetch(`${http}/expose/config`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ host: 'ok.example.com', token: '' }) })).status, 400);
    // 打开开关 → enable 走命名隧道 spawn（--no-autoupdate 在 run 前，无 --url）→ Registered 横幅 → running url=配置主机名
    assert.equal((await fetch(`${http}/expose/config`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ enabled: true }) })).status, 200);
    const en = await fetch(`${http}/expose/enable`, { method: 'POST' });
    assert.equal(((await en.json()) as { snapshot: ExposeSnapshot }).snapshot.url, 'https://phone.example.com');
    assert.deepEqual(sp.calls[0]?.args, ['tunnel', '--protocol', 'http2', '--no-autoupdate', 'run', '--token', 'tk-cf']);
    // 清除（host 空）→ status 不再带 customHost；下一拍 enable 回快速隧道
    const clr = await fetch(`${http}/expose/config`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ host: '', token: '' }) });
    assert.equal(clr.status, 200);
    assert.equal(((await clr.json()) as { customHost?: string }).customHost, undefined);
    const again = await fetch(`${http}/expose/enable`, { method: 'POST' });
    assert.equal(((await again.json()) as { snapshot: ExposeSnapshot }).snapshot.url, 'https://demo-test.trycloudflare.com');
    assert.deepEqual(sp.calls[1]?.args, ['tunnel', '--protocol', 'http2', '--url', `http://127.0.0.1:${new URL(http).port}`, '--no-autoupdate']);
    assert.equal(loadExposeState(dataDir)?.customHost, undefined);
  }, { exposeSpawn: sp.fn });
});

test('⑨ 命名隧道启用开关（2026-12-02 用户裁定「保存默认关闭、配置与开关不联动、开关联动刷新链接」）：保存默认关闭走快速隧道；打开开关→命名隧道；改配置不翻转开关；关开关→回快速隧道（配置保留）', async () => {
  const NAMED_READY = '2026-12-02T07:00:00Z INF Registered tunnel connection connIndex=0';
  // 横幅按测试阶段切换（停用臂=快速隧道横幅，命名臂=注册就绪横幅）——按下标写死会让 enable
  // 等不到 running 进 90s 注册超时→退避循环（首轮实测 20min 挂死的根因）
  const line = { v: URL_LINE };
  const sp = fakeSpawn((p) => { queueMicrotask(() => p.stderr.emit('data', Buffer.from(line.v))); });
  await withDaemon(async ({ http, dataDir }) => {
    // 未配置时切开关 → 400
    assert.equal((await fetch(`${http}/expose/config`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ enabled: true }) })).status, 400);
    // 保存配置：默认关闭，enable 仍走快速隧道
    await fetch(`${http}/expose/config`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ host: 'agent.example.com', token: ' tk-9 ' }) });
    assert.equal(((await (await fetch(`${http}/expose/status`)).json()) as { snapshot: ExposeSnapshot }).snapshot.customEnabled, false, '保存配置默认关闭');
    await fetch(`${http}/expose/enable`, { method: 'POST' });
    assert.deepEqual(sp.calls[0]?.args, ['tunnel', '--protocol', 'http2', '--url', `http://127.0.0.1:${new URL(http).port}`, '--no-autoupdate'], '默认关闭=快速隧道 spawn');
    // 打开开关 → 命名隧道（--no-autoupdate 在 run 前）
    const onRes = await fetch(`${http}/expose/config`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ enabled: true }) });
    assert.equal(onRes.status, 200);
    assert.equal(((await onRes.json()) as { snapshot: ExposeSnapshot }).snapshot.customEnabled, true);
    line.v = NAMED_READY;
    const en = await fetch(`${http}/expose/enable`, { method: 'POST' });
    assert.equal(((await en.json()) as { snapshot: ExposeSnapshot }).snapshot.url, 'https://agent.example.com');
    assert.deepEqual(sp.calls[1]?.args, ['tunnel', '--protocol', 'http2', '--no-autoupdate', 'run', '--token', 'tk-9']);
    // 开关开启时修改配置：不翻转开关（配置与开关不联动）
    const editOn = await fetch(`${http}/expose/config`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ host: 'agent2.example.com', token: 'tk-9b' }) });
    assert.equal(((await editOn.json()) as { snapshot: ExposeSnapshot }).snapshot.customEnabled, true, '改配置保持原启用态');
    // 停用（enabled 单独在场=开关语义）→ enable 走快速隧道，配置保留
    const off = await fetch(`${http}/expose/config`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ enabled: false }) });
    assert.equal(off.status, 200);
    assert.equal(((await off.json()) as { snapshot: ExposeSnapshot }).snapshot.customEnabled, false);
    line.v = URL_LINE;
    await fetch(`${http}/expose/enable`, { method: 'POST' });
    assert.deepEqual(sp.calls[2]?.args, ['tunnel', '--protocol', 'http2', '--url', `http://127.0.0.1:${new URL(http).port}`, '--no-autoupdate'], '停用=快速隧道 spawn');
    const stOff = loadExposeState(dataDir);
    assert.equal(stOff?.customHost, 'agent2.example.com', '停用不清配置');
    assert.equal(stOff?.customToken, 'tk-9b');
    assert.equal(stOff?.customEnabled, false);
    // status 附 token 回显
    const st = await fetch(`${http}/expose/status`);
    assert.equal(((await st.json()) as { customToken?: string }).customToken, 'tk-9b', 'status 附 token 回显');
  }, { exposeSpawn: sp.fn });
});
