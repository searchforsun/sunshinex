/**
 * Harness 执行后端注入测试(Task 6,简报 Step 1②):`new Harness({root:'ssh://t1/x', backend:
 * new SshBackend(fakeChannel)})` → harness.sandbox.name==='ssh',exec/readFile/writeFile/listFiles
 * 四件经 fakeChannel 断言;本地 root 对照组(`new Harness({root: tmp})`)零变化——sandbox 落
 * ProcessSandbox(name==='process')。安全判界不变量:SafetyChain 仍绑本地 root 字符串(简报 Interfaces
 * 裁定,链 base 不动)。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { Harness } from './index';
import { ProcessSandbox } from './security/sandbox';
import { SshBackend } from './security/ssh-sandbox';
import type { RemoteChannel } from '../serve/remote/connection-pool';

/** 假通道:exec 面回放固定 stdout/exit;sftp 面内存文件表+目录表;记录调用(四件断言面)。 */
function fakeChannel(opts: { stdout?: string; files?: Record<string, string>; dirs?: string[]; listings?: Record<string, string[]> } = {}): RemoteChannel & {
  execStarts: Array<{ cmd: string; cwd: string }>;
  sftpWrites: string[];
  sftpReads: string[];
  killed: Array<{ execId: string; signal?: string }>;
} {
  const files = new Map<string, string>(Object.entries(opts.files ?? {}));
  const dirs = new Set(opts.dirs ?? []);
  const listings = opts.listings ?? {};
  const execStarts: Array<{ cmd: string; cwd: string }> = [];
  const sftpWrites: string[] = [];
  const sftpReads: string[] = [];
  const killed: Array<{ execId: string; signal?: string }> = [];
  return {
    execStarts,
    sftpWrites,
    sftpReads,
    killed,
    async execStart(p) {
      execStarts.push({ cmd: p.cmd, cwd: p.cwd });
      return { execId: 'x-1' };
    },
    async execWait(_id, onStream) {
      if (opts.stdout !== undefined && onStream !== undefined) onStream('stdout', opts.stdout);
      return { exitCode: 0 };
    },
    async execKill(execId, signal) {
      killed.push({ execId, signal });
    },
    async sftpRead(p) {
      sftpReads.push(p);
      const f = files.get(p);
      if (f === undefined) throw new Error(`no such file: ${p}`);
      return Buffer.from(f, 'utf8');
    },
    async sftpWrite(p, content) {
      sftpWrites.push(p);
      files.set(p, content.toString('utf8'));
    },
    async sftpStat(p) {
      if (files.has(p)) return { isDirectory: false };
      return dirs.has(p) ? { isDirectory: true } : null;
    },
    async sftpReaddir(p) {
      const l = listings[p];
      if (l === undefined) throw new Error(`no such dir: ${p}`);
      return l;
    },
    async sftpUnlink() {},
    async openPty() {
      throw new Error('not implemented');
    },
    close() {},
  };
}

test('②a remote root + 注入 SshBackend:harness.sandbox.name===ssh,exec 经通道落远端', async () => {
  const channel = fakeChannel({ stdout: 'remote-echo' });
  const h = new Harness({ root: 'ssh://t1/home/u/proj', backend: new SshBackend(channel), learnSkills: false });
  assert.equal(h.sandbox.name, 'ssh', '装配点一行分支兑现(注入优先)');
  const r = await h.sandbox.exec('echo hi', { cwd: '/home/u/proj' });
  assert.ok(r.ok, `exec 成功:${JSON.stringify(r)}`);
  assert.equal(r.ok && r.value.stdout, 'remote-echo');
  assert.deepEqual(channel.execStarts, [{ cmd: 'echo hi', cwd: '/home/u/proj' }], '命令经通道 execStart 落远端');
});

test('②b 文件三件经通道:readFile/sftpRead、writeFile/sftpWrite(内容 utf8)、listFiles/SFTP 枚举', async () => {
  const channel = fakeChannel({
    files: { '/home/u/proj/README.md': 'remote-read', '/home/u/proj/src/app.ts': 'x' },
    dirs: ['/home/u/proj', '/home/u/proj/src'],
    listings: { '/home/u/proj': ['src', 'README.md'], '/home/u/proj/src': ['app.ts'] },
  });
  const h = new Harness({ root: 'ssh://t1/home/u/proj', backend: new SshBackend(channel), learnSkills: false });
  // readFile → SFTP
  assert.equal(await h.sandbox.readFile('/home/u/proj/README.md'), 'remote-read');
  assert.deepEqual(channel.sftpReads, ['/home/u/proj/README.md']);
  // writeFile → SFTP(Buffer utf8)
  await h.sandbox.writeFile('/home/u/proj/out.txt', 'remote-write');
  assert.deepEqual(channel.sftpWrites, ['/home/u/proj/out.txt']);
  // listFiles → SFTP 递归枚举(glob 匹配相对路径)
  const files = await h.sandbox.listFiles('/home/u/proj', '**/*');
  assert.deepEqual(files.sort(), ['README.md', 'src/app.ts'], '枚举输出相对路径串数组');
});

test('②c 本地 root 对照组零变化:缺省装配 sandbox 仍 ProcessSandbox', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sunx-harness-local-'));
  try {
    const h = new Harness({ root: tmp, learnSkills: false });
    assert.equal(h.sandbox.name, 'process', '本地形态零变化');
    assert.ok(h.sandbox instanceof ProcessSandbox);
    assert.equal(h.safety.backend, h.sandbox, 'SafetyChain.backend=注入后端(工具面单点)');
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});

test('②d 注入后端即 SafetyChain.backend(工具面消费单点)与 run 中断面', async () => {
  const channel = fakeChannel({});
  const h = new Harness({ root: 'ssh://t1/home/u/proj', backend: new SshBackend(channel), learnSkills: false });
  assert.equal(h.safety.backend.name, 'ssh', '链后端=注入(工具面经它路由)');
  // 中断面:ToolBackend.setRunSignal 可选成员上收后,session 装配链的 ?. 调用对 SshBackend 生效
  const signal = new AbortController().signal;
  h.sandbox.setRunSignal?.(signal);
  assert.equal(h.sandbox.currentRunSignal, signal, 'setRunSignal/currentRunSignal 经 ToolBackend 面可达');
  h.sandbox.setRunSignal?.(undefined);
  assert.equal(h.sandbox.currentRunSignal, undefined, '轮收束清空语义');
});

test('②e 超时转后台 execId 闭环:后台账本登记→waitBackground 收口→killExec 收割(task_stop 承接)', async () => {
  // 可控通道:execWait 挂起直至外部 settle(模拟长跑远程命令);execKill 置 killed 并 settle exit 137
  let settleWait: ((r: { exitCode: number; aborted?: boolean }) => void) | undefined;
  const channel = fakeChannel({});
  channel.execWait = async (_id, onStream) => {
    onStream?.('stdout', 'tail-line\n');
    return await new Promise((ok) => {
      settleWait = ok;
    });
  };
  channel.execKill = async (execId, signal) => {
    channel.killed.push({ execId, signal });
    settleWait?.({ exitCode: 137, aborted: true });
  };
  // 窗口压缩:包装实例 exec 注入小 timeoutMs(工具面不硬传 timeoutMs 的裁定保持不破)
  const backend = new SshBackend(channel);
  const origExec = backend.exec.bind(backend);
  Object.assign(backend, {
    exec: (cmd: string, opts?: { timeoutMs?: number }) => origExec(cmd, { ...opts, timeoutMs: 40 }),
  });
  const h = new Harness({ root: 'ssh://t1/home/u/proj', backend, learnSkills: false });
  // exec 工具(前台超时转后台路径:wantsBg=true——tasks 在场且非 sleep)
  const out = await h.tools.execute('exec', { command: 'ping -n 60 127.0.0.1', purpose: 'long watch', kind: 'execute' }, h.safety);
  assert.ok(out.ok, `转后台回执成功:${JSON.stringify(out)}`);
  const reply = out.ok ? out.value.stdout : '';
  assert.match(reply, /moved to background after timeout/, '转后台回执');
  const taskId = /^(\S+) moved to background after timeout/.exec(reply)![1]!; // 回执首 token=任务 id
  const task = h.tasks.get(taskId);
  assert.ok(task !== undefined && task.status === 'running', '账本登记 running');
  assert.ok(reply.includes(task.outputFilePath), '回执带输出文件路径');

  // task_stop → backend.killExec → channel.execKill(远程收割承接)
  task.stop?.();
  await new Promise((r) => setTimeout(r, 30));
  assert.deepEqual(channel.killed, [{ execId: 'x-1', signal: 'SIGKILL' }], '收割经通道 execKill(killExec 缺省 SIGKILL)');
  const done = h.tasks.get(taskId)!;
  assert.equal(done.status, 'failed', '被杀退出码 137 → failed');
  assert.equal(done.exitCode, 137, 'exitCode 承载');

  // waitBackground 直通面(后台账本外的显式等待面)
  settleWait = undefined;
  const channel2 = fakeChannel({});
  channel2.execWait = async () => {
    await new Promise((r) => setTimeout(r, 10));
    return { exitCode: 0 };
  };
  const b2 = new SshBackend(channel2);
  assert.deepEqual(await b2.waitBackground('x-9'), { exitCode: 0 }, 'waitBackground=channel.execWait 直通');
  b2.killExec('x-9', 'SIGTERM');
  await new Promise((r) => setTimeout(r, 10));
  assert.deepEqual(channel2.killed, [{ execId: 'x-9', signal: 'SIGTERM' }], 'killExec 信号透传');
});

test('②f 穿链翻译(审查 C-1④):root URI→远端路径——exec cwd=翻译后 path 段、read 相对路径→sftpRead 远端绝对路径', async () => {
  const channel = fakeChannel({
    files: { '/home/u/proj/src/a.ts': 'remote-body' },
  });
  const h = new Harness({ root: 'ssh://t1/home/u/proj', backend: new SshBackend(channel), learnSkills: false });
  // exec 工具:cwd=execCwd()=root URI → 后端边界翻译拆 path 段
  const ex = await h.tools.execute('exec', { command: 'echo x', purpose: null, kind: 'inspect' }, h.safety);
  assert.ok(ex.ok, `exec 工具成功:${JSON.stringify(ex)}`);
  assert.deepEqual(channel.execStarts, [{ cmd: 'echo x', cwd: '/home/u/proj' }], 'exec cwd=翻译后远端路径(非 ssh:// URI 原样)');
  // read 工具:相对路径 src/a.ts → resolveProjectPath 远程分支字符串拼接(禁 path.join 杂交串)
  const rd = await h.tools.execute('read', { path: 'src/a.ts', range: null }, h.safety);
  assert.ok(rd.ok, `read 工具成功:${JSON.stringify(rd)}`);
  assert.ok(rd.ok && rd.value.stdout.includes('remote-body'), '内容经通道回传');
  assert.deepEqual(channel.sftpReads, ['/home/u/proj/src/a.ts'], '相对路径→远端绝对路径拼接(/home/u/proj/src/a.ts)');
  // tilde 裁定(审查 C-1⑤):~ 简写不展开——翻译处归一化中文错误;装配面同拒(链构造期严格形态)
  await assert.rejects(h.sandbox.exec('echo y', { cwd: 'ssh://t1/~/proj' }), /~ 不展开/, 'cwd 呈 tilde 形态即拒');
  assert.throws(() => new Harness({ root: 'ssh://t1/~/proj', backend: new SshBackend(channel), learnSkills: false }), /~ 不展开/, 'tilde root 装配期 fail-fast');
});

test('②g 越界归一(fix round 2):`..` 形态先归一再判信任域——acceptEdits 域外写 ask/拒,与本地分支同输入对齐', async () => {
  const channel = fakeChannel({ files: { '/home/u/proj/src/a.ts': 'body' } });
  const h = new Harness({ root: 'ssh://t1/home/u/proj', backend: new SshBackend(channel), mode: 'acceptEdits', learnSkills: false });
  // 相对 `..` 逃逸:归一后 /home/escape/x.txt 落域外 → acceptEdits ask(asker 缺席=COMMAND_DENIED 确定拒)
  const esc1 = await h.tools.execute('write', { path: '../../escape/x.txt', content: 'x' }, h.safety);
  assert.ok(!esc1.ok, '../../escape/x.txt 不放行');
  assert.match(esc1.ok ? '' : esc1.error.message, /write outside trusted roots requires approval: \/home\/escape\/x\.txt/, '拒绝理由带归一后逃逸路径(归一先于判定)');
  // 绝对形态夹 `..`:同归一落域外 → 同拒
  const esc2 = await h.tools.execute('write', { path: '/home/u/proj/../escape/x.txt', content: 'x' }, h.safety);
  assert.ok(!esc2.ok, '/home/u/proj/../escape/x.txt 不放行');
  assert.match(esc2.ok ? '' : esc2.error.message, /requires approval: \/home\/u\/escape\/x\.txt/, '绝对形态同归一落域外(单个 .. 弹 proj 一段)');
  assert.deepEqual(channel.sftpWrites, [], '域外写零落通道');
  // 域内归一形态:src/../src/a.ts → /home/u/proj/src/a.ts → 正常放行,safePath 输出归一后形态
  const inDomain = await h.tools.execute('write', { path: 'src/../src/a.ts', content: 'normalized' }, h.safety);
  assert.ok(inDomain.ok, `域内归一形态放行:${JSON.stringify(inDomain)}`);
  assert.deepEqual(channel.sftpWrites, ['/home/u/proj/src/a.ts'], '写入落归一后路径');
  // 本地分支同输入对齐:本地 tmp root + acceptEdits,../ 逃逸同被 ask/拒(行为对齐锚)
  const localRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'sunx-local-parity-'));
  try {
    const hl = new Harness({ root: localRoot, mode: 'acceptEdits', learnSkills: false });
    const localEsc = await hl.tools.execute('write', { path: '../escape/x.txt', content: 'x' }, hl.safety);
    assert.ok(!localEsc.ok, '本地分支 ../ 逃逸同拒');
    assert.match(localEsc.ok ? '' : localEsc.error.message, /write outside trusted roots requires approval/, '同档位同理由面(路径为本地归一形态)');
  } finally {
    fs.rmSync(localRoot, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});
