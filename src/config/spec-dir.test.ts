import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { consumeSpecFile, ensureSpecDir, resolveSpecFile, SPEC_MAX_AGE_MS, specDir, specFileNameOk, sweepSpecDir } from './spec-dir';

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

test('sweepSpecDir 清理 24h 过期文件/插件草稿目录，保留近期项，符号链接不跟入且缺目录不抛', () => {
  withCfg((cfg) => {
    const dir = ensureSpecDir();
    const old = new Date(Date.now() - SPEC_MAX_AGE_MS - 60_000);
    const recent = new Date();
    const oldFile = path.join(dir, 'old-spec.json');
    const recentFile = path.join(dir, 'recent-spec.json');
    fs.writeFileSync(oldFile, '{}');
    fs.writeFileSync(recentFile, '{}');
    fs.utimesSync(oldFile, old, old);
    const oldDraft = path.join(dir, 'plugin-draft-old');
    fs.mkdirSync(path.join(oldDraft, 'nested'), { recursive: true });
    fs.writeFileSync(path.join(oldDraft, 'nested', 'plugin.json'), '{}');
    const recentDraft = path.join(dir, 'plugin-draft-new');
    fs.mkdirSync(recentDraft, { recursive: true });
    fs.writeFileSync(path.join(recentDraft, 'plugin.json'), '{}');
    fs.utimesSync(recentDraft, recent, recent);

    // 符号链接（若 OS 允许创建）：过期直链只删链接，外部目标原样保留；过期目录内链接同样不跟入
    const outside = path.join(cfg, 'outside.txt');
    fs.writeFileSync(outside, 'keep-me');
    let symlinkMade = false;
    try {
      const link = path.join(dir, 'old-link.json');
      fs.symlinkSync(outside, link);
      fs.lutimesSync(link, old, old);
      fs.symlinkSync(outside, path.join(oldDraft, 'nested-link.txt'));
      symlinkMade = true;
    } catch { /* Windows 无符号链接权限时跳过链接臂 */ }
    fs.utimesSync(oldDraft, old, old);

    const removed = sweepSpecDir();
    assert.equal(fs.existsSync(oldFile), false, '过期文件应删除');
    assert.equal(fs.existsSync(oldDraft), false, '过期插件草稿目录应递归删除');
    assert.equal(fs.existsSync(recentFile), true, '近期文件保留');
    assert.equal(fs.existsSync(recentDraft), true, '近期目录保留');
    if (symlinkMade) {
      assert.equal(fs.existsSync(path.join(dir, 'old-link.json')), false, '过期符号链接本体应删除');
      assert.equal(fs.existsSync(outside), true, '符号链接外部目标不得删除');
      assert.equal(fs.readFileSync(outside, 'utf8'), 'keep-me');
    }
    assert.ok(removed >= (symlinkMade ? 3 : 2));

    // 不存在的 specDir：静默 0，不抛
    fs.rmSync(dir, { recursive: true, force: true });
    assert.equal(sweepSpecDir(), 0);
  });
});
