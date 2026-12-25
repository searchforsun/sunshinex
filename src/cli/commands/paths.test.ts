import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

const CLI = path.resolve(__dirname, '..', '..', 'cli', 'headless.js');

test('paths --json 输出目录且 daemon=null（无发现档）', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'pathscli-'));
  try {
    const r = spawnSync(process.execPath, [CLI, 'paths', '--json'], {
      encoding: 'utf8',
      env: { ...process.env, HOME: home, SUNSHINEX_USER_CONFIG_DIR: path.join(home, '.sunshinex'), SUNSHINEX_DATA_DIR: path.join(home, 'data'), SUNSHINEX_USER_SKILLS_DIR: path.join(home, 'skills'), SUNSHINEX_LANGUAGE: 'en', SUNSHINEX_CLI_SHIM: 'off' },
    });
    assert.equal(r.status, 0, r.stderr);
    const j = JSON.parse(r.stdout ?? '') as Record<string, unknown>;
    assert.equal(j['ok'], true);
    assert.equal(j['configDir'], path.join(home, '.sunshinex'));
    assert.equal(j['specDir'], path.join(home, '.sunshinex', 'tmp'));
    assert.equal(j['daemon'], null);
    assert.ok(fs.existsSync(path.join(home, '.sunshinex', 'tmp')));
  } finally { fs.rmSync(home, { recursive: true, force: true }); }
});
