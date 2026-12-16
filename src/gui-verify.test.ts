import { spawnSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'path';
import { test } from 'node:test';
import assert from 'node:assert/strict';

/** 被测脚本：scripts/gui-verify.mjs（wiring 测试只验 CLI 面，不真起 daemon/浏览器） */
const CLI = path.join(__dirname, '..', 'scripts', 'gui-verify.mjs');

function run(args: string[], env?: Record<string, string>): { status: number | null; out: string } {
  const r = spawnSync(process.execPath, [CLI, ...args], {
    encoding: 'utf8',
    timeout: 30_000,
    ...(env !== undefined ? { env: { ...process.env, ...env } } : {}),
  });
  return { status: r.status, out: `${r.stdout ?? ''}${r.stderr ?? ''}` };
}

test('wiring: --help 列出五子命令并 exit 0', () => {
  const r = run(['--help']);
  assert.equal(r.status, 0, `预期 0，实得输出：${r.out}`);
  for (const sub of ['up', 'doctor', 'drive', 'shot', 'down']) assert.match(r.out, new RegExp(sub));
});

test('wiring: 未知子命令 exit 1 与用法提示', () => {
  const r = run(['nonsense']);
  assert.equal(r.status, 1);
  assert.match(r.out, /用法|usage/i);
});

test('wiring: 无实例时 doctor 报未起且 exit 1、down 干净退出 0', () => {
  // 独立审计目录注入（GUI_VERIFY_AUDIT_DIR → 一次性临时目录），防读污染真实 .audit（env 槽为此 CLI 专用约定）
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gui-verify-wiring-'));
  try {
    const r1 = run(['doctor'], { GUI_VERIFY_AUDIT_DIR: dir });
    assert.equal(r1.status, 1, `预期 1，实得输出：${r1.out}`);
    assert.match(r1.out, /未|not/i);
    const r2 = run(['down'], { GUI_VERIFY_AUDIT_DIR: dir });
    assert.equal(r2.status, 0);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
