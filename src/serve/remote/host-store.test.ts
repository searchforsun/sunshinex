import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { HostStore, type RemoteHost } from './host-store';

/** 临时档路径:mkdtemp 隔离,绝不写真实 ~/.sunshinex(spec §4 档案测试注入式) */
function tmpFile(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'remote-hosts-'));
  return path.join(dir, 'remote-hosts.json');
}

/** add 入参形状(缺 id——id 由 store 生成) */
function mkHost(over: Partial<Omit<RemoteHost, 'id'>> = {}): Omit<RemoteHost, 'id'> {
  return {
    name: 'dev-box',
    host: 'me@203.0.113.7',
    port: 2222,
    auth: 'password',
    password: 'secret',
    enabled: true,
    ...over,
  };
}

test('缺档回空库(首启常态);add 生成 id 落盘,重开实例读回', () => {
  const file = tmpFile();
  const store = new HostStore(file);
  assert.deepEqual(store.list(), [], '缺档=空库');
  const added = store.add(mkHost());
  assert.ok(added.id.length > 0, 'add 生成稳定 id');
  assert.equal(store.get(added.id)?.name, 'dev-box');
  assert.deepEqual(store.list().length, 1);
  // 重开实例读回(落盘验证)
  const reopened = new HostStore(file);
  assert.equal(reopened.get(added.id)?.host, 'me@203.0.113.7');
});

test('CRUD 全链:add/update(partial patch)/remove 回 bool/get 缺席 undefined', () => {
  const file = tmpFile();
  const store = new HostStore(file);
  const a = store.add(mkHost({ name: 'a', auth: 'key', keyPath: '/u/.ssh/id_ed25519' }));
  const b = store.add(mkHost({ name: 'b', port: undefined, auth: 'agent', password: undefined }));
  // update:partial patch 只改命名字段,其余不动;支持补 hostKeyFingerprint(TOFU 首连记录面)
  const updated = store.update(a.id, { name: 'a2', hostKeyFingerprint: 'sha256:abc' });
  assert.equal(updated?.name, 'a2');
  assert.equal(updated?.hostKeyFingerprint, 'sha256:abc');
  assert.equal(updated?.keyPath, '/u/.ssh/id_ed25519', '未点名字段不动');
  assert.equal(store.update('no-such-id', { name: 'x' }), undefined, '缺席 id update 回 undefined');
  // remove:命中 true + 落盘;缺席 false
  assert.equal(store.remove(b.id), true);
  assert.equal(store.remove(b.id), false, '重复删回 false');
  assert.equal(store.get(b.id), undefined);
  const reopened = new HostStore(file);
  assert.deepEqual(reopened.list().map((h) => h.id), [a.id], '删除已落盘');
  assert.equal(reopened.get(a.id)?.name, 'a2');
});

test('坏档 quarantine:改档回空库不抛,原档改名 corrupt-<ts> 留痕', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'remote-hosts-'));
  const file = path.join(dir, 'remote-hosts.json');
  fs.writeFileSync(file, 'not json at all', 'utf8');
  const store = new HostStore(file);
  assert.deepEqual(store.list(), [], '坏 JSON 回空库');
  assert.ok(fs.readdirSync(dir).some((n) => n.startsWith('remote-hosts.corrupt-')), '原档改名隔离');
  // 隔离后可正常 add(新档干净)
  const added = store.add(mkHost());
  assert.equal(new HostStore(file).get(added.id)?.name, 'dev-box');
});

test('坏档 quarantine 变体:version 错 / hosts 非数组 / 条目形状不合(缺 id/host/auth 越值)逐条滤除', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'remote-hosts-'));
  const file = path.join(dir, 'remote-hosts.json');
  // version 非法 → 整档隔离
  fs.writeFileSync(file, JSON.stringify({ version: 9, hosts: [] }), 'utf8');
  assert.deepEqual(new HostStore(file).list(), []);
  // hosts 非数组 → 整档隔离
  fs.writeFileSync(file, JSON.stringify({ version: 1, hosts: {} }), 'utf8');
  assert.deepEqual(new HostStore(file).list(), []);
  // 条目形状:合法条目保留,缺 id/缺 host/auth 越值/非对象逐条滤除
  fs.writeFileSync(file, JSON.stringify({
    version: 1,
    hosts: [
      { id: 'ok1', name: 'ok', host: 'a@b', auth: 'password', password: 'p', enabled: true },
      { name: 'no-id', host: 'a@b', auth: 'password', enabled: true },
      { id: 'no-host', name: 'x', auth: 'password', enabled: true },
      { id: 'bad-auth', name: 'x', host: 'a@b', auth: 'ssh', enabled: true },
      { id: 'no-enabled', name: 'x', host: 'a@b', auth: 'agent' },
      'not-an-object',
    ],
  }), 'utf8');
  const store = new HostStore(file);
  assert.deepEqual(store.list().map((h) => h.id), ['ok1'], '宽容过滤只收形状合的条目');
});

test('referencingWorkspaces:扫 workspace.json 的 root 含 ssh://<id>/ 前缀,回引用 slug(注入临时扫描根)', () => {
  const store = new HostStore(tmpFile());
  const scanRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'remote-scan-'));
  // 两个工作区目录:hit 引用 h1,miss 本地 root,另外坏档/无档目录容忍
  fs.mkdirSync(path.join(scanRoot, 'hit', 'data'), { recursive: true });
  fs.writeFileSync(path.join(scanRoot, 'hit', 'data', 'workspace.json'), JSON.stringify({ root: 'ssh://h1/home/u/proj' }));
  fs.mkdirSync(path.join(scanRoot, 'miss', 'data'), { recursive: true });
  fs.writeFileSync(path.join(scanRoot, 'miss', 'data', 'workspace.json'), JSON.stringify({ root: '/home/local' }));
  fs.mkdirSync(path.join(scanRoot, 'bad', 'data'), { recursive: true });
  fs.writeFileSync(path.join(scanRoot, 'bad', 'data', 'workspace.json'), 'not json');
  fs.mkdirSync(path.join(scanRoot, 'nodata'), { recursive: true });
  // 前缀精确性:h1 与 h12 不同 host——ssh://h12/... 不算 h1 的引用
  fs.mkdirSync(path.join(scanRoot, 'prefix-collision', 'data'), { recursive: true });
  fs.writeFileSync(path.join(scanRoot, 'prefix-collision', 'data', 'workspace.json'), JSON.stringify({ root: 'ssh://h12/home/u' }));
  assert.deepEqual(store.referencingWorkspaces('h1', scanRoot), ['hit']);
  assert.deepEqual(store.referencingWorkspaces('none', scanRoot), [], '无引用回空');
});

test('凭据档落盘 0600(内联 password 属敏感凭据,I-3;Windows 忽略 POSIX 位由 profile ACL 继承)', () => {
  const file = tmpFile();
  const store = new HostStore(file);
  store.add(mkHost({ auth: 'password', password: 'secret' }));
  if (process.platform !== 'win32') {
    const st = fs.statSync(file);
    assert.equal(st.mode & 0o777, 0o600, `POSIX 位应为 0600(actual=${(st.mode & 0o777).toString(8)})`);
  } else {
    assert.equal(fs.readFileSync(file, 'utf8').includes('secret'), true, 'win32:文件可读即过(ACL 继承,POSIX 位无语义)');
  }
});
