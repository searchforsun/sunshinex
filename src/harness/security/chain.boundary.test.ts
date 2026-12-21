// src/harness/security/chain.boundary.test.ts
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { SafetyChain } from './chain';
import { SecurityGuard } from './guard';
import { PolicyEngine } from './policy';
import { ProcessSandbox } from './sandbox';

interface Fixture { chain: SafetyChain; guard: SecurityGuard; root: string; home: string; restore: () => void }

function withChain(mode: 'acceptEdits' | 'full-access' | 'read-only', fn: (f: Fixture) => void | Promise<void>): Promise<void> | void {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'sunshinex-boundary-home-'));
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sunshinex-boundary-root-'));
  const prevHome = process.env.HOME;
  const prevFence = process.env.SUNSHINEX_READ_FENCE;
  const prevData = process.env.SUNSHINEX_DATA_DIR;
  process.env.HOME = home;
  process.env.SUNSHINEX_DATA_DIR = path.join(home, '.sunshinex', 'projects', 'p', 'data');
  fs.mkdirSync(process.env.SUNSHINEX_DATA_DIR, { recursive: true });
  const guard = new SecurityGuard(new PolicyEngine(), mode);
  const chain = new SafetyChain(guard, new ProcessSandbox(), root);
  const restore = (): void => {
    if (prevHome === undefined) delete process.env.HOME; else process.env.HOME = prevHome;
    if (prevFence === undefined) delete process.env.SUNSHINEX_READ_FENCE; else process.env.SUNSHINEX_READ_FENCE = prevFence;
    if (prevData === undefined) delete process.env.SUNSHINEX_DATA_DIR; else process.env.SUNSHINEX_DATA_DIR = prevData;
    fs.rmSync(home, { recursive: true, force: true });
    fs.rmSync(root, { recursive: true, force: true });
  };
  const r = fn({ chain, guard, root, home, restore });
  if (r instanceof Promise) return r.then(restore);
  restore();
}

test('D1：root 外读缺省全放（acceptEdits 档亦放）', async () => {
  withChain('acceptEdits', ({ chain, root }) => {
    const outside = path.join(path.dirname(root), 'outside.txt');
    fs.writeFileSync(outside, 'x');
    const d = chain.evaluate('Read', { path: outside });
    assert.equal(d.allowed, true);
  });
});

test('D1：fence 开启时 root 外读 acceptEdits=ask，askDir 记目录；full-access=拒', async () => {
  withChain('acceptEdits', async ({ chain, root }) => {
    process.env.SUNSHINEX_READ_FENCE = 'on';
    const outside = path.join(path.dirname(root), 'secret.txt');
    const d = await chain.evaluateAsync('Read', { path: outside });
    assert.equal(d.allowed, false);
    assert.ok(!d.allowed && d.ask === true && d.askDir === path.dirname(outside));
  });
  withChain('full-access', ({ chain, root }) => {
    process.env.SUNSHINEX_READ_FENCE = 'on';
    const outside = path.join(path.dirname(root), 'secret.txt');
    const d = chain.evaluate('Read', { path: outside });
    assert.equal(d.allowed, false);
    assert.ok(!d.allowed && d.reason.includes('read fence'));
  });
});

test('D2：root 外写 acceptEdits=ask（askDir=目录）；\'always\' 经 evaluateAsync 登记目录后同目录免批', async () => {
  withChain('acceptEdits', async ({ chain, guard, root }) => {
    const dir = path.join(path.dirname(root), 'granted');
    fs.mkdirSync(dir, { recursive: true });
    const d1 = await chain.evaluateAsync('Write', { path: path.join(dir, 'a.txt') });
    assert.ok(!d1.allowed && d1.ask === true && d1.askDir === dir);
    guard.setAsker(async () => 'always');
    const d2 = await chain.evaluateAsync('Write', { path: path.join(dir, 'a.txt') });
    assert.equal(d2.allowed, true);
    assert.equal(guard.sessionDirAllowed(path.join(dir, 'b.txt')), true);
    guard.setAsker(undefined); // 撤走 asker：同目录后续写仍放行（会话目录登记生效）
    const d3 = await chain.evaluateAsync('Write', { path: path.join(dir, 'b.txt') });
    assert.equal(d3.allowed, true);
    const elsewhere = path.join(path.dirname(root), 'elsewhere', 'c.txt');
    const d4 = await chain.evaluateAsync('Write', { path: elsewhere });
    assert.equal(d4.allowed, false); // asker 已撤，新目录 ask 无通道 → 维持拒
  });
});

test('D2：root 外写 full-access=放行；信任域内 acceptEdits 亦直放', () => {
  withChain('full-access', ({ chain, root }) => {
    const outside = path.join(path.dirname(root), 'w.txt');
    assert.equal(chain.evaluate('Write', { path: outside }).allowed, true);
  });
  withChain('acceptEdits', ({ chain, root }) => {
    assert.equal(chain.evaluate('Write', { path: path.join(root, 'in.txt') }).allowed, true);
  });
});

test('read-only 档拒绝消息带出路提示（判别力锚：换回旧文案即红）', () => {
  withChain('read-only', ({ chain, root }) => {
    const d = chain.evaluate('Write', { path: path.join(root, 'x.txt') });
    assert.equal(d.allowed, false);
    if (!d.allowed) {
      assert.match(d.reason, /read-only mode allows read-only operations only/);
      assert.match(d.reason, /switch permission modes/);
    }
  });
});

test('D6：.git 任一段写拒（仓库 .git 目录与指针文件同护）', () => {
  withChain('full-access', ({ chain, root }) => {
    assert.ok(!chain.evaluate('Write', { path: path.join(root, '.git', 'config') }).allowed);
    assert.ok(!chain.evaluate('Write', { path: path.join(root, 'sub', '.git', 'HEAD') }).allowed);
    assert.ok(chain.evaluate('Write', { path: path.join(root, 'github-like', 'a.txt') }).allowed);
  });
});

test('D6：.git 硬底线先于用户 allow 规则（规则不可放宽）', () => {
  withChain('full-access', ({ chain, root }) => {
    chain.setPermissions({ deny: [], allow: ['Write(**/.git/**)'], additionalDirs: [], additionalHosts: [] });
    const d = chain.evaluate('Write', { path: path.join(root, '.git', 'config') });
    assert.equal(d.allowed, false);
  });
});

test('D5：用户 deny 命中即拒、allow 信任域外免批', () => {
  withChain('acceptEdits', ({ chain, root }) => {
    chain.setPermissions({ deny: ['Write(**/.env)'], allow: ['Write(**/allow.txt)'], additionalDirs: [], additionalHosts: [] });
    assert.ok(!chain.evaluate('Write', { path: path.join(root, 'sub', '.env') }).allowed);
    const outside = path.join(path.dirname(root), 'allow.txt');
    assert.equal(chain.evaluate('Write', { path: outside }).allowed, true);
    const other = path.join(path.dirname(root), 'other.txt');
    assert.ok(!chain.evaluate('Write', { path: other }).allowed);
  });
});

test('D3：信任目录读写放行（setAdditionalDirs 归一 + addAdditionalDir 追加）', () => {
  withChain('acceptEdits', ({ chain, root }) => {
    const trust = path.join(path.dirname(root), 'trusted');
    fs.mkdirSync(trust, { recursive: true });
    const link = path.join(root, '..', path.basename(trust)); // 相对形态注入
    chain.setAdditionalDirs([link]);
    assert.equal(chain.evaluate('Write', { path: path.join(trust, 'a.txt') }).allowed, true);
    chain.addAdditionalDir(path.join(trust, 'nested'));
    assert.equal(chain.evaluate('Write', { path: path.join(trust, 'nested', 'b.txt') }).allowed, true);
  });
});

test('withRoot 克隆共享 permissions/additionalDirs；隔离链根外写恒拒', () => {
  withChain('full-access', ({ chain, root }) => {
    const tree = path.join(path.dirname(root), 'wt-tree');
    fs.mkdirSync(tree, { recursive: true });
    const trust = path.join(path.dirname(root), 'shared-dir');
    fs.mkdirSync(trust, { recursive: true });
    chain.setAdditionalDirs([trust]);
    chain.setPermissions({ deny: ['Read(**/secret)'], allow: [], additionalDirs: [], additionalHosts: [] });
    const child = chain.withRoot(tree);
    assert.equal(child.evaluate('Write', { path: path.join(trust, 'a.txt') }).allowed, true);
    assert.ok(!child.evaluate('Read', { path: path.join(tree, 'secret') }).allowed);
    const outside = path.join(path.dirname(root), 'out.txt');
    assert.ok(!child.evaluate('Write', { path: outside }).allowed);
  });
});

/* ---------- Task 8 降级面锚:远程 root rootReal 原串直用 ---------- */

test('远程 root:rootReal 构造期原串直用,无本地 fs 探测分支(显式早退,T8 显式化)', () => {
  // 现状核证:existsSync('ssh://…') 恒 false 走原串回退(行为正确但靠巧合)——本锚钉显式分支语义:
  // 构造不触本地 fs,rootReal 与判界基准(remoteRootBase)同源自 root 原串
  const guard = new SecurityGuard(new PolicyEngine(), 'full-access');
  const chain = new SafetyChain(guard, new ProcessSandbox(), 'ssh://t1/home/u/proj');
  assert.equal(chain.rootReal, 'ssh://t1/home/u/proj');
  const d = chain.evaluate('Read', { path: 'src/a.ts' });
  assert.equal(d.allowed, true);
  assert.equal((d as { safePath?: string }).safePath, '/home/u/proj/src/a.ts', '远程判界面照常(resolveSafeRemote)');
});
