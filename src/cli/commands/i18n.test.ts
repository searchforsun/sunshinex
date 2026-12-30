import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { I18N_CATALOG, type I18nCatalogEntry } from '../../i18n-catalog.generated';
import { I18N_QUERY_INDEX } from '../../i18n/generated/catalog.generated';
import type { QueryIndexEntry } from '../../i18n/types';
import { lookupLabel } from './i18n';

function labelEntry(key: string, en: string, zh: string, description?: { en: string; zh: string }): QueryIndexEntry {
  return { key, params: {}, surface: 'label', text: { en, zh }, description: description ?? {} };
}

function surfaceEntry(key: string, surface: QueryIndexEntry['surface'], en: string, zh: string): QueryIndexEntry {
  return { key, params: {}, surface, text: { en, zh }, description: {} };
}

function legacyEntry(en: string, zh: string): I18nCatalogEntry {
  return { en, zh };
}

const CLI = path.resolve(__dirname, '..', '..', 'cli', 'headless.js');

function runCli(args: string[], home: string) {
  return spawnSync(process.execPath, [CLI, ...args], {
    encoding: 'utf8',
    env: {
      ...process.env,
      HOME: home,
      SUNSHINEX_USER_CONFIG_DIR: path.join(home, '.sunshinex'),
      SUNSHINEX_DATA_DIR: path.join(home, 'data'),
      SUNSHINEX_USER_SKILLS_DIR: path.join(home, 'skills'),
      SUNSHINEX_CLI_SHIM: 'off',
    },
  });
}

test('i18n --labels keeps legacy UI-label lookup (zh/en) and reports missing labels', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'i18ncli-'));
  try {
    // 'Name' 精确仲裁行随批13 NewGroupDialog 迁移删除后，旧目录小写 'name' 行曾经 toLowerCase
    // 兜底命中（terms['name']='名称'，歧义面不扩）；该行随批F projects.ts 迁移删除（词库键
    // cli.common.name 承接，旧目录对随之消失）→ 'Name' 落回新目录多命中（common.field.name 与
    // welcome.newSunx.field.name 同 en 'Name'），当时 zh 异值（'名称' vs '姓名'）属真歧义。
    // P4d 批D 术语裁定 welcome.newSunx.field.name zh 姓名→名称 后两键全同值 →
    // 「多命中同值→当前语言 text」可判定（lookupLabel 解析序①），zh 臂出 '名称'、ambiguous
    // 空进而信封省略该字段——钉面随值轮换（批D 先例）；全同值对归 §二 批E 裁决。
    const zh = runCli(['--language=zh', 'i18n', '--json', '--labels=Name,Model,Reasoning effort,No Such Label'], home);
    assert.equal(zh.status, 0, zh.stderr);
    const zj = JSON.parse(zh.stdout ?? '') as { ok: boolean; language: string; terms: Record<string, string>; missing?: string[]; ambiguous?: string[] };
    assert.equal(zj.ok, true);
    assert.equal(zj.language, 'zh');
    assert.equal(zj.terms['Name'], '名称');
    assert.equal(zj.ambiguous, undefined);
    assert.equal(zj.terms['Model'], '模型');
    assert.equal(zj.terms['Reasoning effort'], '思考强度');
    assert.deepEqual(zj.missing, ['No Such Label']);

    const en = runCli(['--language=en', 'i18n', '--json', '--labels=Name,Model,Memory extraction'], home);
    assert.equal(en.status, 0, en.stderr);
    const ej = JSON.parse(en.stdout ?? '') as { ok: boolean; language: string; terms: Record<string, string> };
    assert.equal(ej.language, 'en');
    assert.equal(ej.terms['Name'], 'Name');
    assert.equal(ej.terms['Model'], 'Model');
    assert.equal(ej.terms['Memory extraction'], 'Memory extraction');
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test('i18n --labels resolves via new catalog first with legacy fallback and missing', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'i18ncli-'));
  try {
    // 新目录命中（迁移过的标签：AgentsPane 迁入新目录，旧目录对已消失）
    const zh = runCli(['--language=zh', 'i18n', '--json', '--labels=Cross-session memory'], home);
    assert.equal(zh.status, 0, zh.stderr);
    const zj = JSON.parse(zh.stdout ?? '') as {
      ok: boolean;
      terms: Record<string, string>;
      descriptions?: Record<string, string>;
      missing?: string[];
    };
    assert.equal(zj.terms['Cross-session memory'], '跨会话记忆');
    assert.equal(zj.descriptions?.['Cross-session memory'], '让这个智能体跨会话保留自己的记忆。');
    assert.equal(zj.missing, undefined);

    // 旧目录兜底（未迁移标签仍可解析）
    const legacy = runCli(['--language=zh', 'i18n', '--json', '--labels=Memory extraction'], home);
    const lj = JSON.parse(legacy.stdout ?? '') as { ok: boolean; terms: Record<string, string>; missing?: string[] };
    assert.equal(lj.terms['Memory extraction'], '记忆提取策略');
    assert.equal(lj.missing, undefined);

    // 都未命中 → missing
    const none = runCli(['--language=zh', 'i18n', '--json', '--labels=No Such Label Anywhere'], home);
    const nj = JSON.parse(none.stdout ?? '') as { ok: boolean; missing?: string[] };
    assert.deepEqual(nj.missing, ['No Such Label Anywhere']);

    // 混合大小写重复组（settings.key.agentTeams='Agent teams' vs settings.nav.teams='Agent Teams'）：
    // 键随请求大小写落键——team-creator 按请求原文 terms['Agent Teams'] 消费
    const teams = runCli(['--language=zh', 'i18n', '--json', '--labels=Agent Teams'], home);
    assert.equal(teams.status, 0, teams.stderr);
    const tj = JSON.parse(teams.stdout ?? '') as { ok: boolean; terms: Record<string, string>; ambiguous?: string[] };
    assert.equal(tj.terms['Agent Teams'], '智能体团队');
    assert.equal(tj.terms['Agent teams'], undefined);
    assert.equal(tj.ambiguous, undefined);
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test('i18n --keys returns semantic keys, current-language text and descriptions', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'i18ncli-'));
  try {
    const zh = runCli(
      ['--language=zh', 'i18n', '--json', '--keys=common.action.save,settings.agent.crossSessionMemory,missing.key.here'],
      home,
    );
    assert.equal(zh.status, 0, zh.stderr);
    const zj = JSON.parse(zh.stdout ?? '') as {
      ok: boolean;
      language: string;
      terms: Record<string, string>;
      descriptions?: Record<string, string>;
      missing?: string[];
    };
    assert.equal(zj.ok, true);
    assert.equal(zj.language, 'zh');
    assert.equal(zj.terms['common.action.save'], '保存');
    assert.equal(zj.terms['settings.agent.crossSessionMemory'], '跨会话记忆');
    assert.equal(zj.descriptions?.['settings.agent.crossSessionMemory'], '让这个智能体跨会话保留自己的记忆。');
    assert.equal(zj.descriptions?.['common.action.save'], undefined);
    assert.deepEqual(zj.missing, ['missing.key.here']);

    const en = runCli(['--language=en', 'i18n', '--json', '--keys=settings.agent.isolatedWorkspace'], home);
    assert.equal(en.status, 0, en.stderr);
    const ej = JSON.parse(en.stdout ?? '') as {
      ok: boolean;
      language: string;
      terms: Record<string, string>;
      descriptions?: Record<string, string>;
    };
    assert.equal(ej.language, 'en');
    assert.equal(ej.terms['settings.agent.isolatedWorkspace'], 'Isolated workspace');
    assert.equal(ej.descriptions?.['settings.agent.isolatedWorkspace'], 'Runs this role in a separate Git worktree.');
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test('i18n rejects unexpected positional arguments', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'i18ncli-'));
  try {
    const r = runCli(['i18n', 'unexpected', '--json'], home);
    assert.equal(r.status, 1);
    assert.match(r.stdout ?? '', /"ok": false/);
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test('lookupLabel reports ambiguous when new catalog has divergent texts and legacy has no answer', () => {
  const index = [labelEntry('a.none', 'None', '无'), labelEntry('b.effort.none', 'None', '不开启')];
  const result = lookupLabel(['None'], 'zh', index, []);
  assert.deepEqual(result.ambiguous, ['None']);
  assert.equal(result.terms['None'], undefined);
  assert.deepEqual(result.missing, []);
});

test('lookupLabel falls back to legacy on divergent new-catalog multi-hit', () => {
  const index = [labelEntry('a.none', 'None', '无'), labelEntry('b.effort.none', 'None', '不开启')];
  const result = lookupLabel(['None'], 'zh', index, [legacyEntry('None', '不开启')]);
  assert.equal(result.terms['None'], '不开启');
  assert.deepEqual(result.ambiguous, []);
});

test('lookupLabel resolves same-text multi-hit deterministically without descriptions', () => {
  const index = [
    labelEntry('nav.agents', 'Agents', '智能体'),
    labelEntry('nav.section.agents', 'Agents', '智能体'),
  ];
  const result = lookupLabel(['Agents'], 'zh', index, []);
  assert.equal(result.terms['Agents'], '智能体');
  assert.deepEqual(result.ambiguous, []);
  assert.equal(result.descriptions['Agents'], undefined);
  // en 语言取回原文
  assert.equal(lookupLabel(['Agents'], 'en', index, []).terms['Agents'], 'Agents');
});

test('lookupLabel attaches description on single hit and agrees-desc multi-hit', () => {
  const single = lookupLabel(['Cross-session memory'], 'zh', [labelEntry(
    'settings.agent.crossSessionMemory',
    'Cross-session memory',
    '跨会话记忆',
    { en: "Keeps this role's own memory across conversations.", zh: '让这个智能体跨会话保留自己的记忆。' },
  )], []);
  assert.equal(single.terms['Cross-session memory'], '跨会话记忆');
  assert.equal(single.descriptions['Cross-session memory'], '让这个智能体跨会话保留自己的记忆。');

  const agreed = lookupLabel(['Effort'], 'zh', [
    labelEntry('a.effort', 'Effort', '强度', { en: 'How hard', zh: '强度说明' }),
    labelEntry('b.effort', 'Effort', '强度', { en: 'How hard', zh: '强度说明' }),
  ], []);
  assert.equal(agreed.descriptions['Effort'], '强度说明');

  // 描述分歧时不猜测
  const splitDesc = lookupLabel(['Default model'], 'zh', [
    labelEntry('a.model', 'Default model', '默认模型'),
    labelEntry('b.key.model', 'Default model', '默认模型', { en: 'Default model id', zh: '缺省模型 id' }),
  ], []);
  assert.equal(splitDesc.terms['Default model'], '默认模型');
  assert.equal(splitDesc.descriptions['Default model'], undefined);
});

test('lookupLabel keeps legacy fallback and missing on empty new index; default params hit real index', () => {
  const legacyOnly = lookupLabel(['Memory extraction'], 'zh', [], [legacyEntry('Memory extraction', '记忆提取策略')]);
  assert.equal(legacyOnly.terms['Memory extraction'], '记忆提取策略');
  assert.deepEqual(legacyOnly.missing, []);

  const none = lookupLabel(['No Such Label'], 'zh', [], []);
  assert.deepEqual(none.missing, ['No Such Label']);

  // 生产装配（缺省实参=真仓两目录）
  const real = lookupLabel(['Cross-session memory'], 'zh');
  assert.equal(real.terms['Cross-session memory'], '跨会话记忆');
  assert.ok(I18N_QUERY_INDEX.length > 0 && I18N_CATALOG.length > 0);
});

test('lookupLabel keys case-variant same-value multi-hit by requested casing', () => {
  // 夹具复刻真仓 Agent Teams 组：canonical 键 en 为 'Agent teams'，请求用 UI 大小写 'Agent Teams'
  const index = [
    labelEntry('settings.key.agentTeams', 'Agent teams', '智能体团队', { en: 'When off, hides the tab', zh: '关闭后隐藏页签' }),
    labelEntry('settings.nav.teams', 'Agent Teams', '智能体团队'),
  ];
  const zh = lookupLabel(['Agent Teams'], 'zh', index, []);
  assert.equal(zh.terms['Agent Teams'], '智能体团队');
  assert.equal(zh.terms['Agent teams'], undefined);
  // 描述分歧（key 词条有描述、nav 词条无）不猜测
  assert.equal(zh.descriptions['Agent Teams'], undefined);

  // en 语言下同组 en 值仅大小写之差：交旧目录时亦按请求大小写精确命中落键
  const legacy = [legacyEntry('Agent teams', '智能体团队'), legacyEntry('Agent Teams', '智能体团队')];
  const en = lookupLabel(['Agent Teams'], 'en', index, legacy);
  assert.equal(en.terms['Agent Teams'], 'Agent Teams');
  assert.equal(en.terms['Agent teams'], undefined);
});

test('lookupLabel falls back to non-label surfaces so migration never drops a word (P4b 批2: McpPane Test→common.action.test)', () => {
  // 动作钮词迁移后落 button 面（如 McpPane t('Test','测试') → common.action.test）——解析域随行，
  // creator skills 的 --labels 请求不得因批次迁移掉词
  const buttonOnly = lookupLabel(['Test'], 'zh', [surfaceEntry('common.action.test', 'button', 'Test', '测试')], []);
  assert.equal(buttonOnly.terms['Test'], '测试');
  assert.deepEqual(buttonOnly.missing, []);
  assert.deepEqual(buttonOnly.ambiguous, []);

  // label 面在场时仍优先（非 label 面同文不参与裁决）
  const labelPreferred = lookupLabel(
    ['Enable'],
    'zh',
    [labelEntry('common.action.enable', 'Enable', '启用'), surfaceEntry('demo.notice.enable', 'notice', 'Enable', '已启用')],
    [],
  );
  assert.equal(labelPreferred.terms['Enable'], '启用');
  assert.deepEqual(labelPreferred.ambiguous, []);
});
