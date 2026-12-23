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

test('每次调用可覆盖策略(群聊级配置):cap 覆盖生效;0=不限流并清旧计数', () => {
  let now = 0;
  const g = new RateGuard(() => now, 60_000, 1);
  assert.equal(g.check('a'), undefined, '构造缺省 1 条放行');
  assert.match(g.check('a') ?? 'ok', /cap 1/, '缺省继续拦截');
  assert.equal(g.check('a', undefined, { maxPerWindow: 2 }), undefined, '群配置调高到 2 后旧窗口第 2 条放行');
  assert.match(g.check('a', undefined, { maxPerWindow: 2 }) ?? 'ok', /cap 2/, '达 cap 2 后拒,错误含群配置上限');
  assert.equal(g.check('a', undefined, { maxPerWindow: 0 }), undefined, '0=不限流');
  assert.equal(g.check('a', undefined, { maxPerWindow: 0 }), undefined, '不限流持续放行');
  assert.equal(g.check('a'), undefined, '关过限流后旧计数已清,恢复缺省 cap 1 时首条放行');
});
