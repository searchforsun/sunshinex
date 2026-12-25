/**
 * exec/read/write/edit `host:'local'` 显式宿主机路由测试（2026-12-09 远程会话本机访问；2026-12-25 write/edit 补齐）：
 * - 远程会话（ssh:// root + fake SshBackend）不带 host：read/exec 严格走远程通道（显式切换、
 *   绝不静默回退的回归钉——backend-factory 头注裁定同源）；
 * - host:'local'：read/exec 落本机 ProcessSandbox（通道零触达）；相对路径给 INVALID_ARG 英文
 *   引导（宿主机无会话根语义，绝对路径硬约束）；
 * - write/edit host:'local'：落 safety.localBackend（绝对路径白名单面），无会话快照/记忆接缝/AGENTS 副作用；
 *   ReadGuard 以 local: 前缀命名空间隔离远端与本机读快照；本地会话行为不变；
 * - 本地形态会话 host:'local' 等价缺省（参数仅远程会话有分叉，零变化钉）。
 * 假通道契约与 ssh-sandbox.test.ts FakeChannel 同形（最小面：exec 三件 + sftpRead/write/stat/readdir/unlink/openPty）。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { SecurityGuard } from '../security/guard';
import { PolicyEngine } from '../security/policy';
import { SafetyChain } from '../security/chain';
import { ProcessSandbox } from '../security/sandbox';
import { SshBackend } from '../security/ssh-sandbox';
import { ToolRegistry, CodedToolError } from '../tools';
import { builtinTools } from './builtin';
import { createReadGuard } from './read-guard';
import { remoteRootOf } from '../../config/root-scheme';
import type { MemoryWriteSeam } from '../memory/writer';
import type { PtyStreamHandle, RemoteChannel, ToolBackend } from '../../types';

/** 最小假通道：exec 留痕 + sftp 内存表；execStart 自动回放 exit 0（本测试不需要脚本化失败态） */
class FakeChannel implements RemoteChannel {
  started: Array<{ cmd: string; cwd: string }> = [];
  sftpReadCalls: string[] = [];
  files = new Map<string, Buffer>();
  private seq = 0;

  async execStart(params: { cmd: string; cwd: string }): Promise<{ execId: string }> {
    this.started.push({ cmd: params.cmd, cwd: params.cwd });
    return { execId: `x-${++this.seq}` };
  }

  async execWait(): Promise<{ exitCode: number; aborted?: boolean }> {
    return { exitCode: 0 };
  }

  async execKill(): Promise<void> {}

  async sftpRead(p: string): Promise<Buffer> {
    this.sftpReadCalls.push(p);
    const f = this.files.get(p);
    if (f === undefined) throw new Error(`远程读文件失败(${p}):no such file`);
    return f;
  }

  async sftpWrite(p: string, content: Buffer): Promise<void> {
    this.files.set(p, content);
  }

  async sftpStat(): Promise<{ isDirectory: boolean } | null> {
    return null;
  }

  async sftpReaddir(): Promise<string[]> {
    return [];
  }

  async sftpUnlink(p: string): Promise<void> {
    this.files.delete(p);
  }

  async openPty(): Promise<PtyStreamHandle> {
    throw new Error('夹具不实现 pty');
  }

  close(): void {}
}

function setup(): {
  channel: FakeChannel;
  registry: ToolRegistry;
  safety: SafetyChain;
  localRoot: string;
  cleanup: () => void;
} {
  const channel = new FakeChannel();
  const sshBackend = new SshBackend(async () => channel);
  const localRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'host-local-'));
  fs.writeFileSync(path.join(localRoot, 'local.txt'), 'local-data');
  const safety = new SafetyChain(new SecurityGuard(new PolicyEngine(), 'full-access'), sshBackend, 'ssh://t1/root');
  const registry = new ToolRegistry();
  for (const t of builtinTools(safety, 'ssh://t1/root')) registry.register(t);
  return { channel, registry, safety, localRoot, cleanup: () => fs.rmSync(localRoot, { recursive: true, force: true }) };
}

test("read host:'local' 落宿主机本机文件，通道零触达；不带 host 严格走远程 sftp（显式切换回归钉）", async () => {
  const { channel, registry, safety, localRoot, cleanup } = setup();
  try {
    channel.files.set('/root/remote.txt', Buffer.from('remote-data'));
    // ① 本机绝对路径 + host:'local' → 本机内容，sftpRead 不被调
    const rLocal = await registry.execute('read', { path: path.join(localRoot, 'local.txt'), range: null, host: 'local' }, safety);
    assert.ok(rLocal.ok);
    assert.ok(rLocal.value.stdout.includes('local-data'));
    assert.equal(channel.sftpReadCalls.length, 0, "host:'local' 不得触达远程通道");
    // ② 不带 host → 严格走远程 sftp
    const rRemote = await registry.execute('read', { path: '/root/remote.txt', range: null, host: null }, safety);
    assert.ok(rRemote.ok);
    assert.ok(rRemote.value.stdout.includes('remote-data'));
    assert.deepEqual(channel.sftpReadCalls, ['/root/remote.txt']);
  } finally {
    cleanup();
  }
});

test("read host:'local' 相对路径 → INVALID_ARG 英文引导（宿主机无会话根语义）", async () => {
  const { registry, safety, cleanup } = setup();
  try {
    const r = await registry.execute('read', { path: 'local.txt', range: null, host: 'local' }, safety);
    assert.equal(r.ok, false);
    if (!r.ok) {
      assert.equal(r.error.code, 'INVALID_ARG');
      assert.match(r.error.message, /absolute path on the daemon host/);
    }
  } finally {
    cleanup();
  }
});

test("exec host:'local' 本机执行且通道零触达；不带 host 走远程通道（cwd 翻译远端绝对路径）", async () => {
  const { channel, registry, safety, cleanup } = setup();
  try {
    // ① host:'local' → 本机 echo（宿主机 cwd=用户目录），通道 execStart 不被调
    const rLocal = await registry.execute('exec', { command: 'echo local-ok', background: null, kind: 'inspect', purpose: null, host: 'local' }, safety);
    assert.ok(rLocal.ok, `本机 echo 失败: ${rLocal.ok ? '' : rLocal.error.message}`);
    assert.ok(rLocal.value.stdout.includes('local-ok'));
    assert.equal(channel.started.length, 0, "host:'local' 不得触达远程通道");
    // ② 不带 host → 严格走远程通道（execCwd 的 ssh:// 原串经 SshBackend 翻译为远端绝对路径）
    const rRemote = await registry.execute('exec', { command: 'echo remote-probe', background: null, kind: 'inspect', purpose: null, host: null }, safety);
    assert.ok(rRemote.ok);
    assert.equal(channel.started.length, 1);
    assert.equal(channel.started[0]?.cmd, 'echo remote-probe');
    assert.equal(channel.started[0]?.cwd, '/root');
  } finally {
    cleanup();
  }
});

test("本地形态会话 host:'local' 等价缺省（参数仅远程会话有分叉，零变化钉）", async () => {
  const localRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'host-local-flat-'));
  fs.writeFileSync(path.join(localRoot, 'flat.txt'), 'flat-data');
  try {
    const safety = new SafetyChain(new SecurityGuard(new PolicyEngine(), 'full-access'), new ProcessSandbox(), localRoot);
    const registry = new ToolRegistry();
    for (const t of builtinTools(safety, localRoot)) registry.register(t);
    const r = await registry.execute('read', { path: 'flat.txt', range: null, host: 'local' }, safety);
    assert.ok(r.ok);
    assert.ok(r.value.stdout.includes('flat-data'));
  } finally {
    fs.rmSync(localRoot, { recursive: true, force: true });
  }
});

/** 内存假后端（write/edit host:'local' 执行面装置）：readFile/writeFile 落 Map，exec/listFiles 不参与；
 *  键按真实路径语义归一（path.resolve 吃掉正斜杠/`..`，锚点 realpath 吃掉符号链接目录），
 *  模拟 fs 读写对非规范拼写的接受 */
class FakeMapBackend implements ToolBackend {
  readonly name = 'fake-map';
  readonly files = new Map<string, string>();
  readonly writeCalls: Array<{ path: string; content: string }> = [];

  constructor(private readonly fallback?: string) {}

  private keyOf(absPath: string): string {
    const resolved = path.resolve(absPath);
    try {
      let anchor = resolved;
      let parent = path.dirname(anchor);
      while (!fs.existsSync(anchor) && parent !== anchor) {
        anchor = parent;
        parent = path.dirname(anchor);
      }
      if (fs.existsSync(anchor)) return fs.realpathSync(anchor) + resolved.slice(anchor.length);
    } catch {
      /* 归一异常回退 resolved */
    }
    return resolved;
  }

  async exec(): Promise<never> {
    throw new Error('exec is not used in this fixture');
  }

  async readFile(absPath: string): Promise<string> {
    const content = this.files.get(this.keyOf(absPath));
    if (content !== undefined) return content;
    if (this.fallback !== undefined) return this.fallback;
    const err = new Error(`ENOENT: no such file or directory, open '${absPath}'`) as NodeJS.ErrnoException;
    err.code = 'ENOENT';
    throw err;
  }

  async writeFile(absPath: string, content: string): Promise<void> {
    this.writeCalls.push({ path: absPath, content });
    this.files.set(this.keyOf(absPath), content);
  }

  async listFiles(_root: string, _pattern: string): Promise<string[]> {
    return [];
  }
}

interface HostWriteFixture {
  home: string;
  cfg: string;
  target: string;
  root: string;
  sessionBackend: FakeMapBackend;
  localBackend: FakeMapBackend;
  safety: SafetyChain;
  registry: ToolRegistry;
  state: { capture: number; captureAfter: number; memoryCalls: number };
  cleanup: () => void;
}

/** 远程会话 + 本机假后端装置：HOME 重定向到临时目录，目标为白名单面 ~/.sunshinex/tmp/spec.json
 *  （与 chain.host-local.test 同法；HOME 真实路径归一避免 read raw 与 edit safePath 在符号链接 tmp 上分叉） */
function setupHostWrite(sessionFallback?: string): HostWriteFixture {
  const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'host-local-write-')));
  const cfg = path.join(home, '.sunshinex');
  fs.mkdirSync(path.join(cfg, 'tmp'), { recursive: true });
  const dataDir = path.join(home, 'sx-data');
  fs.mkdirSync(dataDir, { recursive: true });
  const prevHome = process.env.HOME;
  const prevCfg = process.env.SUNSHINEX_USER_CONFIG_DIR;
  const prevData = process.env.SUNSHINEX_DATA_DIR;
  const prevProjects = process.env.SUNSHINEX_PROJECTS_DIR;
  process.env.HOME = home;
  delete process.env.SUNSHINEX_USER_CONFIG_DIR;
  delete process.env.SUNSHINEX_PROJECTS_DIR;
  process.env.SUNSHINEX_DATA_DIR = dataDir;
  const root = remoteRootOf('host_1', '/remote/proj');
  const target = path.join(cfg, 'tmp', 'spec.json');
  const sessionBackend = new FakeMapBackend(sessionFallback);
  const localBackend = new FakeMapBackend();
  const safety = new SafetyChain(new SecurityGuard(new PolicyEngine(), 'full-access'), sessionBackend, root, undefined, undefined, localBackend);
  const state = { capture: 0, captureAfter: 0, memoryCalls: 0 };
  const memory: MemoryWriteSeam = () => {
    state.memoryCalls += 1;
    return { ok: true, value: 'pass' };
  };
  const writeSnapshot = {
    capture: () => {
      state.capture += 1;
    },
    captureAfter: () => {
      state.captureAfter += 1;
    },
    drain: () => [],
  };
  const registry = new ToolRegistry();
  for (const t of builtinTools(safety, root, { readGuard: createReadGuard(), writeSnapshot, memory })) registry.register(t);
  return {
    home,
    cfg,
    target,
    root,
    sessionBackend,
    localBackend,
    safety,
    registry,
    state,
    cleanup: () => {
      if (prevHome === undefined) delete process.env.HOME;
      else process.env.HOME = prevHome;
      if (prevCfg === undefined) delete process.env.SUNSHINEX_USER_CONFIG_DIR;
      else process.env.SUNSHINEX_USER_CONFIG_DIR = prevCfg;
      if (prevData === undefined) delete process.env.SUNSHINEX_DATA_DIR;
      else process.env.SUNSHINEX_DATA_DIR = prevData;
      if (prevProjects === undefined) delete process.env.SUNSHINEX_PROJECTS_DIR;
      else process.env.SUNSHINEX_PROJECTS_DIR = prevProjects;
      fs.rmSync(home, { recursive: true, force: true });
    },
  };
}

test("write host:'local' 落 localBackend（含 pre-image diff），不捕获会话快照、不走记忆接缝、会话后端零触达", async () => {
  const f = setupHostWrite();
  try {
    const w = await f.registry.execute('write', { path: f.target, content: '{}', host: 'local' }, f.safety);
    assert.ok(w.ok, `host-local write 失败：${w.ok ? '' : w.error.message}`);
    if (w.ok) assert.equal(w.value.stdout, 'written +1 -0');
    assert.equal(f.localBackend.files.get(f.target), '{}', 'fake localBackend 收到内容');
    assert.equal(f.sessionBackend.files.size, 0, '会话后端零触达');
    assert.equal(f.sessionBackend.writeCalls.length, 0);
    assert.equal(f.state.capture + f.state.captureAfter, 0, 'host-local 写不捕获会话快照');
    assert.equal(f.state.memoryCalls, 0, 'host-local 写不走记忆接缝');

    const w2 = await f.registry.execute('write', { path: f.target, content: '{"a":1}', host: 'local' }, f.safety);
    assert.ok(w2.ok, `host-local 覆盖写失败：${w2.ok ? '' : w2.error.message}`);
    if (w2.ok) assert.equal(w2.value.stdout, 'written +1 -1', '基于 localBackend pre-image 计算 diff stat');
    assert.equal(f.localBackend.files.get(f.target), '{"a":1}');
    assert.equal(f.state.capture + f.state.captureAfter, 0);
  } finally {
    f.cleanup();
  }
});

test("edit host:'local' 未读先拒 NOT_READ；read host:'local' 后放行，回执带 diff stat 且快照/记忆零副作用", async () => {
  const f = setupHostWrite();
  try {
    f.localBackend.files.set(f.target, '{}');
    const before = await f.registry.execute(
      'edit',
      { path: f.target, oldString: '{}', newString: '{"a":1}', replaceAll: false, host: 'local' },
      f.safety,
    );
    assert.equal(before.ok, false);
    if (!before.ok) {
      assert.equal(before.error.code, 'NOT_READ');
      assert.ok(!before.error.message.includes('local:'), `NOT_READ 文案不得泄露 local: 前缀：${before.error.message}`);
    }
    assert.equal(f.localBackend.files.get(f.target), '{}', '未读拒绝路径零写盘');

    const read = await f.registry.execute('read', { path: f.target, range: null, host: 'local' }, f.safety);
    assert.ok(read.ok, `read host:'local' 失败：${read.ok ? '' : read.error.message}`);
    if (read.ok) assert.equal(read.value.stdout, '{}');

    const after = await f.registry.execute(
      'edit',
      { path: f.target, oldString: '{}', newString: '{"a":1}', replaceAll: false, host: 'local' },
      f.safety,
    );
    assert.ok(after.ok, `edit host:'local' 失败：${after.ok ? '' : after.error.message}`);
    if (after.ok) assert.equal(after.value.stdout, 'edited +1 -1');
    assert.equal(f.localBackend.files.get(f.target), '{"a":1}');
    assert.equal(f.sessionBackend.files.size, 0, '会话后端零触达');
    assert.equal(f.state.capture + f.state.captureAfter, 0, 'host-local 编辑不捕获会话快照');
    assert.equal(f.state.memoryCalls, 0, 'host-local 编辑不走记忆接缝');
  } finally {
    f.cleanup();
  }
});

test("ReadGuard 命名空间：远程 read 同路径不满足 host-local edit（local: 前缀隔离）", async () => {
  const f = setupHostWrite('{}');
  try {
    f.localBackend.files.set(f.target, '{}');
    const remoteRead = await f.registry.execute('read', { path: f.target, range: null, host: null }, f.safety);
    assert.ok(remoteRead.ok, `远程 read 失败：${remoteRead.ok ? '' : remoteRead.error.message}`);
    if (remoteRead.ok) assert.equal(remoteRead.value.stdout, '{}');
    assert.ok(f.sessionBackend.files.size === 0 && f.localBackend.files.get(f.target) === '{}');
    const e = await f.registry.execute(
      'edit',
      { path: f.target, oldString: '{}', newString: '{"a":1}', replaceAll: false, host: 'local' },
      f.safety,
    );
    assert.equal(e.ok, false, '远程 read 记录不得满足 host-local edit');
    if (!e.ok) {
      assert.equal(e.error.code, 'NOT_READ');
      assert.ok(!e.error.message.includes('local:'), `NOT_READ 文案不得泄露 local: 前缀：${e.error.message}`);
    }
  } finally {
    f.cleanup();
  }
});

test("ReadGuard 错误文案：NOT_READ / STALE_READ 显示普通 daemon 主机路径，不泄露 local: 前缀", async () => {
  const f = setupHostWrite();
  try {
    f.localBackend.files.set(f.target, '{}');
    const notRead = await f.registry.execute(
      'edit',
      { path: f.target, oldString: '{}', newString: '{"a":1}', replaceAll: false, host: 'local' },
      f.safety,
    );
    assert.equal(notRead.ok, false);
    if (!notRead.ok) {
      assert.equal(notRead.error.code, 'NOT_READ');
      assert.ok(!notRead.error.message.includes('local:'), `NOT_READ 文案不得泄露 local: 前缀：${notRead.error.message}`);
      assert.ok(notRead.error.message.includes(f.target), `NOT_READ 文案应含普通主机路径：${notRead.error.message}`);
    }
    const read = await f.registry.execute('read', { path: f.target, range: null, host: 'local' }, f.safety);
    assert.ok(read.ok, `read host:'local' 失败：${read.ok ? '' : read.error.message}`);
    f.localBackend.files.set(f.target, '{"external":true}'); // 外部改写模拟
    const stale = await f.registry.execute(
      'edit',
      { path: f.target, oldString: '{"external":true}', newString: '{"a":1}', replaceAll: false, host: 'local' },
      f.safety,
    );
    assert.equal(stale.ok, false);
    if (!stale.ok) {
      assert.equal(stale.error.code, 'STALE_READ');
      assert.ok(!stale.error.message.includes('local:'), `STALE_READ 文案不得泄露 local: 前缀：${stale.error.message}`);
      assert.ok(stale.error.message.includes(f.target), `STALE_READ 文案应含普通主机路径：${stale.error.message}`);
    }
  } finally {
    f.cleanup();
  }
});

test("host-local ReadGuard 规范化：read 含 `..` 的非规范路径后，edit 规范路径放行", async () => {
  const f = setupHostWrite();
  try {
    f.localBackend.files.set(f.target, '{}');
    const dotdot = `${path.dirname(f.target)}${path.sep}unused${path.sep}..${path.sep}${path.basename(f.target)}`;
    const read = await f.registry.execute('read', { path: dotdot, range: null, host: 'local' }, f.safety);
    assert.ok(read.ok, `read 非规范路径失败：${read.ok ? '' : read.error.message}`);
    if (read.ok) assert.equal(read.value.stdout, '{}');
    const edited = await f.registry.execute(
      'edit',
      { path: f.target, oldString: '{}', newString: '{"a":1}', replaceAll: false, host: 'local' },
      f.safety,
    );
    assert.ok(edited.ok, `read 非规范路径后 edit 规范路径应放行：${edited.ok ? '' : edited.error.message}`);
    if (edited.ok) assert.equal(edited.value.stdout, 'edited +1 -1');
    assert.equal(f.localBackend.files.get(f.target), '{"a":1}');
  } finally {
    f.cleanup();
  }
});

test("host-local ReadGuard 规范化：规范路径 read 后，正斜杠 / `..` 写法的 edit 仍放行", async () => {
  const f = setupHostWrite();
  try {
    f.localBackend.files.set(f.target, '{}');
    const read = await f.registry.execute('read', { path: f.target, range: null, host: 'local' }, f.safety);
    assert.ok(read.ok, `read host:'local' 失败：${read.ok ? '' : read.error.message}`);
    const editTool = f.registry.get('edit')!;
    const fwd = f.target.split(path.sep).join('/');
    const r1 = await editTool.executor({ path: fwd, oldString: '{}', newString: '{"a":1}', replaceAll: false, host: 'local' });
    assert.equal(r1.stdout, 'edited +1 -1');
    assert.equal(f.localBackend.files.get(f.target), '{"a":1}');
    const dotdot = `${path.dirname(f.target)}${path.sep}unused${path.sep}..${path.sep}${path.basename(f.target)}`;
    const r2 = await editTool.executor({ path: dotdot, oldString: '{"a":1}', newString: '{"b":2}', replaceAll: false, host: 'local' });
    assert.equal(r2.stdout, 'edited +1 -1');
    assert.equal(f.localBackend.files.get(f.target), '{"b":2}');
  } finally {
    f.cleanup();
  }
});

test("host-local ReadGuard 规范化：符号链接目录拼写与规范路径互通", async (t) => {
  const f = setupHostWrite();
  const linkDir = path.join(f.home, 'tmp-link');
  try {
    try {
      fs.symlinkSync(path.join(f.cfg, 'tmp'), linkDir, process.platform === 'win32' ? 'junction' : 'dir');
    } catch (err) {
      t.skip(`symlink unavailable: ${err instanceof Error ? err.message : String(err)}`);
      return;
    }
    f.localBackend.files.set(f.target, '{}');
    const viaLink = path.join(linkDir, 'spec.json');
    const read = await f.registry.execute('read', { path: viaLink, range: null, host: 'local' }, f.safety);
    assert.ok(read.ok, `read 符号链接路径失败：${read.ok ? '' : read.error.message}`);
    if (read.ok) assert.equal(read.value.stdout, '{}');
    const edited = await f.registry.execute(
      'edit',
      { path: f.target, oldString: '{}', newString: '{"a":1}', replaceAll: false, host: 'local' },
      f.safety,
    );
    assert.ok(edited.ok, `符号链接 read 后 edit 规范路径应放行：${edited.ok ? '' : edited.error.message}`);
    if (edited.ok) assert.equal(edited.value.stdout, 'edited +1 -1');
    assert.equal(f.localBackend.files.get(f.target), '{"a":1}');
  } finally {
    try {
      fs.rmSync(linkDir, { force: true });
    } catch {
      /* junction/symlink cleanup best-effort; home cleanup below handles remainder */
    }
    f.cleanup();
  }
});

test("host-local write/edit 相对路径：executor 层 INVALID_ARG；经安全链先被 host-local 绝对路径闸门拒", async () => {
  const f = setupHostWrite();
  try {
    const write = f.registry.get('write')!;
    const edit = f.registry.get('edit')!;
    await assert.rejects(
      () => write.executor({ path: 'spec.json', content: 'x', host: 'local' }),
      (e: unknown) => e instanceof CodedToolError && e.code === 'INVALID_ARG' && /host='local' writes require an absolute path on the daemon host/.test(e.message),
    );
    await assert.rejects(
      () => edit.executor({ path: 'spec.json', oldString: 'a', newString: 'b', replaceAll: false, host: 'local' }),
      (e: unknown) => e instanceof CodedToolError && e.code === 'INVALID_ARG' && /host='local' writes require an absolute path on the daemon host/.test(e.message),
    );
    const viaChain = await f.registry.execute('write', { path: 'spec.json', content: 'x', host: 'local' }, f.safety);
    assert.equal(viaChain.ok, false);
    if (!viaChain.ok) {
      assert.equal(viaChain.error.code, 'COMMAND_DENIED');
      assert.match(viaChain.error.message, /host='local' writes require an absolute path on the daemon host/);
    }
  } finally {
    f.cleanup();
  }
});

test("write/edit 非法 host → INVALID_ARG（合法值 null/session/local）", async () => {
  const f = setupHostWrite();
  try {
    const w = await f.registry.execute('write', { path: f.target, content: 'x', host: 'other' }, f.safety);
    assert.equal(w.ok, false);
    if (!w.ok) {
      assert.equal(w.error.code, 'INVALID_ARG');
      assert.match(w.error.message, /host must be 'session', 'local', or null; got "other"/);
    }
    const e = await f.registry.execute('edit', { path: f.target, oldString: 'a', newString: 'b', replaceAll: false, host: 'other' }, f.safety);
    assert.equal(e.ok, false);
    if (!e.ok) {
      assert.equal(e.error.code, 'INVALID_ARG');
      assert.match(e.error.message, /host must be 'session', 'local', or null/);
    }
    assert.equal(f.localBackend.files.size, 0);
    assert.equal(f.state.capture + f.state.captureAfter, 0);
  } finally {
    f.cleanup();
  }
});

test("edit host:'local' 缺档 → INVALID_ARG 引导去 write", async () => {
  const f = setupHostWrite();
  try {
    const missing = path.join(f.cfg, 'tmp', 'ghost.json');
    const r = await f.registry.execute(
      'edit',
      { path: missing, oldString: 'a', newString: 'b', replaceAll: false, host: 'local' },
      f.safety,
    );
    assert.equal(r.ok, false);
    if (!r.ok) {
      assert.equal(r.error.code, 'INVALID_ARG');
      assert.match(r.error.message, /use write to create one/);
      assert.ok(r.error.message.includes(missing), `错误文案应含目标路径：${r.error.message}`);
    }
  } finally {
    f.cleanup();
  }
});

test('本地会话 write 行为不变：null/session/local 均走会话 backend + 快照，不触达 localBackend', async () => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'host-local-flat-write-')));
  try {
    const sessionBackend = new FakeMapBackend();
    const localBackend = new FakeMapBackend();
    const safety = new SafetyChain(new SecurityGuard(new PolicyEngine(), 'full-access'), sessionBackend, root, undefined, undefined, localBackend);
    const state = { capture: 0, captureAfter: 0 };
    const writeSnapshot = {
      capture: () => {
        state.capture += 1;
      },
      captureAfter: () => {
        state.captureAfter += 1;
      },
      drain: () => [],
    };
    const registry = new ToolRegistry();
    for (const t of builtinTools(safety, root, { readGuard: createReadGuard(), writeSnapshot })) registry.register(t);
    const hosts: Array<null | 'session' | 'local'> = [null, 'session', 'local'];
    for (let i = 0; i < hosts.length; i += 1) {
      const name = `out-${i}.txt`;
      const r = await registry.execute('write', { path: name, content: `v${i}`, host: hosts[i] }, safety);
      assert.ok(r.ok, `本地会话 host=${String(hosts[i])} 写失败：${r.ok ? '' : r.error.message}`);
      if (r.ok) assert.equal(r.value.stdout, 'written +1 -0');
      assert.equal(sessionBackend.files.get(path.join(root, name)), `v${i}`, '会话 backend 收到内容');
    }
    assert.equal(state.capture, 3, '每次写都捕获 pre-image');
    assert.equal(state.captureAfter, 3, '每次写都捕获 after-image');
    assert.equal(localBackend.writeCalls.length, 0, '本地会话不路由到 localBackend');
    assert.equal(localBackend.files.size, 0);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
