import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { consumeSpecFile, ensureSpecDir, resolveSpecFile, specDir, specFileNameOk } from './spec-dir';

function withCfg(fn: (cfg: string) => void): void {
  const cfg = fs.mkdtempSync(path.join(os.tmpdir(), 'specdir-'));
  const prev = process.env.SUNSHINEX_USER_CONFIG_DIR;
  process.env.SUNSHINEX_USER_CONFIG_DIR = cfg;
  try { fn(cfg); } finally {
    if (prev === undefined) delete process.env.SUNSHINEX_USER_CONFIG_DIR; else process.env.SUNSHINEX_USER_CONFIG_DIR = prev;
    fs.rmSync(cfg, { recursive: true, force: true });
  }
}

test('specDir 指向 userConfigDir/tmp 且 ensure 创建目录', () => {
  withCfg((cfg) => {
    assert.equal(specDir(), path.join(cfg, 'tmp'));
    const dir = ensureSpecDir();
    assert.equal(dir, path.join(cfg, 'tmp'));
    assert.ok(fs.statSync(dir).isDirectory());
  });
});

test('specFileNameOk 只收直接 .json 合法文件名', () => {
  assert.equal(specFileNameOk('agent-spec.json'), true);
  assert.equal(specFileNameOk('a.b-c_1.json'), true);
  assert.equal(specFileNameOk('a.txt'), false);
  assert.equal(specFileNameOk('.hidden.json'), false);
  assert.equal(specFileNameOk('../x.json'), false);
  assert.equal(specFileNameOk('x'.repeat(82) + '.json'), false);
});

test('resolveSpecFile 只允许 specDir 直接子文件，拒绝子目录/外路径/符号链接逃逸', () => {
  withCfg((cfg) => {
    const dir = ensureSpecDir();
    const good = path.join(dir, 'ok.json');
    fs.writeFileSync(good, '{}');
    assert.deepEqual(resolveSpecFile(good), { ok: true, file: path.resolve(good) });

    assert.equal((resolveSpecFile(path.join(dir, 'missing.json')) as { code: string }).code, 'INVALID_ARG');
    assert.equal((resolveSpecFile(path.join(cfg, 'settings.json')) as { code: string }).code, 'SPEC_FILE_FORBIDDEN');
    const sub = path.join(dir, 'sub'); fs.mkdirSync(sub);
    fs.writeFileSync(path.join(sub, 'x.json'), '{}');
    assert.equal((resolveSpecFile(path.join(sub, 'x.json')) as { code: string }).code, 'SPEC_FILE_FORBIDDEN');
    const other = path.join(cfg, 'outside.json'); fs.writeFileSync(other, '{}');
    const link = path.join(dir, 'link.json');
    try { fs.symlinkSync(other, link); } catch { return; } // Windows 无权限时跳过符号链接臂
    assert.equal((resolveSpecFile(link) as { code: string }).code, 'SPEC_FILE_FORBIDDEN');
  });
});

test('consumeSpecFile 删除文件且缺档不抛', () => {
  withCfg(() => {
    const file = path.join(ensureSpecDir(), 'gone.json');
    fs.writeFileSync(file, '{}');
    consumeSpecFile(file);
    assert.equal(fs.existsSync(file), false);
    consumeSpecFile(file);
  });
});
