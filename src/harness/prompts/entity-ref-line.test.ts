import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ENTITY_REF_LINE, IMAGE_PLACEMENT_LINE, stableSegmentOf } from './shared';

test('stableSegmentOf: ENTITY_REF_LINE 紧随 IMAGE_PLACEMENT_LINE，且全英文单语、相邻调用逐字节稳定', () => {
  const a = stableSegmentOf({ contextRoot: '/x' });
  const b = stableSegmentOf({ contextRoot: '/x' });
  assert.equal(a, b, '稳定段逐字节确定性（前缀缓存不变量）');
  const lines = a.split('\n');
  assert.equal(lines.indexOf(ENTITY_REF_LINE), lines.indexOf(IMAGE_PLACEMENT_LINE) + 1);
  assert.ok(!/[\u4e00-\u9fa5]/.test(ENTITY_REF_LINE), '提示词恒英文单语');
  for (const needle of ['.jsonl', 'session:', 'subagent:', 'member:', 'team:', 'board:', 'bg:']) {
    assert.ok(ENTITY_REF_LINE.includes(needle), `应包含关键契约标记 ${needle}`);
  }
  // 2026-12-09 二轮精简锚：不复活示例路径与 .log 位置说明（dataDirLine 已承载任务日志位置）,
  // 行长受控（系统提示词重量纪律）
  assert.ok(!ENTITY_REF_LINE.includes('for example'), '不保留具体示例路径（砍示例,防误导）');
  assert.ok(!ENTITY_REF_LINE.includes('.log'), '.log 位置说明退役（dataDirLine 单点承载）');
  assert.ok(ENTITY_REF_LINE.length < 500, `行长精简受控（实际 ${ENTITY_REF_LINE.length} 字符）`);
});
