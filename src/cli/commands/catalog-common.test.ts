import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync, type SpawnSyncReturns } from 'node:child_process';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { rejectRemoteRoot, resolveTarget, UNSUPPORTED_REMOTE_ROOT_ERROR } from './catalog-common';

const CLI = path.resolve(__dirname, '..', '..', 'cli', 'headless.js');
const REMOTE_ROOT = 'ssh://host/repo';

function run(home: string, proj: string, args: string[]): SpawnSyncReturns<string> {
  return spawnSync(process.execPath, [CLI, ...args], {
    cwd: proj,
    encoding: 'utf8',
    env: {
      ...process.env,
      HOME: home,
      SUNSHINEX_USER_CONFIG_DIR: path.join(home, '.sunshinex'),
      SUNSHINEX_DATA_DIR: path.join(home, 'data'),
      SUNSHINEX_USER_SKILLS_DIR: path.join(home, 'skills'),
      SUNSHINEX_GLOBAL_AGENTS: home,
      SUNSHINEX_LANGUAGE: 'en',
      SUNSHINEX_CLI_SHIM: 'off',
    },
  });
}

function assertRemoteToken(proj: string): void {
  assert.equal(fs.existsSync(path.join(proj, 'ssh:')), false, '不得在 cwd 创建 ssh: 伪路径');
  assert.equal(fs.existsSync(path.join(proj, '.sunshinex')), false, '拒绝须先于任何项目目录写入');
  const stray = fs.readdirSync(proj).filter((n) => n.toLowerCase().includes('ssh'));
  assert.deepEqual(stray, [], 'cwd 不得出现 ssh 相关残留');
}

test('catalog-common：rejectRemoteRoot / resolveTarget 在 path.resolve 前拦截 ssh:// root', () => {
  assert.deepEqual(rejectRemoteRoot(REMOTE_ROOT), { code: 'UNSUPPORTED_REMOTE_ROOT', error: UNSUPPORTED_REMOTE_ROOT_ERROR });
  assert.equal(rejectRemoteRoot('  ssh://host/repo  ')?.code, 'UNSUPPORTED_REMOTE_ROOT');
  assert.equal(rejectRemoteRoot('/local/project'), undefined);
  assert.equal(rejectRemoteRoot('relative/dir'), undefined);
  assert.equal(rejectRemoteRoot(undefined), undefined);

  const remote = resolveTarget(['--scope=project', '--root', REMOTE_ROOT, '--json']);
  assert.equal(remote.remoteRoot, true);
  assert.equal(remote.root, null);
  assert.equal(remote.json, true);
  const local = resolveTarget(['--scope=project', '--root', '/tmp/local-proj']);
  assert.equal(local.remoteRoot, false);
  assert.equal(local.root, path.resolve('/tmp/local-proj'));
});

test('配置族 --scope=project --root ssh://... → UNSUPPORTED_REMOTE_ROOT exit 1，JSON/人类面一致且零盘上副作用', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'cliremote-home-'));
  const proj = fs.mkdtempSync(path.join(os.tmpdir(), 'cliremote-proj-'));
  try {
    const jsonCases: string[][] = [
      ['agents', 'list', '--scope=project', '--root', REMOTE_ROOT, '--json'],
      ['agents', 'add', 'demo-agent', '--name=Demo', '--scope=project', '--root', REMOTE_ROOT, '--json'],
      ['teams', 'list', '--scope=project', '--root', REMOTE_ROOT, '--json'],
      ['teams', 'add', 'demo-team', '--name=Demo', '--scope=project', '--root', REMOTE_ROOT, '--json'],
      ['mcp', 'list', '--scope=project', '--root', REMOTE_ROOT, '--json'],
      ['mcp', 'add', 'demo-mcp', '--command=echo', '--scope=project', '--root', REMOTE_ROOT, '--json'],
      ['providers', 'list', '--scope=project', '--root', REMOTE_ROOT, '--json'],
      ['providers', 'add', 'demo-provider', '--base-url=https://example.test/v1', '--models=m', '--scope=project', '--root', REMOTE_ROOT, '--json'],
      ['voice-models', 'list', '--scope=project', '--root', REMOTE_ROOT, '--json'],
      ['voice-models', 'add', 'demo-voice', '--base-url=https://example.test/v1', '--model=m', '--scope=project', '--root', REMOTE_ROOT, '--json'],
      ['prompts', 'list', '--scope=project', '--root', REMOTE_ROOT, '--json'],
      ['prompts', 'get', 'compaction', '--scope=project', '--root', REMOTE_ROOT, '--json'],
      ['prompts', 'set', 'compaction', '--scope=project', '--root', REMOTE_ROOT, '--content-file', path.join(home, 'missing.md'), '--json'],
      ['prompts', 'delete', 'compaction', '--scope=project', '--root', REMOTE_ROOT, '--json'],
      ['plugins', 'list', '--root', REMOTE_ROOT, '--json'],
      ['plugins', 'enable', 'demo-plugin', '--scope=project', '--root', REMOTE_ROOT, '--json'],
      ['skills', 'list', '--scope=project', '--root', REMOTE_ROOT, '--json'],
    ];
    for (const args of jsonCases) {
      const r = run(home, proj, args);
      assert.equal(r.status, 1, `${args.join(' ')} 应 exit 1，stderr=${r.stderr}`);
      assert.equal(r.stderr, '', `${args.join(' ')} JSON 模式 stderr 应为空`);
      assert.deepEqual(JSON.parse(r.stdout), {
        ok: false,
        code: 'UNSUPPORTED_REMOTE_ROOT',
        error: UNSUPPORTED_REMOTE_ROOT_ERROR,
      }, args.join(' '));
    }

    // 人类模式：错误走 stderr、stdout 空、exit 1
    for (const args of [
      ['teams', 'list', '--scope=project', '--root', REMOTE_ROOT],
      ['plugins', 'list', '--root', REMOTE_ROOT],
      ['settings', 'set', 'language', 'en', '--scope=project', '--root', REMOTE_ROOT],
      ['settings', 'get', 'language', '--scope=project', '--root', REMOTE_ROOT],
    ]) {
      const r = run(home, proj, args);
      assert.equal(r.status, 1, `${args.join(' ')} 应 exit 1`);
      assert.equal(r.stdout, '', `${args.join(' ')} stdout 应为空`);
      assert.ok(r.stderr.includes('error:'), `${args.join(' ')} stderr=${r.stderr}`);
      assert.ok(r.stderr.includes(UNSUPPORTED_REMOTE_ROOT_ERROR), `${args.join(' ')} stderr=${r.stderr}`);
    }
    assertRemoteToken(proj);
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
    fs.rmSync(proj, { recursive: true, force: true });
  }
});

test('spec-file root=ssh://（无 --root）同样 UNSUPPORTED_REMOTE_ROOT，零项目落盘', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'cliremote-spec-home-'));
  const proj = fs.mkdtempSync(path.join(os.tmpdir(), 'cliremote-spec-proj-'));
  try {
    const specDir = path.join(home, '.sunshinex', 'tmp');
    fs.mkdirSync(specDir, { recursive: true });
    const writeSpec = (name: string, obj: unknown): string => {
      const file = path.join(specDir, name);
      fs.writeFileSync(file, JSON.stringify(obj));
      return file;
    };
    const cases: Array<{ args: string[]; spec: unknown }> = [
      { args: ['agents', 'add', '--json'], spec: { id: 'remote-agent', name: 'Remote', root: REMOTE_ROOT } },
      { args: ['teams', 'add', '--json'], spec: { id: 'remote-team', name: 'Remote', members: ['developer'], root: REMOTE_ROOT } },
      { args: ['mcp', 'add', '--json'], spec: { name: 'remote-mcp', server: { command: 'echo' }, root: REMOTE_ROOT } },
      { args: ['providers', 'add', '--json'], spec: { name: 'remote-provider', baseUrl: 'https://example.test/v1', models: [{ model: 'm' }], root: REMOTE_ROOT } },
      { args: ['voice-models', 'add', '--json'], spec: { name: 'remote-voice', baseUrl: 'https://example.test/v1', model: 'm', root: REMOTE_ROOT } },
    ];
    for (const [i, c] of cases.entries()) {
      const specFile = writeSpec(`remote-root-${i}.json`, c.spec);
      const r = run(home, proj, [...c.args, '--spec-file', specFile]);
      assert.equal(r.status, 1, `${c.args.join(' ')} 应 exit 1，stderr=${r.stderr}`);
      assert.deepEqual(JSON.parse(r.stdout), {
        ok: false,
        code: 'UNSUPPORTED_REMOTE_ROOT',
        error: UNSUPPORTED_REMOTE_ROOT_ERROR,
      }, c.args.join(' '));
    }
    assertRemoteToken(proj);
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
    fs.rmSync(proj, { recursive: true, force: true });
  }
});
