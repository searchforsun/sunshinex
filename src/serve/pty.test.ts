import { test } from 'node:test';
import * as assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as http from 'node:http';
import * as os from 'node:os';
import * as path from 'node:path';
import type * as ssh2 from 'ssh2';
import { PtyManager, SshPtySession, RING_LIMIT } from './pty.js';
import type { PtyStreamHandle } from '../types';
import { handleAppPtyAlloc, type PtyHandlerIo } from './pty-handlers';

const cwd = () => fs.mkdtempSync(path.join(os.tmpdir(), 'pty-t-'));

/** exit 等待上限(2026-10-31 技术债轮):win32 并发负载下 node-pty 的 conpty_console_list agent
 *  偶发 `AttachConsole failed` 崩溃,exit 事件可能永不送达——裸等会把 --test 子进程拖死(runner
 *  永等,整批卡死)。按上限截断:超时快速红(带语义标记),挂死比红更伤门禁 */
const EXIT_CAP = 15_000;
const exitWithin = <T>(p: Promise<T>): Promise<T> =>
  Promise.race([
    p,
    new Promise<never>((_, rej) => setTimeout(() => rej(new Error('exit 事件超时未送达(conpty agent AttachConsole failed 族)')), EXIT_CAP).unref()),
  ]);

/** 跨平台定向:spawn 宿主 node 直跑 -e,零 shell 依赖(win32 conpty 真进程) */
const ECHO = (s: string): { file: string; args: string[] } => ({ file: process.execPath, args: ['-e', `process.stdout.write(${JSON.stringify(s)})`] });

/**
 * win32 偏差(仅 T3 首个 spawn 使用):CreateProcessW lpCommandLine 上限 32767 字符,
 * RING_LIMIT+4096 的 payload 内联进 -e 脚本会 error 206(Cannot create process)——改为子进程内
 * `'x'.repeat(n)` 生成同等输出,断言语义不变(总量>RING_LIMIT 即可,尾部仍为 x)。
 */
const ECHO_BIG = (n: number): { file: string; args: string[] } => ({ file: process.execPath, args: ['-e', `process.stdout.write('x'.repeat(${n}))`] });

test('spawn→data→exit 链与幂等 kill(本地对照锚:spawn async 化后本地路径零变化,Task 10)', async () => {
  const m = new PtyManager();
  const s = await m.spawn('p1', { ...ECHO('hello-pty'), cwd: cwd(), cols: 80, rows: 24, owner: 's1' });
  assert.equal(m.has('p1'), true);
  const got = new Promise<string>((r) => { let acc = ''; s.onData((d) => { acc += d; }); s.onExit(() => r(acc)); });
  const code = exitWithin(new Promise<number>((r) => s.onExit((c) => r(c))));
  assert.equal((await exitWithin(got)).includes('hello-pty'), true);
  assert.equal(await code, 0);
  assert.equal(m.has('p1'), false);            // exit 自动注销
  m.kill('p1');                                 // 幂等:不抛
  m.kill('ghost');                              // 无此 id 静默
});

test('kill 中止活进程并触发 exit 注销', async () => {
  const m = new PtyManager();
  const s = await m.spawn('p2', { file: process.execPath, args: ['-e', 'setInterval(()=>{},1000)'], cwd: cwd(), cols: 80, rows: 24, owner: 's1' });
  const exited = exitWithin(new Promise<number>((r) => s.onExit((c) => r(c))));
  s.kill();
  const c = await exited;
  assert.notEqual(c, 0);                        // 被 kill,非零退出
  assert.equal(m.has('p2'), false);
});

test('环形缓冲:超限输出仅保尾部 RING_LIMIT;未超限全量', async () => {
  const m = new PtyManager();
  const big = 'x'.repeat(RING_LIMIT + 4096);
  const s = await m.spawn('p3', { ...ECHO_BIG(big.length), cwd: cwd(), cols: 80, rows: 24, owner: 's1' });
  await exitWithin(new Promise<void>((r) => s.onExit(() => r())));
  assert.equal(s.replay().length, RING_LIMIT);  // 恰尾部
  assert.equal(s.replay().endsWith('x'), true);
  const s2 = await m.spawn('p4', { ...ECHO('tiny'), cwd: cwd(), cols: 80, rows: 24, owner: 's2' });
  await exitWithin(new Promise<void>((r) => s2.onExit(() => r())));
  assert.ok(s2.replay().includes('tiny'));      // 未超限全量(含可能的环境回显,故 includes)
});

test('回种历史与实时环分存:新壳输出超限也挤不掉历史,replay 恒以历史开头', async () => {
  const m = new PtyManager();
  const s = await m.spawn('p5', { ...ECHO_BIG(RING_LIMIT + 4096), cwd: cwd(), cols: 80, rows: 24, owner: 's1', seed: 'OLD-SCREEN' });
  await exitWithin(new Promise<void>((r) => s.onExit(() => r())));
  assert.ok(s.replay().startsWith('OLD-SCREEN\r\n'), '历史在前且与新壳输出断行');
  assert.ok(s.replay().endsWith('x'), '实时环保尾');
  assert.equal(s.replay().length, 'OLD-SCREEN\r\n'.length + RING_LIMIT);
});

test('续屏 shell 光标查询(ESC[6n)应答后:输出接续流出,回放剥除查询(重连不再触发重复应答)', async () => {
  const m = new PtyManager();
  const s = await m.spawn('p6', { ...ECHO('after-restore'), cwd: cwd(), cols: 80, rows: 24, owner: 's1', seed: 'OLD' });
  s.onData((d) => {
    if (d.includes('\x1b[6n')) s.write('\x1b[2;1R');
  });
  await exitWithin(new Promise<void>((r) => s.onExit(() => r())));
  assert.ok(s.replay().includes('after-restore'), '应答后新壳输出照常');
  assert.equal(s.replay().includes('\x1b[6n'), false, '已应答的查询不留在回放');
});

test('killAllFor 按 owner 批量清杀;size 归零', async () => {
  const m = new PtyManager();
  const mk = (id: string, owner: string) => m.spawn(id, { file: process.execPath, args: ['-e', 'setInterval(()=>{},1000)'], cwd: cwd(), cols: 80, rows: 24, owner });
  const a1 = await mk('a1', 's1'); const a2 = await mk('a2', 's1'); await mk('b1', 's2');
  assert.equal(m.size, 3);
  const gone = exitWithin(Promise.all([new Promise<void>((r) => a1.onExit(() => r())), new Promise<void>((r) => a2.onExit(() => r()))]));
  m.killAllFor('s1');
  await gone;
  assert.equal(m.has('a1'), false); assert.equal(m.has('a2'), false);
  assert.equal(m.size, 1);                      // s2 的 b1 存活
  m.killAllFor('s2');
  assert.equal(m.size, 0);
});

test('id 撞名 throw', async () => {
  const m = new PtyManager();
  const o = { ...ECHO('a'), cwd: cwd(), cols: 80, rows: 24, owner: 's1' };
  await m.spawn('dup', o);
  await assert.rejects(() => m.spawn('dup', o), /pty id exists/);
  m.killAllFor('s1');
});

/* ---------- Task 10:远程分支(spec §4/§8)——SshPtySession 假 handle 锚 + spawn 路由 ---------- */

/** 假 PtyStreamHandle(ssh2 channel 壳):六面记账(writes/resizes/kills/rows)+ exited 手动落定
 *  ——SshPtySession 转发断言与退出链的注入缝。channel.setWindow 记 (rows,cols)(RawChannel.openPty
 *  的 resize 闭包同参序:handle.resize(cols,rows) → setWindow(rows,cols,0,0))。 */
function fakeHandle(): PtyStreamHandle & {
  writes: string[];
  windows: Array<{ rows: number; cols: number }>;
  kills: string[];
  dataCbs: Array<(c: Buffer) => void>;
  resolveExit(code: number | null): void;
} {
  const writes: string[] = [];
  const windows: Array<{ rows: number; cols: number }> = [];
  const kills: string[] = [];
  const dataCbs: Array<(c: Buffer) => void> = [];
  let exitOk: ((r: { exitCode: number | null; signal?: string }) => void) | undefined;
  const exited = new Promise<{ exitCode: number | null; signal?: string }>((ok) => { exitOk = ok; });
  const channel = {
    write(data: string): void { writes.push(data); },
    setWindow(rows: number, cols: number): void { windows.push({ rows, cols }); },
    on(event: string, cb: (c: Buffer) => void): void {
      if (event === 'data') dataCbs.push(cb);
    },
  } as unknown as ssh2.ClientChannel;
  return {
    channel,
    exited,
    kill: (signal?: string) => { kills.push(signal ?? 'SIGKILL'); },
    resize: (cols: number, rows: number) => { (channel as unknown as { setWindow(r: number, c: number): void }).setWindow(rows, cols); },
    writes,
    windows,
    kills,
    dataCbs,
    resolveExit: (code) => exitOk!({ exitCode: code }),
  };
}

test('SshPtySession 六面转发:write/resize/kill/replay/onData/onExit(假 handle 逐面记账)', async () => {
  const h = fakeHandle();
  const s = new SshPtySession('r1', h, () => { /* 注销记账在 manager 锚 */ }, 24, 'SEED-HIST');
  const got = new Promise<string>((r) => { let acc = ''; s.onData((d) => { acc += d; }); s.onExit(() => r(acc)); });
  const exitCode = exitWithin(new Promise<number>((r) => s.onExit((c) => r(c))));

  // write → channel.write 直通;CPR 应答形态照常识别(回放剥除)
  s.write('ls\r');
  assert.deepEqual(h.writes, ['ls\r'], 'write 转发通道 stdin');

  // resize → handle.resize → setWindow(rows,cols)(RawChannel 同参序)
  s.resize(120, 40);
  assert.deepEqual(h.windows, [{ rows: 40, cols: 120 }], 'resize 落 setWindow(rows,cols)');

  // onData → 通道 data 事件泵入(环形缓冲+订阅;订阅断言在 exit 落定后收口——got 以 exit 为界)
  h.dataCbs.forEach((cb) => cb(Buffer.from('remote-out', 'utf8')));

  // replay = 回种历史 + 环形缓冲尾部(语义与本地逐字节同)
  assert.ok(s.replay().startsWith('SEED-HIST\r\n'), '回种历史在前');
  assert.ok(s.replay().includes('remote-out'), '实时环随后');

  // kill → handle.kill(缺省 SIGKILL);幂等(二次 kill 不再转发);注销由调用方锚验证
  s.kill();
  s.kill();
  assert.deepEqual(h.kills, ['SIGKILL'], 'kill 转发且幂等');

  // exit → handle.exited 落定 → onExit(exitCode) + 死会话 write/resize 静默
  h.resolveExit(0);
  assert.equal(await exitCode, 0, '退出码经 exited promise 送达');
  assert.equal((await got).includes('remote-out'), true, '输出经 pump 达订阅');
  h.writes.length = 0;
  s.write('after-exit');
  s.resize(1, 1);
  assert.deepEqual(h.writes, [], '死会话 write 静默');
  assert.deepEqual(h.windows, [{ rows: 40, cols: 120 }], '死会话 resize 静默');
  assert.equal(s.replay().includes('remote-out'), true, 'exit 后 replay 仍可读(落盘消费)');
});

test('SshPtySession exitCode=null(通道 close 未带 exit)按 0 报', async () => {
  const h = fakeHandle();
  const s = new SshPtySession('r2', h, () => {}, 24);
  const exitCode = new Promise<number>((r) => s.onExit((c) => r(c)));
  h.resolveExit(null);
  assert.equal(await exitCode, 0, '通道 close 无 exit 形态按 0(GUI 只判退场)');
});

test('PtyManager.spawn 远程分支:ssh:// cwd 走注入工厂(工厂收 cwd+dims),注册表/owner/killAllFor 全复用', async () => {
  const m = new PtyManager();
  const calls: Array<{ cwd: string; dims: { cols: number; rows: number } }> = [];
  const h = fakeHandle();
  m.setRemotePtyFactory(async (cwdArg, dims) => {
    calls.push({ cwd: cwdArg, dims });
    return h;
  });
  const s = await m.spawn('rp1', { file: 'bash', args: [], cwd: 'ssh://h1/home/u/proj', cols: 100, rows: 30, owner: 'j1', seed: '' });
  assert.deepEqual(calls, [{ cwd: 'ssh://h1/home/u/proj', dims: { cols: 100, rows: 30 } }], '工厂收 cwd URI 与初始窗面');
  assert.equal(m.has('rp1'), true, '远程会话入注册表');
  assert.equal(m.ownerOf('rp1'), 'j1', 'owner 锚照常(killAllFor/G8e 校验面复用)');
  assert.ok(s instanceof SshPtySession, '产出 SshPtySession');

  // 回放/清杀面全复用:replaysFor 收存 → killAllFor 杀(handle.kill 记账)→ 注销
  assert.deepEqual(m.replaysFor('j1').map((r) => r.id), ['rp1'], '回放收集面覆盖远程条目');
  m.killAllFor('j1');
  assert.equal(h.kills.length, 1, '远程条目经 handle.kill 清杀');
  assert.equal(m.has('rp1'), false, 'kill 同步注销');
  assert.equal(m.size, 0);
});

test('PtyManager.spawn 远程分支:工厂缺席/未连接(工厂 throw)/撞名 在途兜底三路报错', async () => {
  const m = new PtyManager();
  // 工厂缺席
  await assert.rejects(
    () => m.spawn('rx1', { file: 'bash', args: [], cwd: 'ssh://h1/x', cols: 80, rows: 24, owner: 'j' }),
    /Remote terminal is unavailable: remote-directory terminals are not supported in this deployment/,
  );
  // 工厂 throw(未连接语义)原样上抛(allocPty 400 透出)
  m.setRemotePtyFactory(async () => { throw new Error('远程主机未连接(h1):请先连接后再打开远程终端'); });
  await assert.rejects(
    () => m.spawn('rx2', { file: 'bash', args: [], cwd: 'ssh://h1/x', cols: 80, rows: 24, owner: 'j' }),
    /远程主机未连接/,
  );
  // 撞名仍 throw(远程分支同守卫)
  m.setRemotePtyFactory(async () => fakeHandle());
  await m.spawn('rx3', { file: 'bash', args: [], cwd: 'ssh://h1/x', cols: 80, rows: 24, owner: 'j' });
  await assert.rejects(() => m.spawn('rx3', { file: 'bash', args: [], cwd: 'ssh://h1/x', cols: 80, rows: 24, owner: 'j' }), /pty id exists/);
  m.killAllFor('j');
});

/** handleAppPtyAlloc 假 io(readJson 注入解析体;send 捕获;真 PtyManager 挂工厂探针)。 */
function fakeIo(ptyManager: PtyManager, body: unknown): { io: PtyHandlerIo; sent: Array<{ status: number; body: object }> } {
  const sent: Array<{ status: number; body: object }> = [];
  return {
    io: {
      send: (_res, status, b) => { sent.push({ status, body: b }); },
      readJson: async () => ({ ok: true, body }),
      sessionFor: () => undefined,
      ptyManager,
      nextPtyId: () => 'pty-t-app-1',
    },
    sent,
  };
}

test('App 级远程 400:root=ssh:// 形态 →「App 级终端暂不支持远程目录」,工厂零调用(v1 仅本地)', async () => {
  const m = new PtyManager();
  let factoryCalls = 0;
  m.setRemotePtyFactory(async () => { factoryCalls += 1; return fakeHandle(); });
  const { io, sent } = fakeIo(m, { root: 'ssh://h1/home/u/proj', cols: 80, rows: 24 });
  await handleAppPtyAlloc(io, null as unknown as http.IncomingMessage, null as unknown as http.ServerResponse);
  assert.deepEqual(sent, [{ status: 400, body: { error: 'App-level terminal does not support remote directories yet — open a terminal inside a session of the remote workspace' } }]);
  assert.equal(factoryCalls, 0, 'App 级远程在校验层即拒,不触达工厂');
  // 本地 root 对照:resolve 放行走真 spawn(200 {ptyId})——App 级本地语义零变化;随后清杀防孤儿壳
  const local = fakeIo(m, { root: os.tmpdir(), cols: 80, rows: 24 });
  await handleAppPtyAlloc(local.io, null as unknown as http.IncomingMessage, null as unknown as http.ServerResponse);
  assert.equal(local.sent.length, 1);
  assert.equal(local.sent[0]!.status, 200, '本地 root 照常分配');
  assert.ok(typeof (local.sent[0]!.body as { ptyId?: unknown }).ptyId === 'string', '回执 ptyId');
  m.killAllFor('@app'); // 清杀真壳(conpty/bash),守 pty 文件串行纪律
});

/** conpty 收链竞速兜底(2026-10-31 技术债轮):并发负载下 node-pty 的 conhost 宿主偶发迟滞,
 *  测试子进程事件循环被 pty 套接字拖住不退——--test 模式 runner 永等子进程(--test-force-exit
 *  也不触发:run 未达完成态),整批跑卡死。装载即武装 60s 强退定时器(本文件断言窗 ~10s,余量 6 倍;
 *  不依赖 after 钩子可达——事件循环被拖死时钩子链也可能不达),结果面早已流式上报 */
setTimeout(() => process.exit(0), 60_000);
