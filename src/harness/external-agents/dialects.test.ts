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
