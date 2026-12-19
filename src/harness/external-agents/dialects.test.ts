import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { SessionEvent } from '../../types';
import { createDialectState, translateClaudeLine, translateCodexLine, dialectResult } from './dialects';

test('claude-stream-json:文本段/tool_use/tool_result FIFO 配对/result 收结论与 tokens', () => {
  const st = createDialectState();
  const ev: SessionEvent[] = [];
  ev.push(...translateClaudeLine(JSON.stringify({ type: 'system', subtype: 'init' }), st, 's', 1));
  ev.push(...translateClaudeLine(JSON.stringify({ type: 'assistant', message: { content: [{ type: 'text', text: 'hi ' }] } }), st, 's', 2));
  ev.push(...translateClaudeLine(JSON.stringify({ type: 'assistant', message: { content: [{ type: 'tool_use', name: 'Read', input: { f: 'x' } }] } }), st, 's', 3));
  ev.push(...translateClaudeLine(JSON.stringify({ type: 'user', message: { content: [{ type: 'tool_result', content: 'ok' }] } }), st, 's', 4));
  ev.push(...translateClaudeLine('not json', st, 's', 5));
  ev.push(...translateClaudeLine(JSON.stringify({ type: 'result', result: 'done', usage: { input_tokens: 3, output_tokens: 4 } }), st, 's', 6));
  assert.deepEqual(ev.map((e) => `${e.type}:${e.text}`), ['token:hi ', 'tool-call:Read', 'tool-result:[{"type":"tool_result","content":"ok"}]']);
  assert.deepEqual(ev.every((e) => e.payload!.subagent === 's'), true);
  assert.deepEqual(dialectResult(st), { reply: 'done', tokens: 7 });
});

test('sessionId 捕获（§5.7）:claude result 行 session_id;缺席不动;text 语义无态', () => {
  const st = createDialectState();
  assert.equal(st.sessionId, undefined, '初始无 session id');
  translateClaudeLine(JSON.stringify({ type: 'result', result: 'done', session_id: 'sess-cc-1', usage: { input_tokens: 1 } }), st, 's', 1);
  assert.equal(st.sessionId, 'sess-cc-1', 'result 行 session_id 入 DialectState');
  // 无 session_id 的 result 行:既有字段不动(上一轮捕获不被冲掉)
  const st2 = createDialectState();
  translateClaudeLine(JSON.stringify({ type: 'result', result: 'done' }), st2, 's', 1);
  assert.equal(st2.sessionId, undefined, 'result 行缺 session_id → 不捕获(键缺席=不可续跑)');
});

test('sessionId 捕获（§5.7）:codex thread.started thread_id;其余行不动', () => {
  const st = createDialectState();
  translateCodexLine(JSON.stringify({ type: 'thread.started', thread_id: 'thr-9' }), st, 's', 1);
  assert.equal(st.sessionId, 'thr-9', 'thread.started thread_id 入 DialectState');
  translateCodexLine(JSON.stringify({ type: 'turn.completed', usage: { input_tokens: 2 } }), st, 's', 2);
  assert.equal(st.sessionId, 'thr-9', '后续行不冲掉既有捕获');
  const st2 = createDialectState();
  translateCodexLine(JSON.stringify({ type: 'item.completed', item: { type: 'agent_message', text: 'x' } }), st2, 's', 1);
  assert.equal(st2.sessionId, undefined, '无 thread.started → 不捕获');
  // thread.started 仍零事件产出(既有忽略语义不变,只加状态捕获)
  const st3 = createDialectState();
  assert.equal(translateCodexLine(JSON.stringify({ type: 'thread.started', thread_id: 't' }), st3, 's', 1).length, 0);
});

test('codex-jsonl:item.completed agent_message 累计正文;command_execution → call/result;turn.completed usage', () => {
  const st = createDialectState();
  const ev = [
    { type: 'thread.started', thread_id: 't1' },
    { type: 'item.completed', item: { type: 'agent_message', text: 'part1 ' } },
    { type: 'item.started', item: { type: 'command_execution', command: 'ls', aggregated_output: '' } },
    { type: 'item.completed', item: { type: 'command_execution', command: 'ls', aggregated_output: 'a\n' } },
    { type: 'item.completed', item: { type: 'agent_message', text: 'part2' } },
    { type: 'turn.completed', usage: { input_tokens: 10, output_tokens: 5 } },
  ].map((o, i) => translateCodexLine(JSON.stringify(o), st, 's', i)).flat();
  assert.equal(ev.filter((e) => e.type === 'token').map((e) => e.text).join(''), 'part1 part2');
  assert.equal(ev.filter((e) => e.type === 'tool-call').length, 1);
  assert.equal(ev.filter((e) => e.type === 'tool-result').length, 1);
  assert.equal(st.tokens, 15);
  assert.equal(st.reply, 'part1 part2');   // codex 无 result 行:reply=累计 agent_message
});
