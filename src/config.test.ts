import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import * as configMod from './config';
import { parseAgentsDoc, loadAgentsDoc, type AgentsDoc } from './config';

test('parseAgentsDoc：#/##/### 标题分区，正文按行原样收集（含列表前缀，符号剥离属 loadAgentsDoc 规则提炼），跳过空行', () => {
  const doc: AgentsDoc = parseAgentsDoc([
    '# 项目名称',
    'sunshinex',
    '',
    '## 编码规范',
    '- strict 开启',
    '* 禁止 any',
    '### 架构原则',
    '单一主链',
  ].join('\n'));
  assert.deepEqual(doc.sections['项目名称'], ['sunshinex']);
  assert.deepEqual(doc.sections['编码规范'], ['- strict 开启', '* 禁止 any']);
  assert.deepEqual(doc.sections['架构原则'], ['单一主链']);
});

test('parseAgentsDoc：文件头正文归入 (preamble)，CRLF 容忍', () => {
  const doc: AgentsDoc = parseAgentsDoc('导语行\r\n\r\n## 规则\r\n- A');
  assert.deepEqual(doc.sections['(preamble)'], ['导语行']);
  assert.deepEqual(doc.sections['规则'], ['- A']);
});

test('loadAgentsDoc：缺失返回 null；规则/名称/架构原则提炼（仅识别 AGENTS.md，零兼容 SUNSHINE.md）', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sun-'));
  try {
    assert.equal(loadAgentsDoc(dir), null);
    fs.writeFileSync(path.join(dir, 'SUNSHINE.md'), [
      '# 项目名称', 'legacy-app', '',
      '## 编码规范', '- 旧规则',
    ].join('\n'));
    assert.equal(loadAgentsDoc(dir), null, '仅存在 SUNSHINE.md 时不得双读降级');
    fs.writeFileSync(path.join(dir, 'AGENTS.md'), [
      '# 项目名称', 'demo-app', '',
      '## 编码规范', '- 严格模式', '',
      '## 架构原则', '- 单一数据流',
    ].join('\n'));
    const ctx = loadAgentsDoc(dir);
    assert.ok(ctx);
    assert.equal(ctx.name, 'demo-app');
    assert.deepEqual(ctx.rules, ['严格模式']);
    assert.deepEqual(ctx.architecture, ['- 单一数据流']);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('config 导出面零旧名别名：不保留任何 sunshinex 命名导出', () => {
  const legacyExports = Object.keys(configMod).filter((k) => /sunshinex/i.test(k));
  assert.deepEqual(legacyExports, []);
  assert.equal(typeof configMod.parseAgentsDoc, 'function');
  assert.equal(typeof configMod.loadAgentsDoc, 'function');
});
