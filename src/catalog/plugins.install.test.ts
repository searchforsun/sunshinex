// src/catalog/plugins.install.test.ts —— installPluginFromDir 本地目录安装钉行为。
// 纪律：HOME 钉 tmp（userConfigDir→$HOME/.sunshinex），禁止触真实用户目录；源目录独立 tmp 逐案清理。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { installPluginFromDir } from './plugins';
import { CatalogWriteError, setOnCatalogWrite } from './io';

/** HOME 桩：用户级 plugins 根落 $HOME/.sunshinex/plugins（userConfigDir 读 HOME 派生） */
function withHome(fn: (home: string) => void): void {
  const home = mkdtempSync(join(tmpdir(), 'sunshinex-pinstall-home-'));
  const prev = process.env.HOME;
  process.env.HOME = home;
  try {
    fn(home);
  } finally {
    if (prev === undefined) delete process.env.HOME;
    else process.env.HOME = prev;
    rmSync(home, { recursive: true, force: true });
  }
}

/** 源目录夹具：目录名 ≠ manifest id（合法但产告警，errors 为空即可装），附加文件按相对路径落盘 */
function mkSource(id: string, manifest: Record<string, unknown> = {}, files: Record<string, string> = {}): string {
  const src = mkdtempSync(join(tmpdir(), 'sunshinex-pinstall-src-'));
  writeFileSync(join(src, 'plugin.json'), JSON.stringify({ manifestVersion: 1, id, name: 'Echo', version: '0.1.0', description: 'Echo', ...manifest }));
  for (const [rel, content] of Object.entries(files)) {
    mkdirSync(join(src, rel, '..'), { recursive: true });
    writeFileSync(join(src, rel), content);
  }
  return src;
}

test('installPluginFromDir：合法本地目录整包落 ~/.sunshinex/plugins/<id>，返回 id/version/targetDir，通知 plugins/global', () => {
  withHome((home) => {
    const src = mkSource('echo-tool', {}, { 'server.js': '// noop\n', 'skills/alpha/SKILL.md': '---\nname: alpha\n---\nbody\n' });
    const events: Array<[string, string, string | null]> = [];
    setOnCatalogWrite((resource, scope, root) => events.push([resource, scope, root]));
    try {
      const r = installPluginFromDir(src);
      assert.equal(r.id, 'echo-tool');
      assert.equal(r.version, '0.1.0');
      assert.equal(r.targetDir, join(home, '.sunshinex', 'plugins', 'echo-tool'));
      assert.equal(readFileSync(join(r.targetDir, 'server.js'), 'utf8'), '// noop\n');
      assert.equal(existsSync(join(r.targetDir, 'skills', 'alpha', 'SKILL.md')), true);
      assert.deepEqual(events, [['plugins', 'global', null]], '写通知资源/作用域/根三元同构');
      assert.deepEqual(readdirSync(join(home, '.sunshinex', 'plugins')), ['echo-tool'], '临时安装目录不残留');
    } finally {
      setOnCatalogWrite(null);
      rmSync(src, { recursive: true, force: true });
    }
  });
});

test('installPluginFromDir：manifest 非法 → CatalogWriteError(INVALID) 带 errors 摘要，目标零落盘', () => {
  withHome((home) => {
    const src = mkdtempSync(join(tmpdir(), 'sunshinex-pinstall-bad-'));
    try {
      writeFileSync(join(src, 'plugin.json'), JSON.stringify({ manifestVersion: 1 }));
      assert.throws(
        () => installPluginFromDir(src),
        (e: unknown) => e instanceof CatalogWriteError && e.code === 'INVALID' && e.message.includes('缺必填字段'),
      );
      assert.equal(existsSync(join(home, '.sunshinex')), false, '拒装零盘上副作用');
    } finally {
      rmSync(src, { recursive: true, force: true });
    }
  });
});

test('installPluginFromDir：--as 与 manifest id 不一致 / 保留 id 一律 INVALID', () => {
  withHome(() => {
    const src = mkSource('echo-tool');
    const reserved = mkSource('sunshinex');
    try {
      assert.throws(
        () => installPluginFromDir(src, { asId: 'other' }),
        (e: unknown) => e instanceof CatalogWriteError && e.code === 'INVALID' && e.message.includes('does not match'),
      );
      assert.throws(
        () => installPluginFromDir(reserved),
        (e: unknown) => e instanceof CatalogWriteError && e.code === 'INVALID' && e.message.includes('reserved'),
      );
    } finally {
      rmSync(src, { recursive: true, force: true });
      rmSync(reserved, { recursive: true, force: true });
    }
  });
});

test('installPluginFromDir：目标已存在无 force → INVALID；--force 整目录替换', () => {
  withHome((home) => {
    const src = mkSource('echo-tool', { version: '0.1.0' });
    const src2 = mkSource('echo-tool', { version: '0.2.0' }, { 'new.js': '// v2\n' });
    try {
      installPluginFromDir(src);
      assert.throws(
        () => installPluginFromDir(src),
        (e: unknown) => e instanceof CatalogWriteError && e.code === 'INVALID' && e.message.includes('already installed'),
      );
      const r2 = installPluginFromDir(src2, { force: true });
      assert.equal(r2.version, '0.2.0');
      assert.ok(readFileSync(join(home, '.sunshinex', 'plugins', 'echo-tool', 'plugin.json'), 'utf8').includes('0.2.0'));
      assert.equal(existsSync(join(r2.targetDir, 'new.js')), true);
      assert.deepEqual(readdirSync(join(home, '.sunshinex', 'plugins')), ['echo-tool'], '换位后临时目录不残留');
    } finally {
      rmSync(src, { recursive: true, force: true });
      rmSync(src2, { recursive: true, force: true });
    }
  });
});

test('installPluginFromDir：源目录与安装目标互相包含 → INVALID 拒装（防自我拷贝 / force 误删源）', () => {
  withHome((home) => {
    const src = mkSource('echo-tool');
    try {
      const r = installPluginFromDir(src);
      // 源 = 已安装目标自身
      assert.throws(
        () => installPluginFromDir(r.targetDir, { force: true }),
        (e: unknown) => e instanceof CatalogWriteError && e.code === 'INVALID' && e.message.includes('overlap'),
      );
      // 源 = 目标祖先（HOME 带 plugin.json，目标在其 .sunshinex/plugins 下）
      writeFileSync(join(home, 'plugin.json'), readFileSync(join(src, 'plugin.json'), 'utf8'));
      assert.throws(
        () => installPluginFromDir(home),
        (e: unknown) => e instanceof CatalogWriteError && e.code === 'INVALID' && e.message.includes('overlap'),
      );
    } finally {
      rmSync(src, { recursive: true, force: true });
    }
  });
});
