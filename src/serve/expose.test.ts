import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, existsSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { EventEmitter } from 'node:events';
import { createHash } from 'node:crypto';
import {
  generateExposeToken, verifyExposeToken, loadExposeState, saveExposeState, EXPOSE_COOKIE, isTunnelRequest,
  ExposeManager, verifySha256, cloudflaredBinPath,
} from './expose';
import type { SpawnFn } from './expose';

/**
 * 远程暴露单测（brief: .superpowers/sdd/2026-11-29-remote-expose/task-1-brief.md + task-2-brief.md）:
 * Task 1——token 生成/校验面 + expose-state.json 持久化面 + cf-ray 隧道识别面;
 * Task 2——ExposeManager 子进程生命周期(spawn 面全注入,不真连网络/不真拉 cloudflared)。
 */

describe('expose token', () => {
  it('生成 256bit base64url token 且校验正确', () => {
    const t = generateExposeToken();
    assert.match(t, /^[A-Za-z0-9_-]{43}$/);
    assert.equal(verifyExposeToken(t, t), true);
    assert.equal(verifyExposeToken(t + 'x', t), false); // 变体拒绝
    assert.equal(verifyExposeToken('', t), false);
    assert.equal(verifyExposeToken('A'.repeat(43), 'B'.repeat(43)), false);
  });

  it('状态持久化往返 + 0600 + 无文件返回 undefined', () => {
    const dir = mkdtempSync(join(tmpdir(), 'expose-'));
    assert.equal(loadExposeState(dir), undefined);
    const st = { enabled: true, token: 'abc', url: 'https://x.trycloudflare.com' };
    saveExposeState(dir, st);
    assert.deepEqual(loadExposeState(dir), st);
    const stateFile = join(dir, 'expose-state.json');
    // 0600: windows 上只断文件存在（权限位在 POSIX 分支断言）
    assert.equal(existsSync(stateFile), true);
    if (process.platform !== 'win32') {
      assert.equal(statSync(stateFile).mode & 0o777, 0o600);
    }
  });

  it('cookie 常量与隧道识别', () => {
    assert.equal(EXPOSE_COOKIE, 'sx_expose');
    assert.equal(isTunnelRequest({ 'cf-ray': ['x'] }), true);
    assert.equal(isTunnelRequest({ host: '127.0.0.1' }), false);
  });

  it('坏档（断电/强杀半写截断 JSON）→ loadExposeState 返回 undefined 不抛（终审 P1 回归钉：坏档语义=未启用，不崩 restore/enable 链）', () => {
    const dir = mkdtempSync(join(tmpdir(), 'expose-bad-'));
    writeFileSync(join(dir, 'expose-state.json'), '{"enabled":true,"token":"half-wr', 'utf8'); // 截断：无收尾引号/花括号
    assert.equal(loadExposeState(dir), undefined);
    // restore 同口径：坏档 enabled !== true → 不自动拉起（ExposeManager 面钉，daemon 起动面另见 daemon.expose.test.ts ⑧）
    const sp = fakeSpawn();
    const m = new ExposeManager({ dataDir: dir, port: 7788, spawn: sp.fn as unknown as SpawnFn });
    m.restore();
    assert.equal(sp.procs.length, 0);
    assert.equal(m.snapshot().status, 'off');
  });
});

// ---- Task 2: ExposeManager（cloudflared 子进程生命周期）----

type FakeProc = EventEmitter & { stdout: EventEmitter; stderr: EventEmitter; kill: () => boolean };

/** 可编程 fake spawn：进程创建后在一个微任务里跑 script（向 stdout 写行 / emit exit）；kill 即微任务后 exit(null)。
 *  kills 记录被 kill 的进程下标（shutdown/disable 收割钉用） */
function fakeSpawn(script?: (p: FakeProc, i: number) => void) {
  const procs: FakeProc[] = [];
  const calls: { cmd: string; args: string[] }[] = [];
  const kills: number[] = [];
  const fn = (cmd: string, args: string[]): FakeProc => {
    calls.push({ cmd, args });
    const p = Object.assign(new EventEmitter(), {
      stdout: new EventEmitter(),
      stderr: new EventEmitter(),
      kill: () => { kills.push(procs.indexOf(p)); queueMicrotask(() => p.emit('exit', null)); return true; },
    }) as FakeProc;
    procs.push(p);
    if (script) queueMicrotask(() => script(p, procs.indexOf(p)));
    return p;
  };
  return { fn, procs, calls, kills };
}

const URL_LINE = '2026-01-01T00:00:00Z +----------------------------------------+\n |  Your quick Tunnel has been created! Visit it at:  |\n |  https://demo-test.trycloudflare.com               |\n +----------------------------------------------------+\n';
/** 重生测试的第二条 URL 横幅（同形换域——「新 URL 上线」断言可辨） */
const URL_LINE_2 = URL_LINE.replace('demo-test', 'regen-test');

async function waitFor(cond: () => boolean, ms = 2000): Promise<void> {
  const deadline = Date.now() + ms;
  while (!cond()) {
    if (Date.now() > deadline) throw new Error('waitFor 超时');
    await new Promise((r) => setTimeout(r, 5));
  }
}

describe('ExposeManager', () => {
  it('enable→解析 URL→running→持久化；running 再入=重生（kill 旧隧道+token 轮换+重 spawn，2026-11-29 反馈轮③）', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'expose-m-'));
    // 第 1/2 根进程分别发 A/B 两条 URL 行——重生「新 URL 上线」断言可辨
    const sp = fakeSpawn((p, i) => { queueMicrotask(() => p.stdout.emit('data', Buffer.from(i === 0 ? URL_LINE : URL_LINE_2))); });
    const m = new ExposeManager({ dataDir: dir, port: 7788, spawn: sp.fn as unknown as SpawnFn });
    const statuses: string[] = [];
    m.onChange((x) => statuses.push(x.status));
    const s = await m.enable();
    assert.equal(s.status, 'running');
    assert.equal(s.url, 'https://demo-test.trycloudflare.com');
    assert.equal(loadExposeState(dir)?.enabled, true);
    assert.equal(loadExposeState(dir)?.url, 'https://demo-test.trycloudflare.com');
    // spawn 面：tunnel --url 指向本地 daemon 端口 + --no-autoupdate
    assert.equal(sp.calls.length, 1);
    assert.deepEqual(sp.calls[0]?.args, ['tunnel', '--url', 'http://127.0.0.1:7788', '--no-autoupdate']);
    // 重生（反馈轮③）：running 再入不再幂等早退——kill 旧隧道进程（引用身份识别，不计崩溃不触发
    // 重启）+轮换 token（refreshToken 语义内联：新 token 持久化，旧 cookie 立即失效）+重新 spawn
    // → 新 URL 上线、旧 URL（旧进程死）失效；单进程在管=任意时刻至多一个活链接（结构性保证）
    const t1 = loadExposeState(dir)?.token;
    const again = await m.enable();
    assert.equal(again.status, 'running');
    assert.equal(sp.procs.length, 2, '重生=第二根进程 spawn');
    assert.equal(sp.kills.length, 1, '旧隧道进程被 kill');
    assert.deepEqual(sp.calls[1]?.args, ['tunnel', '--url', 'http://127.0.0.1:7788', '--no-autoupdate']);
    const t2 = loadExposeState(dir)?.token;
    assert.notEqual(t1, t2, 'token 轮换并持久化');
    assert.equal(verifyExposeToken(t1!, t2!), false, '旧 cookie（旧 token）校验即失效');
    assert.equal(again.url, 'https://regen-test.trycloudflare.com', '新 URL 上线（旧 URL 随旧进程死亡失效）');
    assert.equal(loadExposeState(dir)?.url, 'https://regen-test.trycloudflare.com', '新 url 落盘');
    // onChange 在每次状态迁移时触发：starting→running→(重生)starting→running→off
    m.disable();
    assert.equal(m.snapshot().status, 'off');
    assert.deepEqual(statuses, ['starting', 'running', 'starting', 'running', 'off']);
  });

  it('URL 横幅走 stderr 也能置 running + 持久化 url（真机 cloudflared 日志默认 stderr，Task 8 E2E Critical 回归钉）', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'expose-m-'));
    // fake 只向 stderr emit URL 行（stdout 保持沉默）——真机横幅路径
    const sp = fakeSpawn((p) => { queueMicrotask(() => p.stderr.emit('data', Buffer.from(URL_LINE))); });
    const m = new ExposeManager({ dataDir: dir, port: 7788, spawn: sp.fn as unknown as SpawnFn });
    const s = await m.enable();
    assert.equal(s.status, 'running');
    assert.equal(s.url, 'https://demo-test.trycloudflare.com');
    assert.equal(loadExposeState(dir)?.enabled, true);
    assert.equal(loadExposeState(dir)?.url, 'https://demo-test.trycloudflare.com');
    m.disable();
    assert.equal(m.snapshot().status, 'off');
  });

  it('stderr 横幅把 URL 挤出 200 字符错误尾窗仍可检出（2026-12-01 真机复盘回归钉）：URL 后随 >200 字符横幅余量，扫描面用大缓冲不被截', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'expose-m-'));
    // 同一 stderr chunk：前导日志(>200 稳态尾窗) + URL 行 + 足量框线/提示余量——旧码 slice(-200)
    // 后「https://」在 URL 之前被截丢，scanUrl 永不命中 → 90s 假超时；新码大缓冲扫描必命中
    const filler = '+'.repeat(250);
    const chunk = `INF Requesting new quick Tunnel on trycloudflare.com...\n${URL_LINE}${filler}\n`;
    assert.ok(chunk.indexOf('https://') < chunk.length - 200, '前置：URL 起点须在尾 200 字符窗之外');
    const sp = fakeSpawn((p) => { queueMicrotask(() => p.stderr.emit('data', Buffer.from(chunk))); });
    const m = new ExposeManager({ dataDir: dir, port: 7788, spawn: sp.fn as unknown as SpawnFn });
    const s = await m.enable();
    assert.equal(s.status, 'running');
    assert.equal(s.url, 'https://demo-test.trycloudflare.com', 'URL 检出不被尾窗截断');
    m.disable();
  });

  it('崩溃→退避重启→再次解析成功', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'expose-m-'));
    // 第一次：data 后立即 exit 1；第二次：发 URL 行
    const sp = fakeSpawn((p, i) => {
      if (i === 0) queueMicrotask(() => { p.stdout.emit('data', Buffer.from(URL_LINE)); p.emit('exit', 1); });
      else queueMicrotask(() => p.stdout.emit('data', Buffer.from(URL_LINE)));
    });
    const m = new ExposeManager({ dataDir: dir, port: 7788, spawn: sp.fn as unknown as SpawnFn, backoffMs: 1 });
    const s = await m.enable();
    assert.equal(s.status, 'running'); // 第一次解析即成功
    await waitFor(() => m.snapshot().status === 'running' && sp.procs.length >= 2);
    assert.ok(sp.procs.length >= 2); // spawn 被调 ≥2 次，status 最终 running
    assert.equal(m.snapshot().url, 'https://demo-test.trycloudflare.com');
    m.disable();
    assert.equal(m.snapshot().status, 'off');
  });

  it('5 分钟内连崩 5 次→failed 且不再重启', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'expose-m-'));
    const sp = fakeSpawn((p) => {
      queueMicrotask(() => { p.stderr.emit('data', Buffer.from('ERR tunnel session closed: dial tcp connection timeout')); p.emit('exit', 1); });
    });
    const m = new ExposeManager({ dataDir: dir, port: 7788, spawn: sp.fn as unknown as SpawnFn, backoffMs: 0, maxFails: 5, failWindowMs: 300_000 });
    const s = await m.enable(); // enable 等到 failed 才 resolve
    assert.equal(s.status, 'failed');
    assert.match(s.error ?? '', /dial tcp connection timeout/); // error 带最后一次 stderr 尾部
    assert.ok((s.error ?? '').length <= 200);
    assert.equal(sp.procs.length, 5); // spawn 调用次数停在上限
    await new Promise((r) => setTimeout(r, 20)); // 确认不再重启
    assert.equal(sp.procs.length, 5);
    assert.equal(m.snapshot().status, 'failed');
  });

  it('refreshToken 换 token 旧值失效且进程不重启', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'expose-m-'));
    const sp = fakeSpawn((p) => { queueMicrotask(() => p.stdout.emit('data', Buffer.from(URL_LINE))); });
    const m = new ExposeManager({ dataDir: dir, port: 7788, spawn: sp.fn as unknown as SpawnFn });
    await m.enable();
    const t1 = loadExposeState(dir)?.token;
    const t2 = m.refreshToken();
    assert.ok(t1);
    assert.notEqual(t2, t1);
    assert.equal(verifyExposeToken(t1!, t2), false);
    assert.equal(loadExposeState(dir)?.token, t2); // 已持久化
    assert.equal(sp.procs.length, 1); // 进程不重启
    assert.equal(m.snapshot().status, 'running');
  });

  it('restore：持久态 enabled 则自动拉起', () => {
    const dir = mkdtempSync(join(tmpdir(), 'expose-m-'));
    saveExposeState(dir, { enabled: true, token: 't' });
    const sp = fakeSpawn();
    const m = new ExposeManager({ dataDir: dir, port: 7788, spawn: sp.fn as unknown as SpawnFn });
    m.restore();
    assert.equal(sp.procs.length, 1); // spawn 被调
    assert.equal(m.snapshot().status, 'starting');
    m.disable(); // 收尾：清注册超时表+杀进程（启动期句柄不悬过测试进程）
  });

  it('disable 后 restore 不拉起', () => {
    const dir = mkdtempSync(join(tmpdir(), 'expose-m-'));
    saveExposeState(dir, { enabled: false, token: 't' });
    const sp = fakeSpawn();
    const m = new ExposeManager({ dataDir: dir, port: 7788, spawn: sp.fn as unknown as SpawnFn });
    m.restore();
    assert.equal(sp.procs.length, 0); // spawn 未被调
    assert.equal(m.snapshot().status, 'off');
  });

  it('注册超时（反馈轮「一直启动不成功」）：URL 久候不至按失败计走退避重启，连崩达上限 failed 且错误面明示注册超时', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'expose-m-'));
    const sp = fakeSpawn(() => { /* 不出 URL：模拟 cloudflared 连上 edge 但注册挂起 */ });
    const m = new ExposeManager({ dataDir: dir, port: 7788, spawn: sp.fn as unknown as SpawnFn, backoffMs: 0, maxFails: 2, failWindowMs: 300_000, registrationTimeoutMs: 30 });
    void m.enable(); // 不 await：URL 永不至，enable 承诺在 failed 才 settle——轮询面断言
    // 超时1→退避重启（backoffMs 0 即刻 respawn）；超时2→达上限 failed
    await waitFor(() => sp.procs.length === 2, 3000);
    await waitFor(() => m.snapshot().status === 'failed', 3000);
    assert.match(m.snapshot().error ?? '', /连接建立超时/);
    assert.equal(loadExposeState(dir)?.enabled, true, 'failed 仍是期望开（下次 restore 重拉）');
    m.disable();
  });

  it('429 限流（反馈轮「直到成功」）：provisioning 429 → failed 不计崩溃窗口，错误面提示自动重试；10 分钟慢重试被 disable 打断即收', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'expose-m-'));
    const sp = fakeSpawn((p) => { queueMicrotask(() => p.stdout.emit('data', Buffer.from('quick tunnel provisioning failed with status 429\n'))); queueMicrotask(() => p.emit('exit', 1)); });
    const m = new ExposeManager({ dataDir: dir, port: 7788, spawn: sp.fn as unknown as SpawnFn, throttleRetryMs: 60_000 });
    const s0 = await m.enable();
    assert.equal(s0.status, 'failed', '限流即 failed（waiters 由 scheduleThrottleRetry flush）');
    assert.match(s0.error ?? '', /过于频繁.*自动重试/);
    assert.equal(loadExposeState(dir)?.enabled, true, '限流不改期望态（自动重试直至成功）');
    // 不计崩溃窗口:无退避 respawn——短窗内进程数停在 1
    await new Promise((r) => setTimeout(r, 200));
    assert.equal(sp.procs.length, 1, '限流不立即 respawn（10 分钟慢重试在途）');
    m.disable(); // 打断慢重试:restartTimer 被清,测试进程可正常退出
    assert.equal(m.snapshot().status, 'off');
  });

  it('429 限流 onChange 广播帧携带错误文案（2026-12-01 真机复盘回归钉）：error 先于 transition 落值，WS 帧不缺原因', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'expose-m-'));
    const sp = fakeSpawn((p) => { queueMicrotask(() => p.stdout.emit('data', Buffer.from('quick tunnel provisioning failed with status 429\n'))); queueMicrotask(() => p.emit('exit', 1)); });
    const m = new ExposeManager({ dataDir: dir, port: 7788, spawn: sp.fn as unknown as SpawnFn, throttleRetryMs: 60_000 });
    const frames: { status: string; error?: string }[] = [];
    m.onChange((f) => frames.push(f));
    await m.enable();
    const failed = frames.find((f) => f.status === 'failed');
    assert.ok(failed, 'failed 迁移有广播帧');
    assert.match(failed?.error ?? '', /过于频繁.*自动重试/, '广播帧 error 在场（旧码后置 error → 帧缺文案）');
    m.disable();
  });

  it('shutdown：kill 进程但持久态 enabled 保持 true（区别于 disable 的 persist enabled:false）；幂等；不计崩溃不重启', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'expose-m-'));
    const sp = fakeSpawn((p) => { queueMicrotask(() => p.stdout.emit('data', Buffer.from(URL_LINE))); });
    const m = new ExposeManager({ dataDir: dir, port: 7788, spawn: sp.fn as unknown as SpawnFn });
    await m.enable();
    assert.equal(loadExposeState(dir)?.enabled, true);
    m.shutdown();
    assert.equal(sp.kills.length, 1, '当前进程被 kill');
    assert.equal(m.snapshot().status, 'off', '内存态回 off');
    assert.equal(loadExposeState(dir)?.enabled, true, '持久期望态不动（shutdown ≠ disable）');
    assert.equal(loadExposeState(dir)?.url, 'https://demo-test.trycloudflare.com', '档内 url 原样（shutdown 只动内存面不落盘）');
    m.shutdown(); // 幂等：进程引用已摘（无进程）重复调用安全
    assert.equal(sp.kills.length, 1, '重复 shutdown 不再 kill');
    await new Promise((r) => setTimeout(r, 20)); // 等 fake kill 的 exit 拍送达
    assert.equal(sp.procs.length, 1, '主动 kill 以引用身份识别，不计崩溃不触发重启');
  });

  it('shutdown 后同 manager 再 enable 正常重拉（不被 stale running 早退短路）', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'expose-m-'));
    const sp = fakeSpawn((p) => { queueMicrotask(() => p.stdout.emit('data', Buffer.from(URL_LINE))); });
    const m = new ExposeManager({ dataDir: dir, port: 7788, spawn: sp.fn as unknown as SpawnFn });
    await m.enable();
    m.shutdown();
    const s = await m.enable();
    assert.equal(s.status, 'running', 'shutdown 内存态回 off → enable 走完整路径重拉');
    assert.equal(sp.procs.length, 2, '第二根进程 spawn（kill 旧 + 拉新）');
    m.disable(); // disable 语义不动：落盘 enabled:false
    assert.equal(loadExposeState(dir)?.enabled, false);
  });

  it('enable 重入短路：starting 期再入返回当前快照不双 spawn（终审 P1 波顺手项 A 回归钉）；原 enable 照常 settle', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'expose-m-'));
    // fake 不发 URL 行：enable #1 悬挂在 starting（waiter 未 settle，in-flight 旗在）
    const sp = fakeSpawn();
    const m = new ExposeManager({ dataDir: dir, port: 7788, spawn: sp.fn as unknown as SpawnFn });
    const p1 = m.enable();
    await waitFor(() => m.snapshot().status === 'starting');
    const p2 = m.enable(); // 重入：in-flight 短路
    assert.deepEqual(await p2, { status: 'starting' }, '重入返回当前快照（立即 settle，非二次 spawn）');
    assert.equal(sp.procs.length, 1, '只 spawn 一次');
    // 原 enable 仍按单进程收口：后补 URL 行 → 双方同以 running 快照 settle
    sp.procs[0]!.stdout.emit('data', Buffer.from(URL_LINE));
    assert.equal((await p1).status, 'running');
    assert.equal(sp.procs.length, 1, 'settle 后 spawn 计数不变');
    m.disable();
    assert.equal(m.snapshot().status, 'off');
  });

  it('verifySha256：fixture 对正确 hash 通过、错误 hash 拒绝', () => {
    const dir = mkdtempSync(join(tmpdir(), 'expose-sha-'));
    const f = join(dir, 'cloudflared-fixture');
    writeFileSync(f, Buffer.from('cloudflared-fixture-bytes'));
    const good = createHash('sha256').update('cloudflared-fixture-bytes').digest('hex');
    assert.equal(verifySha256(f, good), true);
    assert.equal(verifySha256(f, '0'.repeat(64)), false);
  });

  it('cloudflaredBinPath：<dataDir>/bin 目录被创建（下载写 tmp 的 ENOENT 前置，Critical-1 回归钉）', () => {
    const dir = mkdtempSync(join(tmpdir(), 'expose-bin-'));
    const binDir = join(dir, 'bin');
    assert.equal(existsSync(binDir), false); // 前置：尚未创建
    const p = cloudflaredBinPath(dir);
    assert.equal(p, join(binDir, process.platform === 'win32' ? 'cloudflared.exe' : 'cloudflared'));
    assert.equal(existsSync(binDir), true); // 目录就地就位——真实下载路径 writeFileSync(tmp) 不再 ENOENT
    assert.equal(cloudflaredBinPath(dir), p); // 幂等（recursive mkdir 对已存在目录是 no-op）
  });
});

// ---- vendor 内嵌（Task: cloudflared 二进制内嵌进应用分发，运行时零下载）----

/** vendor 内平台对应的解包后二进制文件名（与 expose.ts cloudflaredVendorAsset 同表；darwin 为发版脚本从 tgz 解出的裸件） */
const VENDOR_ASSET = process.platform === 'win32'
  ? 'cloudflared-windows-amd64.exe'
  : process.platform === 'linux' ? 'cloudflared-linux-amd64' : 'cloudflared-darwin-amd64';

describe('ExposeManager vendor', () => {
  it('vendor 命中：enable 后 spawn 的 cmd 即 vendor 二进制路径，不下载、不写 dataDir/bin', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'expose-m-'));
    const vendorDir = mkdtempSync(join(tmpdir(), 'expose-vendor-'));
    const fixture = join(vendorDir, VENDOR_ASSET);
    writeFileSync(fixture, Buffer.from('vendor-fixture-bytes'));
    const hash = createHash('sha256').update('vendor-fixture-bytes').digest('hex');
    const sp = fakeSpawn((p) => { queueMicrotask(() => p.stdout.emit('data', Buffer.from(URL_LINE))); });
    const m = new ExposeManager({
      dataDir: dir, port: 7788, spawn: sp.fn as unknown as SpawnFn,
      vendorDir, vendorHashes: { [VENDOR_ASSET]: hash },
    });
    const s = await m.enable();
    assert.equal(s.status, 'running');
    assert.equal(sp.calls[0]?.cmd, fixture, 'spawn 的 cmd 即 vendor 二进制路径（跳过下载面）');
    assert.equal(existsSync(join(dir, 'bin')), false, 'dataDir/bin 未创建（vendor 命中不落位不下载）');
    m.disable();
  });

  it('vendor 存在但 hash 不符 → 回退现行路径（spawn 收到 dataDir/bin 已在位二进制路径）',
    { skip: process.platform === 'darwin' ? 'darwin vendor 只验存在（tgz 信任链在发版期闭合），hash 不符场景不适用' : false },
    async () => {
    const dir = mkdtempSync(join(tmpdir(), 'expose-m-'));
    const vendorDir = mkdtempSync(join(tmpdir(), 'expose-vendor-'));
    writeFileSync(join(vendorDir, VENDOR_ASSET), Buffer.from('corrupted-vendor-bytes'));
    // 预置 dataDir/bin 二进制（模拟此前下载在位的现行路径产物）——hash 不符回退到它，测试不触真网
    const binPath = cloudflaredBinPath(dir);
    writeFileSync(binPath, Buffer.from('downloaded-earlier-bytes'));
    const sp = fakeSpawn((p) => { queueMicrotask(() => p.stdout.emit('data', Buffer.from(URL_LINE))); });
    const m = new ExposeManager({
      dataDir: dir, port: 7788, spawn: sp.fn as unknown as SpawnFn,
      vendorDir, vendorHashes: { [VENDOR_ASSET]: '0'.repeat(64) },
    });
    const s = await m.enable();
    assert.equal(s.status, 'running');
    assert.equal(sp.calls[0]?.cmd, binPath, 'hash 不符视为 vendor 未命中 → 回退现行路径（dataDir/bin 优先于 PATH 字面）');
    m.disable();
  });

  it('注册超时 respawn 复用 vendor 内嵌二进制（2026-12-01 真机复盘回归钉）：慢重启与 enable 同口径走 vendorBin，不再绕行下载回退', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'expose-m-'));
    const vendorDir = mkdtempSync(join(tmpdir(), 'expose-vendor-'));
    const fixture = join(vendorDir, VENDOR_ASSET);
    writeFileSync(fixture, Buffer.from('vendor-fixture-bytes'));
    const hash = createHash('sha256').update('vendor-fixture-bytes').digest('hex');
    // fake 不出 URL：首轮 spawn 90s→30s 注册超时 → backoffMs 0 即刻 respawn——第二根进程 cmd 仍须 vendor 路径
    const sp = fakeSpawn(() => { /* 沉默：模拟注册挂起 */ });
    const m = new ExposeManager({
      dataDir: dir, port: 7788, spawn: sp.fn as unknown as SpawnFn,
      registrationTimeoutMs: 30, backoffMs: 0, maxFails: 2,
      vendorDir, vendorHashes: { [VENDOR_ASSET]: hash },
    });
    void m.enable(); // 不 await：URL 永不至，failed 才 settle——轮询面断言
    await waitFor(() => sp.procs.length === 2, 3000);
    assert.equal(sp.calls[0]?.cmd, fixture, '首轮 enable 即 vendor 路径');
    assert.equal(sp.calls[1]?.cmd, fixture, 'respawn 仍旧 vendor 路径（旧码坠 ensureBinary → 下载回退假阳性）');
    m.disable(); // 收尾：清退避/慢重试表+杀进程
  });
});
