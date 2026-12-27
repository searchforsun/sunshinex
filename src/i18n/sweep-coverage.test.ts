/**
 * P4b 清扫核算守卫测试（spawn scripts/i18n-sweep-coverage.mjs）。
 *
 * sweep-manifest.json schema（JSON 不带注释，schema 唯一登记于此）：
 * {
 *   "files":  { "<gui/src 相对仓根 POSIX 路径>": <\bt\( 出现次数, 正整数> },
 *             ——位点 allowlist：与 --sites 实测双向相等（文件缺失/多出/计数漂移一律红），
 *             批次迁移后只减不增；计数为 0 的文件不登记。
 *   "exempt": { "<文件路径>": "<豁免理由>" }
 *             ——值保真对账的豁免面（逐条登记理由）；初版为空。
 * }
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import * as path from 'node:path';

const SCRIPT = path.resolve(__dirname, '..', '..', 'scripts', 'i18n-sweep-coverage.mjs');

interface CoverageReport {
  files: Record<string, { pairs: number; covered: number; uncovered: Array<{ en: string; zh: string }> }>;
  summary: { files: number; pairs: number; covered: number; uncovered: number };
}

test('--check: committed sweep manifest equals measured gui/src t() sites', () => {
  const r = spawnSync(process.execPath, [SCRIPT, '--check'], { encoding: 'utf8' });
  const out = `${r.stdout ?? ''}${r.stderr ?? ''}`;
  assert.equal(r.status, 0, out);
  assert.equal(r.stderr, '');
});

test('--coverage: per-file value-fidelity report parses with summary structure', () => {
  const r = spawnSync(process.execPath, [SCRIPT, '--coverage'], { encoding: 'utf8' });
  const out = `${r.stdout ?? ''}${r.stderr ?? ''}`;
  assert.equal(r.status, 0, out);
  const report = JSON.parse(r.stdout ?? '{}') as CoverageReport;
  assert.equal(Object.keys(report.files).length, report.summary.files);
  assert.equal(report.summary.pairs, report.summary.covered + report.summary.uncovered);
  assert.ok(report.summary.pairs > 0);
  // 清扫中期允许未覆盖对（各批迁移后逐文件收敛）；此处只断言结构，不断言未覆盖计数。
  for (const [file, entry] of Object.entries(report.files)) {
    assert.equal(entry.pairs, entry.covered + entry.uncovered.length, file);
  }
});
