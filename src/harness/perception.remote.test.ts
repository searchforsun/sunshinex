/**
 * Task 8 远程降级面测试(spec 2026-11-24 远程工作区 SSH §7):PerceptionEngine 深扫描跳过——
 * 远程 root 的目录扫描/依赖解析/.git 探测全是本地 fs 面(spec §3 禁对远程 root 跑本地 path/IO,
 * 现状核证:scanFiles 的 readdirSync 对 `ssh://` 串产 ENOENT,selfcheck 直构即崩),显式降级为
 * 「远程无本地探测,按不存在处理」的确定形状(头注登记:gitBranch/package.json/SUNSHINE.md
 * 的远端探测归通道化演进,本任务不接)。本地对照锚(逐字段现状)随行。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { PerceptionEngine } from './perception';

test('PerceptionEngine 远程 root:深扫描跳过,确定降级形状不抛(现状:readdirSync ENOENT 崩)', () => {
  const p = new PerceptionEngine('ssh://t1/home/u/proj');
  const s = p.scan();
  assert.deepEqual(s, { files: [], dependencies: [], project: null, gitBranch: null });
});

test('PerceptionEngine 本地对照:扫描/依赖/分支面零变化(降级只走远程分支)', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sunshinex-perception-local-'));
  try {
    fs.writeFileSync(path.join(tmp, 'package.json'), JSON.stringify({ dependencies: { alpha: '1.0.0' } }), 'utf8');
    fs.mkdirSync(path.join(tmp, '.git'), { recursive: true });
    fs.writeFileSync(path.join(tmp, '.git', 'HEAD'), 'ref: refs/heads/main\n', 'utf8');
    const s = new PerceptionEngine(tmp).scan();
    assert.deepEqual(s.dependencies, ['alpha']);
    assert.equal(s.gitBranch, 'main');
    assert.ok(Array.isArray(s.files), '本地文件扫描照常');
    assert.equal(s.project, null, '无 SUNSHINE.md 即 null(既有语义)');
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
