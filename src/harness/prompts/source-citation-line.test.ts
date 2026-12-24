import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ENTITY_REF_LINE, SOURCE_CITATION_LINE, stableSegmentOf } from './shared';

test('stableSegmentOf: SOURCE_CITATION_LINE 紧随 ENTITY_REF_LINE，恒英文单语、相邻调用逐字节稳定', () => {
  const a = stableSegmentOf({ contextRoot: '/r' });
  const b = stableSegmentOf({ contextRoot: '/r' });
  assert.equal(a, b, '稳定段逐字节确定性（前缀缓存不变量）');
  const lines = a.split('\n');
  assert.equal(lines.indexOf(SOURCE_CITATION_LINE), lines.indexOf(ENTITY_REF_LINE) + 1, '来源举证行紧随实体引用行');
  assert.ok(!/[\u4e00-\u9fa5]/.test(SOURCE_CITATION_LINE), '提示词恒英文单语');
  assert.ok(SOURCE_CITATION_LINE.includes('end it with a sources section'), '答复末尾列来源');
  assert.ok(SOURCE_CITATION_LINE.includes('Markdown link'), '来源为 Markdown 超链接');
  assert.ok(SOURCE_CITATION_LINE.includes('actually used'), '仅列实际使用的来源');
  assert.ok(SOURCE_CITATION_LINE.includes('never list unused or unverified URLs'), '禁止编造/列未核实链接');
});
