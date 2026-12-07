// 发送方滑动窗限流闸单测（2026-12-07 用户裁定「成员互发要加上限流」）：窗口内计数到顶拒发、
// 窗口滑过即恢复、被拒发送不占窗口、发送方之间互相隔离。时钟注入（不依赖真实时间）。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { RateGuard } from './rate-guard';

test('窗口内到 max 拒发,错误含窗口与上限;滑过窗口即恢复', () => {
  let now = 0;
  const g = new RateGuard(() => now, 60_000, 3);
  assert.equal(g.check('a'), undefined, '第 1 条放行');
  assert.equal(g.check('a'), undefined);
  assert.equal(g.check('a'), undefined);
  const refused = g.check('a');
  assert.match(refused ?? '', /rate limited/);
  assert.match(refused ?? '', /cap 3/, '错误含上限');
  assert.match(refused ?? '', /60s/, '错误含窗口秒数');
  now = 60_001; // 窗口滑过（严格大于 cut：cut=now-60000 → 0 号已出窗）
  assert.equal(g.check('a'), undefined, '窗口滑过恢复放行');
});

test('被拒发送不占窗口:恢复后可立即用满配额', () => {
  let now = 0;
  const g = new RateGuard(() => now, 60_000, 2);
  g.check('a');
  g.check('a');
  assert.match(g.check('a') ?? 'ok', /rate limited/);
  assert.match(g.check('a') ?? 'ok', /rate limited/, '连续被拒不累积');
  now = 60_001;
  assert.equal(g.check('a'), undefined);
  assert.equal(g.check('a'), undefined);
  assert.match(g.check('a') ?? 'ok', /rate limited/, '恢复后配额重计');
});

test('发送方之间互相隔离:一方超限不影响另一方', () => {
  let now = 0;
  const g = new RateGuard(() => now, 60_000, 1);
  assert.equal(g.check('a'), undefined);
  assert.match(g.check('a') ?? 'ok', /rate limited/);
  assert.equal(g.check('b'), undefined, '另一发送方独立计数');
});
