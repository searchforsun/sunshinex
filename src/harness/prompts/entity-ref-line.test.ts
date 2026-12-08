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
  for (const needle of ['.jsonl', 'subagent:', 'member:', 'team:', 'bg:', 'tasks/<task_id>.log']) {
    assert.ok(ENTITY_REF_LINE.includes(needle), `应包含关键契约标记 ${needle}`);
  }
});
