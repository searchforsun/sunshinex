import { test } from 'node:test';
import assert from 'node:assert/strict';
import { resolveProfile, makeFrameSplitter } from './wire-profile';

test('resolveProfile: openai 命中注册表；未注册协议闭集守卫抛错', () => {
  assert.equal(resolveProfile('openai').id, 'openai');
  assert.equal(resolveProfile('anthropic').id, 'anthropic');
  assert.throws(() => resolveProfile('google'), /no wire profile registered/);
});

test('makeFrameSplitter: 跨 chunk 余量缓冲 + flush 收尾帧', () => {
  const s = makeFrameSplitter();
  const enc = new TextEncoder();
  const f1 = s.push(enc.encode('data: {"a":1}\n\nda'));
  assert.deepEqual(f1, ['data: {"a":1}']);
  const f2 = s.push(enc.encode('ta: {"b":2}\n\n'));
  assert.deepEqual(f2, ['data: {"b":2}']);
  assert.deepEqual(s.flush(), []);
  const s2 = makeFrameSplitter();
  s2.push(enc.encode('data: x'));
  assert.deepEqual(s2.flush(), ['data: x']);
});
