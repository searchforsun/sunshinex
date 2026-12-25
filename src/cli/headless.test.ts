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

test('子命令自有 --version 不被顶层版本短路吞掉（缺值报 usage 错）', () => {
  const r = spawnSync(process.execPath, [CLI, 'teams', 'add', 't', '--name=T', '--members=a', '--version'], {
    encoding: 'utf8',
    env: { ...process.env, SUNSHINEX_LANGUAGE: 'en', SUNSHINEX_CLI_SHIM: 'off' },
  });
  assert.equal(r.status, 1, '缺值 --version 应报用法错而非打印 CLI 版本');
  assert.ok(!/^\d+\.\d+\.\d+\s*$/.test((r.stdout ?? '').trim()), 'stdout 不得是 CLI 版本号');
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
