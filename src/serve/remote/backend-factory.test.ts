/**
 * BackendFactory 单测(Task 6,简报 Step 1①):`ssh://` root → SshBackend、本地 root →
 * ProcessSandbox、未连接抛中文错误、同一 root 两次调用连接复用(同一通道实例承载)。
 * 假池=RemoteBackendPool 结构假件(isReady/channelIfReady 面),免构造 HostStore/ssh2。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ProcessSandbox } from '../../harness/security/sandbox';
import { SshBackend } from '../../harness/security/ssh-sandbox';
import { backendForRoot, type RemoteBackendPool } from './backend-factory';
import type { RemoteChannel } from './connection-pool';

/** 假通道:只记录 execStart 调用(复用断言面),其余面抛错(本测不触)。 */
function fakeChannel(): RemoteChannel & { started: Array<{ cmd: string; cwd: string }> } {
  const started: Array<{ cmd: string; cwd: string }> = [];
  return {
    started,
    async execStart(p) {
      started.push({ cmd: p.cmd, cwd: p.cwd });
      return { execId: `x-${started.length}` };
    },
    async execWait() {
      return { exitCode: 0 };
    },
    async execKill() {},
    async sftpRead() {
      return Buffer.from('');
    },
    async sftpWrite() {},
    async sftpStat() {
      return null;
    },
    async sftpReaddir() {
      return [];
    },
    async sftpUnlink() {},
    async openPty() {
      throw new Error('not implemented');
    },
    close() {},
  };
}

/** 假池:readyIds 集合内的 hostId 视为已连(返回同一通道)。 */
function fakePool(channel: RemoteChannel, readyIds: string[]): RemoteBackendPool & { isReadyCalls: string[] } {
  const isReadyCalls: string[] = [];
  return {
    isReadyCalls,
    isReady(hostId: string) {
      isReadyCalls.push(hostId);
      return readyIds.includes(hostId);
    },
    channelIfReady(hostId: string) {
      return readyIds.includes(hostId) ? channel : undefined;
    },
  };
}

test('①a ssh:// root → SshBackend(name=ssh);本地 root → ProcessSandbox(name=process)', () => {
  const pool = fakePool(fakeChannel(), ['t1']);
  const remote = backendForRoot('ssh://t1/home/u/proj', pool);
  assert.ok(remote instanceof SshBackend, '远程 root 落 SshBackend');
  assert.equal(remote.name, 'ssh');
  const local = backendForRoot('/tmp/proj', pool);
  assert.ok(local instanceof ProcessSandbox, '本地 root 落 ProcessSandbox');
  assert.equal(local.name, 'process');
});

test('①b hostId 解析自 root(ssh://<hostId>/<path>),isReady 按它问池', () => {
  const pool = fakePool(fakeChannel(), ['host-abc']);
  backendForRoot('ssh://host-abc/home/x', pool);
  assert.deepEqual(pool.isReadyCalls, ['host-abc'], 'isReady 问询键=parseRemoteRoot 的 hostId');
});

test('①c 未连接:中文错误点名 hostId,不静默回退本地', () => {
  const pool = fakePool(fakeChannel(), []);
  assert.throws(() => backendForRoot('ssh://offline-1/home/x', pool), /远程主机未连接\(offline-1\)/, '错误含 hostId 且中文');
  // 窄竞态窗口(isReady 真但通道已不在):同文案确定失败
  const flaky: RemoteBackendPool = {
    isReady: () => true,
    channelIfReady: () => undefined,
  };
  assert.throws(() => backendForRoot('ssh://racy/home/x', flaky), /远程主机未连接\(racy\)/);
});

test('①e 严格形态门(审查 C-1⑤):tilde 简写/装配期归一化中文错误(isReady 之前即拒)', () => {
  const pool = fakePool(fakeChannel(), ['t1']);
  assert.throws(() => backendForRoot('ssh://t1/~/proj', pool), /~ 不展开/, 'tilde 形态装配期即拒(~ 不展开)');
  assert.throws(() => backendForRoot('ssh://t1/home/u/proj', fakePool(fakeChannel(), [])), /远程主机未连接/, '合法形态仍走 isReady 门');
});

test('①d 同一 root 两次调用连接复用:两个后端实例,同一通道承载(exec 落同池)', async () => {
  const channel = fakeChannel();
  const pool = fakePool(channel, ['ready-9']);
  const b1 = backendForRoot('ssh://ready-9/home/proj', pool);
  const b2 = backendForRoot('ssh://ready-9/home/proj', pool);
  assert.notEqual(b1, b2, '每次调用新 SshBackend 实例(Harness 每次装配各持一个)');
  await b1.exec('echo a', { cwd: '/x' });
  await b2.exec('echo b', { cwd: '/x' });
  assert.deepEqual(channel.started, [
    { cmd: 'echo a', cwd: '/x' },
    { cmd: 'echo b', cwd: '/x' },
  ], '两次调用同一通道(连接复用)');
});
