import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { BUNDLED_PLUGIN_MARKER, ensureGlobalBuiltinPlugins } from './builtin-plugin-install';

function writePlugin(dir: string, id: string, version: string, extra = ''): void {
  fs.mkdirSync(path.join(dir, 'skills', 'demo'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'plugin.json'), JSON.stringify({ manifestVersion: 1, id, name: id, version, description: 'd', skills: ['skills'] }));
  fs.writeFileSync(path.join(dir, 'skills', 'demo', 'SKILL.md'), `---\nname: demo\ndescription: d\n---\ndemo ${extra}\n`);
}

test('ensureGlobalBuiltinPlugins：首启播种内置三插件到用户全局根，版本相同跳过、升级替换并带受管标记', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sx-seed-'));
  try {
    const sourceRoot = path.join(dir, 'plugins');
    const userRoot = path.join(dir, 'user-plugins');
    for (const id of ['sunshinex', 'browser-use', 'computer-use']) writePlugin(path.join(sourceRoot, id), id, '1.0.0');
    const first = ensureGlobalBuiltinPlugins({ sourceRoot, userRoot });
    assert.deepEqual(first.map((r) => [r.id, r.action]), [['sunshinex', 'installed'], ['browser-use', 'installed'], ['computer-use', 'installed']]);
    for (const id of ['sunshinex', 'browser-use', 'computer-use']) {
      assert.ok(fs.existsSync(path.join(userRoot, id, BUNDLED_PLUGIN_MARKER)), `${id} 受管标记在座`);
      assert.ok(fs.existsSync(path.join(sourceRoot, id, 'plugin.json')), 'dev 仓源保留');
    }
    assert.equal(ensureGlobalBuiltinPlugins({ sourceRoot, userRoot }).every((r) => r.action === 'unchanged'), true);
    writePlugin(path.join(sourceRoot, 'browser-use'), 'browser-use', '1.1.0', 'v2');
    const upgraded = ensureGlobalBuiltinPlugins({ sourceRoot, userRoot });
    assert.equal(upgraded.find((r) => r.id === 'browser-use')?.action, 'installed');
    assert.match(fs.readFileSync(path.join(userRoot, 'browser-use', 'skills', 'demo', 'SKILL.md'), 'utf8'), /v2/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('ensureGlobalBuiltinPlugins：安装包 resources 种子源落用户目录后移除（有效路径只留全局根）', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sx-seed-res-'));
  try {
    const sourceRoot = path.join(dir, 'resources', 'plugins');
    const userRoot = path.join(dir, 'user-plugins');
    for (const id of ['sunshinex', 'browser-use', 'computer-use']) writePlugin(path.join(sourceRoot, id), id, '1.1.0');
    const r = ensureGlobalBuiltinPlugins({ sourceRoot, userRoot });
    assert.equal(r.every((x) => x.action === 'installed'), true);
    for (const id of ['sunshinex', 'browser-use', 'computer-use']) {
      assert.ok(fs.existsSync(path.join(userRoot, id, 'plugin.json')));
      assert.equal(fs.existsSync(path.join(sourceRoot, id)), false, `${id} resources 种子源退场`);
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
