import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { parseSettingsFile, SEMANTIC_KEYS, flattenSettings } from './settings';
import { loadPermissions } from './permissions';

function withHome(fn: (home: string, root: string) => void): void {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'sunshinex-setperm-home-'));
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sunshinex-setperm-root-'));
  const prev = process.env.HOME;
  process.env.HOME = home;
  try {
    fn(home, root);
  } finally {
    if (prev === undefined) delete process.env.HOME; else process.env.HOME = prev;
    fs.rmSync(home, { recursive: true, force: true });
    fs.rmSync(root, { recursive: true, force: true });
  }
}

function writeSettings(dir: string, body: object): void {
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'settings.json'), JSON.stringify(body));
}

test('parseSettingsFile 保留 permissions 结构化原值，flattenSettings 零警告', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sunshinex-settings-perm-'));
  const file = path.join(dir, 'settings.json');
  fs.writeFileSync(file, JSON.stringify({
    version: 1,
    permissions: { deny: ['Bash(rm*)'], additionalDirs: ['../lib'] },
  }));
  const doc = parseSettingsFile(file);
  assert.notEqual(doc, null);
  assert.deepEqual(doc!.permissions, { deny: ['Bash(rm*)'], additionalDirs: ['../lib'] });
  const flat = flattenSettings(doc!);
  assert.equal(flat.warnings.some((w: string) => w.includes('permissions')), false, 'permissions 不得产生未知键警告');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('SEMANTIC_KEYS 登记三个边界语义键', () => {
  assert.equal(SEMANTIC_KEYS.readFence, 'SUNSHINEX_READ_FENCE');
  assert.equal(SEMANTIC_KEYS.sandbox, 'SUNSHINEX_SANDBOX');
  assert.equal(SEMANTIC_KEYS.isolation, 'SUNSHINEX_ISOLATION');
});

test('SEMANTIC_KEYS 登记网络策略语义键', () => {
  assert.equal(SEMANTIC_KEYS.networkPolicy, 'SUNSHINEX_NETWORK_POLICY');
});

test('permissions.additionalHosts 两级合并不遮蔽：拼接去重（additionalDirs 同款）', () => {
  withHome((home, root) => {
    writeSettings(path.join(home, '.sunshinex'), {
      permissions: { additionalHosts: ['api.example.com', 'shared.example.com'] },
    });
    writeSettings(path.join(root, '.sunshinex'), {
      permissions: { additionalHosts: ['shared.example.com', 'extra.example.com'] },
    });
    const { config, warnings } = loadPermissions(root);
    assert.equal(warnings.length, 0);
    assert.deepEqual(config.additionalHosts, ['api.example.com', 'shared.example.com', 'extra.example.com'], '全局在前、项目在后、跨级去重');
  });
});

test('permissions.additionalHosts 形状非法：warning 指名该键且回空数组', () => {
  withHome((_home, root) => {
    writeSettings(path.join(root, '.sunshinex'), {
      permissions: { additionalHosts: 'not-array' },
    });
    const { config, warnings } = loadPermissions(root);
    assert.equal(warnings.length, 1);
    assert.ok(warnings[0]!.includes('permissions.additionalHosts'), 'warning 携带键名');
    assert.deepEqual(config.additionalHosts, [], '坏形状按空数组兜底');
  });
});

test('SEMANTIC_KEYS 负向形态：permissions 结构化键不进平面表', () => {
  assert.equal(SEMANTIC_KEYS['permissions'], undefined, '结构化键不经语义键表（形状裁决在 config/permissions）');
});

test('parseSettingsFile 保留 plugins 结构化原值，flattenSettings 零警告（形状裁决在 config/plugins.ts）', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sunshinex-settings-plugins-'));
  const file = path.join(dir, 'settings.json');
  fs.writeFileSync(file, JSON.stringify({
    version: 1,
    plugins: { demo: { enabled: true, config: { a: 1 } } },
  }));
  const doc = parseSettingsFile(file);
  assert.notEqual(doc, null);
  assert.deepEqual(doc!.plugins, { demo: { enabled: true, config: { a: 1 } } });
  const flat = flattenSettings(doc!);
  assert.equal(flat.warnings.some((w: string) => w.includes('plugins')), false, 'plugins 不得产生未知键警告');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('parseSettingsFile 保留 imageHistoryLimit 结构化原值，flattenSettings 零警告（形状裁决在 config/image-history.ts）', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sunshinex-settings-imglimit-'));
  const file = path.join(dir, 'settings.json');
  fs.writeFileSync(file, JSON.stringify({ version: 1, imageHistoryLimit: 5 }));
  const doc = parseSettingsFile(file);
  assert.notEqual(doc, null);
  assert.equal(doc!.imageHistoryLimit, 5, '原值直通（不进 semantic 面）');
  const flat = flattenSettings(doc!);
  assert.equal(flat.warnings.some((w: string) => w.includes('imageHistoryLimit')), false, '不得产生未知键警告');
  assert.equal(flat.slots['SUNSHINEX_IMAGE_HISTORY_LIMIT'], undefined, '不走 env 槽（沿 plugins/permissions 结构化键先例，形状裁决在消费处）');
  fs.rmSync(dir, { recursive: true, force: true });
});
