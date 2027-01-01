/**
 * /remote 运维面 handler 单测(Task 10,spec §4/§8):假 io(send 捕获/readJson 注入)+ 假池
 * (ensure/release/discard/stateOf 记账)+ 临时档 HostStore——CRUD/409/test 两态(ready 探状态
 * 不拆线断言零 ensure;未连 ensure+release 配对)/dirpicker 形状与手拆 parent/面未装配 400。
 * 环境隔离:SUNSHINEX_PROJECTS_DIR 钉本文件私有 tmp(referencingWorkspaces 缺省扫 projectsRoot,
 * 409 判定夹具落同一根);档路径注入,绝不触真实 ~/.sunshinex。
 */
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as http from 'node:http';
import * as os from 'node:os';
import * as path from 'node:path';
import {
  handleHostsList, handleHostsCreate, handleHostsUpdate, handleHostsDelete,
  handleHostsTest, handleRemoteDirpicker, type RemoteHostsHandlerIo,
} from './handlers';
import { HostStore } from './host-store';
import type { RemoteBackendPool } from './backend-factory';
import type { PoolEntryState } from './connection-pool';
import type { RemoteChannel } from '../../types';

// referencingWorkspaces 缺省扫 projectsRoot()——钉本文件私有根(进程级,测试文件即进程)
const PROJECTS = fs.mkdtempSync(path.join(os.tmpdir(), 'remote-handlers-proj-'));
process.env.SUNSHINEX_PROJECTS_DIR = PROJECTS;

/** 假通道:dirpicker 面(sftpReaddir/sftpStat 按预置 dirs/files 表;stat/read 记账)。 */
function fakeChannel(dirs: string[], files: string[] = []): RemoteChannel & { statCalls: string[]; readCalls: string[] } {
  const dirSet = new Set(dirs);
  const fileSet = new Set(files);
  const statCalls: string[] = [];
  const readCalls: string[] = [];
  const parentOf = (full: string): string => {
    const i = full.lastIndexOf('/');
    return i <= 0 ? '/' : full.slice(0, i);
  };
  return {
    statCalls,
    readCalls,
    async execStart() { throw new Error('not implemented'); },
    async execWait() { throw new Error('not implemented'); },
    async execKill() { /* stub */ },
    async sftpRead() { throw new Error('not implemented'); },
    async sftpWrite() { /* stub */ },
    async sftpStat(p: string) {
      statCalls.push(p);
      if (dirSet.has(p)) return { isDirectory: true };
      return fileSet.has(p) ? { isDirectory: false } : null;
    },
    async sftpReaddir(p: string) {
      readCalls.push(p);
      if (!dirSet.has(p)) throw new Error(`Failed to read remote directory (${p}): no such dir`);
      const names = new Set<string>();
      for (const d of dirSet) {
        if (d !== p && parentOf(d) === p) names.add(d.slice(p === '/' ? 1 : p.length + 1));
      }
      for (const f of fileSet) {
        if (parentOf(f) === p) names.add(f.slice(p === '/' ? 1 : p.length + 1));
      }
      return [...names];
    },
    async sftpUnlink() { /* stub */ },
    async openPty() { throw new Error('not implemented'); },
    close() { /* stub */ },
  };
}

/** 假池:readyIds 即 channelIfReady 命中(stateOf 同步记 ready);ensure/release/discard 全记账
 *  ——test 面两态「ready 探状态零 ensure」「未连 ensure+release 配对」与 DELETE「discard 拆线」
 *  的断言锚;setEnsureError 逼「归一化错误透出」分支。 */
function fakePool(readyIds: string[], channel?: RemoteChannel): RemoteBackendPool & {
  ensures: string[];
  releases: string[];
  discards: string[];
  refsOf(id: string): number;
  setEnsureError(msg: string): void;
} {
  const ch = channel ?? fakeChannel([]);
  const ensures: string[] = [];
  const releases: string[] = [];
  const discards: string[] = [];
  const refs = new Map<string, number>();
  const states = new Map<string, PoolEntryState>();
  for (const id of readyIds) states.set(id, { hostId: id, state: 'ready', refs: 0 });
  let ensureError: string | undefined;
  return {
    ensures,
    releases,
    discards,
    isReady: (id: string) => readyIds.includes(id),
    channelIfReady: (id: string) => (readyIds.includes(id) ? ch : undefined),
    async ensure(id: string): Promise<RemoteChannel> {
      ensures.push(id);
      if (ensureError !== undefined) throw new Error(ensureError);
      refs.set(id, (refs.get(id) ?? 0) + 1);
      states.set(id, { hostId: id, state: 'ready', refs: refs.get(id)! });
      return ch;
    },
    release(id: string): void {
      releases.push(id);
      refs.set(id, Math.max(0, (refs.get(id) ?? 0) - 1));
    },
    discard(id: string): void { discards.push(id); },
    stateOf(id: string): PoolEntryState {
      return states.get(id) ?? { hostId: id, state: 'idle', refs: 0 };
    },
    refsOf: (id: string) => refs.get(id) ?? 0,
    setEnsureError: (msg: string) => { ensureError = msg; },
  } as unknown as ReturnType<typeof fakePool>;
}

/** 假 io:send 捕获 + readJson 注入解析体(body.next)+ broadcast 计数。 */
function fakeIo(hosts: HostStore | undefined, pool: RemoteBackendPool): {
  io: RemoteHostsHandlerIo;
  sent: Array<{ status: number; body: object }>;
  next(body: unknown): void;
  broadcasts(): number;
} {
  const sent: Array<{ status: number; body: object }> = [];
  let broadcasts = 0;
  let nextBody: unknown;
  const io: RemoteHostsHandlerIo = {
    send: (_res, status, body) => { sent.push({ status, body }); },
    readJson: async () => ({ ok: true, body: nextBody }),
    hosts,
    pool,
    broadcast: () => { broadcasts += 1; },
  };
  return { io, sent, next: (b) => { nextBody = b; }, broadcasts: () => broadcasts };
}

const NULL_RES = null as unknown as http.ServerResponse;
const NULL_REQ = null as unknown as http.IncomingMessage;
const reqOf = (url: string): http.IncomingMessage => ({ url } as unknown as http.IncomingMessage);

/** 临时档 HostStore:注入档路径,绝不触真实 ~/.sunshinex。 */
function tmpStore(): HostStore {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'remote-handlers-store-'));
  return new HostStore(path.join(dir, 'remote-hosts.json'));
}

describe('remote handlers — GET/POST /remote/hosts', () => {
  test('GET 清单:state/lastError/hasPassphrase/hasPassword 投影+凭据明文回显(2026-12-07 用户裁定「ssh密码可以回显」——推翻旧「凭据不出户」:单机自有工具,编辑表单预填需要)', () => {
    const hosts = tmpStore();
    hosts.add({ name: '甲', host: 'u@a', auth: 'password', password: 'SECRET-PW', enabled: true });
    hosts.add({ name: '乙', host: 'u@b', auth: 'key', keyPath: '/keys/id_ed25519', keyPassphrase: 'SECRET-PP', enabled: false });
    const ids = hosts.list().map((h) => h.id);
    const pool = fakePool([ids[1]!]);
    const { io, sent } = fakeIo(hosts, pool);
    handleHostsList(io, NULL_RES);
    assert.equal(sent[0]!.status, 200);
    const rows = (sent[0]!.body as { hosts: Array<Record<string, unknown>> }).hosts;
    assert.equal(rows.length, 2);
    assert.deepEqual(rows[0], {
      id: ids[0], name: '甲', host: 'u@a', auth: 'password', enabled: true,
      hasPassphrase: false, hasPassword: true, password: 'SECRET-PW', state: 'idle',
    }, '甲:idle/有密码投影+明文回显;port/keyPath 缺省不出字段');
    assert.equal(rows[1]!.state, 'ready', '乙:池 stateOf 透出');
    const text = JSON.stringify(sent[0]!.body);
    assert.equal(text.includes('SECRET-PW'), true, 'password 明文回显(编辑表单预填)');
    assert.equal(text.includes('SECRET-PP'), true, 'keyPassphrase 明文回显');
    assert.equal(text.includes('/keys/id_ed25519'), true, 'keyPath 非凭据,照透(GUI 表单预填)');
  });

  test('POST:成功建档+投影/broadcast;重名 409;形状校验族 400', async () => {
    const hosts = tmpStore();
    const pool = fakePool([]);
    const { io, sent, broadcasts, next } = fakeIo(hosts, pool);
    next({ name: 'work', host: 'u@h', port: 22, auth: 'key', keyPath: '/k', enabled: false });
    await handleHostsCreate(io, NULL_REQ, NULL_RES);
    assert.equal(sent[0]!.status, 200);
    const made = (sent[0]!.body as { ok: boolean; host: { id: string; enabled: boolean; hasPassword: boolean; hasPassphrase: boolean } }).host;
    assert.equal(made.enabled, false, '显式 enabled=false 落档');
    assert.equal(hosts.get(made.id)!.keyPath, '/k');
    assert.equal(broadcasts(), 1, '写面成功 broadcast');

    next({ name: ' work ', host: 'u@h2', auth: 'agent' });
    await handleHostsCreate(io, NULL_REQ, NULL_RES);
    assert.equal(sent[1]!.status, 409, '重名(trim 后全等)409');
    assert.match((sent[1]!.body as { error: string }).error, /same name already exists/);

    const bads: Array<[Record<string, unknown>, RegExp]> = [
      [{ host: 'u@h', auth: 'agent' }, /Host name/],
      [{ name: 'x', auth: 'agent' }, /Connection target/],
      [{ name: 'x', host: 'u@h', auth: 'token' }, /Auth mode/],
      [{ name: 'x', host: 'u@h', auth: 'agent', port: 0 }, /Port/],
      [{ name: 'x', host: 'u@h', auth: 'agent', port: 1.5 }, /Port/],
      [{ name: 'x', host: 'u@h', auth: 'agent', enabled: 'yes' }, /enabled/],
      [{ name: 'x', host: 'u@h', auth: 'agent', password: 42 }, /password/],
      [{}, /Host name/],
    ];
    let i = 2;
    for (const [body, re] of bads) {
      next(body);
      await handleHostsCreate(io, NULL_REQ, NULL_RES);
      assert.equal(sent[i]!.status, 400, `bad#${i - 2} 应 400`);
      assert.match((sent[i]!.body as { error: string }).error, re);
      i += 1;
    }
    assert.equal(hosts.list().length, 1, '拒绝面零建档');
    assert.equal(broadcasts(), 1, '拒绝面零 broadcast');
  });

  test('POST 缺省 enabled=true 且凭据空串不入档', async () => {
    const hosts = tmpStore();
    const { io, sent, next } = fakeIo(hosts, fakePool([]));
    next({ name: 'b', host: 'u@b', auth: 'password', password: '', keyPassphrase: '' });
    await handleHostsCreate(io, NULL_REQ, NULL_RES);
    assert.equal(sent[0]!.status, 200);
    const row = (sent[0]!.body as { host: { enabled: boolean; hasPassword: boolean; hasPassphrase: boolean } }).host;
    assert.equal(row.enabled, true, '缺省启用');
    assert.equal(row.hasPassword, false, '空串凭据不入档');
    assert.equal(row.hasPassphrase, false);
  });
});

describe('remote handlers — PATCH/DELETE :id', () => {
  test('PATCH:部分更新/重名 409(对其他档案)/未知 404/空 patch 400/凭据空串=清除', async () => {
    const hosts = tmpStore();
    const a = hosts.add({ name: 'A', host: 'u@a', auth: 'password', password: 'PW', enabled: true });
    hosts.add({ name: 'B', host: 'u@b', auth: 'agent', enabled: true });
    const { io, sent, broadcasts, next } = fakeIo(hosts, fakePool([]));

    next({ enabled: false, port: 2222 }); // 部分更新,其余不动
    await handleHostsUpdate(io, NULL_REQ, NULL_RES, a.id);
    assert.equal(sent[0]!.status, 200);
    const updated = hosts.get(a.id)!;
    assert.equal(updated.enabled, false);
    assert.equal(updated.port, 2222);
    assert.equal(updated.password, 'PW', '缺省不动凭据');
    assert.equal(broadcasts(), 1);

    next({ name: 'B' });
    await handleHostsUpdate(io, NULL_REQ, NULL_RES, a.id);
    assert.equal(sent[1]!.status, 409, '改名为他档名 409');
    next({ name: 'A' });
    await handleHostsUpdate(io, NULL_REQ, NULL_RES, a.id);
    assert.equal(sent[2]!.status, 200, '自己名(全等)放行');

    next({ enabled: true });
    await handleHostsUpdate(io, NULL_REQ, NULL_RES, 'ghost');
    assert.equal(sent[3]!.status, 404);

    next({});
    await handleHostsUpdate(io, NULL_REQ, NULL_RES, a.id);
    assert.equal(sent[4]!.status, 400, '空 patch 400');
    next({ unrelated: 1 });
    await handleHostsUpdate(io, NULL_REQ, NULL_RES, a.id);
    assert.equal(sent[5]!.status, 400, '无可更新字段同 400');

    next({ password: '' });
    await handleHostsUpdate(io, NULL_REQ, NULL_RES, a.id);
    assert.equal(sent[6]!.status, 200);
    assert.equal((sent[6]!.body as { host: { hasPassword: boolean } }).host.hasPassword, false, '清除后投影 hasPassword=false');
    assert.equal(hosts.get(a.id)!.password, '', '空串=清除语义落档');
  });

  test('DELETE:引用命中 409「仍有工作区引用」/放行后 remove+discard+broadcast/未知 404', () => {
    const hosts = tmpStore();
    const h = hosts.add({ name: 'H', host: 'u@h', auth: 'agent', enabled: true });
    const pool = fakePool([]);
    const { io, sent, broadcasts } = fakeIo(hosts, pool);
    // 引用夹具:projectsRoot 下 <slug>/data/workspace.json root=ssh://<id>/…
    const slug = 'ws-ref-fixture';
    const fixture = path.join(PROJECTS, slug, 'data', 'workspace.json');
    fs.mkdirSync(path.dirname(fixture), { recursive: true });
    fs.writeFileSync(fixture, JSON.stringify({ root: `ssh://${h.id}/home/u/x` }));
    try {
      handleHostsDelete(io, NULL_RES, h.id);
      assert.equal(sent[0]!.status, 409);
      assert.match((sent[0]!.body as { error: string }).error, /Workspaces still reference/);
      assert.ok(hosts.get(h.id) !== undefined, '409 不删档');
      assert.deepEqual(pool.discards, [], '409 不拆线');
      assert.equal(broadcasts(), 0);

      fs.rmSync(path.join(PROJECTS, slug), { recursive: true, force: true }); // 摘引用 → 放行
      handleHostsDelete(io, NULL_RES, h.id);
      assert.equal(sent[1]!.status, 200);
      assert.deepEqual(sent[1]!.body, { ok: true });
      assert.equal(hosts.get(h.id), undefined, '档案删除');
      assert.deepEqual(pool.discards, [h.id], 'discard 立即收线');
      assert.equal(broadcasts(), 1);

      handleHostsDelete(io, NULL_RES, h.id);
      assert.equal(sent[2]!.status, 404);
    } finally {
      fs.rmSync(path.join(PROJECTS, slug), { recursive: true, force: true });
    }
  });
});

describe('remote handlers — POST :id/test(重建连接语义,2026-12-08 用户裁定)', () => {
  test('重建:ready 在座也 discard 拆线→全链 ensure→release(完整初始化流程,非只探状态)', async () => {
    const hosts = tmpStore();
    const h = hosts.add({ name: 'H', host: 'u@h', auth: 'agent', enabled: true });
    const ch = fakeChannel([]);
    let pingCalls = 0;
    (ch as unknown as { ping(): Promise<void> }).ping = async () => { pingCalls += 1; };
    const pool = fakePool([h.id], ch);
    const { io, sent } = fakeIo(hosts, pool);
    await handleHostsTest(io, NULL_RES, h.id);
    assert.deepEqual(sent, [{ status: 200, body: { ok: true, state: 'ready' } }]);
    assert.deepEqual(pool.discards, [h.id], '重建=先拆现有连接');
    assert.deepEqual(pool.ensures, [h.id], '拆后全链 ensure(完整初始化流程)');
    assert.deepEqual(pool.releases, [h.id], 'ensure 后立即 release');
    assert.deepEqual(pool.refsOf(h.id), 0, '引用归零');
  });

  test('未连 ensure+立即 release:refs 配对归零;失败 400 归一化文案透出', async () => {
    const hosts = tmpStore();
    const h = hosts.add({ name: 'H', host: 'u@h', auth: 'agent', enabled: true });
    const pool = fakePool([], fakeChannel([]));
    const { io, sent } = fakeIo(hosts, pool);
    await handleHostsTest(io, NULL_RES, h.id); // 成功态
    assert.deepEqual(sent[0], { status: 200, body: { ok: true, state: 'ready' } });
    assert.deepEqual(pool.ensures, [h.id]);
    assert.deepEqual(pool.releases, [h.id], 'ensure 后立即 release(无会话持有场景)');
    assert.equal(pool.refsOf(h.id), 0, '引用归零,闲置窗自然收线');

    pool.setEnsureError('SSH authentication failed: wrong password or credentials not accepted by the server - check username/password/key (simulated)');
    await handleHostsTest(io, NULL_RES, h.id); // 失败态:归一化连接错误(pool 内 normalizeSSHConnectError 产物,en 规范串)400 透出
    assert.equal(sent[1]!.status, 400);
    const errBody = sent[1]!.body as { ok: boolean; error: string };
    assert.equal(errBody.ok, false);
    assert.match(errBody.error, /SSH authentication failed/);
    assert.equal(pool.refsOf(h.id), 0, '失败不占坑(ensure 失败引用计数只在成功后 +1)');
  });

  test('未知 id 404;ensure 缺席的假池未连 400 明示', async () => {
    const hosts = tmpStore();
    hosts.add({ name: 'H', host: 'u@h', auth: 'agent', enabled: true });
    const { io, sent } = fakeIo(hosts, fakePool([]));
    await handleHostsTest(io, NULL_RES, 'ghost');
    assert.equal(sent[0]!.status, 404);
    const bare = fakeIo(hosts, { isReady: () => false, channelIfReady: () => undefined });
    await handleHostsTest(bare.io, NULL_RES, hosts.list()[0]!.id);
    assert.equal(bare.sent[0]!.status, 400);
    assert.match((bare.sent[0]!.body as { error: string }).error, /does not support on-demand connect/);
  });
});

describe('remote handlers — GET /remote/dirpicker', () => {
  test('形状 {path,parent,dirs}:parent 手拆/dir 过滤裸名码点序/stat 逐项记账', async () => {
    const hosts = tmpStore();
    const h = hosts.add({ name: 'H', host: 'u@h', auth: 'agent', enabled: true });
    const ch = fakeChannel(['/', '/home', '/home/u', '/home/u/proj', '/home/u/proj/.git', '/etc'], ['/home/u/README.md', '/home/u/app.ts']);
    const pool = fakePool([], ch);
    const { io, sent } = fakeIo(hosts, pool);
    const q = (host: string, p?: string): string => `http://127.0.0.1/remote/dirpicker?host=${encodeURIComponent(host)}${p !== undefined ? `&path=${encodeURIComponent(p)}` : ''}`;

    await handleRemoteDirpicker(io, reqOf(q(h.id, '/home/u')), NULL_RES);
    assert.equal(sent[0]!.status, 200);
    assert.deepEqual(sent[0]!.body, { path: '/home/u', parent: '/home', dirs: ['proj'] }, '目录过滤逐项 stat,裸名码点序;文件不入列');
    assert.deepEqual(ch.readCalls, ['/home/u']);
    assert.deepEqual(ch.statCalls, ['/home/u/proj', '/home/u/README.md', '/home/u/app.ts'], '逐条目 stat 分型(顺序=名册序)');
    assert.equal(pool.refsOf(h.id), 0, 'ensure/release 配对归零');

    await handleRemoteDirpicker(io, reqOf(q(h.id)), NULL_RES);
    assert.equal(sent[1]!.status, 200);
    assert.deepEqual(sent[1]!.body, { path: '/', parent: '/', dirs: ['etc', 'home'] }, '缺 path 缺省远端根;根 parent=/(根自父);dirs 码点序');

    await handleRemoteDirpicker(io, reqOf(q(h.id, '/home')), NULL_RES);
    assert.equal((sent[2]!.body as { parent: string }).parent, '/', '/home 的 parent=/(无更上层)');

    await handleRemoteDirpicker(io, reqOf(q(h.id, '/home/u/proj/')), NULL_RES);
    assert.deepEqual(sent[3]!.body, { path: '/home/u/proj', parent: '/home/u', dirs: ['.git'] }, '尾斜杠归一(本地 path.resolve 语义镜像),parent 手拆');
  });

  test('错误族:host 缺参 400/非绝对与 tilde 400/主机不存在 404/readdir 失败 400/未连与 ensure 失败 400', async () => {
    const hosts = tmpStore();
    const h = hosts.add({ name: 'H', host: 'u@h', auth: 'agent', enabled: true });
    const ch = fakeChannel(['/home']);
    const pool = fakePool([], ch);
    const { io, sent } = fakeIo(hosts, pool);

    await handleRemoteDirpicker(io, reqOf('/remote/dirpicker'), NULL_RES);
    assert.equal(sent[0]!.status, 400);
    assert.match((sent[0]!.body as { error: string }).error, /host query param required/);

    await handleRemoteDirpicker(io, reqOf(`/remote/dirpicker?host=${h.id}&path=rel/path`), NULL_RES);
    assert.equal(sent[1]!.status, 400);
    assert.match((sent[1]!.body as { error: string }).error, /绝对路径/);

    await handleRemoteDirpicker(io, reqOf(`/remote/dirpicker?host=${h.id}&path=${encodeURIComponent('/~/x')}`), NULL_RES);
    assert.equal(sent[2]!.status, 400);
    assert.match((sent[2]!.body as { error: string }).error, /~ 简写/);

    await handleRemoteDirpicker(io, reqOf(`/remote/dirpicker?host=ghost`), NULL_RES);
    assert.equal(sent[3]!.status, 404);

    await handleRemoteDirpicker(io, reqOf(`/remote/dirpicker?host=${h.id}&path=${encodeURIComponent('/no/such')}`), NULL_RES);
    assert.equal(sent[4]!.status, 400);
    assert.match((sent[4]!.body as { error: string }).error, /Failed to read remote directory/);
    assert.equal(pool.refsOf(h.id), 0, 'readdir 失败引用照样配对归零');

    const bare = fakeIo(hosts, { isReady: () => false, channelIfReady: () => undefined }); // ensure 缺席(裸假池)且未连
    await handleRemoteDirpicker(bare.io, reqOf(`/remote/dirpicker?host=${h.id}`), NULL_RES);
    assert.equal(bare.sent[0]!.status, 400);
    assert.match((bare.sent[0]!.body as { error: string }).error, /Remote host not connected/);

    const pool2 = fakePool([], ch); // ensure 抛(未连真池形态)→ 400 归一化文案 + 不误 release
    pool2.setEnsureError('SSH handshake timed out after 60s: host unreachable, sshd not listening, or network unreachable');
    const io2 = fakeIo(hosts, pool2).io;
    await handleRemoteDirpicker(io2, reqOf(`/remote/dirpicker?host=${h.id}`), NULL_RES);
    assert.equal(pool2.ensures.length, 1);
    assert.equal(pool2.releases.length, 0, 'ensure 失败不 release(引用只在成功后 +1)');
  });
});

describe('remote handlers — 面未装配(hosts=undefined)', () => {
  test('六端点恒 400「面未装配」,池零触达', async () => {
    const pool = fakePool([]);
    const { io, sent, next } = fakeIo(undefined, pool);
    handleHostsList(io, NULL_RES);
    next({ name: 'x', host: 'u@h', auth: 'agent' });
    await handleHostsCreate(io, NULL_REQ, NULL_RES);
    next({ enabled: true });
    await handleHostsUpdate(io, NULL_REQ, NULL_RES, 'id');
    handleHostsDelete(io, NULL_RES, 'id');
    await handleHostsTest(io, NULL_RES, 'id');
    await handleRemoteDirpicker(io, reqOf('/remote/dirpicker?host=h'), NULL_RES);
    assert.equal(sent.length, 6);
    for (const s of sent) {
      assert.equal(s.status, 400);
      assert.match((s.body as { error: string }).error, /remote host face is not assembled/);
    }
    assert.deepEqual(pool.ensures, [], '未装配面零池触达');
    assert.deepEqual(pool.discards, []);
  });
});
