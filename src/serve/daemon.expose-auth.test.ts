import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { GuiDaemon } from './daemon';
import { ScriptedAdapter } from '../model/adapter';
import { EXPOSE_COOKIE, generateExposeToken, saveExposeState } from './expose';

/** Task 3 隧道强制鉴权（远程暴露 spec）：cf-ray 在场的请求对 auth:true 端点强制 sx_expose cookie
 *  （timing-safe 验证；Bearer 与免鉴权缺省档对隧道流量均不生效——判别钉）；本机直连语义一字不改
 *  （无 token 放行 / 有 token 验 Bearer，contract 套件为回归锚）。/auth/exchange 免鉴权换 cookie 面
 *  （HttpOnly/Secure/SameSite=None/Max-Age=2592000/Path=/，host-only 不带 Domain=）。
 *  helper 形态照 daemon.contract.test.ts 的 withDaemon 惯例自包含：SUNSHINEX_DATA_DIR 钉 tmp、
 *  staticRoot 指向不存在目录保静态面不挂载；ctx 增 dataDir（expose-state.json 落位处）供种档热载 */

interface Ctx {
  daemon: GuiDaemon;
  http: string;
  /** daemon 数据目录（SUNSHINEX_DATA_DIR 钉的 tmp 子目录）——saveExposeState 同参落位 */
  dataDir: string;
}

/** 装配样板：opts.token 缺省不传 = daemon 免鉴权档（G10 缺省形态——判别钉「免鉴权档对隧道不生效」
 *  必须在此档下钉）；显式传 token 启动 = Bearer 档（Bearer 对隧道不生效钉）。测试内无模型调用 */
async function withDaemon(fn: (ctx: Ctx) => Promise<void>, opts: { token?: string } = {}): Promise<void> {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sunshinex-serve-expose-auth-'));
  const dataDir = path.join(tmp, 'data');
  const prevData = process.env.SUNSHINEX_DATA_DIR;
  process.env.SUNSHINEX_DATA_DIR = dataDir;
  try {
    const daemon = new GuiDaemon({ model: new ScriptedAdapter([]), staticRoot: path.join(tmp, 'dist-gui-absent') });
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

test('② 隧道 header + 有效 sx_expose cookie → 放行（timing-safe 验证通过；saveExposeState + reloadExposeState 热载）', async () => {
  await withDaemon(async ({ daemon, http, dataDir }) => {
    const tk = generateExposeToken();
    saveExposeState(dataDir, { enabled: false, token: tk });
    daemon.reloadExposeState(); // 热载（ctor 后种档的测试入口）
    const r = await fetch(`${http}/expose/status`, { headers: { 'cf-ray': 'x', cookie: `${EXPOSE_COOKIE}=${tk}` } });
    assert.equal(r.status, 200, '隧道 + 有效 cookie → 200');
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
    const setCookie = ok.headers.get('set-cookie') ?? '';
    assert.ok(setCookie.startsWith(`${EXPOSE_COOKIE}=`), `Set-Cookie 以 ${EXPOSE_COOKIE}= 开头，实际 ${setCookie}`);
    assert.ok(setCookie.includes('HttpOnly'), 'Set-Cookie 含 HttpOnly');
    assert.ok(setCookie.includes('Secure'), 'Set-Cookie 含 Secure');
    assert.ok(setCookie.includes('SameSite=None'), 'Set-Cookie 含 SameSite=None');
    assert.ok(setCookie.includes('Max-Age=2592000'), 'Set-Cookie 含 Max-Age=2592000');
    assert.ok(setCookie.includes('Path=/'), 'Set-Cookie 含 Path=/');
    assert.ok(!setCookie.includes('Domain='), 'Set-Cookie 不含 Domain=（host-only）');

    // 闭环：换得的 cookie 原样带回隧道面 → 200（exchange 下发值与鉴权验证面同一 token）
    const roundTrip = await fetch(`${http}/expose/status`, { headers: { 'cf-ray': 'x', cookie: setCookie.split(';')[0]! } });
    assert.equal(roundTrip.status, 200, 'exchange 换得的 cookie 隧道面放行');
  });
});
