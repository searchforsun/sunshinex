import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

const CLI = path.resolve(__dirname, '..', '..', 'cli', 'headless.js');

test('rules set/get 全局 AGENTS.md 往返', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'rulescli-'));
  try {
    const env = { ...process.env, HOME: home, SUNSHINEX_USER_CONFIG_DIR: path.join(home, '.sunshinex'), SUNSHINEX_DATA_DIR: path.join(home, 'data'), SUNSHINEX_USER_SKILLS_DIR: path.join(home, 'skills'), SUNSHINEX_GLOBAL_AGENTS: path.join(home, 'cfg'), SUNSHINEX_LANGUAGE: 'en', SUNSHINEX_CLI_SHIM: 'off' };
    fs.mkdirSync(path.join(home, 'src'), { recursive: true });
    const src = path.join(home, 'src', 'rules.md'); fs.writeFileSync(src, '# Global\n\n- Prefer small diffs.\n');
    const set = spawnSync(process.execPath, [CLI, 'rules', 'set', '--file', src, '--json'], { encoding: 'utf8', env });
    assert.equal(set.status, 0, set.stderr);
    assert.equal(fs.readFileSync(path.join(home, 'cfg', 'AGENTS.md'), 'utf8'), '# Global\n\n- Prefer small diffs.\n');
    const get = spawnSync(process.execPath, [CLI, 'rules', 'get', '--json'], { encoding: 'utf8', env });
    const j = JSON.parse(get.stdout ?? '');
    assert.equal(j.ok, true); assert.equal(j.content, '# Global\n\n- Prefer small diffs.\n');
  } finally { fs.rmSync(home, { recursive: true, force: true }); }
});

test('rules set --spec-file --consume-spec 写全局规范；get 缺档 exists=false', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'rulescli-spec-'));
  try {
    const env = { ...process.env, HOME: home, SUNSHINEX_USER_CONFIG_DIR: path.join(home, '.sunshinex'), SUNSHINEX_DATA_DIR: path.join(home, 'data'), SUNSHINEX_USER_SKILLS_DIR: path.join(home, 'skills'), SUNSHINEX_GLOBAL_AGENTS: path.join(home, 'cfg'), SUNSHINEX_LANGUAGE: 'en', SUNSHINEX_CLI_SHIM: 'off' };
    const before = spawnSync(process.execPath, [CLI, 'rules', 'get', '--json'], { encoding: 'utf8', env });
    assert.equal(before.status, 0, before.stderr);
    const bj = JSON.parse(before.stdout ?? '') as { ok: boolean; path: string; exists: boolean; content: string };
    assert.equal(bj.ok, true);
    assert.equal(bj.exists, false);
    assert.equal(bj.content, '');
    assert.equal(bj.path, path.join(home, 'cfg', 'AGENTS.md'));
    const specDir = path.join(home, '.sunshinex', 'tmp'); fs.mkdirSync(specDir, { recursive: true });
    const spec = path.join(specDir, 'rules.json');
    fs.writeFileSync(spec, JSON.stringify({ content: '## Preferences\n\n- Keep it short.\n' }));
    const set = spawnSync(process.execPath, [CLI, 'rules', 'set', '--spec-file', spec, '--consume-spec', '--json'], { encoding: 'utf8', env });
    assert.equal(set.status, 0, set.stderr);
    assert.equal(JSON.parse(set.stdout ?? '').ok, true);
    assert.equal(fs.existsSync(spec), false);
    assert.equal(fs.readFileSync(path.join(home, 'cfg', 'AGENTS.md'), 'utf8'), '## Preferences\n\n- Keep it short.\n');
  } finally { fs.rmSync(home, { recursive: true, force: true }); }
});

test('rules 用法错与非法 spec 返回 JSON 错误信封', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'rulescli-bad-'));
  try {
    const env = { ...process.env, HOME: home, SUNSHINEX_USER_CONFIG_DIR: path.join(home, '.sunshinex'), SUNSHINEX_DATA_DIR: path.join(home, 'data'), SUNSHINEX_USER_SKILLS_DIR: path.join(home, 'skills'), SUNSHINEX_GLOBAL_AGENTS: path.join(home, 'cfg'), SUNSHINEX_LANGUAGE: 'en', SUNSHINEX_CLI_SHIM: 'off' };
    const none = spawnSync(process.execPath, [CLI, 'rules', 'set', '--json'], { encoding: 'utf8', env });
    assert.equal(none.status, 1);
    assert.equal(JSON.parse(none.stdout ?? '').code, 'INVALID_ARG');
    const specDir = path.join(home, '.sunshinex', 'tmp'); fs.mkdirSync(specDir, { recursive: true });
    const spec = path.join(specDir, 'bad.json');
    fs.writeFileSync(spec, JSON.stringify({ content: 'x', extra: 1 }));
    const badSpec = spawnSync(process.execPath, [CLI, 'rules', 'set', '--spec-file', spec, '--json'], { encoding: 'utf8', env });
    assert.equal(badSpec.status, 1);
    assert.equal(JSON.parse(badSpec.stdout ?? '').code, 'SPEC_INVALID');
  } finally { fs.rmSync(home, { recursive: true, force: true }); }
});
