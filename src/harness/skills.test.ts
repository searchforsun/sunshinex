import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { SkillManifest } from '../types';
import { createSkillsFacade, disabledSkillIds, formatSkillsIndex, loadCrossProjectSkillGroups, loadSkillsGrouped, parseSkillFrontmatter, loadSkills, priorityChain, removeLearnedSkill, skillHeader } from './skills';

test('parseSkillFrontmatter：--- 块内 key: value 提取', () => {
  const m = parseSkillFrontmatter('---\nname: TUI 技能\ndescription: 终端交互\nversion: 1.2.0\n---\n正文');
  assert.equal(m.name, 'TUI 技能');
  assert.equal(m.description, '终端交互');
  assert.equal(m.version, '1.2.0');
});

test('parseSkillFrontmatter：无 frontmatter 回默认值', () => {
  const m = parseSkillFrontmatter('只有正文，没有 frontmatter');
  assert.equal(m.name, '');
  assert.equal(m.description, '');
  assert.equal(m.version, '0.1.0');
});

test('上下文技能清单：折叠块 description 经 loadSkills 解析进 formatSkillsIndex（动态命中不落 >-）', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'skills-'));
  const prevData = process.env.SUNSHINEX_DATA_DIR;
  const prevUser = process.env.SUNSHINEX_USER_SKILLS_DIR;
  const prevHome = process.env.HOME;
  process.env.SUNSHINEX_DATA_DIR = path.join(dir, '.data');
  process.env.SUNSHINEX_USER_SKILLS_DIR = path.join(dir, 'global-skills-root');
  process.env.HOME = path.join(dir, 'home');
  try {
    const skillDir = path.join(dir, '.sunshinex', 'skills', 'acs-cli');
    fs.mkdirSync(skillDir, { recursive: true });
    fs.writeFileSync(path.join(skillDir, 'SKILL.md'), [
      '---',
      'name: acs-cli',
      'description: >-',
      '  Guides agents to install and use the acs-cli tool for ACS login and',
      '  authenticated open-agent API calls.',
      'metadata:',
      '  ai-meego:',
      '    skill-type: disposal_skill',
      '---',
      '# body',
    ].join('\n'));
    const list = loadSkills(dir, { builtinRoot: path.join(dir, 'no-builtin-plugins') });
    const m = list.find((s) => s.id === 'acs-cli');
    assert.equal(m?.description, 'Guides agents to install and use the acs-cli tool for ACS login and authenticated open-agent API calls.');
    const index = formatSkillsIndex(list);
    assert.ok(index !== null && index.includes('- acs-cli (id: acs-cli): Guides agents to install and use the acs-cli tool for ACS login and'));
    assert.equal(index.includes('>-'), false);
  } finally {
    if (prevData === undefined) delete process.env.SUNSHINEX_DATA_DIR;else process.env.SUNSHINEX_DATA_DIR = prevData;
    if (prevUser === undefined) delete process.env.SUNSHINEX_USER_SKILLS_DIR;else process.env.SUNSHINEX_USER_SKILLS_DIR = prevUser;
    if (prevHome === undefined) delete process.env.HOME;else process.env.HOME = prevHome;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('parseSkillFrontmatter：YAML 折叠块 description 与任意层缩进元数据全量保留', () => {
  const md = [
    '---',
    'name: acs-cli',
    'description: >-',
    '  Guides agents to install and use the acs-cli tool for ACS login and',
    '  authenticated open-agent API calls.',
    'version: 0.1.0',
    'kind: prompt',
    'params:',
    '  source: learned',
    'metadata:',
    '  ai-meego:',
    '    skill-type: disposal_skill',
    '---',
    '# body',
  ].join('\n');
  const m = parseSkillFrontmatter(md);
  assert.equal(m.description, 'Guides agents to install and use the acs-cli tool for ACS login and authenticated open-agent API calls.');
  assert.equal(m.description.includes('>-'), false);
  assert.equal(m.metadata?.kind, 'prompt');
  assert.deepEqual(m.metadata?.params, { source: 'learned' });
  assert.deepEqual(m.metadata?.metadata, { 'ai-meego': { 'skill-type': 'disposal_skill' } });
  assert.deepEqual(m.params, ['source']);
});

test('loadSkills：扫描项目根 .sunshinex/skills/{id}/skill.md，无 skill.md 的目录被滤除，缺失目录返回空', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'skills-'));
  const prevData = process.env.SUNSHINEX_DATA_DIR;
  const prevUser = process.env.SUNSHINEX_USER_SKILLS_DIR;
  const prevHome = process.env.HOME;
  process.env.SUNSHINEX_DATA_DIR = path.join(dir, '.data');
  process.env.SUNSHINEX_USER_SKILLS_DIR = path.join(dir, 'global-skills-root');
  process.env.HOME = path.join(dir, 'home'); // HOME 桩：隔绝真全局 settings 的插件启用面（与 withCompatEnv 同口径）
  const isolatedOpts = { builtinRoot: path.join(dir, 'no-builtin-plugins') }; // B-P1：一并隔绝内置插件贡献（sunshinex:* 二十二种子随包启用，精确断言需隔离）
  try {
    assert.deepEqual(loadSkills(dir, isolatedOpts), []);
    fs.mkdirSync(path.join(dir, '.sunshinex', 'skills', 'alpha'), { recursive: true });
    fs.mkdirSync(path.join(dir, '.sunshinex', 'skills', 'beta'));
    fs.writeFileSync(path.join(dir, '.sunshinex', 'skills', 'alpha', 'skill.md'), '---\nname: Alpha\n---\n正文');
    const list = loadSkills(dir, isolatedOpts);
    assert.equal(list.length, 1);
    assert.equal(list[0].id, 'alpha');
    assert.equal(list[0].name, 'Alpha');
    assert.equal(list[0].version, '0.1.0');
    // 旧根 skills/ 不再被扫描（上新删旧，无兼容路径）
    fs.mkdirSync(path.join(dir, 'skills', 'legacy'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'skills', 'legacy', 'skill.md'), '---\nname: Legacy\n---\n旧位置');
    assert.ok(!loadSkills(dir, isolatedOpts).some((s) => s.id === 'legacy'), '旧 skills/ 根零扫描残留');
  } finally {
    if (prevData === undefined) delete process.env.SUNSHINEX_DATA_DIR;else process.env.SUNSHINEX_DATA_DIR = prevData;
    if (prevUser === undefined) delete process.env.SUNSHINEX_USER_SKILLS_DIR;else process.env.SUNSHINEX_USER_SKILLS_DIR = prevUser;
    if (prevHome === undefined) delete process.env.HOME;else process.env.HOME = prevHome;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('loadSkills 三根合并就近遮蔽：项目 .sunshinex/skills > 全局根 > 学习根，id 撞名 list 恒一', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'skills-'));
  const globalDir = fs.mkdtempSync(path.join(os.tmpdir(), 'skills-global-'));
  const prevData = process.env.SUNSHINEX_DATA_DIR;
  const prevUser = process.env.SUNSHINEX_USER_SKILLS_DIR;
  process.env.SUNSHINEX_DATA_DIR = path.join(dir, '.data');
  process.env.SUNSHINEX_USER_SKILLS_DIR = globalDir;
  const write = (base: string, id: string, name: string): void => {
    fs.mkdirSync(path.join(base, id), { recursive: true });
    fs.writeFileSync(path.join(base, id, 'skill.md'), `---\nname: ${name}\ndescription: d\nversion: 1.0.0\n---\n正文`);
  };
  try {
    write(path.join(dir, '.sunshinex', 'skills'), 'dup', 'ProjDup');
    write(path.join(dir, '.sunshinex', 'skills'), 'proj-only', 'ProjOnly');
    write(globalDir, 'dup', 'GlobalDup');
    write(globalDir, 'global-only', 'GlobalOnly');
    write(path.join(dir, '.data', 'skills'), 'dup', 'LearnedDup');
    write(path.join(dir, '.data', 'skills'), 'learned-only', 'LearnedOnly');
    const list = loadSkills(dir);
    assert.equal(list.filter((s) => s.id === 'dup').length, 1, '三级同 id list 恒一');
    assert.equal(list.find((s) => s.id === 'dup')?.name, 'ProjDup', '项目级就近遮蔽全局与学习');
    const ids = list.map((s) => s.id);
    assert.ok(ids.includes('global-only'), '全局根技能进入清单');
    assert.ok(ids.includes('learned-only'), '学习根技能进入清单');
  } finally {
    if (prevData === undefined) delete process.env.SUNSHINEX_DATA_DIR;else process.env.SUNSHINEX_DATA_DIR = prevData;
    if (prevUser === undefined) delete process.env.SUNSHINEX_USER_SKILLS_DIR;else process.env.SUNSHINEX_USER_SKILLS_DIR = prevUser;
    fs.rmSync(dir, { recursive: true, force: true });
    fs.rmSync(globalDir, { recursive: true, force: true });
  }
});

/** 技能清单格式化（对标 Claude Code 常驻技能清单）：按 name 字典序排序（前置段字节冻结先例）、description 截断预算、空清单 null 零开销 */
test('formatSkillsIndex：空清单 null、按 name 排序、行格式与截断预算', () => {
  assert.equal(formatSkillsIndex([]), null, '空清单返回 null：零条目零开销注入');
  const out = formatSkillsIndex([
    { id: 'b', name: 'Beta', description: '后注册', version: '1.0.0' },
    { id: 'a', name: 'Alpha', description: 'd'.repeat(200), version: '1.0.0' },
  ]);
  assert.ok(out !== null);
  const lines = (out as string).split('\n');
  assert.equal(lines.length, 2, '每技能恰一行');
  assert.equal(lines[0], `- Alpha (id: a): ${'d'.repeat(128)}…`, '按 name 字典序 + 行内携带 id（模型按 id 出牌加载，缺 id 则 learned slug id 与 name 脱节致 SKILL_NOT_FOUND）+ 超长 description 截 128 加省略号');
  assert.equal(lines[1], '- Beta (id: b): 后注册');
});


/** 项目技能根写入助手：{root}/<dot>/skills/{id}/SKILL.md（Agent Skills 标准形态） */
function writeCompatSkill(root: string, dot: string, id: string, name: string): void {
  fs.mkdirSync(path.join(root, dot, 'skills', id), { recursive: true });
  fs.writeFileSync(path.join(root, dot, 'skills', id, 'SKILL.md'), `---\nname: ${name}\ndescription: ${name} 说明\nversion: 1.0.0\n---\n${name} 正文`);
}

function withCompatEnv<T>(root: string, fn: () => T): T {
  const prevData = process.env.SUNSHINEX_DATA_DIR;
  const prevUser = process.env.SUNSHINEX_USER_SKILLS_DIR;
  const prevHome = process.env.HOME;
  process.env.SUNSHINEX_DATA_DIR = path.join(root, '.data');
  process.env.SUNSHINEX_USER_SKILLS_DIR = path.join(root, 'global-skills');
  // HOME 桩：全局 settings 的 plugins 启用面（开发机真家可能启用内置插件）不得泄入——
  // 装载链尾段插件根随 loadEffectivePlugins(真全局 settings) 变化，环境敏感必桩（与下方插件用例同口径）
  process.env.HOME = path.join(root, 'home');
  try {
    return fn();
  } finally {
    if (prevData === undefined) delete process.env.SUNSHINEX_DATA_DIR;else process.env.SUNSHINEX_DATA_DIR = prevData;
    if (prevUser === undefined) delete process.env.SUNSHINEX_USER_SKILLS_DIR;else process.env.SUNSHINEX_USER_SKILLS_DIR = prevUser;
    if (prevHome === undefined) delete process.env.HOME;else process.env.HOME = prevHome;
    fs.rmSync(root, { recursive: true, force: true });
  }
}

test('五项目根装载：.agents/.claude/.codex/.cursor 兼容根照常装载；.sunshinex 同 id 遮蔽兼容根，优先序 .sunshinex > .agents > .claude > .codex > .cursor', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'skills-compat-'));
  withCompatEnv(root, () => {
    writeCompatSkill(root, '.cursor', 'cursor-skill', 'CursorSkill');
    writeCompatSkill(root, '.codex', 'codex-skill', 'CodexSkill');
    writeCompatSkill(root, '.claude', 'claude-skill', 'ClaudeSkill');
    writeCompatSkill(root, '.agents', 'agents-skill', 'AgentsSkill');
    writeCompatSkill(root, '.sunshinex', 'native-skill', 'SunshineSkill');
    // .cursor 最低优先:同 id 'low' 与 .codex 同放,.codex 胜出
    writeCompatSkill(root, '.cursor', 'low', 'CursorLow');
    writeCompatSkill(root, '.codex', 'low', 'CodexLow');
    // 同 id 'shadow' 三根同放：.sunshinex 原生最优先，就近遮蔽兼容根（被遮蔽者静默让位，恰一条且为原生版）
    writeCompatSkill(root, '.codex', 'shadow', 'CodexShadow');
    writeCompatSkill(root, '.claude', 'shadow', 'ClaudeShadow');
    writeCompatSkill(root, '.agents', 'shadow', 'AgentsShadow');
    writeCompatSkill(root, '.sunshinex', 'shadow', 'SunshineShadow');
    const got = loadSkills(root, { builtinRoot: path.join(root, 'no-builtin-plugins') });
    assert.deepEqual(
      got.map((s) => [s.id, s.name]),
      [
        ['native-skill', 'SunshineSkill'],
        ['shadow', 'SunshineShadow'], // 优先序最高段在先；同名只剩 .sunshinex 一条
        ['agents-skill', 'AgentsSkill'],
        ['claude-skill', 'ClaudeSkill'],
        ['codex-skill', 'CodexSkill'],
        ['low', 'CodexLow'], // .codex 遮蔽 .cursor 同名
        ['cursor-skill', 'CursorSkill'],
      ],
      '兼容根照常装载；链序 .sunshinex > .agents > .claude > .codex > .cursor，同 id 就近遮蔽',
    );
    assert.equal(got.find((s) => s.id === 'shadow')?.sourceRoot, path.join(root, '.sunshinex', 'skills', 'shadow'), '遮蔽胜者=原生根条目');
    const facade = createSkillsFacade(root);
    const r = facade.resolve('claude-skill');
    assert.ok(r.ok, 'resolve 回退链认兼容根');
    if (r.ok) assert.equal(r.value.manifest.sourceRoot, path.join(root, '.claude', 'skills', 'claude-skill'));
    const ok = facade.resolve('shadow');
    assert.ok(ok.ok, '同 id 遮蔽后 resolve 命中原生根');
    if (ok.ok) assert.equal(ok.value.manifest.sourceRoot, path.join(root, '.sunshinex', 'skills', 'shadow'));
    const c = facade.resolve('cursor-skill');
    assert.ok(c.ok, '.cursor 入 resolve 链');
    if (c.ok) assert.equal(c.value.manifest.sourceRoot, path.join(root, '.cursor', 'skills', 'cursor-skill'));
  });
});

test('skillHeader：首行与既有格式逐字节一致（会话去重判据依赖 id= 前缀），sourceRoot/Directory 与 Description/File 元数据行', () => {
  const base = { id: 's', name: 'S', version: '1.0.0' };
  assert.equal(skillHeader(base as SkillManifest), '[Skill] S (id=s v=1.0.0)', '无来源目录回退既有形态');
  assert.equal(
    skillHeader({ ...base, sourceRoot: '/p/.claude/skills/s' } as SkillManifest),
    '[Skill] S (id=s v=1.0.0)\nDirectory: /p/.claude/skills/s',
  );
  assert.equal(
    skillHeader({ ...base, description: 'desc line', sourceRoot: '/p/.claude/skills/s' } as SkillManifest, '/p/.claude/skills/s/SKILL.md'),
    '[Skill] S (id=s v=1.0.0)\nDescription: desc line\nDirectory: /p/.claude/skills/s\nFile: /p/.claude/skills/s/SKILL.md',
  );
  assert.equal(
    skillHeader({ ...base, description: 'desc', metadata: { name: 'S', description: 'desc', version: '1.0.0', kind: 'prompt', params: { source: 'learned' } } } as SkillManifest),
    '[Skill] S (id=s v=1.0.0)\nDescription: desc\nMetadata: {"kind":"prompt","params":{"source":"learned"}}',
  );
});

/**
 * 文件系统大小写敏感性探测：Windows/macOS 缺省不区分（`SKILL.md` 与 `skill.md` 是同一文件），
 * Linux 区分。测试用它区分平台前提，而不是把某一平台的 FS 语义编进断言。
 */
function fsIsCaseSensitive(dir: string): boolean {
  fs.writeFileSync(path.join(dir, 'CaseProbe.tmp'), '');
  const same = fs.existsSync(path.join(dir, 'caseprobe.tmp'));
  fs.rmSync(path.join(dir, 'CaseProbe.tmp'), { force: true });
  return !same;
}

test('标准文件名口径：SKILL.md 优先、skill.md 兜底', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'skills-compat-'));
  withCompatEnv(root, () => {
    writeCompatSkill(root, '.sunshinex', 'upper', 'UpperName');
    fs.mkdirSync(path.join(root, '.sunshinex', 'skills', 'lower'), { recursive: true });
    fs.writeFileSync(path.join(root, '.sunshinex', 'skills', 'lower', 'skill.md'), '---\nname: LowerName\ndescription: 小写兜底\nversion: 1.0.0\n---\n正文');
    // 兜底：仅小写文件名时照常装载（Linux 必须显式补齐才与 Windows/macOS 装载结果一致）
    assert.deepEqual(loadSkills(root, { builtinRoot: path.join(root, 'no-builtin-plugins') }).map((s) => s.id).sort(), ['lower', 'upper']);
    assert.equal(loadSkills(root, { builtinRoot: path.join(root, 'no-builtin-plugins') }).find((s) => s.id === 'lower')?.name, 'LowerName', 'skill.md 兜底装载');

    if (fsIsCaseSensitive(root)) {
      // 并存优先仅大小写敏感文件系统可构造：不敏感平台上两个文件名指向同一文件，不存在并存态
      fs.writeFileSync(path.join(root, '.sunshinex', 'skills', 'upper', 'skill.md'), '---\nname: LowerUpper\ndescription: 小写同名\nversion: 1.0.0\n---\n正文');
      assert.equal(loadSkills(root, { builtinRoot: path.join(root, 'no-builtin-plugins') }).find((s) => s.id === 'upper')?.name, 'UpperName', '同 id 并存时 SKILL.md 优先');
    } else {
      // 不敏感平台：写 skill.md 即覆写同一文件（登记的 FS 事实），断言退化为「口径仍取 SKILL.md 位置」
      fs.writeFileSync(path.join(root, '.sunshinex', 'skills', 'upper', 'skill.md'), '---\nname: LowerUpper\ndescription: 小写同名\nversion: 1.0.0\n---\n正文');
      assert.equal(loadSkills(root, { builtinRoot: path.join(root, 'no-builtin-plugins') }).find((s) => s.id === 'upper')?.name, 'LowerUpper', '大小写不敏感平台两名为同一文件，读取最新内容');
    }
  });
});

test('异构形态零装载：rules/*.mdc、AGENTS.md、commands/*.md 就位不进清单', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'skills-compat-'));
  withCompatEnv(root, () => {
    fs.mkdirSync(path.join(root, '.cursor', 'rules'), { recursive: true });
    fs.writeFileSync(path.join(root, '.cursor', 'rules', 'x.mdc'), '---\ndescription: 规则\n---\n规则正文');
    fs.mkdirSync(path.join(root, '.agents'), { recursive: true });
    fs.writeFileSync(path.join(root, '.agents', 'AGENTS.md'), '# 指令文件\n正文');
    fs.mkdirSync(path.join(root, '.claude', 'commands'), { recursive: true });
    fs.writeFileSync(path.join(root, '.claude', 'commands', 'y.md'), '---\nname: Cmd\n---\n正文');
    assert.deepEqual(loadSkills(root, { builtinRoot: path.join(root, 'no-builtin-plugins') }), [], '异构形态一律不装载');
  });
});

test('loadSkills：学习根单条目读取失败（并发移除/坏条目）不拖垮整次扫描', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'skills-racy-'));
  const prevData = process.env.SUNSHINEX_DATA_DIR;
  const prevUser = process.env.SUNSHINEX_USER_SKILLS_DIR;
  const prevHome = process.env.HOME;
  process.env.SUNSHINEX_DATA_DIR = path.join(dir, '.data');
  process.env.SUNSHINEX_USER_SKILLS_DIR = path.join(dir, 'global-skills-root');
  process.env.HOME = path.join(dir, 'home'); // HOME 桩：隔绝真全局 settings 的插件启用面（与 withCompatEnv 同口径）
  try {
    const root = path.join(dir, 'proj');
    const learned = path.join(dir, '.data', 'skills');
    fs.mkdirSync(path.join(learned, 'healthy'), { recursive: true });
    fs.writeFileSync(path.join(learned, 'healthy', 'skill.md'), '---\nname: Healthy\n---\n正文');
    // 坏条目：SKILL.md 位上是目录（读必失败）——等价于「条目在枚举与读取之间不可读/被移除」
    fs.mkdirSync(path.join(learned, 'doomed', 'SKILL.md'), { recursive: true });
    const list = loadSkills(root, { builtinRoot: path.join(dir, 'no-builtin-plugins') });
    assert.equal(list.length, 1, '坏条目应被跳过而非抛错');
    assert.equal(list[0]?.id, 'healthy');
  } finally {
    if (prevData === undefined) delete process.env.SUNSHINEX_DATA_DIR;else process.env.SUNSHINEX_DATA_DIR = prevData;
    if (prevUser === undefined) delete process.env.SUNSHINEX_USER_SKILLS_DIR;else process.env.SUNSHINEX_USER_SKILLS_DIR = prevUser;
    if (prevHome === undefined) delete process.env.HOME;else process.env.HOME = prevHome;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('resolveSkill：命中条目读取时不可用 → 报未注册（回退链可继续下探）而非抛错', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'skills-racy-resolve-'));
  const prevData = process.env.SUNSHINEX_DATA_DIR;
  const prevUser = process.env.SUNSHINEX_USER_SKILLS_DIR;
  process.env.SUNSHINEX_DATA_DIR = path.join(dir, '.data');
  process.env.SUNSHINEX_USER_SKILLS_DIR = path.join(dir, 'global-skills-root');
  try {
    const root = path.join(dir, 'proj');
    const learned = path.join(dir, '.data', 'skills');
    fs.mkdirSync(path.join(learned, 'doomed', 'SKILL.md'), { recursive: true });
    const r = createSkillsFacade(root).resolve('doomed');
    assert.equal(r.ok, false, '不可读条目应报未命中而非抛出');
    if (!r.ok) assert.equal(r.error.code, 'SKILL_NOT_FOUND');
  } finally {
    if (prevData === undefined) delete process.env.SUNSHINEX_DATA_DIR;else process.env.SUNSHINEX_DATA_DIR = prevData;
    if (prevUser === undefined) delete process.env.SUNSHINEX_USER_SKILLS_DIR;else process.env.SUNSHINEX_USER_SKILLS_DIR = prevUser;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// ---- 插件 skills 并入装载链（Task 10）：最低优先级根，启用且平台可用才并入 ----

/** 插件夹具：tmp 家目录下落 plugin.json（manifestVersion 1）+ skills/{id}/SKILL.md——
 *  用户插件根（userConfigDir()/plugins = $HOME/.sunshinex/plugins）随 HOME 重定向保持用例封闭；
 *  extra 逐字段覆写 manifest 基形（defaultEnabled/platforms 等裁决键由用例注入） */
function writeHomePlugin(home: string, id: string, extra: Record<string, unknown>, skillId: string, name: string): string {
  const plug = path.join(home, '.sunshinex', 'plugins', id);
  fs.mkdirSync(path.join(plug, 'skills', skillId), { recursive: true });
  fs.writeFileSync(
    path.join(plug, 'plugin.json'),
    JSON.stringify({ manifestVersion: 1, id, name: id, version: '0.1.0', description: 'd', defaultEnabled: true, skills: ['skills'], ...extra }),
  );
  fs.writeFileSync(path.join(plug, 'skills', skillId, 'SKILL.md'), `---\nname: ${name}\ndescription: ${name} 说明\nversion: 1.0.0\n---\n${name} 正文`);
  return plug;
}

/** 插件用例环境复原三口：数据目录 / 全局技能根 / HOME（Windows 缺省无 HOME，undefined 须删回） */
function restorePluginEnv(prevData: string | undefined, prevUser: string | undefined, prevHome: string | undefined): void {
  if (prevData === undefined) delete process.env.SUNSHINEX_DATA_DIR;else process.env.SUNSHINEX_DATA_DIR = prevData;
  if (prevUser === undefined) delete process.env.SUNSHINEX_USER_SKILLS_DIR;else process.env.SUNSHINEX_USER_SKILLS_DIR = prevUser;
  if (prevHome === undefined) delete process.env.HOME;else process.env.HOME = prevHome;
}

test('priorityChain：pluginSkillDirs 注入尾参恒在链尾（项目根 > 全局 > 学习 > 插件），缺省与既有链逐位一致', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'skills-chain-'));
  const prevData = process.env.SUNSHINEX_DATA_DIR;
  const prevUser = process.env.SUNSHINEX_USER_SKILLS_DIR;
  process.env.SUNSHINEX_DATA_DIR = path.join(dir, '.data');
  process.env.SUNSHINEX_USER_SKILLS_DIR = path.join(dir, 'global-skills-root');
  try {
    const plugA = path.join(dir, 'plug-a', 'skills');
    const plugB = path.join(dir, 'plug-b', 'skills');
    const chain = priorityChain(path.join(dir, 'proj'), [plugA, plugB]);
    assert.deepEqual(chain.slice(-2), [plugA, plugB], '插件目录恒在链尾（最低优先级，学习根之后）');
    assert.deepEqual(chain.slice(0, -2), priorityChain(path.join(dir, 'proj')), '不传尾参时与既有链逐位一致');
  } finally {
    restorePluginEnv(prevData, prevUser, process.env.HOME);
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('插件 skills 无冲突入清单可 resolve；未启用/平台不符不并入', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'skills-plugin-'));
  const prevData = process.env.SUNSHINEX_DATA_DIR;
  const prevUser = process.env.SUNSHINEX_USER_SKILLS_DIR;
  const prevHome = process.env.HOME;
  process.env.SUNSHINEX_DATA_DIR = path.join(dir, '.data');
  process.env.SUNSHINEX_USER_SKILLS_DIR = path.join(dir, 'global-skills-root');
  process.env.HOME = path.join(dir, 'home');
  try {
    const root = path.join(dir, 'proj');
    const opts = { builtinRoot: path.join(dir, 'no-builtin-plugins') }; // 隔离内置插件贡献（user 插件夹具随 HOME 重定向保持封闭）
    const live = writeHomePlugin(path.join(dir, 'home'), 'live', {}, 'plug-skill', 'PlugSkill');
    writeHomePlugin(path.join(dir, 'home'), 'off', { defaultEnabled: false }, 'off-skill', 'OffSkill');
    writeHomePlugin(path.join(dir, 'home'), 'alien', { platforms: ['sunos'] }, 'alien-skill', 'AlienSkill');
    const list = loadSkills(root, opts);
    const ids = list.map((s) => s.id);
    // 插件技能 id 装载为 `<插件id>:<目录id>` 全名
    assert.ok(ids.includes('live:plug-skill'), '启用且平台可用插件的技能以全名 id 入清单');
    assert.equal(list.find((s) => s.id === 'live:plug-skill')?.sourceRoot, path.join(live, 'skills', 'plug-skill'), 'sourceRoot 指向插件内技能目录（伴随文件按此解析）');
    assert.ok(!ids.includes('off-skill') && !ids.includes('live:off-skill'), '未启用插件（defaultEnabled false 且无 settings 覆盖）技能不并入');
    assert.ok(!ids.includes('alien-skill') && !ids.includes('alien:alien-skill'), '平台不符插件技能不并入');
    // 全名精确解析 + 裸名别名唯一命中（ZCode 同款）双形都可达
    const full = createSkillsFacade(root, opts).resolve('live:plug-skill');
    assert.ok(full.ok, 'resolve 全名精确命中插件技能');
    if (full.ok) assert.ok(full.value.body.includes('PlugSkill 正文'));
    const bare = createSkillsFacade(root, opts).resolve('plug-skill');
    assert.ok(bare.ok, '裸名别名唯一命中（全链无同名扁平技能时）');
    if (bare.ok) assert.ok(bare.value.body.includes('PlugSkill 正文'));
  } finally {
    restorePluginEnv(prevData, prevUser, prevHome);
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('B-P1 同名共载：项目扁平与插件同名各自成行不遮蔽；裸名解析扁平精确恒优先（spec §9.2）', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'skills-plugin-'));
  const prevData = process.env.SUNSHINEX_DATA_DIR;
  const prevUser = process.env.SUNSHINEX_USER_SKILLS_DIR;
  const prevHome = process.env.HOME;
  process.env.SUNSHINEX_DATA_DIR = path.join(dir, '.data');
  process.env.SUNSHINEX_USER_SKILLS_DIR = path.join(dir, 'global-skills-root');
  process.env.HOME = path.join(dir, 'home');
  try {
    const root = path.join(dir, 'proj');
    const opts = { builtinRoot: path.join(dir, 'no-builtin-plugins') }; // 隔离内置插件贡献
    writeHomePlugin(path.join(dir, 'home'), 'live', {}, 'dup', 'PlugDup');
    fs.mkdirSync(path.join(root, '.sunshinex', 'skills', 'dup'), { recursive: true });
    fs.writeFileSync(path.join(root, '.sunshinex', 'skills', 'dup', 'SKILL.md'), '---\nname: ProjDup\ndescription: 项目版\nversion: 1.0.0\n---\n项目版正文');
    // 共载：项目扁平行（裸 id）与插件全名行同时入索引，不遮蔽不隐藏
    const hits = loadSkills(root, opts).filter((s) => s.id === 'dup' || s.id === 'live:dup');
    assert.equal(hits.length, 2, '同名跨空间共载双行入索引（spec §9.2 验收锚）');
    const projRow = hits.find((s) => s.id === 'dup')!;
    assert.equal(projRow.name, 'ProjDup', '项目扁平行保留');
    assert.equal(projRow.sourceRoot, path.join(root, '.sunshinex', 'skills', 'dup'), '扁平行命中项目根目录');
    // 裸名解析：扁平精确恒优先（链序承载，spec「用户扁平技能精确名恒优先于别名解释」）
    const facade = createSkillsFacade(root, opts);
    const bare = facade.resolve('dup');
    assert.ok(bare.ok);
    if (bare.ok) assert.ok(bare.value.body.includes('项目版正文'), '裸名命中项目扁平技能而非插件别名');
    // 全名直达插件行
    const full = facade.resolve('live:dup');
    assert.ok(full.ok);
    if (full.ok) assert.ok(full.value.body.includes('PlugDup 正文'), '全名精确命中插件技能');
  } finally {
    restorePluginEnv(prevData, prevUser, prevHome);
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('B-P1 裸名多插件撞名 → INVALID_ARG 报错列出可选全名（ZCode 同款逃生指引）', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'skills-plugin-'));
  const prevData = process.env.SUNSHINEX_DATA_DIR;
  const prevUser = process.env.SUNSHINEX_USER_SKILLS_DIR;
  const prevHome = process.env.HOME;
  process.env.SUNSHINEX_DATA_DIR = path.join(dir, '.data');
  process.env.SUNSHINEX_USER_SKILLS_DIR = path.join(dir, 'global-skills-root');
  process.env.HOME = path.join(dir, 'home');
  try {
    const root = path.join(dir, 'proj');
    const opts = { builtinRoot: path.join(dir, 'no-builtin-plugins') }; // 隔离内置插件贡献
    writeHomePlugin(path.join(dir, 'home'), 'live', {}, 'dup', 'LiveDup');
    writeHomePlugin(path.join(dir, 'home'), 'other', {}, 'dup', 'OtherDup');
    // facade 在夹具落盘后构造（chain/spaceOf 构造期快照——先写后建，spec §9.2 共载语义可观测）
    const facade = createSkillsFacade(root, opts);
    const r = facade.resolve('dup');
    assert.equal(r.ok, false, '多插件裸名撞名不静默放行');
    if (!r.ok) {
      assert.equal(r.error.code, 'INVALID_ARG');
      assert.ok(r.error.message.includes('live:dup') && r.error.message.includes('other:dup'), '报错列出全部可选全名');
    }
    // 全名各自可达（共载）
    assert.ok(facade.resolve('live:dup').ok);
    assert.ok(facade.resolve('other:dup').ok);
  } finally {
    restorePluginEnv(prevData, prevUser, prevHome);
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('设置页插件分组：plugin 组一插件一组（project 槽=插件 id），跨项目枚举尾随一份', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'skills-plugin-'));
  const prevData = process.env.SUNSHINEX_DATA_DIR;
  const prevUser = process.env.SUNSHINEX_USER_SKILLS_DIR;
  const prevHome = process.env.HOME;
  process.env.SUNSHINEX_DATA_DIR = path.join(dir, '.data');
  process.env.SUNSHINEX_USER_SKILLS_DIR = path.join(dir, 'global-skills-root');
  process.env.HOME = path.join(dir, 'home');
  try {
    const root = path.join(dir, 'proj');
    const opts = { builtinRoot: path.join(dir, 'no-builtin-plugins') }; // 隔离内置插件贡献
    writeHomePlugin(path.join(dir, 'home'), 'live', {}, 'plug-skill', 'PlugSkill');
    const grouped = loadSkillsGrouped(root, opts);
    const pluginGroups = grouped.filter((g) => g.source === 'plugin');
    assert.equal(pluginGroups.length, 1, '一空间一组');
    assert.equal(pluginGroups[0].project, 'live', 'project 槽=插件 id（GUI 组头直渲染）');
    assert.ok(pluginGroups[0].skills.some((s) => s.id === 'live:plug-skill'), '组内行携带全名 id');
    // 跨项目枚举：projects 根无域也尾随插件组
    const cross = loadCrossProjectSkillGroups(root, opts);
    assert.ok(cross.some((g) => g.source === 'plugin' && g.project === 'live'), '跨项目枚举尾随插件组');
  } finally {
    restorePluginEnv(prevData, prevUser, prevHome);
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('学习技能删除面(2026-10-31):removeLearnedSkill 只删学习根;createdMs 入 learned 分组行;id 校验防逃逸', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'skills-rm-'));
  const prevData = process.env.SUNSHINEX_DATA_DIR;
  process.env.SUNSHINEX_DATA_DIR = path.join(dir, '.data');
  try {
    fs.mkdirSync(path.join(dir, '.data', 'skills', 'learned-one'), { recursive: true });
    fs.writeFileSync(path.join(dir, '.data', 'skills', 'learned-one', 'SKILL.md'), '---\nname: Learned One\n---\n正文');
    // createdMs:loadSkillsGrouped learned 行携带(学习技能页创建时间列数据源)
    const grouped = loadSkillsGrouped(dir).find((g) => g.source === 'learned')!;
    assert.equal(grouped.skills.length, 1);
    assert.ok((grouped.skills[0].createdMs ?? 0) > 0, 'learned 行带 createdMs(birthtime 回退 mtime)');
    // 删除:ok 落盘真清(目录+SKILL.md 同殁);unknown=学习根无此 id
    assert.equal(removeLearnedSkill(dir, 'learned-one'), 'ok');
    assert.equal(fs.existsSync(path.join(dir, '.data', 'skills', 'learned-one')), false);
    assert.equal(removeLearnedSkill(dir, 'learned-one'), 'unknown');
    assert.equal(removeLearnedSkill(dir, 'nope'), 'unknown');
    // 防路径逃逸:非规范 id(../ 与嵌路径)一律拒
    assert.equal(removeLearnedSkill(dir, '../escape'), 'unknown');
    assert.equal(removeLearnedSkill(dir, 'a/b'), 'unknown');
    // project 组行不带 createdMs(仅学习沉淀带)
    fs.mkdirSync(path.join(dir, '.sunshinex', 'skills', 'proj-skill'), { recursive: true });
    fs.writeFileSync(path.join(dir, '.sunshinex', 'skills', 'proj-skill', 'SKILL.md'), '---\nname: P\n---\n正文');
    const proj = loadSkillsGrouped(dir).find((g) => g.source === 'project')!;
    assert.equal(proj.skills[0].createdMs, undefined);
  } finally {
    if (prevData === undefined) delete process.env.SUNSHINEX_DATA_DIR;
    else process.env.SUNSHINEX_DATA_DIR = prevData;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('批三：内置插件第六种子 sunshinex:reflect——真实内置根清单可见可解析可停用（撤种子即红）', () => {
  const repoBuiltin = path.join(__dirname, '..', '..', 'plugins');
  assert.ok(fs.existsSync(path.join(repoBuiltin, 'sunshinex', 'skills', 'reflect', 'SKILL.md')), '种子文件在座（本测试即判别力锚：撤种子此断言红）');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'skills-reflect-'));
  const prevData = process.env.SUNSHINEX_DATA_DIR;
  const prevUser = process.env.SUNSHINEX_USER_SKILLS_DIR;
  const prevHome = process.env.HOME;
  process.env.SUNSHINEX_DATA_DIR = path.join(dir, '.data');
  process.env.SUNSHINEX_USER_SKILLS_DIR = path.join(dir, 'global-skills-root');
  process.env.HOME = path.join(dir, 'home');
  try {
    const root = path.join(dir, 'proj');
    const opts = { builtinRoot: repoBuiltin };
    const ids = loadSkills(root, opts).map((s) => s.id);
    assert.ok(ids.includes('sunshinex:reflect'), '第六种子以全名 id 清单可见');
    const got = createSkillsFacade(root, opts).resolve('sunshinex:reflect');
    assert.ok(got.ok, '全名可加载');
    if (got.ok) assert.ok(got.value.body.includes("Audit this project's agent evidence"), '正文锚：账本体检语义');
    // 可停用：SUNSHINEX_DISABLED_SKILLS 槽（=settings disabledSkills 语义键载体）按 sourceRoot 停用
    const reflectRoot = loadSkills(root, opts).find((s) => s.id === 'sunshinex:reflect')?.sourceRoot;
    assert.ok(reflectRoot !== undefined, 'sourceRoot 在座（停用槽定位面）');
    const prevDisabled = process.env.SUNSHINEX_DISABLED_SKILLS;
    process.env.SUNSHINEX_DISABLED_SKILLS = reflectRoot!;
    try {
      assert.ok(!loadSkills(root, opts).some((s) => s.id === 'sunshinex:reflect'), '停用后清单剔除');
      assert.ok(disabledSkillIds(root, opts).has('sunshinex:reflect'), '停用面在座（漂移检测区分停用与移除）');
    } finally {
      if (prevDisabled === undefined) delete process.env.SUNSHINEX_DISABLED_SKILLS;
      else process.env.SUNSHINEX_DISABLED_SKILLS = prevDisabled;
    }
  } finally {
    if (prevData === undefined) delete process.env.SUNSHINEX_DATA_DIR;
    else process.env.SUNSHINEX_DATA_DIR = prevData;
    if (prevUser === undefined) delete process.env.SUNSHINEX_USER_SKILLS_DIR;
    else process.env.SUNSHINEX_USER_SKILLS_DIR = prevUser;
    if (prevHome === undefined) delete process.env.HOME;
    else process.env.HOME = prevHome;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
