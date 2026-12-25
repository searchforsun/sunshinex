import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import * as fs from 'node:fs';
import { createServer } from 'node:http';
import * as os from 'node:os';
import * as path from 'node:path';

const CLI = path.resolve(__dirname, '..', '..', 'cli', 'headless.js');
function envOf(home: string): Record<string, string> {
  return { ...process.env, HOME: home, SUNSHINEX_USER_CONFIG_DIR: path.join(home, '.sunshinex'), SUNSHINEX_DATA_DIR: path.join(home, 'data'), SUNSHINEX_USER_SKILLS_DIR: path.join(home, 'skills'), SUNSHINEX_GLOBAL_AGENTS: home, SUNSHINEX_LANGUAGE: 'en', SUNSHINEX_CLI_SHIM: 'off' } as Record<string, string>;
}
function run(home: string, args: string[]) {
  return spawnSync(process.execPath, [CLI, 'voice-models', ...args], { encoding: 'utf8', cwd: home, env: envOf(home) });
}
function runAsync(home: string, args: string[]): Promise<{ status: number | null; stdout: string; stderr: string }> {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [CLI, 'voice-models', ...args], { cwd: home, env: envOf(home) });
    let stdout = '';
    let stderr = '';
    child.stdout.setEncoding('utf8').on('data', (d: string) => { stdout += d; });
    child.stderr.setEncoding('utf8').on('data', (d: string) => { stderr += d; });
    child.on('close', (status) => resolve({ status, stdout, stderr }));
  });
}

test('voice-models add/list/enable/test(未找到)/remove', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'voicecli-'));
  try {
    const add = run(home, ['add', 'whisper', '--base-url=https://api.example.test/v1', '--model=whisper-1', '--mode=batch', '--scope=global', '--json']);
    assert.equal(add.status, 0, add.stderr);
    assert.deepEqual(JSON.parse(add.stdout ?? ''), { ok: true, name: 'whisper', scope: 'global' });
    const list = run(home, ['list', '--scope=global', '--json']);
    assert.equal(list.status, 0, list.stderr);
    const entries = JSON.parse(list.stdout ?? '').entries as Array<{ name: string; baseUrl: string; mode: string }>;
    assert.equal(entries.find((e) => e.name === 'whisper')?.baseUrl, 'https://api.example.test/v1');
    assert.equal(entries.find((e) => e.name === 'whisper')?.mode, 'batch');
    const missing = run(home, ['test', 'nope', '--json']);
    assert.equal(missing.status, 1);
    assert.equal(JSON.parse(missing.stdout ?? '').code, 'NOT_FOUND');
    const rm = run(home, ['remove', 'whisper', '--scope=global', '--json']);
    assert.equal(rm.status, 0, rm.stderr);
    assert.deepEqual(JSON.parse(rm.stdout ?? ''), { ok: true, name: 'whisper', scope: 'global' });
    const listAfter = run(home, ['list', '--scope=global', '--json']);
    assert.equal((JSON.parse(listAfter.stdout ?? '').entries as unknown[]).length, 0);
  } finally { fs.rmSync(home, { recursive: true, force: true }); }
});

test('voice-models add 缺 baseUrl/model → INVALID', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'voicecli2-'));
  try {
    const r = run(home, ['add', 'bad', '--base-url=https://x.test', '--scope=global', '--json']);
    assert.equal(r.status, 1);
    assert.equal(JSON.parse(r.stdout ?? '').code, 'INVALID');
    const r2 = run(home, ['add', 'bad2', '--model=m', '--scope=global', '--json']);
    assert.equal(r2.status, 1);
    assert.equal(JSON.parse(r2.stdout ?? '').code, 'INVALID');
  } finally { fs.rmSync(home, { recursive: true, force: true }); }
});

test('voice-models list --json/表格不回显 apiKey，保留 apiKeyPresent', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'voicecli-key-'));
  try {
    const add = run(home, ['add', 'secret-voice', '--base-url=https://api.example.test/v1', '--model=m', '--api-key=sk-secret-123', '--scope=global', '--json']);
    assert.equal(add.status, 0, add.stderr);
    assert.ok(!(add.stdout ?? '').includes('sk-secret-123'));
    const list = run(home, ['list', '--scope=global', '--json']);
    assert.equal(list.status, 0, list.stderr);
    assert.ok(!(list.stdout ?? '').includes('sk-secret-123'));
    const entry = (JSON.parse(list.stdout ?? '').entries as Array<Record<string, unknown>>)[0]!;
    assert.equal(entry['apiKeyPresent'], true);
    assert.equal(Object.hasOwn(entry, 'apiKey'), false);
    const table = run(home, ['list', '--scope=global']);
    assert.equal(table.status, 0, table.stderr);
    assert.ok((table.stdout ?? '').includes('secret-voice'));
    assert.ok(!(table.stdout ?? '').includes('sk-secret-123'));
    const settingsFile = path.join(home, '.sunshinex', 'settings.json');
    assert.ok(fs.readFileSync(settingsFile, 'utf8').includes('sk-secret-123'));
  } finally { fs.rmSync(home, { recursive: true, force: true }); }
});

test('voice-models update 增量更新与 enable/disable', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'voicecli-upd-'));
  try {
    const add = run(home, ['add', 'whisper', '--base-url=https://api.example.test/v1', '--model=whisper-1', '--mode=batch', '--scope=global', '--json']);
    assert.equal(add.status, 0, add.stderr);
    const upd = run(home, ['update', 'whisper', '--model=whisper-2', '--scope=global', '--json']);
    assert.equal(upd.status, 0, upd.stderr);
    const entries = JSON.parse(run(home, ['list', '--scope=global', '--json']).stdout ?? '').entries as Array<{ name: string; baseUrl: string; model: string; enabled: boolean }>;
    assert.equal(entries[0]?.model, 'whisper-2');
    assert.equal(entries[0]?.baseUrl, 'https://api.example.test/v1');
    assert.equal(entries[0]?.enabled, true);
    const off = run(home, ['disable', 'whisper', '--scope=global', '--json']);
    assert.equal(off.status, 0, off.stderr);
    assert.deepEqual(JSON.parse(off.stdout ?? ''), { ok: true, name: 'whisper', scope: 'global', enabled: false });
    const afterOff = JSON.parse(run(home, ['list', '--scope=global', '--json']).stdout ?? '').entries as Array<{ enabled: boolean }>;
    assert.equal(afterOff[0]?.enabled, false);
    const on = run(home, ['enable', 'whisper', '--scope=global', '--json']);
    assert.equal(on.status, 0, on.stderr);
    assert.deepEqual(JSON.parse(on.stdout ?? ''), { ok: true, name: 'whisper', scope: 'global', enabled: true });
    const badMode = run(home, ['update', 'whisper', '--mode=live', '--scope=global', '--json']);
    assert.equal(badMode.status, 1);
    assert.equal(JSON.parse(badMode.stdout ?? '').code, 'INVALID_ARG');
  } finally { fs.rmSync(home, { recursive: true, force: true }); }
});

test('voice-models add --spec-file 取 name/scope/consume-spec，互斥与非法 spec 报错', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'voicecli-spec-'));
  try {
    const specDir = path.join(home, '.sunshinex', 'tmp'); fs.mkdirSync(specDir, { recursive: true });
    const spec = path.join(specDir, 'voice.json');
    fs.writeFileSync(spec, JSON.stringify({ name: 'spec-voice', baseUrl: 'https://spec.example.test/v1', model: 'm1', mode: 'batch', enabled: false, scope: 'global' }));
    const add = run(home, ['add', '--spec-file', spec, '--consume-spec', '--json']);
    assert.equal(add.status, 0, add.stderr);
    assert.deepEqual(JSON.parse(add.stdout ?? ''), { ok: true, name: 'spec-voice', scope: 'global' });
    assert.equal(fs.existsSync(spec), false);
    const entries = JSON.parse(run(home, ['list', '--scope=global', '--json']).stdout ?? '').entries as Array<{ name: string; mode: string; enabled: boolean }>;
    assert.equal(entries.find((e) => e.name === 'spec-voice')?.mode, 'batch');
    assert.equal(entries.find((e) => e.name === 'spec-voice')?.enabled, false);

    const trimSpec = path.join(specDir, 'trim.json');
    fs.writeFileSync(trimSpec, JSON.stringify({ name: 'spec-voice', baseUrl: 'https://spec.example.test/v2', model: 'm2' }));
    const trimAdd = run(home, ['add', '  spec-voice  ', '--spec-file', trimSpec, '--json']);
    assert.equal(trimAdd.status, 0, trimAdd.stderr);
    assert.equal(JSON.parse(trimAdd.stdout ?? '').name, 'spec-voice');

    const unknown = path.join(specDir, 'unknown.json');
    fs.writeFileSync(unknown, JSON.stringify({ name: 'x', baseUrl: 'https://x.test', model: 'm', bogus: 1 }));
    const badField = run(home, ['add', '--spec-file', unknown, '--json']);
    assert.equal(badField.status, 1);
    assert.equal(JSON.parse(badField.stdout ?? '').code, 'SPEC_INVALID');

    const badMode = path.join(specDir, 'badmode.json');
    fs.writeFileSync(badMode, JSON.stringify({ name: 'x', baseUrl: 'https://x.test', model: 'm', mode: 'live' }));
    const badModeRun = run(home, ['add', '--spec-file', badMode, '--json']);
    assert.equal(badModeRun.status, 1);
    assert.equal(JSON.parse(badModeRun.stdout ?? '').code, 'SPEC_INVALID');

    const gl = path.join(specDir, 'gl.json');
    fs.writeFileSync(gl, JSON.stringify({ name: 'gl-voice', baseUrl: 'https://x.test', model: 'm' }));
    const combined = run(home, ['add', 'gl-voice', '--model=m', '--spec-file', gl, '--json']);
    assert.equal(combined.status, 1);
    assert.equal(JSON.parse(combined.stdout ?? '').code, 'INVALID_ARG');
    const mismatch = run(home, ['add', 'other-name', '--spec-file', gl, '--json']);
    assert.equal(mismatch.status, 1);
    assert.equal(JSON.parse(mismatch.stdout ?? '').code, 'INVALID_ARG');
  } finally { fs.rmSync(home, { recursive: true, force: true }); }
});

test('voice-models project scope 落项目 settings.json 且不污染全局', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'voicecli-proj-'));
  try {
    const proj = path.join(home, 'proj');
    fs.mkdirSync(proj, { recursive: true });
    const add = run(home, ['add', 'proj-voice', '--base-url=https://proj.example.test/v1', '--model=m', '--scope=project', '--root', proj, '--json']);
    assert.equal(add.status, 0, add.stderr);
    assert.deepEqual(JSON.parse(add.stdout ?? ''), { ok: true, name: 'proj-voice', scope: 'project' });
    const projectSettings = path.join(proj, '.sunshinex', 'settings.json');
    assert.ok(fs.existsSync(projectSettings));
    const projectEntries = JSON.parse(run(home, ['list', '--scope=project', '--root', proj, '--json']).stdout ?? '').entries as Array<{ name: string }>;
    assert.ok(projectEntries.some((e) => e.name === 'proj-voice'));
    const globalEntries = JSON.parse(run(home, ['list', '--scope=global', '--json']).stdout ?? '').entries as Array<{ name: string }>;
    assert.equal(globalEntries.some((e) => e.name === 'proj-voice'), false);
    const off = run(home, ['disable', 'proj-voice', '--scope=project', '--root', proj, '--json']);
    assert.equal(off.status, 0, off.stderr);
    const rm = run(home, ['remove', 'proj-voice', '--scope=project', '--root', proj, '--json']);
    assert.equal(rm.status, 0, rm.stderr);
    assert.equal(fs.existsSync(projectSettings), true);
  } finally { fs.rmSync(home, { recursive: true, force: true }); }
});

test('voice-models 用法错与 COMMENTS 写守卫', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'voicecli-bad-'));
  try {
    const badScope = run(home, ['list', '--scope=bogus', '--json']);
    assert.equal(badScope.status, 1);
    assert.equal(JSON.parse(badScope.stdout ?? '').code, 'INVALID_ARG');
    const noName = run(home, ['update', '--model=m', '--json']);
    assert.equal(noName.status, 1);
    assert.equal(JSON.parse(noName.stdout ?? '').code, 'INVALID_ARG');
    const unknown = run(home, ['frobnicate', '--json']);
    assert.equal(unknown.status, 1);
    assert.equal(JSON.parse(unknown.stdout ?? '').code, 'INVALID_ARG');
    const badParams = run(home, ['add', 'p', '--base-url=https://x.test', '--model=m', '--params-file', path.join(home, 'missing.json'), '--json']);
    assert.equal(badParams.status, 1);
    assert.equal(JSON.parse(badParams.stdout ?? '').code, 'INVALID_ARG');

    const settingsFile = path.join(home, '.sunshinex', 'settings.json');
    fs.mkdirSync(path.dirname(settingsFile), { recursive: true });
    fs.writeFileSync(settingsFile, '{\n  // keep me\n  "version": 1\n}\n');
    const commented = run(home, ['add', 'c', '--base-url=https://x.test', '--model=m', '--scope=global', '--json']);
    assert.equal(commented.status, 1);
    assert.equal(JSON.parse(commented.stdout ?? '').code, 'COMMENTS');
    assert.ok(fs.readFileSync(settingsFile, 'utf8').includes('// keep me'));
  } finally { fs.rmSync(home, { recursive: true, force: true }); }
});

test('voice-models test 兼容探测诊断 ok:false 仍 exit 0，ok:true 回显', async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'voicecli-probe-'));
  const server = createServer((req, res) => {
    if (req.url?.startsWith('/bad/')) {
      res.writeHead(500, { 'content-type': 'text/plain' }).end('upstream boom');
      return;
    }
    req.resume();
    res.writeHead(200, { 'content-type': 'application/json' }).end('{"text":""}');
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  try {
    const addr = server.address();
    assert.ok(addr !== null && typeof addr === 'object');
    const port = addr.port;
    const base = `http://127.0.0.1:${port}`;
    assert.equal(run(home, ['add', 'good', `--base-url=${base}/v1`, '--model=m', '--mode=batch', '--scope=global', '--json']).status, 0);
    assert.equal(run(home, ['add', 'bad', `--base-url=${base}/bad`, '--model=m', '--mode=batch', '--scope=global', '--json']).status, 0);
    const good = await runAsync(home, ['test', 'good', '--json']);
    assert.equal(good.status, 0, good.stderr);
    assert.deepEqual(JSON.parse(good.stdout ?? ''), { ok: true });
    const bad = await runAsync(home, ['test', 'bad', '--json']);
    assert.equal(bad.status, 0, bad.stderr);
    const parsed = JSON.parse(bad.stdout ?? '') as { ok: boolean; error?: string };
    assert.equal(parsed.ok, false);
    assert.match(parsed.error ?? '', /HTTP 500/);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test('voice-models test 非法 baseUrl 探测抛错 → {ok:false} exit 0（不崩 CLI）', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'voicecli-badurl-'));
  try {
    const add = run(home, ['add', 'badurl', '--base-url=api.example.com/v1', '--model=m', '--scope=global', '--json']);
    assert.equal(add.status, 0, add.stderr);
    const r = run(home, ['test', 'badurl', '--scope=global', '--json']);
    assert.equal(r.status, 0, r.stderr);
    const parsed = JSON.parse(r.stdout ?? '') as { ok: boolean; error?: string };
    assert.equal(parsed.ok, false);
    assert.match(parsed.error ?? '', /Invalid URL/);
    const human = run(home, ['test', 'badurl', '--scope=global']);
    assert.equal(human.status, 0, human.stderr);
    assert.match(human.stdout ?? '', /^failed: .*Invalid URL/);
  } finally { fs.rmSync(home, { recursive: true, force: true }); }
});
