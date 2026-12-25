import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import * as path from 'node:path';

const CLI = path.resolve(__dirname, 'headless.js');

test('headless --version 输出版本且不加载 TUI', () => {
  const r = spawnSync(process.execPath, [CLI, '--version'], { encoding: 'utf8', env: { ...process.env, SUNSHINEX_CLI_SHIM: 'off' } });
  assert.equal(r.status, 0, r.stderr);
  assert.match((r.stdout ?? '').trim(), /^\d+\.\d+\.\d+/);
});

test('headless --help 输出用法（SunshineX CLI）', () => {
  const r = spawnSync(process.execPath, [CLI, '--help'], { encoding: 'utf8', env: { ...process.env, SUNSHINEX_LANGUAGE: 'en', SUNSHINEX_CLI_SHIM: 'off' } });
  assert.equal(r.status, 0, r.stderr);
  assert.ok((r.stdout ?? '').includes('SunshineX CLI'));
});

test('headless 裸命令（tui）明确拒绝并 exit 1', () => {
  const r = spawnSync(process.execPath, [CLI], { encoding: 'utf8', env: { ...process.env, SUNSHINEX_LANGUAGE: 'en', SUNSHINEX_CLI_SHIM: 'off' } });
  assert.equal(r.status, 1);
  assert.ok((r.stderr ?? '').includes('interactive TUI is not available'));
});
