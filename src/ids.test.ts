// 统一随机标识单测（2026-12-08 用户裁定「所有生成的随机 id 统一 前缀_UUIDv4 格式」）：
// 形态钉死（v4 version/variant 位）、前缀拼接、唯一性冒烟、跨环境熵源可用性（globalThis.crypto）。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { UNIFIED_ID_RE, UUID_V4_RE, newId, randomUuid } from './ids';

test('randomUuid:36 字符 v4 形态,version=4/variant=[89ab] 恒成立', () => {
  for (let i = 0; i < 200; i++) {
    const u = randomUuid();
    assert.match(u, UUID_V4_RE, `v4 形态：${u}`);
    assert.equal(u.length, 36);
  }
});

test('newId:前缀_UUIDv4 拼接,前缀含连字符亦合法', () => {
  assert.match(newId('sess'), UNIFIED_ID_RE);
  assert.match(newId('agents-empty'), UNIFIED_ID_RE);
  assert.ok(newId('task').startsWith('task_'));
  assert.ok(newId('sess').length === 'sess_'.length + 36);
});

test('唯一性冒烟:批量铸造无重复', () => {
  const ids = new Set(Array.from({ length: 5000 }, () => newId('run')));
  assert.equal(ids.size, 5000, 'uuid v4 122bit 熵下 5000 连发零碰撞');
});
