import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

/** external-agents CLI 命令族（creator CLI）：全量走 spawn 起的 headless CLI，env 改道 tmp HOME/
 *  配置/数据/技能根，零触本机真实配置。全局无 scope/root；list 输出 entries+presets；add/update/
 *  remove/enable/disable 走 catalog 单点；test 探测未找到 NOT_FOUND exit 1、诊断结果 exit 0。 */

const CLI = path.resolve(__dirname, '..', '..', 'cli', 'headless.js');

function run(home: string, args: string[]) {
  return spawnSync(process.execPath, [CLI, 'external-agents', ...args], {
    encoding: 'utf8',
    cwd: home,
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

/** 跨平台可执行路径：Git Bash 下反斜杠 Windows 绝对路径不认，统一切为正斜杠（POSIX 上无变化） */
function nodeCommand(): string {
  return process.execPath.replace(/\\/g, '/');
}

function jsonOf(stdout: string | null): Record<string, unknown> {
  return JSON.parse(stdout ?? '') as Record<string, unknown>;
}

test('external-agents list --json 含 20 个预置；add preset / custom + test / remove', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'extcli-'));
  try {
    const list0 = run(home, ['list', '--json']);
    assert.equal(list0.status, 0, list0.stderr);
    const j0 = jsonOf(list0.stdout);
    assert.equal(j0['ok'], true);
    assert.deepEqual(Object.keys(j0).sort(), ['entries', 'ok', 'presets']);
    const presets = j0['presets'] as Array<{ key: string; name: string; command: string }>;
    assert.equal(presets.length, 20);
    assert.deepEqual(presets.find((p) => p.key === 'codex'), { key: 'codex', name: 'Codex', command: 'codex' });

    const addPreset = run(home, ['add', 'codex-demo', '--preset=codex', '--json']);
    assert.equal(addPreset.status, 0, addPreset.stderr);
    assert.deepEqual(jsonOf(addPreset.stdout), { ok: true, id: 'codex-demo' });

    const nodeCmd = nodeCommand();
    const add = run(home, ['add', 'node-agent', `--command=${nodeCmd}`, '--arg={prompt}', '--approval=deny', '--dialect=text', '--probe-arg=--version', '--json']);
    assert.equal(add.status, 0, add.stderr);
    assert.deepEqual(jsonOf(add.stdout), { ok: true, id: 'node-agent' });

    const list = jsonOf(run(home, ['list', '--json']).stdout);
    const entries = list['entries'] as Array<Record<string, unknown>>;
    assert.ok(entries.some((e) => e['id'] === 'codex-demo'));
    const entry = entries.find((e) => e['id'] === 'node-agent');
    assert.ok(entry !== undefined);
    assert.equal(entry['command'], nodeCmd);
    assert.deepEqual(entry['args'], ['{prompt}']);
    assert.equal(entry['approval'], 'deny');
    assert.equal(entry['dialect'], 'text');
    assert.deepEqual(entry['probeArgs'], ['--version']);
    assert.equal(entry['transport'], 'cli');
    assert.equal(entry['enabled'], true);

    const testRes = run(home, ['test', 'node-agent', '--json']);
    assert.equal(testRes.status, 0, testRes.stderr);
    const probe = jsonOf(testRes.stdout);
    assert.equal(probe['ok'], true);
    assert.equal(probe['status'], 'ok');
    assert.ok(String(probe['version'] ?? '').length > 0);

    assert.equal(run(home, ['remove', 'codex-demo', '--json']).status, 0);
    const afterRemove = jsonOf(run(home, ['list', '--json']).stdout)['entries'] as Array<{ id: string }>;
    assert.equal(afterRemove.some((e) => e.id === 'codex-demo'), false);

    const missing = run(home, ['test', 'missing', '--json']);
    assert.equal(missing.status, 1);
    assert.equal(jsonOf(missing.stdout)['code'], 'NOT_FOUND');
  } finally { fs.rmSync(home, { recursive: true, force: true }); }
});

test('external-agents update 增量更新、enable/disable 启停落盘', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'extcli-upd-'));
  try {
    assert.equal(run(home, ['add', 'cx', '--preset=codex', '--json']).status, 0);
    const upd = run(home, ['update', 'cx', '--description=work codex', '--env=FOO=bar', '--env=BAZ=qux', '--json']);
    assert.equal(upd.status, 0, upd.stderr);
    assert.deepEqual(jsonOf(upd.stdout), { ok: true, id: 'cx' });

    const entry = (jsonOf(run(home, ['list', '--json']).stdout)['entries'] as Array<Record<string, unknown>>)[0]!;
    assert.equal(entry['id'], 'cx');
    assert.equal(entry['description'], 'work codex');
    assert.deepEqual(entry['env'], { FOO: 'bar', BAZ: 'qux' });
    assert.equal(entry['command'], 'codex');
    assert.equal(entry['dialect'], 'codex-jsonl');
    assert.equal(entry['enabled'], true);

    const settingsFile = path.join(home, '.sunshinex', 'settings.json');
    const extEntry = (): Record<string, unknown> => (JSON.parse(fs.readFileSync(settingsFile, 'utf8')) as { externalAgents: Array<Record<string, unknown>> }).externalAgents[0]!;
    // 盘上落最小形态（preset 缺省展开归装载面——预置更新即全量实例受益）
    assert.equal(extEntry()['preset'], 'codex');
    assert.equal(extEntry()['description'], 'work codex');
    assert.equal(Object.hasOwn(extEntry(), 'command'), false, 'preset 缺省不展开落盘');
    const off = run(home, ['disable', 'cx', '--json']);
    assert.equal(off.status, 0, off.stderr);
    assert.deepEqual(jsonOf(off.stdout), { ok: true, id: 'cx', enabled: false });
    assert.equal(extEntry()['enabled'], false);
    const on = run(home, ['enable', 'cx', '--json']);
    assert.equal(on.status, 0, on.stderr);
    assert.deepEqual(jsonOf(on.stdout), { ok: true, id: 'cx', enabled: true });
    assert.equal(Object.hasOwn(extEntry(), 'enabled'), false, 'enable 删键归默认');
    const after = (jsonOf(run(home, ['list', '--json']).stdout)['entries'] as Array<{ enabled: boolean }>)[0]!;
    assert.equal(after.enabled, true);
  } finally { fs.rmSync(home, { recursive: true, force: true }); }
});

test('external-agents add --spec-file 取 id/args/env/probeArgs，互斥与非法输入报错', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'extcli-spec-'));
  try {
    const nodeCmd = nodeCommand();
    const specDir = path.join(home, '.sunshinex', 'tmp');
    fs.mkdirSync(specDir, { recursive: true });
    const dirOf = (name: string): string => path.join(specDir, name);
    const writeSpec = (name: string, obj: Record<string, unknown>): string => {
      const p = dirOf(name);
      fs.writeFileSync(p, JSON.stringify(obj));
      return p;
    };

    const spec = writeSpec('agent.json', {
      id: 'spec-agent',
      command: nodeCmd,
      args: ['--eval', 'console.log(1)'],
      env: { FOO: 'bar' },
      dialect: 'text',
      approval: 'ask',
      loginHint: 'run node',
      probeArgs: ['--version'],
    });
    const add = run(home, ['add', '--spec-file', spec, '--consume-spec', '--json']);
    assert.equal(add.status, 0, add.stderr);
    assert.deepEqual(jsonOf(add.stdout), { ok: true, id: 'spec-agent' });
    assert.equal(fs.existsSync(spec), false, '--consume-spec 消费 spec 文件');
    const doc = JSON.parse(fs.readFileSync(path.join(home, '.sunshinex', 'settings.json'), 'utf8')) as {
      externalAgents: Array<Record<string, unknown>>;
    };
    assert.deepEqual(doc.externalAgents, [{
      id: 'spec-agent',
      command: nodeCmd,
      args: ['--eval', 'console.log(1)'],
      env: { FOO: 'bar' },
      dialect: 'text',
      approval: 'ask',
      loginHint: 'run node',
      probeArgs: ['--version'],
    }]);

    const otherSpec = writeSpec('other.json', { id: 'other', command: nodeCmd });
    const mismatch = run(home, ['add', 'wrong-id', '--spec-file', otherSpec, '--json']);
    assert.equal(mismatch.status, 1);
    assert.equal(jsonOf(mismatch.stdout)['code'], 'INVALID_ARG');
    const combined = run(home, ['add', 'x', '--command=x', '--spec-file', otherSpec, '--json']);
    assert.equal(combined.status, 1);
    assert.equal(jsonOf(combined.stdout)['code'], 'INVALID_ARG');

    const unknownSpec = writeSpec('unknown.json', { id: 'u', command: 'x', bogus: 1 });
    const unknownField = run(home, ['add', '--spec-file', unknownSpec, '--json']);
    assert.equal(unknownField.status, 1);
    assert.equal(jsonOf(unknownField.stdout)['code'], 'SPEC_INVALID');

    const badEnv = run(home, ['add', 'e', '--command=x', '--env=NOEQUALS', '--json']);
    assert.equal(badEnv.status, 1);
    assert.equal(jsonOf(badEnv.stdout)['code'], 'INVALID_ARG');
    const badDialect = run(home, ['add', 'd', '--command=x', '--dialect=live', '--json']);
    assert.equal(badDialect.status, 1);
    assert.equal(jsonOf(badDialect.stdout)['code'], 'INVALID_ARG');
    const badApproval = run(home, ['add', 'a', '--command=x', '--approval=maybe', '--json']);
    assert.equal(badApproval.status, 1);
    assert.equal(jsonOf(badApproval.stdout)['code'], 'INVALID_ARG');

    const bare = run(home, ['add', 'bare', '--json']);
    assert.equal(bare.status, 1);
    assert.equal(jsonOf(bare.stdout)['code'], 'INVALID');

    const settingsFile = path.join(home, '.sunshinex', 'settings.json');
    fs.writeFileSync(settingsFile, '{\n  // keep me\n  "version": 1\n}\n');
    const commented = run(home, ['add', 'c', '--command=x', '--json']);
    assert.equal(commented.status, 1);
    assert.equal(jsonOf(commented.stdout)['code'], 'COMMENTS');
    assert.ok(fs.readFileSync(settingsFile, 'utf8').includes('// keep me'));
  } finally { fs.rmSync(home, { recursive: true, force: true }); }
});

test('CLI external-agents: add/update 支持 --model/--mode 与 --spec-file config 对象', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'extcli-3keys-'));
  try {
    const add = run(home, ['add', 'dsh1', '--preset=dsh', '--model=m2', '--mode=plan', '--json']);
    assert.equal(add.status, 0, add.stderr);
    const list = jsonOf(run(home, ['list', '--json']).stdout)['entries'] as Array<Record<string, unknown>>;
    const row = list.find((e) => e['id'] === 'dsh1');
    assert.ok(row !== undefined);
    assert.equal(row['model'], 'm2');
    assert.equal(row['mode'], 'plan');

    const specDir = path.join(home, '.sunshinex', 'tmp');
    fs.mkdirSync(specDir, { recursive: true });
    const spec = path.join(specDir, 'dsh1-config.json');
    fs.writeFileSync(spec, JSON.stringify({ config: { thinking: true } }));
    const upd = run(home, ['update', 'dsh1', '--spec-file', spec, '--json']);
    assert.equal(upd.status, 0, upd.stderr);
    const after = jsonOf(run(home, ['list', '--json']).stdout)['entries'] as Array<Record<string, unknown>>;
    assert.deepEqual(after.find((e) => e['id'] === 'dsh1')!['config'], { thinking: true });

    const bad = path.join(specDir, 'bad-config.json');
    fs.writeFileSync(bad, JSON.stringify({ config: { thinking: [1] } }));
    const err = run(home, ['update', 'dsh1', '--spec-file', bad, '--json']);
    assert.equal(err.status, 1);
    assert.equal(jsonOf(err.stdout)['code'], 'SPEC_INVALID');
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test('CLI external-agents: --spec-file registry 对象落盘,畸形 registry SPEC_INVALID 精确消息', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'extcli-reg-'));
  try {
    const add = run(home, ['add', 'dsh1', '--preset=dsh', '--json']);
    assert.equal(add.status, 0, add.stderr);

    const specDir = path.join(home, '.sunshinex', 'tmp');
    fs.mkdirSync(specDir, { recursive: true });
    const spec = path.join(specDir, 'dsh1-registry.json');
    fs.writeFileSync(spec, JSON.stringify({ registry: { id: 'agentclient/acp', version: '1.2.3' } }));
    const upd = run(home, ['update', 'dsh1', '--spec-file', spec, '--json']);
    assert.equal(upd.status, 0, upd.stderr);
    const after = jsonOf(run(home, ['list', '--json']).stdout)['entries'] as Array<Record<string, unknown>>;
    assert.deepEqual(after.find((e) => e['id'] === 'dsh1')!['registry'], { id: 'agentclient/acp', version: '1.2.3' });

    const bad = path.join(specDir, 'bad-registry.json');
    fs.writeFileSync(bad, JSON.stringify({ registry: { id: 'x' } }));
    const err = run(home, ['update', 'dsh1', '--spec-file', bad, '--json']);
    assert.equal(err.status, 1);
    assert.equal(jsonOf(err.stdout)['code'], 'SPEC_INVALID');
    assert.equal(
      jsonOf(err.stdout)['error'],
      'spec field "registry" must be an object with non-empty string id and version',
    );
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test('external-agents test 诊断结果 exit 0（not_installed），未找到 NOT_FOUND exit 1', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'extcli-probe-'));
  try {
    assert.equal(run(home, ['add', 'ghost', '--command=sunshinex-no-such-external-agent-cmd', '--json']).status, 0);
    const probed = run(home, ['test', 'ghost', '--json']);
    assert.equal(probed.status, 0, probed.stderr);
    const result = jsonOf(probed.stdout);
    assert.equal(result['ok'], true);
    assert.equal(result['status'], 'not_installed');
    assert.ok(String(result['detail'] ?? '').length > 0, 'not_installed 带 detail');
    const human = run(home, ['test', 'ghost']);
    assert.equal(human.status, 0, human.stderr);
    assert.match(human.stdout ?? '', /status: not_installed/);
  } finally { fs.rmSync(home, { recursive: true, force: true }); }
});

test('external-agents test --timeout-ms 动态入参：非法值 INVALID_ARG 退出 1；合法小超时截断慢探测', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'extcli-probe-timeout-'));
  try {
    for (const bad of ['abc', '0', '-5', '1.5']) {
      const r = run(home, ['test', 'ghost', `--timeout-ms=${bad}`, '--json']);
      assert.equal(r.status, 1, `--timeout-ms=${bad} 应退出 1`);
      assert.equal(jsonOf(r.stdout)['code'], 'INVALID_ARG');
    }
    const nodeCmd = nodeCommand();
    // 慢探测脚本 1.5s 后才打版本行：默认探测会 ok；--timeout-ms=300 须截断为 error
    const script = path.join(home, 'slow-probe.js');
    fs.writeFileSync(script, "setTimeout(() => console.log('1.0.0'), 1500);\n", 'utf8');
    const add = run(home, ['add', 'slow', `--command=${nodeCmd}`, `--probe-arg=${script.replace(/\\/g, '/')}`, '--dialect=text', '--json']);
    assert.equal(add.status, 0, add.stderr);
    const slow = run(home, ['test', 'slow', '--timeout-ms=300', '--json']);
    assert.equal(slow.status, 0, slow.stderr);
    const result = jsonOf(slow.stdout);
    assert.equal(result['ok'], true);
    assert.equal(result['status'], 'error', '超时截断 → error（非 ok；若未截断会返回 ok+version）');
    assert.ok(String(result['detail'] ?? '').length > 0, 'error 带 detail');
  } finally {
    // 慢探测孙进程可能短暂持有 cwd：Windows 删目录需重试
    fs.rmSync(home, { recursive: true, force: true, maxRetries: 30, retryDelay: 100 });
  }
});
