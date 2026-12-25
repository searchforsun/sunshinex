import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

const CLI = path.resolve(__dirname, '..', '..', 'cli', 'headless.js');
function run(home: string, args: string[]) {
  return spawnSync(process.execPath, [CLI, 'teams', ...args], {
    encoding: 'utf8',
    env: { ...process.env, HOME: home, SUNSHINEX_USER_CONFIG_DIR: path.join(home, '.sunshinex'), SUNSHINEX_DATA_DIR: path.join(home, 'data'), SUNSHINEX_USER_SKILLS_DIR: path.join(home, 'skills'), SUNSHINEX_GLOBAL_AGENTS: home, SUNSHINEX_LANGUAGE: 'en', SUNSHINEX_CLI_SHIM: 'off' },
  });
}

test('teams add --spec-file 全局落盘、list --json 回读、remove 清理', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'teamscli-'));
  try {
    const specDir = path.join(home, '.sunshinex', 'tmp'); fs.mkdirSync(specDir, { recursive: true });
    const spec = path.join(specDir, 'team.json');
    fs.writeFileSync(spec, JSON.stringify({ id: 'core-team', name: 'Core Team', members: ['planner', 'reviewer'], lead: 'planner', body: '# Core\n' }));
    const add = run(home, ['add', 'core-team', '--scope=global', '--spec-file', spec, '--consume-spec', '--json']);
    assert.equal(add.status, 0, add.stderr);
    assert.equal(JSON.parse(add.stdout ?? '').ok, true);
    assert.equal(fs.existsSync(spec), false);
    const file = path.join(home, '.sunshinex', 'teams', 'core-team', 'team.md');
    assert.ok(fs.existsSync(file));
    assert.ok(fs.readFileSync(file, 'utf8').includes('members: planner reviewer'));
    const list = run(home, ['list', '--scope=global', '--json']);
    assert.equal(list.status, 0, list.stderr);
    const entries = JSON.parse(list.stdout ?? '').entries as Array<{ id: string; source: string; missing: string[] }>;
    assert.ok(entries.some((e) => e.id === 'core-team' && e.source === 'global'));
    assert.deepEqual(entries.find((e) => e.id === 'core-team')?.missing, []);
    const rm = run(home, ['remove', 'core-team', '--scope=global', '--json']);
    assert.equal(rm.status, 0);
    assert.equal(fs.existsSync(file), false);
  } finally { fs.rmSync(home, { recursive: true, force: true }); }
});

test('teams add 非 kebab id / lead 不在 members → INVALID exit 1', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'teamscli2-'));
  try {
    const r = run(home, ['add', 'Bad_Id', '--name=Bad', '--members=developer', '--scope=global', '--json']);
    assert.equal(r.status, 1);
    assert.equal(JSON.parse(r.stdout ?? '').code, 'INVALID');
    const r2 = run(home, ['add', 'ok-team', '--name=Ok', '--members=developer', '--lead=reviewer', '--scope=global', '--json']);
    assert.equal(r2.status, 1);
    assert.equal(JSON.parse(r2.stdout ?? '').code, 'INVALID');
  } finally { fs.rmSync(home, { recursive: true, force: true }); }
});

test('teams add 旗标形态 + project scope + enable/disable 切换', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'teamscli-proj-'));
  try {
    const proj = path.join(home, 'proj');
    const body = path.join(home, 'charter.md');
    fs.writeFileSync(body, '# Project Team\n\nOwn the release.\n');
    const add = run(home, ['add', 'release-team', '--name=Release Team', '--description=Ships it', '--version=1.2.3', '--members=developer,reviewer', '--lead=developer', '--body-file', body, '--scope=project', '--root', proj, '--json']);
    assert.equal(add.status, 0, add.stderr);
    assert.deepEqual(JSON.parse(add.stdout ?? ''), { ok: true, id: 'release-team', scope: 'project' });
    const file = path.join(proj, '.sunshinex', 'teams', 'release-team', 'team.md');
    const md = fs.readFileSync(file, 'utf8');
    assert.ok(md.includes('name: Release Team'));
    assert.ok(md.includes('version: 1.2.3'));
    assert.ok(md.includes('# Project Team'));
    const off = run(home, ['disable', 'release-team', '--scope=project', '--root', proj, '--json']);
    assert.equal(off.status, 0, off.stderr);
    assert.deepEqual(JSON.parse(off.stdout ?? ''), { ok: true, id: 'release-team', scope: 'project', enabled: false });
    assert.ok(fs.readFileSync(file, 'utf8').includes('enabled: false'));
    const list = run(home, ['list', '--scope=project', '--root', proj, '--json']);
    const entry = (JSON.parse(list.stdout ?? '').entries as Array<{ id: string; enabled: boolean }>).find((e) => e.id === 'release-team');
    assert.equal(entry?.enabled, false);
    const on = run(home, ['enable', 'release-team', '--scope=project', '--root', proj, '--json']);
    assert.equal(on.status, 0, on.stderr);
    assert.equal(JSON.parse(on.stdout ?? '').enabled, true);
    const rm = run(home, ['remove', 'release-team', '--scope=project', '--root', proj, '--json']);
    assert.equal(rm.status, 0, rm.stderr);
    assert.equal(fs.existsSync(file), false);
  } finally { fs.rmSync(home, { recursive: true, force: true }); }
});

test('teams 用法错与非法 spec 返回 JSON 错误信封', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'teamscli-bad-'));
  try {
    const badScope = run(home, ['list', '--scope=bogus', '--json']);
    assert.equal(badScope.status, 1);
    assert.equal(JSON.parse(badScope.stdout ?? '').code, 'INVALID_ARG');
    const noId = run(home, ['add', '--name=X', '--members=developer', '--json']);
    assert.equal(noId.status, 1);
    assert.equal(JSON.parse(noId.stdout ?? '').code, 'INVALID_ARG');
    const unknown = run(home, ['frobnicate', '--json']);
    assert.equal(unknown.status, 1);
    assert.equal(JSON.parse(unknown.stdout ?? '').code, 'INVALID_ARG');
    const specDir = path.join(home, '.sunshinex', 'tmp'); fs.mkdirSync(specDir, { recursive: true });
    const spec = path.join(specDir, 'team.json');
    fs.writeFileSync(spec, JSON.stringify({ id: 'core-team', name: 'Core Team', members: ['developer'], scope: 'global' }));
    const both = run(home, ['add', 'core-team', '--name=Other', '--spec-file', spec, '--json']);
    assert.equal(both.status, 1);
    assert.equal(JSON.parse(both.stdout ?? '').code, 'INVALID_ARG');
    const extra = path.join(specDir, 'extra.json');
    fs.writeFileSync(extra, JSON.stringify({ id: 'core-team', name: 'Core Team', members: ['developer'], bogus: 1 }));
    const badSpec = run(home, ['add', 'core-team', '--spec-file', extra, '--json']);
    assert.equal(badSpec.status, 1);
    assert.equal(JSON.parse(badSpec.stdout ?? '').code, 'SPEC_INVALID');
  } finally { fs.rmSync(home, { recursive: true, force: true }); }
});
