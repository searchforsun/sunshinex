/**
 * P4b 清扫核算守卫测试（spawn scripts/i18n-sweep-coverage.mjs）。
 *
 * sweep-manifest.json schema（JSON 不带注释，schema 唯一登记于此）：
 * {
 *   "files":  { "<gui/src 相对仓根 POSIX 路径>": <\bt\( 出现次数, 正整数> },
 *             ——位点 allowlist：与 --sites 实测双向相等（文件缺失/多出/计数漂移一律红），
 *             批次迁移后只减不增；计数为 0 的文件不登记。
 *   "exempt": { "<文件路径>": "<豁免理由>" }
 *             ——值保真对账的豁免面（文件级，逐条登记理由）：--coverage 把豁免文件的
 *             全部对归入 exempt 桶（非 uncovered）；初版为空。
 * }
 *
 * --coverage 条目形态：{ pairs, covered, exempt, uncovered[] }，恒等式
 * pairs === covered + exempt + uncovered.length；summary 同构并带同名总量字段。
 * --check / --coverage 支持临时 manifest 副本经 --manifest 注入（测试与批内预演用）。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

const SCRIPT = path.resolve(__dirname, '..', '..', 'scripts', 'i18n-sweep-coverage.mjs');
const MANIFEST = path.resolve(__dirname, '..', '..', 'src', 'i18n', 'sweep-manifest.json');

interface CoverageEntry {
  pairs: number;
  covered: number;
  exempt: number;
  uncovered: Array<{ en: string; zh: string }>;
}

interface CoverageReport {
  files: Record<string, CoverageEntry>;
  summary: { files: number; pairs: number; covered: number; exempt: number; uncovered: number };
}

function spawn(args: string[]): { status: number | null; stdout: string; stderr: string } {
  const r = spawnSync(process.execPath, [SCRIPT, ...args], { encoding: 'utf8' });
  return { status: r.status, stdout: r.stdout ?? '', stderr: r.stderr ?? '' };
}

/** 临时 manifest 副本（不触碰仓内契约文件），mutate 原地改克隆。 */
function tempManifest(mutate: (m: { files: Record<string, number>; exempt: Record<string, string> }) => void): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sweep-manifest-'));
  const copy = path.join(dir, 'sweep-manifest.json');
  const manifest = JSON.parse(fs.readFileSync(MANIFEST, 'utf8'));
  mutate(manifest);
  fs.writeFileSync(copy, JSON.stringify(manifest, null, 2), 'utf8');
  return copy;
}

test('--check: committed sweep manifest equals measured gui/src t() sites', () => {
  const r = spawn(['--check']);
  assert.equal(r.status, 0, `${r.stdout}${r.stderr}`);
  assert.equal(r.stderr, '');
});

test('--coverage: per-file value-fidelity report parses with summary structure', () => {
  const r = spawn(['--coverage']);
  const out = `${r.stdout}${r.stderr}`;
  assert.equal(r.status, 0, out);
  const report = JSON.parse(r.stdout ?? '{}') as CoverageReport;
  assert.equal(Object.keys(report.files).length, report.summary.files);
  assert.equal(report.summary.pairs, report.summary.covered + report.summary.exempt + report.summary.uncovered);
  assert.ok(report.summary.pairs > 0);
  // 清扫中期允许未覆盖对（各批迁移后逐文件收敛）；此处只断言结构，不断言未覆盖计数。
  for (const [file, entry] of Object.entries(report.files)) {
    assert.equal(entry.pairs, entry.covered + entry.exempt + entry.uncovered.length, file);
  }
});

test('--check: tampered manifest count goes red with a diff-style line', () => {
  const copy = tempManifest((m) => {
    m.files['gui/src/App.tsx'] += 1;
  });
  try {
    const r = spawn(['--check', '--manifest', copy]);
    assert.notEqual(r.status, 0);
    assert.match(r.stderr, /~ gui\/src\/App\.tsx: manifest \d+ vs measured \d+/);
  } finally {
    fs.rmSync(path.dirname(copy), { recursive: true, force: true });
  }
});

test('--coverage: --file filters the report and manifest.exempt files land in the exempt bucket', () => {
  // window-shell.tsx 当前 1 对且未覆盖（covered=0）——豁免后必须进 exempt 桶而非 covered/uncovered。
  const copy = tempManifest((m) => {
    m.exempt['gui/src/window-shell.tsx'] = 'fix-round test exemption';
  });
  try {
    const r = spawn(['--coverage', '--file', 'gui/src/window-shell.tsx', '--manifest', copy]);
    const out = `${r.stdout}${r.stderr}`;
    assert.equal(r.status, 0, out);
    const report = JSON.parse(r.stdout ?? '{}') as CoverageReport;
    assert.deepEqual(Object.keys(report.files), ['gui/src/window-shell.tsx']);
    const entry = report.files['gui/src/window-shell.tsx'];
    assert.deepEqual(
      { pairs: entry.pairs, covered: entry.covered, exempt: entry.exempt, uncovered: entry.uncovered },
      { pairs: 1, covered: 0, exempt: 1, uncovered: [] },
    );
    assert.deepEqual(report.summary, { files: 1, pairs: 1, covered: 0, exempt: 1, uncovered: 0 });
  } finally {
    fs.rmSync(path.dirname(copy), { recursive: true, force: true });
  }
});
