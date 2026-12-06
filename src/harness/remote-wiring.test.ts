/**
 * Task 8 生产接线测试(审查 I-2):远程 root 的 Harness mcpReady 合成面——warmRemote 预取在
 * 每 run 入口真实发生且内容进上下文(假通道 sftpRead 留痕);内容变更第二轮 reloadContext 被调
 * (每 run 重 warm 控制器裁定,一致不刷屏);snapshotRestored 门跳过重建(attach 回种保真——
 * 回种快照不被磁盘重读覆盖,缓存照常更新交漂移检测)。
 * 运行纪律:经 scripts/test-env.cjs 环境预载(run-tests 注入;裸跑会泄入本机全局插件/全局规范)。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Harness } from './index';
import { SshBackend } from './security/ssh-sandbox';
import type { RemoteChannel, PtyStreamHandle } from '../serve/remote/connection-pool';

/** 远程通道假件:内存文件表(可变,set/delete 驱动「内容变更/档消失」场景)+ sftpRead 留痕 */
function fakeChannel(files: Record<string, string>): RemoteChannel & { reads: string[]; set(p: string, s: string): void; remove(p: string): void } {
  const table = new Map<string, Buffer>(Object.entries(files).map(([p, s]) => [p, Buffer.from(s, 'utf8')]));
  const reads: string[] = [];
  return {
    reads,
    set(p, s) {
      table.set(p, Buffer.from(s, 'utf8'));
    },
    remove(p) {
      table.delete(p);
    },
    async execStart() {
      return { execId: 'x-1' };
    },
    async execWait() {
      return { exitCode: 0 };
    },
    async execKill() {},
    async sftpRead(p: string) {
      reads.push(p);
      const f = table.get(p);
      if (f === undefined) throw new Error(`远程读文件失败(${p}):no such file`);
      return f;
    },
    async sftpWrite() {},
    async sftpStat() {
      return null;
    },
    async sftpReaddir() {
      return [];
    },
    async sftpUnlink() {},
    async openPty(_opts: { cwd: string; cols: number; rows: number }): Promise<PtyStreamHandle> {
      throw new Error('夹具不实现 pty');
    },
    close() {},
  };
}

const REMOTE_ROOT = 'ssh://t1/home/u/proj';
const SUNSHINE = '/home/u/proj/SUNSHINE.md';

function remoteHarness(ch: ReturnType<typeof fakeChannel>): Harness {
  return new Harness({ root: REMOTE_ROOT, backend: new SshBackend(ch) });
}

test('mcpReady 合成面:warm 发生(sftpRead 留痕)且内容进上下文快照', async () => {
  const ch = fakeChannel({ [SUNSHINE]: '# P\nrule one\n' });
  const h = remoteHarness(ch);
  await h.mcpReady();
  assert.ok(ch.reads.includes(SUNSHINE), '通道预取真实发生(run 入口 await 点)');
  const items = h.context.snapshotView().filter((i) => i.kind === 'instruction' && i.content === 'rule one');
  assert.equal(items.length, 1, '远端 SUNSHINE 行进上下文指令层');
});

test('每 run 重 warm:一致不刷屏(零 snap),变更第二轮 reloadContext(snap+新内容进快照)', async () => {
  const ch = fakeChannel({ [SUNSHINE]: 'v1 line\n' });
  const h = remoteHarness(ch);
  const snaps: string[] = [];
  h.context.onContextChange((c) => {
    if (c.kind === 'snap') snaps.push('snap');
  });
  await h.mcpReady();
  assert.equal(snaps.length, 1, '首读=变更:快照重建一次');
  await h.mcpReady(); // 内容一致:不 reload 防 ctx-snap 刷屏(审查 I-1 裁定)
  assert.equal(snaps.length, 1, '一致轮零 snap');
  ch.set(SUNSHINE, 'v2 line\n'); // /init 经通道写盘的模拟:下一 run 即生效
  await h.mcpReady();
  assert.equal(snaps.length, 2, '变更轮 reloadContext 被调');
  assert.ok(h.context.snapshotView().some((i) => i.content === 'v2 line\n'.trim()), '新内容进快照');
  assert.ok(!h.context.snapshotView().some((i) => i.content === 'v1 line'), '旧内容退出快照');
});

test('snapshotRestored 门:attach 回种快照跳过重建(缓存照常更新交漂移检测)', async () => {
  const ch = fakeChannel({ [SUNSHINE]: 'frozen line\n' });
  const h = remoteHarness(ch);
  await h.mcpReady();
  // 模拟 attach 回种(archive 快照直注入;restoreSnapshot 命中即置门)
  const snap = h.context.snapshotExport();
  assert.ok(h.context.restoreSnapshot(snap), '回种合法');
  ch.set(SUNSHINE, 'changed on remote\n'); // 磁盘已变
  await h.mcpReady();
  assert.ok(
    !h.context.snapshotView().some((i) => i.content === 'changed on remote'),
    '回种过的快照不被磁盘重读覆盖(冻结保真)',
  );
  assert.equal(h.context.loader.readSunshinex(), 'changed on remote\n', '缓存照常更新——漂移检测按回种基线比对可如实尾追');
  assert.ok(h.context.snapshotView().some((i) => i.content === 'frozen line'), '回种内容保持');
});
