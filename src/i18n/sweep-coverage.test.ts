/**
 * P4c 清扫核算守卫测试（spawn scripts/i18n-sweep-coverage.mjs）。
 *
 * sweep 核算域 = 显式清单域：gui/src + src/tui + src/cli 三棵走查树 + 11 个 src-root
 * 枚举文件（脚本侧 SRC_ROOT_FILES 与本文件 SRC_ROOT_SWEEP_FILES 人工同源，清单变更即断点）。
 * **禁止 src/ 泛走**：src/harness/prompts、src/serve、src/session 等是提示词/写链/daemon
 * 面（AGENTS.md §14，写链恒英文单语），绝不可进扫描域——域只经显式清单扩展，机检锚为
 * 「--sites 无泛走」测试。src/i18n/** 运行时面（t 桥本体 index.ts、locales/messages/
 * generated 词库、validate/format/render/catalog/define 助手）同在域外——定义/生成运行时，
 * 非迁移面。
 *
 * sweep-manifest.json schema（JSON 不带注释，schema 唯一登记于此）：
 * {
 *   "files":  { "<核算域文件 相对仓根 POSIX 路径>": <\bt\( 出现次数, 正整数> },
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
 * 终态核算（P4d 终态，Task 11 收口）：sweep 域真实 t() 调用归零，残余位点全为注释/模板串
 * 伪影；--coverage 可提取静态字面量对归零（summary.pairs === 0，covered 桶自然空转）。
 * settings-search 10 对已随批C 键化迁入词库（消表）。
 * 本守卫终态职责=位点清零钉守 + exempt 面清单 + --check 守卫①禁词上屏/②gui 裸字面量单入口。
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

// 显式清单域锚（P4c Task 0）：sweep 域 = gui/src + src/tui + src/cli 三棵走查树
// + 11 个 src-root 枚举文件（与 scripts/i18n-sweep-coverage.mjs 的 SRC_ROOT_FILES 人工同源）。
const SRC_ROOT_SWEEP_FILES = [
  'src/catalog/providers.ts',
  'src/catalog/io.ts',
  'src/catalog/permissions.ts',
  'src/loop/engine.ts',
  'src/graph/engine.ts',
  'src/graph/nodes.ts',
  'src/graph/templates.ts',
  'src/harness/guardrail.ts',
  'src/harness/reactor.ts',
  'src/config/settings.ts',
  'src/model/adapter.ts',
];

test('--sites: explicit-list domain covers src/tui, src/cli and enumerated src-root files', () => {
  const r = spawn(['--sites']);
  assert.equal(r.status, 0, `${r.stdout}${r.stderr}`);
  const sites = JSON.parse(r.stdout ?? '{}') as Record<string, number>;
  assert.ok((sites['src/tui/session.ts'] ?? 0) > 0, 'src/tui/session.ts must be in the sweep domain');
  // 域成员断言沿 --coverage --file 可解析承载（不钉计数——各批迁移推进后计数会归零掉表：
  // 批D 起 providers.ts 等清零，P5 批B 起 src/cli 同款清零）：resolveSweepFile 对域外文件
  // exit 1，status 0 即 src/cli 树仍在显式清单域内。
  const cli = spawn(['--coverage', '--file', 'src/cli/commands/i18n.ts']);
  assert.equal(cli.status, 0, `src/cli files must resolve in the sweep domain${cli.stderr}`);
  // 负控判别力：域外运行时面必须被拒绝，保证上面的 status 0 断言非空转。
  const outside = spawn(['--coverage', '--file', 'src/i18n/index.ts']);
  assert.notEqual(outside.status, 0, 'out-of-domain file must be rejected by --coverage --file');
  // 域成员断言沿 --coverage --file 逐枚举文件可解析承载（不钉计数——各批迁移推进后枚举文件计数
  // 会归零掉表，批G 起 src-root 九文件已清零掉表；域覆盖意图不变）：
  // resolveSweepFile 对任一域外文件 exit 1，全量 status 0 即 11 个枚举文件仍在显式清单域内
  const cov = spawn(['--coverage', ...SRC_ROOT_SWEEP_FILES.flatMap((f) => ['--file', f])]);
  assert.equal(cov.status, 0, `all enumerated src-root files must resolve in the sweep domain${cov.stderr}`);
});

test('--sites: no blanket src/ walk — keys stay inside the three trees or the enumerated src-root list', () => {
  const r = spawn(['--sites']);
  assert.equal(r.status, 0, `${r.stdout}${r.stderr}`);
  const sites = JSON.parse(r.stdout ?? '{}') as Record<string, number>;
  for (const file of Object.keys(sites)) {
    const inTree = /^(gui\/src\/|src\/tui\/|src\/cli\/)/.test(file);
    assert.ok(inTree || SRC_ROOT_SWEEP_FILES.includes(file), `file outside the explicit sweep domain: ${file}`);
  }
  // t 桥本体 src/i18n/index.ts 与其余 src/i18n 运行时面不在扫描域（非迁移面）。
  assert.ok(!('src/i18n/index.ts' in sites), 't-bridge src/i18n/index.ts must stay out of the sweep domain');
});

test('--check: committed sweep manifest equals measured sweep-domain t() sites', () => {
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
  // P4d 终态：sweep 域真实 t() 调用归零，残余位点全为注释/模板串伪影，
  // 可提取静态字面量对归零（summary.pairs === 0）。
  assert.equal(report.summary.pairs, 0);
  for (const [file, entry] of Object.entries(report.files)) {
    assert.equal(entry.pairs, entry.covered + entry.exempt + entry.uncovered.length, file);
  }
});

test('--check: tampered manifest count goes red with a diff-style line', () => {
  // 域扩展后主扫域在 src 面：篡改红证用 src/tui 文件——session.ts 实测 N → 合成 +1 漂移，
  // 双向相等以 ~ diff 行报红；同单保留幽灵条目夹具（实测 0 对 allowlist N）钉守
  // 「manifest 多出、实测归零」的 - diff 行分支。
  const sites = spawn(['--sites']);
  assert.equal(sites.status, 0, `${sites.stdout}${sites.stderr}`);
  const measured = (JSON.parse(sites.stdout ?? '{}') as Record<string, number>)['src/tui/session.ts'];
  assert.ok(typeof measured === 'number' && measured > 0, 'src/tui/session.ts must carry measured sites');
  const copy = tempManifest((m) => {
    m.files['src/tui/session.ts'] = measured + 1;
    m.files['gui/src/App.tsx'] = 5;
  });
  try {
    const r = spawn(['--check', '--manifest', copy]);
    assert.notEqual(r.status, 0);
    assert.match(r.stderr, new RegExp(`~ src/tui/session\\.ts: manifest ${measured + 1} vs measured ${measured}`));
    assert.match(r.stderr, /- gui\/src\/App\.tsx: manifest lists 5 sites, file now measures 0/);
  } finally {
    fs.rmSync(path.dirname(copy), { recursive: true, force: true });
  }
});

test('--coverage: --file reports terminal zero-pair state after residual t() cleanup', () => {
  // fixture 轮换链终点：批14 window-shell.tsx → P4c 批G settings-search.ts → P4d 批C QueuePanel.tsx
  // → P4d 批H QueuePanel 迁净（真实 t() 清零，sweep 域可提取字面量对归零）：文件级 exempt 桶已无
  // 可承载命中对，fixture 退场转钉终态；manifest.exempt 的 schema 守卫由下一条 --check 用例承接。
  const copy = tempManifest((m) => {
    m.exempt['src/tui/components/QueuePanel.tsx'] = 'fix-round test exemption';
  });
  try {
    const r = spawn(['--coverage', '--file', 'src/tui/components/QueuePanel.tsx', '--manifest', copy]);
    const out = `${r.stdout}${r.stderr}`;
    assert.equal(r.status, 0, out);
    const report = JSON.parse(r.stdout ?? '{}') as CoverageReport;
    assert.deepEqual(report, { files: {}, summary: { files: 0, pairs: 0, covered: 0, exempt: 0, uncovered: 0 } });
  } finally {
    fs.rmSync(path.dirname(copy), { recursive: true, force: true });
  }
});

test('--check: manifest.exempt rejects an empty reason string', () => {
  const copy = tempManifest((m) => {
    m.exempt['src/tui/components/QueuePanel.tsx'] = '   ';
  });
  try {
    const r = spawn(['--check', '--manifest', copy]);
    assert.notEqual(r.status, 0);
    assert.match(r.stderr, /manifest\.exempt\["src\/tui\/components\/QueuePanel\.tsx"\] must be a non-empty reason string/);
  } finally {
    fs.rmSync(path.dirname(copy), { recursive: true, force: true });
  }
});
