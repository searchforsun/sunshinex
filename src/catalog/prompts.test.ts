// src/catalog/prompts.test.ts —— catalog/prompts 读面（槽位注册表全 4 行菜单 + 两级覆盖视图 + 坏档宽容）钉行为。
// 纪律：HOME 一律 mkdtempSync(tmpdir()) 桩钉（沿 sunx.test.ts withFixture 先例：桩保密闭全局面，
// 绝不触真实用户配置目录——listPromptSlots 全局分支经 userConfigDir() 落 HOME/.sunshinex/prompts）。
import { test } from 'node:test';
import * as assert from 'node:assert/strict';
import * as fs from 'fs';
import * as path from 'path';
import * as os from 'os';
import { PROMPT_SLOTS } from '../harness/prompts/registry';
import { listPromptSlots } from './prompts';

/** HOME 钉桩 + 夹具：<root>/uhome 充 userConfigDir（HOME=<root>/uhome → 全局 prompts 目录=
 *  <uhome>/.sunshinex/prompts）；收尾还原 HOME，跨用例零状态泄漏。 */
function withFixture(fn: (root: string) => void): void {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'catalog-prompts-'));
  const uhome = path.join(root, 'uhome');
  const prev = process.env.HOME;
  process.env.HOME = uhome;
  try {
    fn(root);
  } finally {
    if (prev === undefined) delete process.env.HOME;
    else process.env.HOME = prev;
  }
}

/** 全局 prompts 目录（HOME 钉桩下 = <uhome>/.sunshinex/prompts） */
function globalPromptsDir(): string {
  return path.join(process.env.HOME!, '.sunshinex', 'prompts');
}

/** 项目 prompts 目录 = <root>/.sunshinex/prompts */
function projectPromptsDir(root: string): string {
  return path.join(root, '.sunshinex', 'prompts');
}

/** 在 <dir>/<id>.md 写一个槽位覆盖档 */
function writeOverride(dir: string, id: string, md: string): string {
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `${id}.md`);
  fs.writeFileSync(file, md, 'utf8');
  return file;
}

test('listPromptSlots: 无覆盖 → 全 4 槽定义行照列（overrides 空、零告警），行形状随 PROMPT_SLOTS 注册表', () => {
  withFixture(() => {
    const listing = listPromptSlots('/defunct-root');
    assert.equal(listing.warnings.length, 0, '缺目录/缺档=合法缺席零告警（D7 容错口径）');
    assert.deepEqual(
      listing.entries.map((e) => e.id),
      PROMPT_SLOTS.map((s) => s.id),
      '槽位定义行恒列满 4 员（daemon 需要完整槽位菜单），行序=注册表序',
    );
    for (let i = 0; i < listing.entries.length; i++) {
      const entry = listing.entries[i]!;
      const def = PROMPT_SLOTS[i]!;
      assert.equal(entry.titleEn, def.title.en, `行 ${i} titleEn 随注册表`);
      assert.equal(entry.titleZh, def.title.zh);
      assert.equal(entry.timing, def.timing);
      assert.deepEqual(entry.overrides, [], '无覆盖档 → overrides 空数组');
    }
  });
});

test('listPromptSlots: 全局 append/replace 覆盖照列（scope/path/mode 随档）', () => {
  withFixture((root) => {
    const gdir = globalPromptsDir();
    const appendFile = writeOverride(gdir, 'compaction', '---\nmode: append\n---\nGLOBAL EXTRA');
    const replaceFile = writeOverride(gdir, 'learned-distill', '---\nmode: replace\n---\nGLOBAL ONLY');
    const listing = listPromptSlots(root);
    const compaction = listing.entries.find((e) => e.id === 'compaction')!;
    assert.deepEqual(compaction.overrides, [{ scope: 'global', path: appendFile, mode: 'append' }]);
    const distill = listing.entries.find((e) => e.id === 'learned-distill')!;
    assert.deepEqual(distill.overrides, [{ scope: 'global', path: replaceFile, mode: 'replace' }]);
    assert.deepEqual(listing.warnings, []);
  });
});

test('listPromptSlots: 项目覆盖照列（scope=project、path=<root>/.sunshinex/prompts）', () => {
  withFixture((root) => {
    const pfile = writeOverride(projectPromptsDir(root), 'memory-extraction', '---\nmode: replace\n---\nPROJECT ONLY');
    const listing = listPromptSlots(root);
    const extraction = listing.entries.find((e) => e.id === 'memory-extraction')!;
    assert.deepEqual(extraction.overrides, [{ scope: 'project', path: pfile, mode: 'replace' }]);
    assert.deepEqual(listing.warnings, []);
  });
});

test('listPromptSlots: 两级同 id 覆盖并存两行（视图口径不裁遮蔽——解析序归 registry），层序 global→project', () => {
  withFixture((root) => {
    const gfile = writeOverride(globalPromptsDir(), 'memory-consolidation', '---\nmode: append\n---\nGLOBAL');
    const pfile = writeOverride(projectPromptsDir(root), 'memory-consolidation', '---\nmode: replace\n---\nPROJECT');
    const listing = listPromptSlots(root);
    const consolidation = listing.entries.find((e) => e.id === 'memory-consolidation')!;
    assert.deepEqual(
      consolidation.overrides,
      [
        { scope: 'global', path: gfile, mode: 'append' },
        { scope: 'project', path: pfile, mode: 'replace' },
      ],
      '两级同 id 并存都列（槽位文件遮蔽语义归 registry，列举面不裁）',
    );
    assert.deepEqual(listing.warnings, []);
  });
});

test('listPromptSlots: 坏档宽容——无 frontmatter/空正文入 warnings 不入列；非法 mode 告警且按 append 生效照列', () => {
  withFixture((root) => {
    const gdir = globalPromptsDir();
    const okFile = writeOverride(gdir, 'compaction', '---\nmode: append\n---\nOK BODY');
    const noFmFile = writeOverride(gdir, 'learned-distill', '没有 frontmatter 的纯文本\n'); // 缺 frontmatter 块
    const emptyBodyFile = writeOverride(gdir, 'memory-extraction', '---\nmode: append\n---\n   '); // 正文空白
    const badModeFile = writeOverride(gdir, 'memory-consolidation', '---\nmode: banana\n---\nBAD MODE'); // 非法 mode
    const listing = listPromptSlots(root);
    const byId = (id: string) => listing.entries.find((e) => e.id === id)!;
    assert.deepEqual(byId('compaction').overrides.map((o) => o.path), [okFile], '好档照列');
    assert.deepEqual(byId('learned-distill').overrides, [], '坏档（无 frontmatter）不生效不入列');
    assert.deepEqual(byId('memory-extraction').overrides, [], '坏档（空正文）不生效不入列');
    assert.deepEqual(byId('memory-consolidation').overrides, [{ scope: 'global', path: badModeFile, mode: 'append' }], '非法 mode 告警但按 append 生效照列（registry 同口径）');
    assert.equal(listing.warnings.length, 3, '三坏档各一行 warning');
    assert.ok(listing.warnings.some((w) => w.includes(noFmFile)), 'warning 指名坏档路径');
    assert.ok(listing.warnings.some((w) => w.includes(emptyBodyFile)));
    assert.ok(listing.warnings.some((w) => w.includes(badModeFile)));
  });
});

test('listPromptSlots: root=null 只列全局（沿 listSunxTemplates 口径——项目级整体跳过，项目档在盘不列）', () => {
  withFixture((root) => {
    writeOverride(globalPromptsDir(), 'compaction', '---\nmode: append\n---\nGLOBAL');
    writeOverride(projectPromptsDir(root), 'compaction', '---\nmode: replace\n---\nPROJECT');
    const listing = listPromptSlots(null);
    const compaction = listing.entries.find((e) => e.id === 'compaction')!;
    assert.deepEqual(
      compaction.overrides.map((o) => [o.scope, o.mode]),
      [['global', 'append']],
      'root=null 只列全局（项目覆盖整体跳过）',
    );
    assert.deepEqual(listing.warnings, []);
  });
});
