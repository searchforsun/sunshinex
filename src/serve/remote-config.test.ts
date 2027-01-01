import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { ensureRemoteMirror, mirrorDirFor, pullRemoteConfig, unlinkThrough, writeThrough } from './remote-config';
import type { RemoteChannel } from '../types';

/**
 * 远程配置面镜像管理器（spec 2026-12-15-remote-config-plane §2.2,R1）：假通道 opts.channel 直注
 * （不经 global 解析器,测试进程间零全局污染）驱动 pull/write-through/unlink-through——镜像树投影、先清后拉（远端删除同步）、写穿双写、
 * unlink 幂等、未连抛错。镜像落位走 SUNSHINEX_DATA_DIR 重定向（测试隔离）。
 */

function fakeChannel(
  files: Map<string, string>,
  writes: Map<string, string>,
  unlinks: string[],
  faults?: {
    stat?: (p: string) => string | undefined;
    readdir?: (p: string) => string | undefined;
    read?: (p: string) => string | undefined;
  },
): RemoteChannel {
  const ch = {
    sftpStat: async (p: string) => {
      const fault = faults?.stat?.(p);
      if (fault !== undefined) throw new Error(fault);
      return files.has(p) ? { isDirectory: false } : [...files.keys()].some((k) => k.startsWith(p + '/')) ? { isDirectory: true } : null;
    },
    sftpRead: async (p: string) => {
      const fault = faults?.read?.(p);
      if (fault !== undefined) throw new Error(fault);
      return Buffer.from(files.get(p) ?? '', 'utf8');
    },
    sftpReaddir: async (p: string) => {
      const fault = faults?.readdir?.(p);
      if (fault !== undefined) throw new Error(fault);
      return [...new Set([...files.keys()].filter((k) => k.startsWith(p + '/')).map((k) => k.slice((p + '/').length).split('/')[0]))];
    },
    sftpWrite: async (p: string, b: Buffer) => { writes.set(p, b.toString('utf8')); files.set(p, b.toString('utf8')); },
    sftpUnlink: async (p: string) => { unlinks.push(p); files.delete(p); },
  };
  return ch as unknown as RemoteChannel;
}

describe('remote-config 镜像管理器', () => {
  test('pull 全量拉:配置树投影进镜像;先清后拉(远端删除同步);512KB 帽跳过计 warning', async () => {
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rc-data-'));
    const prev = process.env.SUNSHINEX_DATA_DIR;
    process.env.SUNSHINEX_DATA_DIR = dataDir;
    const files = new Map<string, string>([
      ['/usr/local/game/AGENTS.md', '# agents'],
      ['/usr/local/game/.sunshinex/prompts/compaction.md', '---\nmode: append\n---\n\npref'],
      ['/usr/local/game/.sunshinex/skills/big/SKILL.md', 'x'.repeat(600 * 1024)],
      ['/usr/local/game/unrelated.txt', 'not in config tree'],
    ]);
    const writes = new Map<string, string>();
    const unlinks: string[] = [];
    const ch = fakeChannel(files, writes, unlinks);
    try {
      const root = 'ssh://host_test/usr/local/game';
      const r = await pullRemoteConfig(root, { channel: ch });
      const mirror = mirrorDirFor(root);
      assert.equal(fs.readFileSync(path.join(mirror, 'AGENTS.md'), 'utf8'), '# agents', 'AGENTS.md 入镜像');
      assert.equal(fs.readFileSync(path.join(mirror, '.sunshinex', 'prompts', 'compaction.md'), 'utf8').includes('pref'), true, 'prompts 档入镜像');
      assert.ok(r.files.includes('AGENTS.md') && r.files.includes('.sunshinex/prompts/compaction.md'), '清单含配置档');
      assert.ok(r.warnings.some((w) => w.includes('.sunshinex/skills/big/SKILL.md')), '超帽档记 warning');
      assert.ok(!fs.existsSync(path.join(mirror, 'unrelated.txt')), '配置树外不入镜像');
      // 先清后拉:远端删除后 re-pull 镜像同步消失
      files.delete('/usr/local/game/.sunshinex/prompts/compaction.md');
      await pullRemoteConfig(root, { channel: ch });
      assert.equal(fs.existsSync(path.join(mirror, '.sunshinex', 'prompts', 'compaction.md')), false, '远端删除同步到镜像');
      // 超帽档:跳过（不炸整树）
      await pullRemoteConfig(root, { channel: ch });
      assert.equal(fs.existsSync(path.join(mirror, '.sunshinex', 'skills', 'big', 'SKILL.md')), false, '512KB 帽档不入镜像');
      assert.ok(writes.size === 0, 'pull 零写穿');
      assert.equal(unlinks.length, 0, 'pull 零 unlink');
    } finally {
      if (prev === undefined) delete process.env.SUNSHINEX_DATA_DIR;
      else process.env.SUNSHINEX_DATA_DIR = prev;
      fs.rmSync(dataDir, { recursive: true, force: true });
    }
  });

  test('writeThrough/unlinkThrough:远端权威先落,镜像随后同步;未连通道抛错', async () => {
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rc-data2-'));
    const prev = process.env.SUNSHINEX_DATA_DIR;
    process.env.SUNSHINEX_DATA_DIR = dataDir;
    const files = new Map<string, string>();
    const writes = new Map<string, string>();
    const unlinks: string[] = [];
    const ch = fakeChannel(files, writes, unlinks);
    try {
      const root = 'ssh://host_test/usr/local/game';
      await writeThrough(root, '.sunshinex/prompts/compaction.md', 'custom', { channel: ch });
      assert.equal(files.get('/usr/local/game/.sunshinex/prompts/compaction.md'), 'custom', '远端先落');
      assert.equal(fs.readFileSync(path.join(mirrorDirFor(root), '.sunshinex', 'prompts', 'compaction.md'), 'utf8'), 'custom', '镜像随后同步');
      await unlinkThrough(root, '.sunshinex/prompts/compaction.md', { channel: ch });
      assert.equal(unlinks.length, 1, '远端 unlink');
      assert.equal(fs.existsSync(path.join(mirrorDirFor(root), '.sunshinex', 'prompts', 'compaction.md')), false, '镜像删除');
      // ensureRemoteMirror 惰性:只剩空目录壳（无文件）也算未拉取 → 重新 pull
      files.set('/usr/local/game/AGENTS.md', '# agents');
      await ensureRemoteMirror(root, { channel: ch });
      assert.equal(fs.readFileSync(path.join(mirrorDirFor(root), 'AGENTS.md'), 'utf8'), '# agents', '空壳镜像触发惰性拉取');
      // 未连通道:抛错上屏（断链不静默）
      await assert.rejects(() => writeThrough(root, '.sunshinex/prompts/compaction.md', 'x', {}), /remote host not connected/);
    } finally {
      if (prev === undefined) delete process.env.SUNSHINEX_DATA_DIR;
      else process.env.SUNSHINEX_DATA_DIR = prev;
      fs.rmSync(dataDir, { recursive: true, force: true });
    }
  });

  test('pull 错类三分(D135⑥):真错误中止+fail-closed 清残镜;读亡档/顶层缺席=合法跳过', async () => {
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rc-data3-'));
    const prev = process.env.SUNSHINEX_DATA_DIR;
    process.env.SUNSHINEX_DATA_DIR = dataDir;
    const files = new Map<string, string>([
      ['/usr/local/game/AGENTS.md', '# agents'],
      ['/usr/local/game/.sunshinex/prompts/compaction.md', 'pref'],
    ]);
    const writes = new Map<string, string>();
    const unlinks: string[] = [];
    try {
      const root = 'ssh://host_test/usr/local/game';
      const mirror = mirrorDirFor(root);
      // readdir 真错误(权限拒绝)=中止拉取+fail-closed 清残镜(残缺镜像比无镜像危险:mirrorExists 判「已拉」→ 缺口永不见)
      const deny = fakeChannel(files, writes, unlinks, { readdir: (p) => (p === '/usr/local/game/.sunshinex' ? 'Permission denied' : undefined) });
      await assert.rejects(() => pullRemoteConfig(root, { channel: deny }), /Permission denied/, 'readdir 真错误上抛中止');
      assert.equal(fs.existsSync(mirror), false, 'fail-closed 清残镜');
      // 闸门复位可重入:修复后重拉恢复完整镜像
      const ok1 = await pullRemoteConfig(root, { channel: fakeChannel(files, writes, unlinks) });
      assert.ok(ok1.files.includes('AGENTS.md'), '重拉恢复镜像');
      // read 真错误=上抛中止,同样清残镜
      const readDeny = fakeChannel(files, writes, unlinks, { read: () => 'Permission denied' });
      await assert.rejects(() => pullRemoteConfig(root, { channel: readDeny }), /Permission denied/, 'read 真错误上抛中止');
      assert.equal(fs.existsSync(mirror), false, 'read 中止同样清残镜');
      // 读亡档(stat 在读被删)=ENOENT 族缺席合法态:跳过不中止
      const race = fakeChannel(files, writes, unlinks, { read: () => 'No such file or directory' });
      const r2 = await pullRemoteConfig(root, { channel: race });
      assert.ok(!r2.files.includes('AGENTS.md'), '读亡档=缺席合法跳过');
      // 顶层缺席:配置族允许残缺,pull 照常完成
      files.delete('/usr/local/game/AGENTS.md');
      const r3 = await pullRemoteConfig(root, { channel: fakeChannel(files, writes, unlinks) });
      assert.ok(!r3.files.includes('AGENTS.md'), '顶层缺席=合法跳过');
    } finally {
      if (prev === undefined) delete process.env.SUNSHINEX_DATA_DIR;
      else process.env.SUNSHINEX_DATA_DIR = prev;
      fs.rmSync(dataDir, { recursive: true, force: true });
    }
  });
});
