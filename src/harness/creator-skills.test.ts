import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { I18N_CATALOG } from '../i18n-catalog.generated';
import { I18N_QUERY_INDEX } from '../i18n/generated/catalog.generated';
import { lookupLabel } from '../cli/commands/i18n';

const REPO = path.resolve(__dirname, '..', '..');
const SKILLS = path.join(REPO, 'plugins', 'sunshinex', 'skills');
const CREATOR_IDS = [
  'plugin-creator',
  'agent-creator',
  'team-creator',
  'mcp-creator',
  'external-agent-creator',
  'provider-creator',
  'voice-creator',
  'prompt-strategy-creator',
  'global-rules-creator',
  'sunx-creator',
  'project-creator',
  'remote-host-creator',
  'channel-creator',
  'custom-domain-creator',
];

function read(id: string): string { return fs.readFileSync(path.join(SKILLS, id, 'SKILL.md'), 'utf8'); }

test('creator skills: runtime i18n label lookup, user-facing rules, valid labels and cross-references', () => {
  // 有效标签域 = --labels 并查的解析全域：旧目录全量 ∪ 新目录全部词条 en 面
  // （迁移期标签可落任一目录、任一 surface——动作钮词经批次迁移落 button 等面，解析域随行不掉词）
  const catalog = new Set([
    ...I18N_CATALOG.map((e) => e.en.toLowerCase()),
    ...I18N_QUERY_INDEX.map((e) => e.text.en.toLowerCase()),
  ]);
  for (const id of CREATOR_IDS) {
    const s = read(id);
    assert.ok(s.includes('sunshinex i18n --json --labels='), `${id} must fetch current-language UI labels via sunshinex i18n`);
    assert.ok(s.includes('Never paste command output'), `${id} must keep raw CLI output/errors out of user-facing replies`);
    assert.ok(s.includes('Related creator skills'), `${id} must list related creator skills`);
    const calls = [...s.matchAll(/sunshinex i18n --json --labels=([^`\n]+)/g)];
    assert.ok(calls.length > 0, `${id} must include a labels lookup`);
    for (const m of calls) {
      const labels = m[1].split(',').map((x) => x.trim()).filter((x) => x !== '');
      assert.ok(labels.length > 0, `${id} labels lookup must not be empty`);
      for (const label of labels) {
        assert.ok(catalog.has(label.toLowerCase()), `${id} requests unknown UI label "${label}"`);
      }
    }
  }
  for (const id of ['project-creator', 'sunx-creator', 'channel-creator']) {
    const s = read(id);
    assert.ok(/Workspace project/i.test(s), `${id} must explain the workspace project concept`);
    assert.ok(/display name/i.test(s), `${id} must select workspace projects by display name`);
  }
  for (const id of CREATOR_IDS) {
    const s = read(id);
    assert.ok(s.includes('four columns') && s.includes('Description') && s.includes('Recommended default') && s.includes('Alternatives'), `${id} must require four-column choice tables (Item/Description/Recommended default/Alternatives)`);
    assert.ok(s.includes('When editing an existing item, show its current content first'), `${id} must show current content before edits and evaluate custom input impact`);
    assert.ok(s.includes('ask_question') && s.includes('multiple: true'), `${id} must guide ask_question selection mode`);
    assert.ok(/## Modifying/.test(s) && s.includes('Editable:') && s.includes('Fixed:') && s.includes('Underlying support:') && s.includes('Flow:'), `${id} must document modify flow (editable/fixed/underlying support/flow)`);
  }
  const promptSkill = read('prompt-strategy-creator');
  assert.ok(promptSkill.includes('one or more') && promptSkill.includes('original text of each selected policy'), 'prompt-strategy-creator must support multi-select then show original texts');
  assert.ok(promptSkill.includes('evaluate and state its impact before confirmation'), 'prompt-strategy-creator must evaluate custom rule impact');
  assert.ok(read('project-creator').includes('projects rename') && read('project-creator').includes('projects delete'), 'project-creator must expose supported rename/delete modification');
  assert.ok(read('sunx-creator').includes('sunx update') && read('sunx-creator').includes('sunx show'), 'sunx-creator must expose supported show/update modification');
  for (const id of CREATOR_IDS) {
    const s = read(id);
    if (id === 'prompt-strategy-creator' || id === 'global-rules-creator') {
      assert.ok(s.includes('There is no new-item creation for this resource'), `${id} must declare edit-only behavior`);
    } else {
      assert.ok(s.includes('By default create a new item'), `${id} must default to creating a new item and only modify on request`);
    }
  }
});

test('external-agent-creator label request resolves via runtime adjudication; ambiguity set is the pinned bounded regression (P4b 批2)', () => {
  // 有效性模型升级：上面的 set 隶属断言只验「词条存在」，看不见 lookupLabel 的裁决语义（歧义/missing）——
  // 本测试对该 skill 的完整 label 串跑真索引解析，把运行时形态显式钉死。
  // 钉住型用例（非 RED 先行——歧义在批 2 已发生，TDD 例外经评审裁定接受）：
  // 'Env key'/'Env value' 同 en 异 zh 双 label 词条（mcp.field.envKey='环境键'/envValue='环境值'
  // vs agent.external.field.envKey='变量名'/envValue='变量值'），legacy 仲裁行随 McpPane 迁移删除
  // → 可判定歧义（spec §3.7 容许形态；该 skill zh 答复对此两标签回退英文）。
  // 歧义集=有界回归钉面，随 legacy 目录清零进程按实测现值轮换（见下批13 'Name' 注记）；
  // 终局消除=P4d 同 en 异 zh 组随 --keys 迁移（义务登记见批 2/批 12 报告）。
  // 'Ask' 歧义系批 12 tool.name.ask-question('提问') 与 approval.action.ask('询问') 同 en 异 zh 所致
  // （HEAD c82ebced 实测已红，非本批引入——本批按实测现值收正钉面并披露）。
  // 批13 'Name'：精确仲裁行随 NewGroupDialog 迁移删除后，旧目录小写 'name' 行兜底命中（键落
  // terms['name']='名称'，歧义面不扩）；该行随批F projects.ts 迁移删除（词库键 cli.common.name
  // 承接）→ 'Name' 由 legacy 兜底转入可判定歧义（common.field.name='名称' vs
  // welcome.newSunx.field.name='姓名'）。「歧义集只许收敛」钉面随 legacy 目录清零进程按实测现值
  // 轮换（spec §3.7 形态，非静默选值）；终局消除同上=P4d 同 en 异 zh 组随 --keys 迁移。
  const calls = [...read('external-agent-creator').matchAll(/sunshinex i18n --json --labels=([^`\n]+)/g)];
  assert.ok(calls.length > 0, 'external-agent-creator must include a labels lookup');
  const labels = calls[0]![1].split(',').map((x) => x.trim()).filter((x) => x !== '');
  assert.ok(labels.length > 0, 'labels lookup must not be empty');
  const result = lookupLabel(labels, 'zh');
  assert.deepEqual(result.ambiguous, ['Name', 'Env key', 'Env value', 'Ask']);
  assert.deepEqual(result.missing, []);
  for (const label of labels) {
    if (result.ambiguous.includes(label)) continue;
    assert.ok(label in result.terms, `label "${label}" must resolve via lookupLabel`);
  }
});

test('creator skills: live-refresh semantics match runtime and GUI behavior', () => {
  assert.match(read('agent-creator'), /usable right away in this conversation/);
  assert.match(read('agent-creator'), /Agents settings/);
  assert.match(read('team-creator'), /used right away in this conversation/);
  assert.match(read('team-creator'), /Agent Teams settings updates immediately/);
  for (const id of ['mcp-creator', 'external-agent-creator', 'plugin-creator']) {
    assert.match(read(id), /from the next message in this conversation/, `${id} must reflect live next-message pickup`);
  }
  assert.match(read('provider-creator'), /appear in the model picker \(including in this conversation\)/);
  assert.match(read('voice-creator'), /next recording uses the new setup/);
  assert.match(read('sunx-creator'), /left sidebar refreshes automatically/);
  assert.match(read('project-creator'), /project pickers and the sidebar automatically/);
  for (const id of CREATOR_IDS) {
    const s = read(id);
    assert.ok(!/requires a new (session|conversation)|new (session|conversation) is required/i.test(s), `${id} must not claim a required new session`);
  }
});

test('plugin-creator: four steps, CLI workflow, no hand-edited settings', () => {
  const s = read('plugin-creator');
  for (const needle of ['sunshinex paths --json', 'plugins validate', 'plugins install', 'plugins enable', 'specDir', 'confirmation']) {
    assert.ok(s.includes(needle), `plugin-creator should mention ${needle}`);
  }
  assert.ok(!/[\u4e00-\u9fff]/.test(s), 'plugin-creator must be English-only');
});

test('settings creators (batch 1): required CLI commands and English-only', () => {
  const expectations: Record<string, string[]> = {
    'agent-creator': ['sunshinex agents list', 'providers list', 'sunshinex agents add', '--model', '--effort', 'body'],
    'team-creator': ['sunshinex agents list', 'sunshinex teams add', '--members', '--lead', 'missing'],
    'mcp-creator': ['sunshinex mcp list', 'mcp add', 'mcp approve', 'mcp test'],
    'external-agent-creator': ['external-agents list', 'preset', 'external-agents add', 'external-agents test', 'args', 'env'],
  };
  for (const [id, needles] of Object.entries(expectations)) {
    const s = read(id);
    for (const n of needles) assert.ok(s.includes(n), `${id} should mention ${n}`);
    assert.ok(!/[\u4e00-\u9fff]/.test(s), `${id} must be English-only`);
  }
});

test('settings creators (batch 2): required CLI commands and English-only', () => {
  const expectations: Record<string, string[]> = {
    'provider-creator': ['sunshinex providers list', 'providers add', 'model add', 'model test', 'providers test', '--api-key'],
    'voice-creator': ['sunshinex voice-models list', 'voice-models add', 'voice-models test', 'voiceInput'],
    'prompt-strategy-creator': ['sunshinex prompts list', 'prompts get', 'prompts set', 'append', 'replace'],
    'global-rules-creator': ['sunshinex rules get', 'rules set', 'AGENTS.md'],
  };
  for (const [id, needles] of Object.entries(expectations)) {
    const s = read(id);
    for (const n of needles) assert.ok(s.includes(n), `${id} should mention ${n}`);
    assert.ok(!/[\u4e00-\u9fff]/.test(s), `${id} must be English-only`);
  }
});

test('app creators: required CLI commands, option discovery, quick-create link flow, English-only', () => {
  const expectations: Record<string, string[]> = {
    'sunx-creator': ['sunshinex sunx groups list', 'projects list', 'sunx templates list', 'providers list', 'sunx create', '--model', '--effort', '--mode'],
    'project-creator': ['sunshinex projects list', 'remote-hosts list', 'sunshinex projects add', '--name'],
    'remote-host-creator': ['sunshinex remote-hosts list', 'remote-hosts add', 'remote-hosts test', 'auth'],
    'channel-creator': ['channels list', 'projects list', 'providers list', 'quick-create begin', 'quick-create finish', 'verifyUrl', 'channels test', 'channels permissions'],
    'custom-domain-creator': ['sunshinex paths', 'expose status', 'expose config', 'expose enable', 'Cloudflare'],
  };
  for (const [id, needles] of Object.entries(expectations)) {
    const s = read(id);
    for (const n of needles) assert.ok(s.includes(n), `${id} should mention ${n}`);
    assert.ok(!/[\u4e00-\u9fff]/.test(s), `${id} must be English-only`);
  }
});
