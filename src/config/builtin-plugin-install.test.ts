import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { ensureGlobalBuiltinSunshinexPlugin } from './builtin-plugin-install';

function writePlugin(dir: string, version: string, extra = ''): void {
  fs.mkdirSync(path.join(dir, 'skills', 'demo'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'plugin.json'), JSON.stringify({ manifestVersion: 1, id: 'sunshinex', name: 'Sunshinex built-in skills', version, description: 'd', skills: ['skills'] }));
  fs.writeFileSync(path.join(dir, 'skills', 'demo', 'SKILL.md'), `---\nname: demo\ndescription: d\n---\ndemo ${extra}\n`);
}

test('ensureGlobalBuiltinSunshinexPlugin：首启播种到用户全局插件根，版本相同跳过、版本升级替换', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sx-seed-'));
  try {
    const sourceRoot = path.join(dir, 'plugins');
    const userRoot = path.join(dir, 'user-plugins');
    writePlugin(path.join(sourceRoot, 'sunshinex'), '1.0.0');
    const first = ensureGlobalBuiltinSunshinexPlugin({ sourceRoot, userRoot });
    assert.equal(first.action, 'installed');
    assert.equal(first.dir, path.join(userRoot, 'sunshinex'));
    assert.ok(fs.existsSync(path.join(userRoot, 'sunshinex', 'skills', 'demo', 'SKILL.md')));
    assert.ok(fs.existsSync(path.join(sourceRoot, 'sunshinex', 'plugin.json')), 'dev 仓源保留');
    assert.equal(ensureGlobalBuiltinSunshinexPlugin({ sourceRoot, userRoot }).action, 'unchanged');
    writePlugin(path.join(sourceRoot, 'sunshinex'), '1.1.0', 'v2');
    assert.equal(ensureGlobalBuiltinSunshinexPlugin({ sourceRoot, userRoot }).action, 'installed');
    assert.match(fs.readFileSync(path.join(userRoot, 'sunshinex', 'skills', 'demo', 'SKILL.md'), 'utf8'), /v2/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('ensureGlobalBuiltinSunshinexPlugin：安装包 resources 种子源落用户目录后移除（有效路径只留全局根）', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sx-seed-res-'));
  try {
    const sourceRoot = path.join(dir, 'resources', 'plugins');
    const source = path.join(sourceRoot, 'sunshinex');
    const userRoot = path.join(dir, 'user-plugins');
    writePlugin(source, '1.1.0');
    const r = ensureGlobalBuiltinSunshinexPlugin({ sourceRoot, userRoot });
    assert.equal(r.action, 'installed');
    assert.ok(fs.existsSync(path.join(userRoot, 'sunshinex', 'plugin.json')));
    assert.equal(fs.existsSync(source), false, 'resources/plugins/sunshinex 种子源退场');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
