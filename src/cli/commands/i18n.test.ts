import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

const CLI = path.resolve(__dirname, '..', '..', 'cli', 'headless.js');

function runCli(args: string[], home: string, opts?: { defaultLanguage?: boolean }) {
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    HOME: home,
    SUNSHINEX_USER_CONFIG_DIR: path.join(home, '.sunshinex'),
    SUNSHINEX_DATA_DIR: path.join(home, 'data'),
    SUNSHINEX_USER_SKILLS_DIR: path.join(home, 'skills'),
    SUNSHINEX_CLI_SHIM: 'off',
  };
  // defaultLanguage=true 剥离 runner 的语言钉（run-tests 钉 en）：本用例钉「产品缺省 zh」契约面，
  // 不随批级环境漂移（G14.104：语言专项由本文件覆盖）
  if (opts?.defaultLanguage === true) delete env.SUNSHINEX_LANGUAGE;
  return spawnSync(process.execPath, [CLI, ...args], { encoding: 'utf8', env });
}

test('i18n --labels returns current-language UI terms (zh/en) and reports missing labels', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'i18ncli-'));
  try {
    const zh = runCli(['i18n', '--json', '--labels=Name,Model,Reasoning effort,No Such Label'], home, { defaultLanguage: true });
    assert.equal(zh.status, 0, zh.stderr);
    const zj = JSON.parse(zh.stdout ?? '') as { ok: boolean; language: string; terms: Record<string, string>; missing?: string[] };
    assert.equal(zj.ok, true);
    assert.equal(zj.language, 'zh');
    assert.equal(zj.terms['Name'], '名称');
    assert.equal(zj.terms['Model'], '模型');
    assert.equal(zj.terms['Reasoning effort'], '思考强度');
    assert.deepEqual(zj.missing, ['No Such Label']);

    const en = runCli(['--language=en', 'i18n', '--json', '--labels=Name,Model,Memory extraction'], home);
    assert.equal(en.status, 0, en.stderr);
    const ej = JSON.parse(en.stdout ?? '') as { ok: boolean; language: string; terms: Record<string, string> };
    assert.equal(ej.language, 'en');
    assert.equal(ej.terms['Name'], 'Name');
    assert.equal(ej.terms['Model'], 'Model');
    assert.equal(ej.terms['Memory extraction'], 'Memory extraction');
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test('i18n rejects unexpected positional arguments', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'i18ncli-'));
  try {
    const r = runCli(['i18n', 'unexpected', '--json'], home);
    assert.equal(r.status, 1);
    assert.match(r.stdout ?? '', /"ok": false/);
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});
