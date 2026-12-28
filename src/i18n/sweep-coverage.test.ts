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
 *
 * 终态核算（值保真承接声明，P4b Task 13 评审 Vacuous true 语义收口——登记句，非代码变化）：
 * 位点清零后 gui 面值保真由「旧目录删除对账 + settings-search 10 对 P4d 辖区登记」承接——
 * covered 桶对已迁文件自然归空（对账断言空转成立），旧 KV 目录（src/i18n-catalog.generated.ts）
 * 删除前的全量值命中对账归 P4d/P5；settings-search.ts 词库 BiText 外表 10 对留 uncovered 桶
 * 保可见（豁免即隐没），P4d 表头拆分时随迁。本守卫终态职责=位点清零钉守 + exempt 面清单。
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
  // 批14 后 gui/src 位点清零、manifest.files 收空——夹具改为塞入幽灵条目（实测 0 对 allowlist N），
  // 双向相等断言同样以 diff 行报红。
  const copy = tempManifest((m) => {
    m.files['gui/src/App.tsx'] = 5;
  });
  try {
    const r = spawn(['--check', '--manifest', copy]);
    assert.notEqual(r.status, 0);
    assert.match(r.stderr, /- gui\/src\/App\.tsx: manifest lists 5 sites, file now measures 0/);
  } finally {
    fs.rmSync(path.dirname(copy), { recursive: true, force: true });
  }
});

test('--coverage: --file filters the report and manifest.exempt files land in the exempt bucket', () => {
  // 批14 起 window-shell.tsx 已迁词库（0 对，不进报告）——fixture 换 settings-search.ts：
  // 词库 BiText 表仍在扫域（SPECIAL_ROWS 等，P4d 辖区），文件级豁免后全部对必须进 exempt 桶
  // 而非 covered/uncovered（对数动态断言，不钉具体计数）。
  const copy = tempManifest((m) => {
    m.exempt['gui/src/settings/settings-search.ts'] = 'fix-round test exemption';
  });
  try {
    const r = spawn(['--coverage', '--file', 'gui/src/settings/settings-search.ts', '--manifest', copy]);
    const out = `${r.stdout}${r.stderr}`;
    assert.equal(r.status, 0, out);
    const report = JSON.parse(r.stdout ?? '{}') as CoverageReport;
    assert.deepEqual(Object.keys(report.files), ['gui/src/settings/settings-search.ts']);
    const entry = report.files['gui/src/settings/settings-search.ts'];
    assert.ok(entry.pairs > 0, 'fixture file must carry at least one extracted pair');
    assert.deepEqual(
      { covered: entry.covered, exempt: entry.exempt, uncovered: entry.uncovered },
      { covered: 0, exempt: entry.pairs, uncovered: [] },
    );
    assert.deepEqual(report.summary, { files: 1, pairs: entry.pairs, covered: 0, exempt: entry.pairs, uncovered: 0 });
  } finally {
    fs.rmSync(path.dirname(copy), { recursive: true, force: true });
  }
});
