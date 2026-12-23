import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseFrontmatterFields, parseFrontmatterKV } from './frontmatter';

test('parseFrontmatterFields：折叠/字面块标量与普通标量续行全量保留', () => {
  const fields = parseFrontmatterFields([
    '---',
    'description: >-',
    '  Guides agents to install and use acs-cli',
    '  for authenticated API calls.',
    'plain: first line',
    '  second line',
    'literal: |',
    '  line 1',
    '  line 2',
    '---',
  ].join('\n'));
  assert.equal(fields.description, 'Guides agents to install and use acs-cli for authenticated API calls.');
  assert.equal(fields.plain, 'first line second line');
  assert.equal(fields.literal, 'line 1\nline 2\n');
});

test('parseFrontmatterFields：任意深度嵌套映射/列表/列表项映射/流式集合保留全部信息', () => {
  const fields = parseFrontmatterFields([
    '---',
    'metadata:',
    '  ai-meego:',
    '    skill-type: disposal_skill',
    '    tags: [one, two, three]',
    '    owner: { team: core, contact: me }',
    '    entries:',
    '      - name: a',
    '        value: 1',
    '      - name: b',
    '        meta:',
    '          deep:',
    '            leaf: ok',
    'list:',
    '  - x',
    '  - y',
    'custom_key.v1: keep',
    '---',
  ].join('\n'));
  assert.deepEqual(fields.metadata, {
    'ai-meego': {
      'skill-type': 'disposal_skill',
      tags: ['one', 'two', 'three'],
      owner: { team: 'core', contact: 'me' },
      entries: [
        { name: 'a', value: '1' },
        { name: 'b', meta: { deep: { leaf: 'ok' } } },
      ],
    },
  });
  assert.deepEqual(fields.list, ['x', 'y']);
  assert.equal(fields['custom_key.v1'], 'keep');
});

test('parseFrontmatterFields：无法结构化的续行并入上一标量，不丢文本', () => {
  const fields = parseFrontmatterFields(['---', 'notes: keep this', '  and this line too', '---'].join('\n'));
  assert.equal(fields.notes, 'keep this and this line too');
});

test('parseFrontmatterKV：嵌套结构扁平化为 key: value 文本', () => {
  const kv = parseFrontmatterKV(['---', 'metadata:', '  a:', '    b: c', 'tags: [x, y]', '---'].join('\n'));
  assert.equal(kv.metadata, 'a: b: c');
  assert.equal(kv.tags, 'x y');
});

test('parseFrontmatterFields：标准 YAML 引号/注释/多段折叠块由 yaml 解析', () => {
  const fields = parseFrontmatterFields([
    '---',
    'name: "quoted: name" # trailing comment',
    'description: >-',
    '  First paragraph line.',
    '',
    '  Second paragraph.',
    'enabled: true',
    'count: 3',
    '---',
  ].join('\n'));
  assert.equal(fields.name, 'quoted: name');
  assert.equal(fields.description, 'First paragraph line.\nSecond paragraph.');
  assert.equal(fields.enabled, 'true');
  assert.equal(fields.count, '3');
});

test('parseFrontmatterFields：非规范旧档（未引号值含冒号空格）回退行级解析保描述', () => {
  const fields = parseFrontmatterFields([
    '---',
    'name: ponytail',
    'description: Lazy senior dev: smallest complete change. Triggers: ponytail.',
    '---',
  ].join('\n'));
  assert.equal(fields.description, 'Lazy senior dev: smallest complete change. Triggers: ponytail.');
});
