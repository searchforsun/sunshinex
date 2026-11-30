import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { GuiDaemon } from './daemon';
import { ScriptedAdapter } from '../model/adapter';
import { EXPOSE_CONSUMER_COOKIE, EXPOSE_COOKIE, generateExposeToken, saveExposeState } from './expose';

/** Task 3 隧道强制鉴权（远程暴露 spec）：cf-ray 在场的请求对 auth:true 端点强制 sx_expose cookie
 *  （timing-safe 验证；Bearer 与免鉴权缺省档对隧道流量均不生效——判别钉）；本机直连语义一字不改
 *  （无 token 放行 / 有 token 验 Bearer，contract 套件为回归锚）。/auth/exchange 免鉴权换 cookie 面
 *  （HttpOnly/Secure/SameSite=None/Max-Age=2592000/Path=/，host-only 不带 Domain=）。
 *  反馈轮（2026-11-29）单消费槽：exchange 成功双 cookie 下发（sx_expose + sx_expose_con），服务端
 *  单槽记当前消费端 id——旧消费端 REST 立即 401、enable 重生/disable/token 轮换清槽踢线（4001）。
 *  helper 形态照 daemon.contract.test.ts 的 withDaemon 惯例自包含：SUNSHINEX_DATA_DIR 钉 tmp、
 *  staticRoot 指向不存在目录保静态面不挂载；ctx 增 dataDir（expose-state.json 落位处）供种档热载 */

interface Ctx {
  daemon: GuiDaemon;
  http: string;
  /** daemon 数据目录（SUNSHINEX_DATA_DIR 钉的 tmp 子目录）——saveExposeState 同参落位 */
  dataDir: string;
}

/** 种档热载后走 exchange 正规流取双 cookie 头串（单消费槽后隧道请求须 token+consumer 双 cookie；
 *  正规流=真实 exchange 路径，非手工拼凭证——旧消费端/新消费端同参可辨） */
async function exchangeCookies(http: string, tk: string): Promise<{ tokenCk: string; conCk: string; both: string }> {
  const r = await fetch(`${http}/auth/exchange`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ tk }) });
  assert.equal(r.status, 200, 'exchange 成功（种档 tk 有效）');
  const setCookies = r.headers.getSetCookie();
  const tokenCk = setCookies.find((c) => c.startsWith(`${EXPOSE_COOKIE}=`))!;
  const conCk = setCookies.find((c) => c.startsWith(`${EXPOSE_CONSUMER_COOKIE}=`))!;
  return { tokenCk, conCk, both: `${tokenCk.split(';')[0]}; ${conCk.split(';')[0]}` };
}

/** 装配样板：opts.token 缺省不传 = daemon 免鉴权档（G10 缺省形态——判别钉「免鉴权档对隧道不生效」
 *  必须在此档下钉）；显式传 token 启动 = Bearer 档（Bearer 对隧道不生效钉）；opts.exposeSpawn 注入
 *  fake spawn（链接面变更清槽测试的 enable 面，不真连）。测试内无模型调用 */
async function withDaemon(fn: (ctx: Ctx) => Promise<void>, opts: { token?: string; exposeSpawn?: unknown } = {}): Promise<void> {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sunshinex-serve-expose-auth-'));
  const dataDir = path.join(tmp, 'data');
  const prevData = process.env.SUNSHINEX_DATA_DIR;
  process.env.SUNSHINEX_DATA_DIR = dataDir;
  try {
    const daemon = new GuiDaemon({
      model: new ScriptedAdapter([]),
      staticRoot: path.join(tmp, 'dist-gui-absent'),
      ...(opts.exposeSpawn !== undefined ? { exposeSpawn: opts.exposeSpawn as import('./expose').SpawnFn } : {}),
    });
    const s = await daemon.start(opts.token !== undefined ? { port: 0, token: opts.token } : { port: 0 });
    try {
      await fn({ daemon, http: `http://127.0.0.1:${s.port}`, dataDir });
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

test('① 判别钉：隧道 header（cf-ray）+ 无 cookie → 401——daemon 免鉴权档对隧道不生效；Bearer 档下 Bearer 头对隧道同样不生效', async () => {
  // 免鉴权档（daemon 不传 token——本机缺省形态）：本机直连放行，隧道无 cookie 必须 401
  await withDaemon(async ({ http }) => {
    const tunnel = await fetch(`${http}/expose/status`, { headers: { 'cf-ray': 'x' } });
    assert.equal(tunnel.status, 401, '免鉴权档 + 隧道流量 + 无 cookie → 401（缺省档对隧道不生效）');
    assert.deepEqual(await tunnel.json(), { error: 'unauthorized' });
  });
  // Bearer 档：隧道流量带正确 Bearer 头（本机面合法凭证）仍 401——Bearer 对隧道流量不生效
  await withDaemon(async ({ http }) => {
    const tunnel = await fetch(`${http}/expose/status`, { headers: { 'cf-ray': 'x', authorization: 'Bearer test-token' } });
    assert.equal(tunnel.status, 401, 'Bearer 档 + 隧道流量带正确 Bearer → 仍 401（隧道只认 expose cookie）');
  }, { token: 'test-token' });
});

test('② 隧道 header + exchange 正规流双 cookie → 放行（timing-safe 验证通过；saveExposeState + reloadExposeState 热载）', async () => {
  await withDaemon(async ({ daemon, http, dataDir }) => {
    const tk = generateExposeToken();
    saveExposeState(dataDir, { enabled: false, token: tk });
    daemon.reloadExposeState(); // 热载（ctor 后种档的测试入口）
    // 单消费槽（反馈轮）：必须走 exchange 正规流——裸 token cookie 无消费端身份 → 401
    const bare = await fetch(`${http}/expose/status`, { headers: { 'cf-ray': 'x', cookie: `${EXPOSE_COOKIE}=${tk}` } });
    assert.equal(bare.status, 401, '隧道 + 裸 token cookie（无消费端身份）→ 401（单消费槽闸）');
    const { both } = await exchangeCookies(http, tk);
    const r = await fetch(`${http}/expose/status`, { headers: { 'cf-ray': 'x', cookie: both } });
    assert.equal(r.status, 200, '隧道 + exchange 双 cookie → 200');
    const body = (await r.json()) as { snapshot?: { status?: string } };
    assert.equal(body.snapshot?.status, 'off', '未启用过 → 真实快照 off（Task 4 起=ExposeManager 实时快照，非恒值空壳）');
  });
});

test('③ 隧道 + 错 cookie → 401；同一 daemon 本机直连无任何凭证 → 维持放行（本机语义零变化钉）', async () => {
  await withDaemon(async ({ http, dataDir }) => {
    saveExposeState(dataDir, { enabled: false, token: generateExposeToken() });
    // 免鉴权档 daemon 不感知新档（未热载）也对本机无影响；错 cookie 需 daemon 有 token 才谈得上
    // 验证失败——热载后错值 401（未热载时隧道同样 401：exposeToken undefined 亦不放行）
    const tunnelNoState = await fetch(`${http}/expose/status`, { headers: { 'cf-ray': 'x', cookie: `${EXPOSE_COOKIE}=whatever` } });
    assert.equal(tunnelNoState.status, 401, '隧道 + 错 cookie（daemon 未热载 token）→ 401');
    const local = await fetch(`${http}/expose/status`);
    assert.equal(local.status, 200, '本机直连无任何凭证（免鉴权档）→ 维持放行（语义一字不改）');
  });
});

test('④ /auth/exchange：无档/错 tk → 401；对 tk → 200 + Set-Cookie 属性齐全（HttpOnly/Secure/SameSite=None/Max-Age=2592000/Path=/，不含 Domain=）；换得的 cookie 隧道面可用', async () => {
  await withDaemon(async ({ daemon, http, dataDir }) => {
    // daemon 无 expose token（从未启用过）：换 cookie 必须 401——不铸无源凭证
    const none = await fetch(`${http}/auth/exchange`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ tk: 'x' }) });
    assert.equal(none.status, 401, 'daemon 无 expose token → 401');
    assert.deepEqual(await none.json(), { error: 'unauthorized' });

    const tk = generateExposeToken();
    saveExposeState(dataDir, { enabled: true, token: tk });
    daemon.reloadExposeState();

    // 错 tk → 401
    const bad = await fetch(`${http}/auth/exchange`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ tk: 'wrong-token' }) });
    assert.equal(bad.status, 401, '错 tk → 401');
    assert.deepEqual(await bad.json(), { error: 'unauthorized' });

    // 对 tk → 200 + Set-Cookie 属性钉（跨站 cookie 必须 None+Secure+HttpOnly；host-only 不带 Domain=）
    const ok = await fetch(`${http}/auth/exchange`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ tk }) });
    assert.equal(ok.status, 200, '对 tk → 200');
    assert.deepEqual(await ok.json(), { ok: true });
    const setCookies = ok.headers.getSetCookie();
    assert.equal(setCookies.length, 2, '双 cookie 下发（sx_expose + sx_expose_con 消费端身份）');
    const setCookie = setCookies.find((c) => c.startsWith(`${EXPOSE_COOKIE}=`))!;
    const setCon = setCookies.find((c) => c.startsWith(`${EXPOSE_CONSUMER_COOKIE}=`))!;
    for (const c of [setCookie, setCon]) {
      assert.ok(c.includes('HttpOnly'), 'Set-Cookie 含 HttpOnly');
      assert.ok(c.includes('Secure'), 'Set-Cookie 含 Secure');
      assert.ok(c.includes('SameSite=None'), 'Set-Cookie 含 SameSite=None');
      assert.ok(c.includes('Max-Age=2592000'), 'Set-Cookie 含 Max-Age=2592000');
      assert.ok(c.includes('Path=/'), 'Set-Cookie 含 Path=/');
      assert.ok(!c.includes('Domain='), 'Set-Cookie 不含 Domain=（host-only）');
    }

    // 闭环：换得的双 cookie 原样带回隧道面 → 200（exchange 下发值与鉴权验证面同一 token+消费端 id）
    const both = `${setCookie.split(';')[0]}; ${setCon.split(';')[0]}`;
    const roundTrip = await fetch(`${http}/expose/status`, { headers: { 'cf-ray': 'x', cookie: both } });
    assert.equal(roundTrip.status, 200, 'exchange 换得的双 cookie 隧道面放行');
  });
});

test('⑤ 单消费槽（反馈轮 2026-11-29）：新消费端 exchange 接管槽位 → 旧消费端 REST 立即 401、新消费端 200；无消费端 cookie → 401', async () => {
  await withDaemon(async ({ daemon, http, dataDir }) => {
    const tk = generateExposeToken();
    saveExposeState(dataDir, { enabled: true, token: tk });
    daemon.reloadExposeState();

    const a = await exchangeCookies(http, tk); // 消费端 A 接管
    const okA = await fetch(`${http}/expose/status`, { headers: { 'cf-ray': 'x', cookie: a.both } });
    assert.equal(okA.status, 200, '当前消费端 A → 200');

    const b = await exchangeCookies(http, tk); // 消费端 B 接管（新的上线）
    const staleA = await fetch(`${http}/expose/status`, { headers: { 'cf-ray': 'x', cookie: a.both } });
    assert.equal(staleA.status, 401, '旧消费端 A（token 仍有效）→ 401（槽位已被 B 接管）');
    const okB = await fetch(`${http}/expose/status`, { headers: { 'cf-ray': 'x', cookie: b.both } });
    assert.equal(okB.status, 200, '当前消费端 B → 200');

    const onlyToken = await fetch(`${http}/expose/status`, { headers: { 'cf-ray': 'x', cookie: a.tokenCk.split(';')[0]! } });
    assert.equal(onlyToken.status, 401, '隧道 + 裸 token（无消费端 cookie）→ 401');
    const wrongCon = await fetch(`${http}/expose/status`, { headers: { 'cf-ray': 'x', cookie: `${a.tokenCk.split(';')[0]}; ${EXPOSE_CONSUMER_COOKIE}=deadbeef` } });
    assert.equal(wrongCon.status, 401, '隧道 + 错消费端 id → 401');
  });
});

/** 可编程 fake spawn 的 URL 横幅（同 daemon.expose.test 字面——enable 冷启面用它 settle running） */
const URL_LINE = '2026-01-01T00:00:00Z +----------------------------------------+\n |  Your quick Tunnel has been created! Visit it at:  |\n |  https://demo-test.trycloudflare.com               |\n +----------------------------------------------------+\n';

test('⑥ 链接面变更清槽（反馈轮 2026-11-29）：enable 重生 / disable / token 轮换 → 消费端全量失效（REST 401，须重新 exchange）', async () => {
  const sp = fakeSpawn((p) => { queueMicrotask(() => p.stdout.emit('data', Buffer.from(URL_LINE))); });
  await withDaemon(async ({ daemon, http, dataDir }) => {
    const tk = generateExposeToken();
    saveExposeState(dataDir, { enabled: false, token: tk });
    daemon.reloadExposeState();
    const a = await exchangeCookies(http, tk);
    assert.equal((await fetch(`${http}/expose/status`, { headers: { 'cf-ray': 'x', cookie: a.both } })).status, 200, 'A 在槽 → 200');

    // disable：清槽（隧道已关，消费端无消费对象）
    assert.equal((await fetch(`${http}/expose/disable`, { method: 'POST' })).status, 200);
    assert.equal((await fetch(`${http}/expose/status`, { headers: { 'cf-ray': 'x', cookie: a.both } })).status, 401, 'disable 后 A → 401');
    // 再 exchange 回槽 → enable 冷启（spawn 注入）：槽位清（链接面变更一律失效重换）
    const a2 = await exchangeCookies(http, tk);
    assert.equal((await fetch(`${http}/expose/status`, { headers: { 'cf-ray': 'x', cookie: a2.both } })).status, 200, '重新 exchange 回槽 → 200');
    assert.equal((await fetch(`${http}/expose/enable`, { method: 'POST' })).status, 200);
    assert.equal((await fetch(`${http}/expose/status`, { headers: { 'cf-ray': 'x', cookie: a2.both } })).status, 401, 'enable 后 A → 401（须重新 exchange）');
    // token/refresh 同面：清槽
    const a3 = await exchangeCookies(http, loadToken(dataDir));
    assert.equal((await fetch(`${http}/expose/status`, { headers: { 'cf-ray': 'x', cookie: a3.both } })).status, 200, '新 token 再 exchange → 200');
    assert.equal((await fetch(`${http}/expose/token/refresh`, { method: 'POST' })).status, 200);
    assert.equal((await fetch(`${http}/expose/status`, { headers: { 'cf-ray': 'x', cookie: a3.both } })).status, 401, 'token 轮换后 A → 401');
  }, { exposeSpawn: sp.fn });
});

/** 从档读当前 token（重生/轮换后取新值用） */
function loadToken(dataDir: string): string {
  return (JSON.parse(fs.readFileSync(path.join(dataDir, 'expose-state.json'), 'utf8')) as { token: string }).token;
}

/** 可编程 fake spawn（同 daemon.expose.test 形态：kill 即微任务后 exit(null)，本文件只需最简面） */
function fakeSpawn(script: (p: { stdout: { emit: (ev: string, buf: Buffer) => void } }) => void): { fn: unknown } {
  const { EventEmitter } = require('node:events') as typeof import('node:events');
  const fn = (): unknown => {
    const p = Object.assign(new EventEmitter(), { stdout: new EventEmitter(), stderr: new EventEmitter(), kill: () => true });
    queueMicrotask(() => script(p as never));
    return p;
  };
  return { fn };
}
