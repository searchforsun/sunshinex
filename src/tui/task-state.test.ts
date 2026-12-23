import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SessionEvent } from '../types';
import { applyTaskState, initialTaskState } from './task-state';

function ev(type: SessionEvent['type'], text?: string, payload?: Record<string, unknown>): SessionEvent {
  return { type, ...(text !== undefined ? { text } : {}), ...(payload ? { payload } : {}), ts: 0 };
}

test('task-state：model-start→token→tool-call→tool-result→model-start→done 主链', () => {
  let s = initialTaskState();
  assert.equal(s.phase, 'idle');
  s = applyTaskState(s, ev('model-start', undefined, { step: 1 }));
  assert.equal(s.phase, 'thinking');
  s = applyTaskState(s, ev('token', 'he'));
  assert.equal(s.phase, 'responding');
  s = applyTaskState(s, ev('tool-call', 'read', { callId: 'step:1-idx:0', status: 'pending' }));
  assert.equal(s.phase, 'tool-pending');
  assert.equal(s.activeCalls.length, 1);
  assert.equal(s.activeCalls[0].callId, 'step:1-idx:0');
  assert.equal(s.activeCalls[0].verb, 'read');
  s = applyTaskState(s, ev('tool-result', 'ok', { callId: 'step:1-idx:0', status: 'completed' }));
  assert.equal(s.activeCalls.length, 0);
  assert.equal(s.phase, 'thinking');
  s = applyTaskState(s, ev('done', 'ok', { steps: 2 }));
  assert.equal(s.phase, 'idle');
});

test('task-state：并行批两 callId 独立推进、批内一先一后', () => {
  let s = applyTaskState(initialTaskState(), ev('model-start', undefined, { step: 1 }));
  s = applyTaskState(s, ev('tool-call', 'read', { callId: 'step:1-idx:0', status: 'pending' }));
  s = applyTaskState(s, ev('tool-call', 'glob', { callId: 'step:1-idx:1', status: 'pending' }));
  assert.equal(s.activeCalls.length, 2);
  s = applyTaskState(s, ev('tool-result', 'ok', { callId: 'step:1-idx:1', status: 'completed' }));
  assert.equal(s.activeCalls.length, 1);
  assert.equal(s.phase, 'tool-pending', '批内仍有未决调用保持 tool-pending');
  s = applyTaskState(s, ev('tool-result', 'ok', { callId: 'step:1-idx:0', status: 'failed' }));
  assert.equal(s.activeCalls.length, 0);
  assert.equal(s.phase, 'thinking');
});

test('task-state：tool-call 重复 callId 不重复追加；error 清态；无关事件原样', () => {
  let s = applyTaskState(initialTaskState(), ev('model-start', undefined, { step: 1 }));
  s = applyTaskState(s, ev('tool-call', 'read', { callId: 'step:1-idx:0', status: 'pending' }));
  const before = s.activeCalls.length;
  s = applyTaskState(s, ev('tool-call', 'read', { callId: 'step:1-idx:0', status: 'pending' }));
  assert.equal(s.activeCalls.length, before, '重复 callId 幂等');
  s = applyTaskState(s, ev('route', undefined, { tier: 'medium' }));
  assert.equal(s.phase, 'tool-pending', 'route 等无关事件零扰动');
  s = applyTaskState(s, ev('error', 'boom'));
  assert.deepEqual(s, initialTaskState(), 'error 清态');
});

// 回归（2026-09-26 真机四症状）：ActiveCall 携带 target——spawn 活动行须呈任务名（[SPAWN 调研:AI 层]），裸动词无信息量
test('task-state：tool-call 的 ActiveCall 携带 target（spawn 活动行呈任务名）', () => {
  let s = initialTaskState();
  s = applyTaskState(s, ev('tool-call', 'spawn', { callId: 'step:1-idx:1', input: { prompt: '调研', label: '调研:AI 层' } }));
  assert.equal(s.activeCalls.length, 1);
  assert.match(s.activeCalls[0]!.target, /调研:AI 层/, 'target 应携带任务名（spawn 取 label）');
  assert.equal(s.activeCalls[0]!.verb, 'spawn', 'verb 保持原语义');
  // 结果回程即清行：并发批各结果只清自己的行，不整批后补（todo_write 行假运行 7 分钟的病根）
  s = applyTaskState(s, ev('tool-result', 'ok', { callId: 'step:1-idx:1', ok: true }));
  assert.equal(s.activeCalls.length, 0, '结果回程清行');
});

test('task-state：/compact 命令内联事件活动行呈压缩中标签，回执即清行', () => {
  let s = initialTaskState();
  s = applyTaskState(s, ev('tool-call', '/compact', { callId: 'cmd_1', input: {}, status: 'pending' }));
  assert.equal(s.phase, 'tool-pending');
  assert.equal(s.activeCalls.length, 1);
  assert.equal(s.activeCalls[0]!.target, 'Compacting', '活动行走命令标签而非 /COMPACT 工具动词');
  s = applyTaskState(s, ev('tool-result', 'Context compacted (ctx 10 → 3 tokens)', { callId: 'cmd_1', status: 'completed', ok: true }));
  assert.equal(s.activeCalls.length, 0, '压缩完成回执清行');
});

test('task-state：model-retry 记录第 n/10 次重连与原因；recovered/新轮/出错清除', () => {
  let s = applyTaskState(initialTaskState(), ev('model-start', undefined, { step: 1 }));
  s = applyTaskState(s, ev('model-retry', 'HTTP 502', { attempt: 3, max: 10, delayMs: 4000, reason: 'HTTP 502' }));
  assert.deepEqual(s.retry, { attempt: 3, max: 10, reason: 'HTTP 502' });
  assert.equal(s.phase, 'thinking', '重连期保持 thinking');
  s = applyTaskState(s, ev('model-retry', undefined, { recovered: true }));
  assert.equal(s.retry, undefined, '恢复正常后移除重连指示');
  s = applyTaskState(s, ev('model-retry', 'network ECONNRESET', { attempt: 1, max: 10, delayMs: 1000, reason: 'network ECONNRESET' }));
  s = applyTaskState(s, ev('token', 'ok'));
  assert.equal(s.retry, undefined, '正文到达兜底清除');
  assert.equal(s.phase, 'responding');
  s = applyTaskState(s, ev('model-retry', 'HTTP 503', { attempt: 10, max: 10, delayMs: 30000, reason: 'HTTP 503' }));
  s = applyTaskState(s, ev('done', 'ok', { step: 2 }));
  assert.equal(s.retry, undefined, '轮收束清除');
});
