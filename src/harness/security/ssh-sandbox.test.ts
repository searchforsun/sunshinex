/**
 * SshBackend 测试(任务 5,spec 2026-11-24 远程工作区 SSH §7):RemoteChannel 内存假件注入,
 * 不经真 ssh。覆盖简报 Step 1 全部断言点:
 * - exec 正常聚合(stdout/stderr/exit 回放 → ExecResult)
 * - runSignal 先置 aborted → 不拉起命令直接 fail EXEC_ABORTED;在途中止 → execKill 收割落 EXEC_ABORTED;
 *   转后台后中止不追杀(D5 裁定对齐)
 * - 超时转后台:ok{timedOut:true, execId} 且通道未收到级 timeoutMs(后端自管计时裁定)
 * - 超时非转后台:execKill(SIGKILL) 收割 → fail EXEC_TIMEOUT
 * - readFile utf8 往返;writeFile 对假 sftp 表断言逐级 mkdir;listFiles 嵌套假件 glob 过滤
 * - runSignal 面外窥(setRunSignal/currentRunSignal)
 * - 对齐断言:同一输入下 SshBackend 与 ProcessSandbox 的 ExecResult 形状逐字段一致(本地 sandbox 真跑对照)
 * 假件契约:与 RawChannel(connection-pool.ts)同形——sftpWrite 含父目录逐级 mkdir、execKill 对
 * 挂起记录落 {exitCode:137, aborted:true}(SIGKILL 惯例码)、execWait 可多挂(转后台后调用侧继续收口)。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { ProcessSandbox } from './sandbox';
import { SshBackend } from './ssh-sandbox';
import type { RemoteChannel, PtyStreamHandle } from '../../types';

/* ---------- channel 内存假件(RawChannel 契约同形,行为可脚本化) ---------- */

interface FakeStep {
  stdout?: string;
  stderr?: string;
  exit?: number;
  /** 真=通道挂起不退出(供超时/中止路径测试;execKill 到达才终结) */
  hang?: boolean;
}

interface FakeExecRec {
  step: FakeStep;
  waiters: Set<(stream: 'stdout' | 'stderr', chunk: string) => void>;
  pending: Array<{ ok: (r: { exitCode: number; aborted?: boolean }) => void; no: (e: Error) => void }>;
  settle?: { exitCode: number; aborted?: boolean };
}

class FakeChannel implements RemoteChannel {
  seq = 0;
  steps: FakeStep[] = [];
  /** execStart 收到的实参留痕(cwd/timeoutMs 透传断言用) */
  started: Array<{ cmd: string; cwd: string; timeoutMs?: number }> = [];
  killed: Array<{ execId: string; signal?: string }> = [];
  files = new Map<string, Buffer>();
  dirs = new Set<string>(['/']);
  /** sftpWrite 触发的 mkdir 调用序(自顶向下,逐级断言用) */
  mkdirCalls: string[] = [];
  private readonly records = new Map<string, FakeExecRec>();

  async execStart(params: { cmd: string; cwd: string; env?: Record<string, string>; timeoutMs?: number }): Promise<{ execId: string }> {
    this.started.push({
      cmd: params.cmd,
      cwd: params.cwd,
      ...(params.timeoutMs !== undefined ? { timeoutMs: params.timeoutMs } : {}),
    });
    const id = `x-${++this.seq}`;
    const step = this.steps.shift() ?? { exit: 0 };
    this.records.set(id, { step, waiters: new Set(), pending: [], settle: undefined });
    if (!step.hang) {
      // 自动回放:宏任务投递,让 backend.exec 的 execWait 先挂上(微任务先于宏任务)
      setTimeout(() => this.deliver(id), 0);
    }
    return { execId: id };
  }

  async execWait(execId: string, onStream?: (stream: 'stdout' | 'stderr', chunk: string) => void): Promise<{ exitCode: number; aborted?: boolean }> {
    const rec = this.records.get(execId);
    if (rec === undefined) throw new Error(`未知 execId:${execId}`);
    if (rec.settle !== undefined) return rec.settle;
    return new Promise((ok, no) => {
      rec.pending.push({ ok, no });
      if (onStream !== undefined) rec.waiters.add(onStream);
    });
  }

  async execKill(execId: string, signal?: string): Promise<void> {
    const rec = this.records.get(execId);
    if (rec === undefined || rec.settle !== undefined) return; // 已终结:幂等(RawChannel 同形)
    this.killed.push({ execId, ...(signal !== undefined ? { signal } : {}) });
    this.settleRec(execId, { exitCode: 137, aborted: true }); // 无 exit 码记录时 SIGKILL→137(RawChannel 同码)
  }

  async sftpRead(p: string): Promise<Buffer> {
    const f = this.files.get(p);
    if (f === undefined) throw new Error(`远程读文件失败(${p}):no such file`);
    return Buffer.from(f);
  }

  async sftpWrite(p: string, content: Buffer): Promise<void> {
    // RawChannel 契约同形:父目录逐级 mkdir(记序供断言);假件故意不自动建——逼真路径被测到
    const sep = p.lastIndexOf('/');
    if (sep > 0) {
      const chain: string[] = [];
      let cur = p.slice(0, sep);
      while (cur.length > 0 && cur !== '/') {
        chain.unshift(cur);
        const i = cur.lastIndexOf('/');
        if (i <= 0) break;
        cur = cur.slice(0, i);
      }
      for (const d of chain) {
        this.mkdirCalls.push(d);
        this.dirs.add(d);
      }
    }
    this.files.set(p, Buffer.from(content));
  }

  async sftpStat(p: string): Promise<{ isDirectory: boolean } | null> {
    if (this.dirs.has(p)) return { isDirectory: true };
    if (this.files.has(p)) return { isDirectory: false };
    return null;
  }

  async sftpReaddir(p: string): Promise<string[]> {
    if (!this.dirs.has(p)) throw new Error(`远程读目录失败(${p}):no such dir`);
    const names = new Set<string>();
    const prefix = p === '/' ? '/' : `${p}/`;
    for (const f of this.files.keys()) {
      if (f.startsWith(prefix)) names.add(f.slice(prefix.length).split('/')[0]!);
    }
    for (const d of this.dirs) {
      if (d !== '/' && d.startsWith(prefix)) names.add(d.slice(prefix.length).split('/')[0]!);
    }
    return [...names];
  }

  async sftpUnlink(p: string): Promise<void> {
    this.files.delete(p);
  }

  async openPty(_opts: { cwd: string; cols: number; rows: number }): Promise<PtyStreamHandle> {
    throw new Error('夹具不实现 pty');
  }

  close(): void {}

  /** 测试驱动:手动回放一步脚本(挂起记录的收口由 execKill/本方法承担) */
  deliver(execId: string): void {
    const rec = this.records.get(execId);
    if (rec === undefined || rec.settle !== undefined) return;
    if (rec.step.stdout !== undefined) for (const w of rec.waiters) w('stdout', rec.step.stdout);
    if (rec.step.stderr !== undefined) for (const w of rec.waiters) w('stderr', rec.step.stderr);
    this.settleRec(execId, { exitCode: rec.step.exit ?? 0 });
  }

  private settleRec(execId: string, r: { exitCode: number; aborted?: boolean }): void {
    const rec = this.records.get(execId);
    if (rec === undefined || rec.settle !== undefined) return;
    rec.settle = r;
    for (const p of rec.pending) p.ok(r);
    rec.pending = [];
    rec.waiters.clear();
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((ok) => setTimeout(ok, ms));
}

/* ---------- exec ---------- */

test('exec 正常聚合:stdout/stderr 回放与 exit 码落 ExecResult,cwd 透传', async () => {
  const ch = new FakeChannel();
  ch.steps.push({ stdout: 'hello\n', stderr: 'warn\n', exit: 0 });
  const sb = new SshBackend(ch);
  const r = await sb.exec('echo hello', { cwd: '/work' });
  assert.equal(r.ok, true);
  assert.ok(r.ok);
  assert.deepEqual(r.value, { exitCode: 0, stdout: 'hello\n', stderr: 'warn\n', timedOut: false });
  assert.deepEqual(ch.started, [{ cmd: 'echo hello', cwd: '/work' }], 'execStart 收到 cmd+cwd,不带通道级 timeoutMs');
});

test('exec 缺 cwd 缺省 .(远程 root 即 cwd,调用方必传的兜底)', async () => {
  const ch = new FakeChannel();
  const sb = new SshBackend(ch);
  await sb.exec('pwd');
  assert.equal(ch.started[0]!.cwd, '.');
});

test('exec 非零退出:fail EXEC_FAILED,message 取 stderr(ProcessSandbox 同面)', async () => {
  const ch = new FakeChannel();
  ch.steps.push({ stdout: '', stderr: 'boom\n', exit: 3 });
  const sb = new SshBackend(ch);
  const r = await sb.exec('bad', { cwd: '/work' });
  assert.equal(r.ok, false);
  assert.ok(!r.ok);
  assert.equal(r.error.code, 'EXEC_FAILED');
  assert.equal(r.error.message, 'boom\n');
});

test('exec 非零退出且 stderr 空:fail EXEC_FAILED 带 exit code 文案(ProcessSandbox 同面)', async () => {
  const ch = new FakeChannel();
  ch.steps.push({ exit: 7 });
  const sb = new SshBackend(ch);
  const r = await sb.exec('bad7', { cwd: '/work' });
  assert.equal(r.ok, false);
  assert.ok(!r.ok);
  assert.equal(r.error.code, 'EXEC_FAILED');
  assert.equal(r.error.message, 'command failed with exit code 7');
});

test('wrap(Landlock 前缀)显式拒 NOT_SUPPORTED,不静默放行、不启动命令', async () => {
  const ch = new FakeChannel();
  const sb = new SshBackend(ch);
  const r = await sb.exec('ls', { cwd: '/work', wrap: { file: '/usr/bin/landlock-launch', args: [] } });
  assert.equal(r.ok, false);
  assert.ok(!r.ok);
  assert.equal(r.error.code, 'NOT_SUPPORTED');
  assert.match(r.error.message, /landlock wrap/);
  assert.equal(ch.started.length, 0, '被拒的命令不得启动');
});

/* ---------- runSignal 面 ---------- */

test('runSignal 先置 aborted:命令不启动直接 EXEC_ABORTED(ProcessSandbox 同语义)', async () => {
  const ch = new FakeChannel();
  const sb = new SshBackend(ch);
  const ac = new AbortController();
  sb.setRunSignal(ac.signal);
  ac.abort();
  const r = await sb.exec('sleep 5', { cwd: '/work' });
  assert.equal(r.ok, false);
  assert.ok(!r.ok);
  assert.equal(r.error.code, 'EXEC_ABORTED');
  assert.equal(r.error.message, 'aborted by user');
  assert.equal(ch.started.length, 0, '已中止的 run 不得拉起命令');
});

test('在途中止:execKill(SIGKILL) 收割挂起命令,落 EXEC_ABORTED', async () => {
  const ch = new FakeChannel();
  ch.steps.push({ hang: true });
  const sb = new SshBackend(ch);
  const ac = new AbortController();
  sb.setRunSignal(ac.signal);
  const p = sb.exec('long task', { cwd: '/work' });
  await sleep(20); // 等 execWait 挂上
  ac.abort();
  const r = await p;
  assert.equal(r.ok, false);
  assert.ok(!r.ok);
  assert.equal(r.error.code, 'EXEC_ABORTED');
  assert.deepEqual(ch.killed.map((k) => k.signal), ['SIGKILL']);
});

test('runSignal 面外窥:currentRunSignal 初空/装入/清空(ProcessSandbox 同面)', () => {
  const ch = new FakeChannel();
  const sb = new SshBackend(ch);
  assert.equal(sb.currentRunSignal, undefined);
  const ac = new AbortController();
  sb.setRunSignal(ac.signal);
  assert.equal(sb.currentRunSignal, ac.signal);
  sb.setRunSignal(undefined);
  assert.equal(sb.currentRunSignal, undefined);
});

test('构造函数注入 runSignal 与 setRunSignal 同面', () => {
  const ch = new FakeChannel();
  const ac = new AbortController();
  const sb = new SshBackend(ch, ac.signal);
  assert.equal(sb.currentRunSignal, ac.signal);
});

/* ---------- 超时语义 ---------- */

test('超时转后台:到点不杀,ok{timedOut:true, execId};通道未收通道级 timeoutMs(自管计时裁定)', async () => {
  const ch = new FakeChannel();
  ch.steps.push({ hang: true });
  const sb = new SshBackend(ch);
  const r = await sb.exec('long task', { cwd: '/work', timeoutMs: 60, timeoutToBackground: true });
  assert.equal(r.ok, true);
  assert.ok(r.ok);
  assert.equal(r.value.timedOut, true);
  assert.equal(r.value.exitCode, 0);
  assert.match(r.value.execId!, /^x-\d+$/);
  assert.equal(r.value.child, undefined, '远程形态无本机 child');
  assert.equal(ch.started[0]!.timeoutMs, undefined, '通道级 timeout 会在远端杀进程,与到点不杀冲突——后端自管');
  assert.equal(ch.killed.length, 0, '转后台不得杀进程');
});

test('转后台后由调用侧 waitBackground 收口:execKill 后拿 {exitCode, aborted}', async () => {
  const ch = new FakeChannel();
  ch.steps.push({ hang: true });
  const sb = new SshBackend(ch);
  const r = await sb.exec('long task', { cwd: '/work', timeoutMs: 60, timeoutToBackground: true });
  assert.ok(r.ok);
  const execId = r.ok ? r.value.execId! : '';
  const wp = sb.waitBackground(execId);
  await ch.execKill(execId, 'SIGTERM'); // 后台账本收割语义
  const w = await wp;
  assert.deepEqual(w, { exitCode: 137, aborted: true });
});

test('转后台后 run 中止不追杀(ProcessSandbox D5 同裁定)', async () => {
  const ch = new FakeChannel();
  ch.steps.push({ hang: true });
  const sb = new SshBackend(ch);
  const ac = new AbortController();
  sb.setRunSignal(ac.signal);
  const r = await sb.exec('long task', { cwd: '/work', timeoutMs: 60, timeoutToBackground: true });
  assert.ok(r.ok);
  await sleep(20);
  ac.abort();
  await sleep(20);
  assert.equal(ch.killed.length, 0, '已转后台的进程独立于 run 存活,不追杀');
});

test('insert 让路:promote pending 提前转后台(execId, backgroundedBy=insert),不杀进程', async () => {
  const ch = new FakeChannel();
  ch.steps.push({ hang: true });
  const sb = new SshBackend(ch);
  let pending = false;
  const listeners = new Set<() => void>();
  const gate = {
    pending: () => pending,
    subscribe: (fn: () => void) => {
      listeners.add(fn);
      return () => {
        listeners.delete(fn);
      };
    },
  };
  const p = sb.exec('long task', { cwd: '/work', timeoutMs: 60_000, promote: gate });
  await sleep(20);
  pending = true;
  for (const fn of [...listeners]) fn();
  const r = await p;
  assert.equal(r.ok, true);
  assert.ok(r.ok);
  assert.equal(r.value.timedOut, true);
  assert.equal(r.value.backgroundedBy, 'insert');
  assert.match(r.value.execId!, /^x-\d+$/);
  assert.equal(ch.killed.length, 0, '插入转后台不得杀远端进程');
});

test('超时非转后台:execKill(SIGKILL) 收割,fail EXEC_TIMEOUT', async () => {
  const ch = new FakeChannel();
  ch.steps.push({ hang: true });
  const sb = new SshBackend(ch);
  const t0 = Date.now();
  const r = await sb.exec('sleep long', { cwd: '/work', timeoutMs: 60 });
  assert.ok(Date.now() - t0 < 5000, '超时应秒级落,不盲等');
  assert.equal(r.ok, false);
  assert.ok(!r.ok);
  assert.equal(r.error.code, 'EXEC_TIMEOUT');
  assert.equal(r.error.message, 'command timed out: sleep long');
  assert.deepEqual(ch.killed.map((k) => k.signal), ['SIGKILL'], '对齐 ProcessSandbox 超时杀语义');
});

/* ---------- 文件面 ---------- */

test('readFile:sftpRead utf8 解码为串(中文往返);缺档按通道原始错误抛出', async () => {
  const ch = new FakeChannel();
  ch.files.set('/work/笔记.md', Buffer.from('# 内容 ✓\n', 'utf8'));
  const sb = new SshBackend(ch);
  assert.equal(await sb.readFile('/work/笔记.md'), '# 内容 ✓\n');
  await assert.rejects(() => sb.readFile('/work/缺档.md'), /远程读文件失败/);
});

test('writeFile:经通道 sftpWrite 逐级 mkdir(假表断言)+ utf8 内容', async () => {
  const ch = new FakeChannel();
  const sb = new SshBackend(ch);
  await sb.writeFile('/work/a/b/c.txt', '内容 ✓');
  assert.deepEqual(ch.mkdirCalls, ['/work', '/work/a', '/work/a/b'], '父目录自顶向下逐级 mkdir');
  assert.ok(ch.dirs.has('/work/a/b'));
  assert.equal(ch.files.get('/work/a/b/c.txt')!.toString('utf8'), '内容 ✓');
});

test('文件三面 canonical root URI 翻译(2026-12-07 实机缺陷根修):ssh:// 形态拆远端 path 段,非 URI 原样', async () => {
  const ch = new FakeChannel();
  const sb = new SshBackend(ch);
  // write:URI 形态落到远端绝对路径(缺陷现场=原样透传时 SFTP 在 home 下建字面 `ssh:/…` 目录)
  await sb.writeFile('ssh://h1/root/hello-remote.txt', 'remote-ok');
  assert.ok(ch.files.has('/root/hello-remote.txt'), '写面按远端绝对路径落盘');
  assert.ok(!ch.files.has('ssh:/h1/root/hello-remote.txt'), '不得出现字面 ssh:/ 目录');
  // read:同译(写读往返)
  assert.equal(await sb.readFile('ssh://h1/root/hello-remote.txt'), 'remote-ok');
  // listFiles:root=URI 同译(sftpStat 收到远端绝对路径)
  ch.dirs.add('/root');
  const out = await sb.listFiles('ssh://h1/root', '*');
  assert.deepEqual(out, ['hello-remote.txt']);
  // 非 ssh:// 形态原样(exec cwd 同款兜底口径)
  await sb.writeFile('/plain/f.txt', 'x');
  assert.ok(ch.files.has('/plain/f.txt'));
});

test('惰性通道源(2026-12-07 用户裁定「断连不拦会话」):函数源逐调用取通道,取数失败 EXEC_FAILED 透出', async () => {
  const ch = new FakeChannel();
  let calls = 0;
  const sb = new SshBackend(async () => {
    calls++;
    return ch;
  });
  const r = await sb.exec('echo x', { cwd: '/x' });
  assert.equal(r.ok, true);
  await sb.writeFile('/f.txt', 'a');
  assert.equal(calls, 2, '每次操作经源取通道');
  // 源拒绝=操作面中文失败(断连且重连拒绝场景)
  const failing = new SshBackend(async () => {
    throw new Error('远程主机未连接(off):远程已断开');
  });
  const r2 = await failing.exec('echo y', { cwd: '/x' });
  assert.ok(!r2.ok && /远程主机未连接/.test(r2.error.message));
});

test('listFiles:递归枚举 + glob 分段过滤 + node_modules/.git/dist 跳过(相对路径 / 分隔)', async () => {
  const ch = new FakeChannel();
  for (const f of ['/proj/a.ts', '/proj/sub/b.ts', '/proj/sub/deep/c.ts', '/proj/readme.md', '/proj/node_modules/n.ts', '/proj/.git/g.ts', '/proj/dist/d.ts']) {
    ch.files.set(f, Buffer.from(''));
  }
  ch.dirs.add('/proj');
  ch.dirs.add('/proj/sub');
  ch.dirs.add('/proj/sub/deep');
  ch.dirs.add('/proj/node_modules');
  ch.dirs.add('/proj/.git');
  ch.dirs.add('/proj/dist');
  const sb = new SshBackend(ch);
  assert.deepEqual(
    (await sb.listFiles('/proj', '**/*.ts')).sort(),
    ['a.ts', 'sub/b.ts', 'sub/deep/c.ts'],
    '双星斜杠跨零或多段',
  );
  assert.deepEqual(await sb.listFiles('/proj', '*.ts'), ['a.ts'], '单星不跨段');
  assert.deepEqual(await sb.listFiles('/proj', 'sub/*.ts'), ['sub/b.ts'], '带前缀分段匹配');
});

test('listFiles:root 缺档/非目录按错误抛出(ProcessSandbox ENOENT 同面)', async () => {
  const ch = new FakeChannel();
  ch.files.set('/proj/file.txt', Buffer.from(''));
  const sb = new SshBackend(ch);
  await assert.rejects(() => sb.listFiles('/nope', '**/*'), /remote directory does not exist/);
  await assert.rejects(() => sb.listFiles('/proj/file.txt', '**/*'), /remote path is not a directory/);
});

/* ---------- 对齐断言:同一输入下与 ProcessSandbox 的 ExecResult 形状逐字段一致 ---------- */

test('对齐:正常成功 ExecResult 形状与取值逐字段一致(本地 sandbox 真跑对照)', async () => {
  const local = new ProcessSandbox();
  const ch = new FakeChannel();
  ch.steps.push({ stdout: 'hello-align\n', stderr: '', exit: 0 });
  const remote = new SshBackend(ch);
  const [lr, rr] = await Promise.all([local.exec('echo hello-align'), remote.exec('echo hello-align', { cwd: '/work' })]);
  assert.ok(lr.ok);
  assert.ok(rr.ok);
  assert.deepEqual(
    Object.keys(rr.value).sort(),
    Object.keys(lr.value).sort(),
    'ok 形状键集一致:{exitCode,stdout,stderr,timedOut}',
  );
  assert.deepEqual(rr.value, { exitCode: 0, stdout: 'hello-align\n', stderr: '', timedOut: false });
  assert.equal(lr.value.stdout, 'hello-align\n');
});

test('对齐:非零失败 EXEC_FAILED 码与 stderr 消息逐字段一致', async () => {
  const local = new ProcessSandbox();
  const ch = new FakeChannel();
  ch.steps.push({ stderr: 'boom-align\n', exit: 3 });
  const remote = new SshBackend(ch);
  const [lr, rr] = await Promise.all([
    local.exec('echo boom-align >&2; exit 3'),
    remote.exec('echo boom-align >&2; exit 3', { cwd: '/work' }),
  ]);
  assert.ok(!lr.ok);
  assert.ok(!rr.ok);
  assert.equal(rr.error.code, lr.error.code, 'EXEC_FAILED 同码');
  assert.equal(rr.error.message, lr.error.message, 'stderr 非空时消息原文一致');
  assert.equal(rr.error.message, 'boom-align\n');
});

test('对齐:超时转后台形状——child(本机句柄)↔execId(远程句柄)互为等价物,余键一致', async () => {
  const local = new ProcessSandbox();
  const ch = new FakeChannel();
  ch.steps.push({ hang: true });
  const remote = new SshBackend(ch);
  const [lr, rr] = await Promise.all([
    local.exec('sleep 2', { timeoutMs: 250, timeoutToBackground: true }),
    remote.exec('sleep 2', { timeoutMs: 250, timeoutToBackground: true, cwd: '/work' }),
  ]);
  assert.ok(lr.ok);
  assert.ok(rr.ok);
  assert.equal(lr.value.timedOut, true);
  assert.equal(rr.value.timedOut, true);
  assert.equal(rr.value.exitCode, lr.value.exitCode);
  assert.deepEqual(
    Object.keys(rr.value).filter((k) => k !== 'execId').sort(),
    Object.keys(lr.value).filter((k) => k !== 'child').sort(),
    '裁定:child↔execId 互为远程形态等价物,其余键逐字段一致',
  );
  assert.equal(typeof rr.value.execId, 'string');
  assert.equal(typeof lr.value.child?.pid, 'number');
  // 清理:收割本地 sleep(后台任务按设计独立于测试存活,不收即泄漏进程)
  if (lr.value.child?.pid !== undefined) local.killBackground(lr.value.child.pid);
});

test('对齐:listFiles 同输入输出一致(真实临时目录 ↔ 同构假树,漂移把守)', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ssh-sb-align-'));
  try {
    fs.mkdirSync(path.join(tmp, 'sub', 'deep'), { recursive: true });
    fs.mkdirSync(path.join(tmp, 'node_modules'), { recursive: true });
    fs.mkdirSync(path.join(tmp, '.git'), { recursive: true });
    fs.mkdirSync(path.join(tmp, 'dist'), { recursive: true });
    for (const rel of ['a.ts', 'sub/b.ts', 'sub/deep/c.ts', 'readme.md', 'node_modules/n.ts', '.git/g.ts', 'dist/d.ts']) {
      fs.writeFileSync(path.join(tmp, ...rel.split('/')), '', 'utf8');
    }
    const local = new ProcessSandbox();
    const ch = new FakeChannel();
    for (const f of ['/proj/a.ts', '/proj/sub/b.ts', '/proj/sub/deep/c.ts', '/proj/readme.md', '/proj/node_modules/n.ts', '/proj/.git/g.ts', '/proj/dist/d.ts']) {
      ch.files.set(f, Buffer.from(''));
    }
    for (const d of ['/proj', '/proj/sub', '/proj/sub/deep', '/proj/node_modules', '/proj/.git', '/proj/dist']) ch.dirs.add(d);
    const remote = new SshBackend(ch);
    const localOut = (await local.listFiles(tmp, '**/*.ts')).sort();
    const remoteOut = (await remote.listFiles('/proj', '**/*.ts')).sort();
    assert.deepEqual(remoteOut, localOut);
    assert.deepEqual(remoteOut, ['a.ts', 'sub/b.ts', 'sub/deep/c.ts']);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

/* ---------- Task 8 降级面:readFileBuffer 二进制面 + 缺档 ENOENT 归一 ---------- */

test('readFileBuffer:二进制字节往返(图片直读承载——readFile 的 utf8 串装不下二进制)', async () => {
  const ch = new FakeChannel();
  const bytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0xff, 0x00, 0xfe, 0x7f]);
  ch.files.set('/proj/img.png', bytes);
  const out = await new SshBackend(ch).readFileBuffer('/proj/img.png');
  assert.ok(out.equals(bytes), '字节级往返(不经 utf8 解码)');
});

test('readFile/readFileBuffer 缺档归一 code ENOENT(T5 审查携带:edit 缺档特判依赖 err.code)', async () => {
  const b = new SshBackend(new FakeChannel());
  await assert.rejects(
    () => b.readFile('/proj/missing.txt'),
    (e: unknown) => (e as NodeJS.ErrnoException).code === 'ENOENT',
  );
  await assert.rejects(
    () => b.readFileBuffer('/proj/missing.bin'),
    (e: unknown) => (e as NodeJS.ErrnoException).code === 'ENOENT',
  );
});
