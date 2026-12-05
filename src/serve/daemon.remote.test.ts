/**
 * daemon 远程会话集成测试(Task 6,简报 Step 1③):假池注入(daemon.test 锚风格 new GuiDaemon({model})
 * + start({port:0}))——POST /session/new {root:'ssh://…'} 200 → 会话 harness.sandbox=SshBackend,
 * exec 工具调用落假通道(cwd=远程 root 原样);远程未连接 400 中文报错;本地 root 对照组零变化
 * (process);teardown 收口池(close 恰一次);远程工作区 workspace.json 注册落 ssh:// root(spec §3)。
 * 假池=RemoteBackendPool 结构假件,免 ssh2 免部署器——launcher 全链由 launcher.test.ts(真 server
 * 子进程)把守。
 */
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { GuiDaemon } from './daemon';
import { ScriptedAdapter } from '../model/adapter';
import { resolveDataDir } from '../config/data-dir';
import type { RemoteChannel } from './remote/connection-pool';
import type { RemoteBackendPool } from './remote/backend-factory';

const AUTH = { authorization: 'Bearer test-token', 'content-type': 'application/json' } as Record<string, string>;

/** 假通道:exec 面记录(断言「会话工具调用落通道」)+ sftp 内存文件表;其余面最小实现。 */
function fakeChannel(): RemoteChannel & {
  execStarts: Array<{ cmd: string; cwd: string }>;
  sftpWrites: string[];
  readonly closed: boolean;
} {
  const files = new Map<string, string>();
  const execStarts: Array<{ cmd: string; cwd: string }> = [];
  const sftpWrites: string[] = [];
  const state = { closed: false };
  return {
    execStarts,
    sftpWrites,
    get closed() {
      return state.closed;
    },
    async execStart(p) {
      execStarts.push({ cmd: p.cmd, cwd: p.cwd });
      return { execId: `x-${execStarts.length}` };
    },
    async execWait(_id, onStream) {
      if (onStream !== undefined) onStream('stdout', 'remote-ok');
      return { exitCode: 0 };
    },
    async execKill() {},
    async sftpRead(p) {
      const f = files.get(p);
      if (f === undefined) throw new Error(`no such file: ${p}`);
      return Buffer.from(f, 'utf8');
    },
    async sftpWrite(p, content) {
      sftpWrites.push(p);
      files.set(p, content.toString('utf8'));
    },
    async sftpStat(p) {
      return files.has(p) ? { isDirectory: false } : null;
    },
    async sftpReaddir() {
      return [];
    },
    async sftpUnlink() {},
    async openPty() {
      throw new Error('not implemented');
    },
    close() {
      state.closed = true;
    },
  };
}

/** 假池:readyIds 内视为已连(返回同一假通道);closeCalls 记账(teardown 收口断言)。 */
function fakePool(readyIds: string[]): {
  pool: RemoteBackendPool & { close(): void };
  channel(): ReturnType<typeof fakeChannel>;
  closeCalls(): number;
} {
  const channel = fakeChannel();
  let closeCalls = 0;
  const pool = {
    isReady(hostId: string): boolean {
      return readyIds.includes(hostId);
    },
    channelIfReady(hostId: string): RemoteChannel | undefined {
      return readyIds.includes(hostId) ? channel : undefined;
    },
    close(): void {
      closeCalls++;
    },
  };
  return { pool: pool as RemoteBackendPool & { close(): void }, channel: () => channel, closeCalls: () => closeCalls };
}

/** 环境隔离样板(daemon.test withDaemon 同款):数据目录钉本用例 tmp;假池注入。 */
async function withDaemon<T>(pool: RemoteBackendPool & { close(): void }, fn: (ctx: { daemon: GuiDaemon; base: string; tmp: string }) => Promise<T>): Promise<T> {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sunshinex-serve-remote-'));
  const prevData = process.env.SUNSHINEX_DATA_DIR;
  process.env.SUNSHINEX_DATA_DIR = path.join(tmp, 'data');
  try {
    const daemon = new GuiDaemon({ model: new ScriptedAdapter(['{"done":true,"reply":"ok"}']), remotePool: pool });
    const s = await daemon.start({ port: 0, token: 'test-token' });
    const base = `http://127.0.0.1:${s.port}`;
    try {
      return await fn({ daemon, base, tmp });
    } finally {
      await s.close();
    }
  } finally {
    if (prevData === undefined) delete process.env.SUNSHINEX_DATA_DIR;
    else process.env.SUNSHINEX_DATA_DIR = prevData;
    fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
}

describe('daemon.remote(Task 6 假池注入)', () => {
  test('③a POST /session/new {root:ssh://…} 200 → sandbox.name=ssh,exec 工具调用落假通道(cwd=翻译后远端路径)', async () => {
    const fp = fakePool(['t1']);
    await withDaemon(fp.pool, async ({ daemon, base }) => {
      const r = await fetch(`${base}/session/new`, { method: 'POST', headers: AUTH, body: JSON.stringify({ root: 'ssh://t1/home/u/proj' }) });
      assert.equal(r.status, 200, '远程 root 建会话应 200');
      const { sessionId } = (await r.json()) as { sessionId: string };
      const sess = daemon.get(sessionId);
      assert.ok(sess !== undefined, '会话入注册表');
      assert.equal(sess!.runtime.harness.sandbox.name, 'ssh', '装配点分支:SshBackend 注入 Harness');

      // exec 工具链落假通道(工具 executor → safety.run → backend.exec → channel.execStart/execWait):
      // execCwd 产出 root URI(ssh://…),后端边界翻译拆出远端 path 段——通道拿到的恒是已翻译 cwd
      // (审查 C-1:root URI→远端路径翻译面,server spawn 不再吃 URI 形态恒 ENOENT)
      const out = await sess!.runtime.harness.tools.execute('exec', { command: 'echo hi', purpose: null, kind: 'inspect' }, sess!.runtime.harness.safety);
      assert.ok(out.ok, `exec 工具应成功:${JSON.stringify(out)}`);
      assert.ok(out.ok && out.value.stdout.includes('remote-ok'), '输出经通道回传');
      assert.deepEqual(fp.channel().execStarts, [{ cmd: 'echo hi', cwd: '/home/u/proj' }], '命令落通道,cwd=翻译后远端路径(root URI 拆 path 段,daemon 不对远程路径跑本地 path API)');

      // 远程工作区注册:workspace.json 落 ssh:// root(spec §3)
      const ws = JSON.parse(fs.readFileSync(path.join(resolveDataDir('ssh://t1/home/u/proj'), 'workspace.json'), 'utf8')) as { root: string };
      assert.equal(ws.root, 'ssh://t1/home/u/proj', 'workspace.json 注册远程 root');
    });
  });

  test('③b 远程主机未连接:400 中文报错,会话不落座', async () => {
    const fp = fakePool(['t1']);
    await withDaemon(fp.pool, async ({ base }) => {
      const r = await fetch(`${base}/session/new`, { method: 'POST', headers: AUTH, body: JSON.stringify({ root: 'ssh://offline/home/x' }) });
      assert.equal(r.status, 400, '未连接建会话 400');
      const body = (await r.json()) as { error: string };
      assert.match(body.error, /远程主机未连接/, '中文错误透传');
      // 对照:已连 host 建会话照常(隔离失败路径——失败只打未连的那一个 root)
      const r2 = await fetch(`${base}/session/new`, { method: 'POST', headers: AUTH, body: JSON.stringify({ root: 'ssh://t1/home/x' }) });
      assert.equal(r2.status, 200, '已连 host 建会话照常');
    });
  });

  test('③c 本地 root 对照组零变化:200 + sandbox.name=process;teardown 收口池(close 恰一次)', async () => {
    const fp = fakePool(['t1']);
    await withDaemon(fp.pool, async ({ base, tmp, daemon }) => {
      const r = await fetch(`${base}/session/new`, { method: 'POST', headers: AUTH, body: JSON.stringify({ root: tmp }) });
      assert.equal(r.status, 200, '本地 root 建会话 200');
      const { sessionId } = (await r.json()) as { sessionId: string };
      assert.equal(daemon.get(sessionId)!.runtime.harness.sandbox.name, 'process', '本地形态零变化');
    });
    assert.equal(fp.closeCalls(), 1, 'daemon close 收口池(幂等单次)');
  });
});
