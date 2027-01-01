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
import type { RemoteChannel } from '../../types';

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
      isReadyCalls.push(hostId); // 惰性源查询键同 hostId(2026-12-07 撤 isReady 门后本面即问询点)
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

test('①b hostId 解析自 root(ssh://<hostId>/<path>),通道源按它问池', async () => {
  const pool = fakePool(fakeChannel(), ['host-abc']);
  const b = backendForRoot('ssh://host-abc/home/x', pool);
  await b.exec('echo hi', { cwd: '/x' }); // 首条操作触发通道源(channelIfReady 查询)
  assert.deepEqual(pool.isReadyCalls, ['host-abc'], '通道源问询键=parseRemoteRoot 的 hostId');
});

test('①c 断连不拦装配(2026-12-07 用户裁定),首条远程操作中文报错点名 hostId,不静默回退本地', async () => {
  const pool = fakePool(fakeChannel(), []);
  const b = backendForRoot('ssh://offline-1/home/x', pool); // 断连:装配恒成功(惰性源)
  const r = await b.exec('echo x', { cwd: 'ssh://offline-1/home/x' });
  assert.equal(r.ok, false, '操作面才失败');
  assert.ok(!r.ok && /Remote host not connected \(offline-1\)/.test(r.error.message), '错误含 hostId');
  // 窄竞态窗口(isReady 真但通道已不在)且无 ensure:同文案确定失败
  const flaky: RemoteBackendPool = {
    isReady: () => true,
    channelIfReady: () => undefined,
  };
  const b2 = backendForRoot('ssh://racy/home/x', flaky);
  const r2 = await b2.exec('echo x', { cwd: '/x' });
  assert.ok(!r2.ok && /Remote host not connected \(racy\)/.test(r2.error.message));
});

test('①e 严格形态门(审查 C-1⑤):tilde 简写/装配期归一化中文错误(与断连无关,恒拒)', () => {
  const pool = fakePool(fakeChannel(), ['t1']);
  assert.throws(() => backendForRoot('ssh://t1/~/proj', pool), /~ 不展开/, 'tilde 形态装配期即拒(~ 不展开)');
  // 合法形态+断连池:装配恒成功(惰性源,①c 操作面才报)
  const b = backendForRoot('ssh://t1/home/u/proj', fakePool(fakeChannel(), []));
  assert.ok(b instanceof SshBackend);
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

test('①f 断连+池带 ensure:首条操作按需重连成功(2026-12-07 用户裁定「自动触发重连,不要等报错」)', async () => {
  const channel = fakeChannel();
  const ensureCalls: string[] = [];
  const pool: RemoteBackendPool = {
    ...fakePool(channel, []),
    ensure: (hostId: string) => {
      ensureCalls.push(hostId);
      return Promise.resolve(channel);
    },
  };
  const b = backendForRoot('ssh://lazy-1/home/proj', pool);
  const r = await b.exec('echo hi', { cwd: '/x' });
  assert.equal(r.ok, true, 'ensure 重连后操作成功');
  assert.deepEqual(ensureCalls, ['lazy-1'], 'ensure 按 hostId 重连');
});
