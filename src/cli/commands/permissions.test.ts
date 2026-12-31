import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync, type SpawnSyncReturns } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

/** permissions 子命令族端到端：add/list/remove 写 settings.json permissions 键（--json 信封与退出码）。 */

const REPO_ROOT = path.resolve(__dirname, '..', '..', '..');

function runPermissions(home: string, args: string[]): SpawnSyncReturns<string> {
  return spawnSync(process.execPath, [path.join(REPO_ROOT, 'dist', 'cli', 'index.js'), 'permissions', ...args], {
    cwd: home,
    timeout: 60_000,
    encoding: 'utf8',
    env: { ...process.env, HOME: home, USERPROFILE: home, SUNSHINEX_DATA_DIR: path.join(home, 'data'), SUNSHINEX_LANGUAGE: 'en' },
  });
}

test('permissions add｜list｜remove 全局档：落盘/回读/幂等 add/缺失 remove 失败', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'sx-perms-cli-'));
  try {
    const add = runPermissions(home, ['add', 'deny', 'Bash(rm -rf *)', '--scope=global', '--json']);
    assert.equal(add.status, 0, add.stderr);
    assert.equal((JSON.parse(add.stdout) as { ok: boolean }).ok, true);
    const again = runPermissions(home, ['add', 'deny', 'Bash(rm -rf *)', '--scope=global', '--json']);
    assert.equal(again.status, 0, '重复添加幂等');
    const list = runPermissions(home, ['list', '--scope=global', '--json']);
    assert.equal(list.status, 0);
    const view = JSON.parse(list.stdout) as { ok: boolean; global: { deny: string[] } };
    assert.equal(view.ok, true);
    assert.deepEqual(view.global.deny, ['Bash(rm -rf *)'], '同值只落一条');
    const remove = runPermissions(home, ['remove', 'deny', 'Bash(rm -rf *)', '--scope=global', '--json']);
    assert.equal(remove.status, 0, remove.stderr);
    const missing = runPermissions(home, ['remove', 'deny', 'Bash(rm -rf *)', '--scope=global', '--json']);
    assert.notEqual(missing.status, 0, 'remove 缺失规则应失败');
    assert.equal((JSON.parse(missing.stdout) as { ok: boolean }).ok, false);
    const doc = JSON.parse(fs.readFileSync(path.join(home, '.sunshinex', 'settings.json'), 'utf8')) as { permissions: { deny: string[] } };
    assert.deepEqual(doc.permissions.deny, [], 'settings.json 已移除规则');
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test('permissions project 档：--root 定位项目 settings.json；坏 list/缺参数 exit 1', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'sx-perms-cli-'));
  const proj = fs.mkdtempSync(path.join(os.tmpdir(), 'sx-perms-proj-'));
  try {
    const add = runPermissions(home, ['add', 'additionalDirs', proj, '--scope=project', '--root', proj, '--json']);
    assert.equal(add.status, 0, add.stderr);
    const doc = JSON.parse(fs.readFileSync(path.join(proj, '.sunshinex', 'settings.json'), 'utf8')) as { permissions: { additionalDirs: string[] } };
    assert.deepEqual(doc.permissions.additionalDirs, [proj]);
    const bad = runPermissions(home, ['add', 'bogus', 'x', '--scope=global', '--json']);
    assert.equal(bad.status, 1);
    assert.equal((JSON.parse(bad.stdout) as { ok: boolean }).ok, false);
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
    fs.rmSync(proj, { recursive: true, force: true });
  }
});
