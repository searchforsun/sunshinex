/**
 * exec/read `host:'local'` 显式宿主机路由测试（2026-12-09 远程会话本机访问）：
 * - 远程会话（ssh:// root + fake SshBackend）不带 host：read/exec 严格走远程通道（显式切换、
 *   绝不静默回退的回归钉——backend-factory 头注裁定同源）；
 * - host:'local'：read/exec 落本机 ProcessSandbox（通道零触达）；相对路径给 INVALID_ARG 英文
 *   引导（宿主机无会话根语义，绝对路径硬约束）；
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
import { ToolRegistry } from '../tools';
import { builtinTools } from './builtin';
import type { PtyStreamHandle, RemoteChannel } from '../../types';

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
