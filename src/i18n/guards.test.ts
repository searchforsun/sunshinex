/**
 * P4d 批J 两守卫测试（scripts/i18n-guards.mjs，挂 scripts/i18n-sweep-coverage.mjs --check 单入口）。
 * - 守卫①：locales 值字符串禁词扫描 + 显式豁免清单（key + term + locale + reason）；
 * - 守卫②：gui/src 非 test 裸双语字面量 `{ en, zh }` 扫描，阈值基线 0（只许降不许升）。
 * 判别力：fixture 注入禁词/裸字面量样例 → runGuards（即 sweep --check 消费的同一函数）必报违例。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

const REPO = path.resolve(__dirname, '..', '..');
const SCRIPT = path.join(REPO, 'scripts', 'i18n-sweep-coverage.mjs');
const GUARDS = path.join(REPO, 'scripts', 'i18n-guards.mjs');

interface BannedHit {
  locale: string;
  key: string;
  field: string;
  term: string;
  occurrences: number;
  snippet: string;
}

interface LiteralHit {
  file: string;
  line: number;
  en: string;
  zh: string;
}

interface GuardReport {
  banned: {
    locales: string[];
    scannedEntries: number;
    hits: BannedHit[];
    exempted: BannedHit[];
    violations: BannedHit[];
    unusedExemptions: Array<{ key: string; term: string; locale: string; reason: string }>;
    exemptionViolations: string[];
  };
  literals: { filesScanned: number; baseline: number; hits: LiteralHit[]; violations: LiteralHit[] };
  ok: boolean;
}

interface GuardsModule {
  BANNED_TERMS: Array<{ id: string; re: RegExp }>;
  BANNED_EXEMPTIONS: Array<{ key: string; term: string; locale: string; reason: string }>;
  GUI_LITERAL_BASELINE: number;
  runGuards: (repoRoot?: string) => GuardReport;
}

async function loadGuards(): Promise<GuardsModule> {
  return (await import(GUARDS)) as unknown as GuardsModule;
}

function spawn(args: string[]): { status: number | null; stdout: string; stderr: string } {
  const r = spawnSync(process.execPath, [SCRIPT, ...args], { encoding: 'utf8' });
  return { status: r.status, stdout: r.stdout ?? '', stderr: r.stderr ?? '' };
}

function writeFixture(files: Record<string, string>): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'i18n-guards-'));
  for (const [rel, content] of Object.entries(files)) {
    const abs = path.join(root, rel);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, content, 'utf8');
  }
  return root;
}

const hitId = (h: { locale: string; key: string; term: string }): string => `${h.locale}/${h.key}/${h.term}`;

test('--check: single command surface runs both guards and reports green', () => {
  const r = spawn(['--check']);
  assert.equal(r.status, 0, `${r.stdout}${r.stderr}`);
  assert.equal(r.stderr, '');
  assert.match(r.stdout, /sweep sites ok \(\d+ files, \d+ sites; manifest two-way equal\)/);
  assert.match(r.stdout, /banned-term guard ok \(\d+ locale entries; \d+ hits: \d+ exempted, 0 unexempted\)/);
  assert.match(r.stdout, /gui-literal guard ok \(\d+ gui\/src files; \d+ literal pairs <= baseline 0\)/);
});

test('guards: committed repo is green — all ban-word hits explicitly exempted, literals at baseline 0', async () => {
  const mod = await loadGuards();
  const report = mod.runGuards(REPO);
  assert.equal(
    report.ok,
    true,
    JSON.stringify({
      banned: report.banned.violations,
      exemptions: report.banned.exemptionViolations,
      unused: report.banned.unusedExemptions,
      literals: report.literals.violations,
    }),
  );
  assert.deepEqual(report.banned.locales, ['en', 'zh']);
  assert.ok(report.banned.scannedEntries > 1000);
  assert.deepEqual(report.banned.violations, []);
  assert.deepEqual(report.banned.exemptionViolations, []);
  assert.deepEqual(report.banned.unusedExemptions, []);
  assert.equal(report.banned.exempted.length, report.banned.hits.length);
  for (const ex of mod.BANNED_EXEMPTIONS) {
    assert.ok(ex.reason.trim().length > 0, `${ex.key}/${ex.term} needs a non-empty reason`);
    assert.ok(mod.BANNED_TERMS.some((t) => t.id === ex.term), `${ex.term} must be a declared banned term`);
  }
  assert.equal(mod.GUI_LITERAL_BASELINE, 0);
  assert.equal(report.literals.baseline, 0);
  assert.ok(report.literals.filesScanned > 0);
  assert.deepEqual(report.literals.hits, []);
});

test('guard 1: unused exemption with no matching hit turns the guard red (two-way equal)', async () => {
  const mod = await loadGuards();
  const root = writeFixture({
    'src/i18n/locales/en.ts': `const en = {
  'tool.name.browser-snapshot': 'Snapshot',
};
export default en;
`,
  });
  try {
    const report = mod.runGuards(root);
    assert.deepEqual(report.banned.violations, [], 'the only hit is exempted');
    assert.deepEqual(report.banned.exemptionViolations, []);
    assert.deepEqual(report.literals.violations, []);
    const unused = new Set(report.banned.unusedExemptions.map((e) => `${e.locale}/${e.key}/${e.term}`));
    assert.ok(!unused.has('en/tool.name.browser-snapshot/snapshot'), 'matched exemption is used');
    assert.ok(unused.size > 0, 'exemptions without matching hits are reported as unused');
    assert.equal(unused.size, mod.BANNED_EXEMPTIONS.length - 1, 'every other exemption is unused in this fixture');
    assert.equal(report.ok, false, 'unused exemptions must turn runGuards red');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('guard 1: fixture banned terms are violations unless exempted; keys and {param} placeholders are not scanned', async () => {
  const mod = await loadGuards();
  const root = writeFixture({
    'src/i18n/locales/en.ts': `const en = {
  'demo.bad.daemon': 'Restart the daemon now',
  'demo.bad.snapshot': 'Take a snapshot',
  'demo.bad.slot': 'Pick a slot',
  'demo.bad.chain': 'Stay on the chain',
  'demo.bad.slug': 'The project slug',
  'demo.bad.description': { text: 'Clean', description: 'Uses the slot id' },
  'prompt.slot.clean.thing': 'Clean value',
  'demo.clean.placeholder': 'Removed {slug} and {slot}',
  'demo.clean.snxConst': 'SUNX_SETTINGS and DAEMON_DIR',
  'tool.name.browser-snapshot': 'Snapshot',
};
export default en;
`,
    'src/i18n/locales/zh.ts': `const zh = {
  'demo.bad.compacted': '这里出现压缩块',
  'demo.bad.slotzh': '提示词槽位',
  'demo.bad.snapshotzh': '指令快照',
  'demo.bad.sunx': '新建 SUNX',
  'demo.clean.placeholderzh': '已删除 {slug} 与 {slot}',
  'tool.name.uia-snapshot': '界面快照',
};
export default zh;
`,
  });
  try {
    const report = mod.runGuards(root);
    assert.equal(report.ok, false);
    const violations = new Set(report.banned.violations.map(hitId));
    for (const expected of [
      'en/demo.bad.daemon/daemon',
      'en/demo.bad.snapshot/snapshot',
      'en/demo.bad.slot/slot',
      'en/demo.bad.chain/chain',
      'en/demo.bad.slug/slug',
      'en/demo.bad.description/slot',
      'zh/demo.bad.compacted/压缩块',
      'zh/demo.bad.slotzh/槽位',
      'zh/demo.bad.snapshotzh/快照',
      'zh/demo.bad.sunx/SUNX',
    ]) {
      assert.ok(violations.has(expected), `expected violation ${expected}; got ${[...violations].join(', ')}`);
    }
    for (const clean of [
      'en/prompt.slot.clean.thing/slot',
      'en/demo.clean.placeholder/slug',
      'en/demo.clean.placeholder/slot',
      'en/demo.clean.snxConst/daemon',
      'en/demo.clean.snxConst/SUNX',
      'zh/demo.clean.placeholderzh/slug',
      'zh/demo.clean.placeholderzh/槽位',
    ]) {
      assert.ok(!violations.has(clean), `must not flag ${clean}`);
    }
    const exempted = new Set(report.banned.exempted.map(hitId));
    assert.ok(exempted.has('en/tool.name.browser-snapshot/snapshot'), 'explicit exemption must absorb the hit');
    assert.ok(exempted.has('zh/tool.name.uia-snapshot/快照'), 'explicit exemption must absorb the hit');
    assert.equal(
      report.banned.violations.find((h) => h.key === 'demo.bad.description' && h.term === 'slot')?.field,
      'description',
      'value object fields (description) are scanned too',
    );
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('guard 2: fixture literal { en, zh } pairs are violations; computed forms, interpolated templates and tests are not', async () => {
  const mod = await loadGuards();
  const root = writeFixture({
    'gui/src/bad.tsx': `export const BAD = { en: 'Hello', zh: '你好' };
const ordered = { zh: '世界', en: 'World' } as const;
const single = { en: 'Only en' };
const templ = (base: { en: string }) => ({ en: \`\${base.en} x\`, zh: 'y' });
const computed = (key: string, texts?: { text: { en: string; zh: string } }) => ({ en: texts?.text.en ?? key, zh: texts?.text.zh ?? key });
`,
    'gui/src/nested/no-sub.ts': 'export const NO_SUB = { en: `No substitution`, zh: `无插值` };\n',
    'gui/src/bad.test.tsx': "export const TEST_ONLY = { en: 'Test', zh: '测试' };\n",
    'gui/src/__tests__/bad.ts': "export const TEST_ONLY = { en: 'Test', zh: '测试' };\n",
  });
  try {
    const report = mod.runGuards(root);
    assert.equal(report.ok, false);
    assert.equal(report.literals.baseline, 0);
    assert.deepEqual(
      report.literals.hits.map((h) => [h.file, h.line, h.en, h.zh]),
      [
        ['gui/src/bad.tsx', 1, 'Hello', '你好'],
        ['gui/src/bad.tsx', 2, 'World', '世界'],
        ['gui/src/nested/no-sub.ts', 1, 'No substitution', '无插值'],
      ],
    );
    assert.equal(report.literals.violations.length, 3);
    assert.equal(report.banned.hits.length, 0);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
