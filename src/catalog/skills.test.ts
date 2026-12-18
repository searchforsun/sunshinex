/**
 * catalog/skills 测试（Task 12）：来源链 + 跨源遮蔽标注的只读视图。
 * 环境桩沿 harness/skills.test.ts 先例：SUNSHINEX_USER_SKILLS_DIR 钉 user 根、SUNSHINEX_DATA_DIR
 * 钉 learned 根（resolveDataDir 直指覆盖），插件根经 opts.pluginSkills 显式钉（免真写插件根，
 * 沿 priorityChain 尾参测试口径）——全程禁直写真实 ~/.sunshinex。
 * 断言口径：组序（project>user>learned>plugin）与目录序（先传目录先列）钉死；同目录内条目次序是
 * readdir 序（平台相关），按 (source,id) 定位断言、不按位置钉。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { listSkills } from './skills';

/** 钉环境桩跑用例：项目 tmp root + user 根 + 数据（learned）根全重定向，退出恢复（沿 harness 先例）；
 *  HOME 一并钉 tmp（2026-11-13 全局兼容根裁定:~/.cursor|.codex|.claude|.agents/skills 入用户段,
 *  不钉则吃真实用户全局技能污染分组断言）,兼容根用例经 fn 第三参 home 直写 */
function withPinnedEnv<T>(fn: (root: string, userDir: string, home: string) => T): T {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'catalog-skills-'));
  const userDir = fs.mkdtempSync(path.join(os.tmpdir(), 'catalog-skills-user-'));
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'catalog-skills-home-'));
  const prevData = process.env.SUNSHINEX_DATA_DIR;
  const prevUser = process.env.SUNSHINEX_USER_SKILLS_DIR;
  const prevHome = process.env.HOME;
  process.env.SUNSHINEX_DATA_DIR = path.join(root, '.data');
  process.env.SUNSHINEX_USER_SKILLS_DIR = userDir;
  process.env.HOME = home;
  try {
    return fn(root, userDir, home);
  } finally {
    if (prevData === undefined) delete process.env.SUNSHINEX_DATA_DIR;else process.env.SUNSHINEX_DATA_DIR = prevData;
    if (prevUser === undefined) delete process.env.SUNSHINEX_USER_SKILLS_DIR;else process.env.SUNSHINEX_USER_SKILLS_DIR = prevUser;
    if (prevHome === undefined) delete process.env.HOME;else process.env.HOME = prevHome;
    fs.rmSync(root, { recursive: true, force: true });
    fs.rmSync(userDir, { recursive: true, force: true });
    fs.rmSync(home, { recursive: true, force: true });
  }
}

/** 写一个技能条目（SKILL.md 标准名，frontmatter 三件套齐全），返回条目目录备 sourceDir 断言；params 形参清单可选 */
function writeSkill(base: string, id: string, name: string, version = '1.0.0', params?: string): string {
  fs.mkdirSync(path.join(base, id), { recursive: true });
  fs.writeFileSync(
    path.join(base, id, 'SKILL.md'),
    `---\nname: ${name}\ndescription: ${name} 说明\nversion: ${version}\n${params !== undefined ? `params: ${params}\n` : ''}---\n${name} 正文`,
  );
  return path.join(base, id);
}

test('listSkills：项目与 user 同 id——项目正选、user 条目 shadowedBy 为来源名 project', () => {
  withPinnedEnv((root, userDir, _home) => {
    const projXDir = writeSkill(path.join(root, '.sunshinex', 'skills'), 'x', 'ProjX', '2.0.0');
    const userXDir = writeSkill(userDir, 'x', 'UserX');
    writeSkill(path.join(root, '.sunshinex', 'skills'), 'proj-only', 'ProjOnly');
    writeSkill(userDir, 'user-only', 'UserOnly');
    const { entries, warnings } = listSkills(root, { pluginSkills: [] });
    assert.deepEqual(warnings, [], '正常列举零告警（Listing 形态在场）');
    assert.deepEqual(entries.map((e) => e.source), ['project', 'project', 'user', 'user'], '组序：project 全部在前、user 在后');
    const px = entries.find((e) => e.source === 'project' && e.id === 'x');
    const ux = entries.find((e) => e.source === 'user' && e.id === 'x');
    assert.ok(px && ux, '同 id 跨源两源各一条（视图全量列出）');
    assert.equal(entries.length, 4, '零多列零漏列');
    assert.equal(px?.shadowedBy, undefined, '链上最高优先来源 = 正选，无遮蔽标注');
    assert.equal(px?.name, 'ProjX');
    assert.equal(px?.description, 'ProjX 说明');
    assert.equal(px?.version, '2.0.0');
    assert.equal(px?.sourceDir, projXDir, 'sourceDir = 技能条目自身目录');
    assert.equal(ux?.shadowedBy, 'project', '遮蔽标注为胜者来源名（非 id）');
    assert.equal(ux?.name, 'UserX', '被遮蔽条目保留自身内容（装载面才就近取一份）');
    assert.equal(ux?.sourceDir, userXDir);
  });
});

test('listSkills：三源同 id——user 与 learned 均标 shadowedBy:project（胜者恒链上最高优先者）', () => {
  withPinnedEnv((root, userDir, _home) => {
    writeSkill(path.join(root, '.sunshinex', 'skills'), 'dup', 'ProjDup');
    writeSkill(userDir, 'dup', 'UserDup');
    writeSkill(path.join(root, '.data', 'skills'), 'dup', 'LearnedDup');
    writeSkill(path.join(root, '.data', 'skills'), 'learned-only', 'LearnedOnly');
    const { entries } = listSkills(root, { pluginSkills: [] });
    assert.deepEqual(entries.map((e) => e.source), ['project', 'user', 'learned', 'learned'], '组序 project>user>learned');
    const at = (source: string, id: string): string | undefined =>
      entries.find((e) => e.source === source && e.id === id)?.shadowedBy;
    assert.equal(at('project', 'dup'), undefined, '正选无标注');
    assert.equal(at('user', 'dup'), 'project');
    assert.equal(at('learned', 'dup'), 'project', 'learned 遮蔽标注指向最高优先胜者 project（非相邻 user）');
    assert.equal(at('learned', 'learned-only'), undefined, '无撞名条目不标遮蔽');
  });
});

test('listSkills：plugin 来源经 opts 钉根（B-P1 共载）——plugin 组排尾、全名 id 各自成行不遮蔽、目录序保持', () => {
  withPinnedEnv((root, _userDir) => {
    const pluginA = fs.mkdtempSync(path.join(os.tmpdir(), 'catalog-skills-plugina-'));
    const pluginB = fs.mkdtempSync(path.join(os.tmpdir(), 'catalog-skills-pluginb-'));
    try {
      writeSkill(path.join(root, '.data', 'skills'), 'shared', 'LearnedShared');
      const pluginSharedDir = writeSkill(pluginA, 'shared', 'PluginShared');
      writeSkill(pluginA, 'plugin-a-only', 'PluginAOnly');
      writeSkill(pluginB, 'plugin-b-only', 'PluginBOnly');
      const { entries } = listSkills(root, { pluginSkills: [{ dir: pluginA, pluginId: 'pluga' }, { dir: pluginB, pluginId: 'pluginb' }] });
      // B-P1 共载（spec §9.2）：插件段条目 id = `<空间>:<目录id>` 全名，跨空间同名不遮蔽各行在列
      assert.deepEqual(entries.map((e) => e.source), ['learned', 'plugin', 'plugin', 'plugin'], 'plugin 组恒排尾（learned 之后）');
      const sharedLearned = entries.find((e) => e.source === 'learned' && e.id === 'shared');
      assert.ok(sharedLearned, 'learned 段同名条目在列（共载不遮蔽）');
      const shared = entries.find((e) => e.source === 'plugin' && e.id === 'pluga:shared');
      assert.ok(shared, 'plugin 段全名 id 条目在列');
      assert.equal(shared?.shadowedBy, undefined);
      assert.equal(shared?.sourceDir, pluginSharedDir);
      assert.equal(entries.find((e) => e.id === 'pluga:plugin-a-only')?.shadowedBy, undefined);
      assert.equal(entries.find((e) => e.id === 'pluginb:plugin-b-only')?.shadowedBy, undefined);
      // 目录序：先传目录（pluginA）的全部条目先于后传目录（pluginB）——组内沿链目录现序
      const idxA = entries.findIndex((e) => e.id === 'pluga:plugin-a-only');
      const idxB = entries.findIndex((e) => e.id === 'pluginb:plugin-b-only');
      assert.ok(idxA > -1 && idxA < idxB, '插件目录按传入序出条目');
    } finally {
      fs.rmSync(pluginA, { recursive: true, force: true });
      fs.rmSync(pluginB, { recursive: true, force: true });
    }
  });
});

test('listSkills：组内同 id 就近去重（project 兼容根与 plugin 双目录各只列一条、不标遮蔽）；.cursor 兼容根入列', () => {
  withPinnedEnv((root) => {
    const pluginA = fs.mkdtempSync(path.join(os.tmpdir(), 'catalog-skills-da-'));
    const pluginB = fs.mkdtempSync(path.join(os.tmpdir(), 'catalog-skills-db-'));
    try {
      // .claude 兼容根与 .sunshinex 同属 project 组：组内去重沿装载序（.sunshinex 就近胜出）；
      // .claude 独占 id 'claude-only' 照常入列（兼容根参与装载）；.cursor 独占 id 同样入列（最低优先）
      writeSkill(path.join(root, '.sunshinex', 'skills'), 'inner', 'SunshineInner');
      writeSkill(path.join(root, '.claude', 'skills'), 'inner', 'ClaudeInner');
      writeSkill(path.join(root, '.claude', 'skills'), 'claude-only', 'ClaudeOnly');
      writeSkill(path.join(root, '.cursor', 'skills'), 'cursor-only', 'CursorOnly');
      writeSkill(pluginA, 'plug', 'PluginA');
      writeSkill(pluginB, 'plug', 'PluginB');
      const { entries } = listSkills(root, { pluginSkills: [{ dir: pluginA, pluginId: 'pluga' }, { dir: pluginB, pluginId: 'pluginb' }] });
      assert.deepEqual(
        entries.map((e) => [e.source, e.id, e.name, e.shadowedBy ?? null]),
        [
          ['project', 'inner', 'SunshineInner', null],
          ['project', 'claude-only', 'ClaudeOnly', null],
          ['project', 'cursor-only', 'CursorOnly', null],
          ['plugin', 'pluga:plug', 'PluginA', null],
          ['plugin', 'pluginb:plug', 'PluginB', null],
        ],
        'B-P1 共载：插件段两空间同名各自成行（全名 id 天然无撞名）；project 组内去重与 .claude/.cursor 兼容根入列照旧',
      );
    } finally {
      fs.rmSync(pluginA, { recursive: true, force: true });
      fs.rmSync(pluginB, { recursive: true, force: true });
    }
  });
});

test('listSkills：带 params 的技能在列（清单不套出牌面参数门）且跨源遮蔽正常', () => {
  withPinnedEnv((root, userDir, _home) => {
    writeSkill(path.join(root, '.sunshinex', 'skills'), 'withp', 'WithParams', '1.0.0', 'topic tone');
    writeSkill(userDir, 'withp', 'UserWithParams');
    writeSkill(path.join(root, '.data', 'skills'), 'withp', 'LearnedWithParams');
    const { entries } = listSkills(root, { pluginSkills: [] });
    assert.deepEqual(
      entries.map((e) => [e.source, e.id, e.shadowedBy ?? null]),
      [
        ['project', 'withp', null],
        ['user', 'withp', 'project'],
        ['learned', 'withp', 'project'],
      ],
      'manifest.params 非空的技能三源全在列（SKILL_PARAM_MISSING 属出牌面语义，清单视图不得套用）',
    );
    assert.equal(entries.find((e) => e.source === 'project' && e.id === 'withp')?.name, 'WithParams');
  });
});

test('listSkills：零技能工作区——空条目空告警（Listing 降级形态，不抛）', () => {
  withPinnedEnv((root) => {
    const { entries, warnings } = listSkills(root, { pluginSkills: [] });
    assert.deepEqual(entries, []);
    assert.deepEqual(warnings, []);
  });
});

test('listSkills：HOME 全局兼容根入用户段（2026-11-13 用户裁定「skills 加载兼容 ~/.agents|.claude|.codex|.cursor/skills」）——段序 user 在 learned 前、兼容根间 .agents 遮 .claude、原生根遮全部', () => {
  withPinnedEnv((root, userDir, home) => {
    const proj = writeSkill(path.join(root, '.sunshinex', 'skills'), 'shared', 'ProjShared');
    const nat = writeSkill(userDir, 'native', 'NativeOnly');
    const agents = writeSkill(path.join(home, '.agents', 'skills'), 'shared', 'AgentsShared');
    const claudeOnly = writeSkill(path.join(home, '.claude', 'skills'), 'claude-only', 'ClaudeOnly');
    const learned = writeSkill(path.join(root, '.data', 'skills'), 'learned-one', 'LearnedOne'); // learned 根=resolveDataDir(root)/skills
    const { entries } = listSkills(root, { pluginSkills: [] });
    const sources = [...new Set(entries.map((e) => e.source))];
    assert.deepEqual(sources, ['project', 'user', 'learned'], '组序恒 project>user>learned,兼容根并入用户段不另立组');
    assert.deepEqual(entries.filter((e) => e.source === 'learned').map((e) => e.id), ['learned-one'], 'learned 组切片不受兼容根扩段影响');
    void learned;
    const shared = entries.filter((e) => e.id === 'shared');
    assert.equal(shared.length, 2, 'shared 跨 project/user 两段各列一条');
    assert.equal(shared.find((e) => e.source === 'user')?.shadowedBy, 'project', '用户段 shared 被项目根遮蔽标注');
    const userOnly = entries.filter((e) => e.source === 'user');
    assert.deepEqual(userOnly.map((e) => e.id).sort(), ['claude-only', 'native', 'shared'], '用户段=原生根+兼容根全量');
    assert.equal(userOnly.find((e) => e.id === 'claude-only')?.shadowedBy, undefined, 'claude 独有技能不标遮蔽');
    void proj; void nat; void agents; void claudeOnly; void userOnly;
  });
});
