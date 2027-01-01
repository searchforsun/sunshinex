import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { I18N_QUERY_INDEX } from '../i18n/generated/catalog.generated';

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
  'security-creator',
];

function read(id: string): string { return fs.readFileSync(path.join(SKILLS, id, 'SKILL.md'), 'utf8'); }

test('creator skills: runtime i18n key lookup, user-facing rules, valid keys and cross-references', () => {
  // 有效键域 = --keys 查询的解析全域：I18N_QUERY_INDEX 键集（键唯一命中、无歧义面）。
  // P4d 批B 起 creator 取词面全量 --keys；旧「标签 ∈ 旧目录∪新目录 en 面」并查域随消费面切换退役。
  const keySet = new Set(I18N_QUERY_INDEX.map((e) => e.key));
  for (const id of CREATOR_IDS) {
    const s = read(id);
    assert.ok(s.includes('sunshinex i18n --json --keys='), `${id} must fetch current-language UI texts via sunshinex i18n keys`);
    // 终局消除态：creator 消费路径零 --labels——英文标签并查存在 zh 歧义（同 en 异 zh 有界集），
    // 键查询无歧义；该断言把「轮换链终止」机械钉死（--labels 面本体保留至 P5，非消费方）
    assert.ok(!s.includes('--labels='), `${id} must not query by English labels (zh-ambiguous); use stable keys`);
    assert.ok(s.includes('Never paste command output'), `${id} must keep raw CLI output/errors out of user-facing replies`);
    assert.ok(s.includes('Related creator skills'), `${id} must list related creator skills`);
    const calls = [...s.matchAll(/sunshinex i18n --json --keys=([^`\n]+)/g)];
    assert.ok(calls.length > 0, `${id} must include a keys lookup`);
    for (const m of calls) {
      const keys = m[1].split(',').map((x) => x.trim()).filter((x) => x !== '');
      assert.ok(keys.length > 0, `${id} keys lookup must not be empty`);
      for (const key of keys) {
        assert.ok(keySet.has(key), `${id} requests unknown i18n key "${key}"`);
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
    if (id === 'prompt-strategy-creator' || id === 'global-rules-creator' || id === 'security-creator') {
      assert.ok(s.includes('There is no new-item creation for this resource'), `${id} must declare edit-only behavior`);
    } else {
      assert.ok(s.includes('By default create a new item'), `${id} must default to creating a new item and only modify on request`);
    }
  }
});

test('external-agent-creator key request resolves in the real index; zh ambiguity bounded set terminally eliminated (P4d 批B)', () => {
  // 有效性模型终局：creator 取词请求全量为稳定语义键（--keys），键唯一命中、无歧义面——
  // 本测试对该 skill 的完整键串跑真索引解析，把运行时形态显式钉死。
  // P4b 批2 起钉的 --labels 歧义有界集 ['Name','Env key','Env value','Ask']（同 en 异 zh：
  // common.field.name='名称' vs 新建 Sunx 表单键='姓名'（批D 收敛'名称'后批E 并回 common.field.name）、agent.external.field.envKey='变量名'
  // /envValue='变量值' vs mcp.field.envKey='环境键'/envValue='环境值'、approval.action.ask='询问' vs
  // tool.name.ask-question='提问'）随 P4d 批B creator --keys 切换**终局消除**：消费路径零 --labels
  // （上方测试机械钉死），歧义词按 SKILL 正文语境择键后 zh 直接出词，昔日「歧义集随 legacy 目录
  // 清零持续轮换」链（批F 'name'→'Name' 等）随消费面切换终止。
  // --labels 面本体与 lookupLabel 行为（含歧义裁决）保留至 P5 删别名，单元钉面在 i18n.test.ts
  // （批D 姓氏→名称裁定后 'Name' 两键同值收敛为可判定，歧义面消解——单元钉面见 i18n.test.ts zh 臂注记）。
  const calls = [...read('external-agent-creator').matchAll(/sunshinex i18n --json --keys=([^`\n]+)/g)];
  assert.ok(calls.length > 0, 'external-agent-creator must include a keys lookup');
  const keys = calls[0]![1].split(',').map((x) => x.trim()).filter((x) => x !== '');
  assert.ok(keys.length > 0, 'keys lookup must not be empty');
  const byKey = new Map(I18N_QUERY_INDEX.map((e) => [e.key, e]));
  for (const key of keys) {
    const entry = byKey.get(key);
    assert.ok(entry !== undefined, `key "${key}" must resolve in I18N_QUERY_INDEX`);
    assert.ok(entry.text.en !== '' && entry.text.zh !== '', `key "${key}" must carry en and zh text`);
  }
  // 昔日歧义四词按语境择键入请求名单，zh 值直接可出（终局消除的直接证据；键稳定故值钉面稳定）
  assert.ok(keys.includes('common.field.name') && keys.includes('agent.external.field.envKey')
    && keys.includes('agent.external.field.envValue') && keys.includes('approval.action.ask'),
  'former zh-ambiguous words must be requested as context-chosen stable keys');
  assert.equal(byKey.get('common.field.name')?.text.zh, '名称');
  assert.equal(byKey.get('agent.external.field.envKey')?.text.zh, '变量名');
  assert.equal(byKey.get('agent.external.field.envValue')?.text.zh, '变量值');
  assert.equal(byKey.get('approval.action.ask')?.text.zh, '询问');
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
    'security-creator': ['sunshinex settings get', 'sunshinex settings set', 'sunshinex permissions list', 'permissions add', 'permissions remove'],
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
