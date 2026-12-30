import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { PROMPT_SLOTS } from '../../harness/prompts/registry';

const CLI = path.resolve(__dirname, '..', '..', 'cli', 'headless.js');
function run(home: string, args: string[]) {
  return spawnSync(process.execPath, [CLI, ...args], {
    encoding: 'utf8',
    env: { ...process.env, HOME: home, SUNSHINEX_USER_CONFIG_DIR: path.join(home, '.sunshinex'), SUNSHINEX_DATA_DIR: path.join(home, 'data'), SUNSHINEX_USER_SKILLS_DIR: path.join(home, 'skills'), SUNSHINEX_GLOBAL_AGENTS: home, SUNSHINEX_LANGUAGE: 'en', SUNSHINEX_CLI_SHIM: 'off' },
  });
}

test('prompts set --spec-file --consume-spec 写覆盖档并 get 回读，delete 恢复默认', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'promptscli-'));
  try {
    const specDir = path.join(home, '.sunshinex', 'tmp'); fs.mkdirSync(specDir, { recursive: true });
    const spec = path.join(specDir, 'p.json');
    fs.writeFileSync(spec, JSON.stringify({ mode: 'replace', content: 'Keep decisions short.\n' }));
    const set = run(home, ['prompts', 'set', 'compaction', '--scope=global', '--spec-file', spec, '--consume-spec', '--json']);
    assert.equal(set.status, 0, set.stderr);
    assert.equal(JSON.parse(set.stdout ?? '').ok, true);
    assert.equal(fs.existsSync(spec), false);
    const outFile = path.join(home, '.sunshinex', 'prompts', 'compaction.md');
    assert.equal(fs.readFileSync(outFile, 'utf8'), '---\nmode: replace\n---\n\nKeep decisions short.\n');
    const get = run(home, ['prompts', 'get', 'compaction', '--scope=global', '--json']);
    assert.equal(JSON.parse(get.stdout ?? '').content, '---\nmode: replace\n---\n\nKeep decisions short.\n');
    const del = run(home, ['prompts', 'delete', 'compaction', '--scope=global', '--json']);
    assert.equal(del.status, 0);
    assert.equal(fs.existsSync(outFile), false);
    const missing = run(home, ['prompts', 'delete', 'compaction', '--scope=global', '--json']);
    assert.equal(missing.status, 1);
    assert.equal(JSON.parse(missing.stdout ?? '').code, 'NOT_FOUND');
  } finally { fs.rmSync(home, { recursive: true, force: true }); }
});

test('prompts list --json 列出七槽与两级覆盖，--scope 过滤覆盖视图', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'promptscli-list-'));
  try {
    const proj = path.join(home, 'proj');
    fs.mkdirSync(path.join(home, '.sunshinex', 'prompts'), { recursive: true });
    fs.writeFileSync(path.join(home, '.sunshinex', 'prompts', 'compaction.md'), '---\nmode: append\n---\n\nG\n');
    fs.mkdirSync(path.join(proj, '.sunshinex', 'prompts'), { recursive: true });
    fs.writeFileSync(path.join(proj, '.sunshinex', 'prompts', 'compaction.md'), '---\nmode: replace\n---\n\nP\n');
    const all = run(home, ['prompts', 'list', '--root', proj, '--json']);
    assert.equal(all.status, 0, all.stderr);
    const allJson = JSON.parse(all.stdout ?? '') as { ok: boolean; entries: Array<{ id: string; overrides: Array<{ scope: string; mode: string }> }> };
    assert.equal(allJson.ok, true);
    assert.deepEqual(allJson.entries.map((e) => e.id), PROMPT_SLOTS.map((s) => s.id));
    assert.deepEqual(allJson.entries.find((e) => e.id === 'compaction')?.overrides.map((o) => [o.scope, o.mode]), [['global', 'append'], ['project', 'replace']]);
    const globalOnly = run(home, ['prompts', 'list', '--scope=global', '--root', proj, '--json']);
    assert.deepEqual((JSON.parse(globalOnly.stdout ?? '') as { entries: Array<{ id: string; overrides: Array<{ scope: string }> }> }).entries.find((e) => e.id === 'compaction')?.overrides.map((o) => o.scope), ['global']);
    const projectOnly = run(home, ['prompts', 'list', '--scope=project', '--root', proj, '--json']);
    assert.deepEqual((JSON.parse(projectOnly.stdout ?? '') as { entries: Array<{ id: string; overrides: Array<{ scope: string }> }> }).entries.find((e) => e.id === 'compaction')?.overrides.map((o) => o.scope), ['project']);
  } finally { fs.rmSync(home, { recursive: true, force: true }); }
});

test('prompts get 缺档回默认正文，set --content-file --mode 组装，项目作用域需 root', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'promptscli-get-'));
  try {
    const missing = run(home, ['prompts', 'get', 'compaction', '--scope=global', '--json']);
    assert.equal(missing.status, 0, missing.stderr);
    const mj = JSON.parse(missing.stdout ?? '') as { ok: boolean; id: string; exists: boolean; path: string; content: string; mode: string };
    assert.equal(mj.ok, true);
    assert.equal(mj.id, 'compaction');
    assert.equal(mj.exists, false);
    assert.equal(mj.mode, 'append');
    assert.equal(mj.content, PROMPT_SLOTS.find((s) => s.id === 'compaction')!.defaultBody);
    assert.equal(mj.path, path.join(home, '.sunshinex', 'prompts', 'compaction.md'));
    const src = path.join(home, 'body.md');
    fs.writeFileSync(src, 'Only custom text.\n');
    const set = run(home, ['prompts', 'set', 'compaction', '--scope=global', '--content-file', src, '--mode=replace', '--json']);
    assert.equal(set.status, 0, set.stderr);
    assert.equal(JSON.parse(set.stdout ?? '').ok, true);
    assert.equal(fs.readFileSync(path.join(home, '.sunshinex', 'prompts', 'compaction.md'), 'utf8'), '---\nmode: replace\n---\n\nOnly custom text.\n');
    const proj = path.join(home, 'proj');
    const setProject = run(home, ['prompts', 'set', 'compaction', '--scope=project', '--root', proj, '--content-file', src, '--json']);
    assert.equal(setProject.status, 0, setProject.stderr);
    assert.equal(fs.existsSync(path.join(proj, '.sunshinex', 'prompts', 'compaction.md')), true);
    const badSlot = run(home, ['prompts', 'get', 'nope', '--json']);
    assert.equal(badSlot.status, 1);
    assert.equal(JSON.parse(badSlot.stdout ?? '').code, 'NOT_FOUND');
  } finally { fs.rmSync(home, { recursive: true, force: true }); }
});

test('prompts set 用法互斥与非法 scope 返回 INVALID_ARG', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'promptscli-bad-'));
  try {
    const specDir = path.join(home, '.sunshinex', 'tmp'); fs.mkdirSync(specDir, { recursive: true });
    const spec = path.join(specDir, 'p.json');
    fs.writeFileSync(spec, JSON.stringify({ content: 'x' }));
    const both = run(home, ['prompts', 'set', 'compaction', '--scope=global', '--spec-file', spec, '--mode=append', '--json']);
    assert.equal(both.status, 1);
    assert.equal(JSON.parse(both.stdout ?? '').code, 'INVALID_ARG');
    const badScope = run(home, ['prompts', 'list', '--scope=bogus', '--json']);
    assert.equal(badScope.status, 1);
    assert.equal(JSON.parse(badScope.stdout ?? '').code, 'INVALID_ARG');
  } finally { fs.rmSync(home, { recursive: true, force: true }); }
});

test('prompts 用法错：--json 信封 message 与语言无关恒英文，人类通道 zh 仍中文 usage', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'promptscli-usage-'));
  try {
    // --json 恒英文契约（AGENTS.md §14）：信封 error 取词库 en 通道，en/zh 双语言全等
    const enList = JSON.parse(run(home, ['prompts', 'list', 'x', '--json', '--language=en']).stdout ?? '') as { ok: boolean; code: string; error: string };
    assert.equal(enList.ok, false);
    assert.equal(enList.code, 'INVALID_ARG');
    assert.match(enList.error, /^usage: sunshinex prompts/);
    const zhList = JSON.parse(run(home, ['prompts', 'list', 'x', '--json', '--language=zh']).stdout ?? '') as { code: string; error: string };
    assert.equal(zhList.code, 'INVALID_ARG');
    assert.equal(zhList.error, enList.error);
    // get（缺槽位）与入口（未知子命令）走同一 invalidArg 单点，同样恒英文
    const zhGet = JSON.parse(run(home, ['prompts', 'get', '--json', '--language=zh']).stdout ?? '') as { error: string };
    assert.equal(zhGet.error, enList.error);
    const zhEntry = JSON.parse(run(home, ['prompts', 'no-such-sub', '--json', '--language=zh']).stdout ?? '') as { error: string };
    assert.equal(zhEntry.error, enList.error);
    // 人类通道保持本地化：zh stderr 中文 usage（error: 前缀），en stderr 英文 usage
    const zhHuman = run(home, ['prompts', 'list', 'x', '--language=zh']);
    assert.equal(zhHuman.status, 1);
    assert.match(zhHuman.stderr ?? '', /^error: 用法：sunshinex prompts/);
    const enHuman = run(home, ['prompts', 'list', 'x', '--language=en']);
    assert.equal(enHuman.status, 1);
    assert.match(enHuman.stderr ?? '', /^error: usage: sunshinex prompts/);
  } finally { fs.rmSync(home, { recursive: true, force: true }); }
});
