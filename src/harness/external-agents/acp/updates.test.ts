// src/harness/external-agents/acp/updates.test.ts
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { SessionUpdate } from '@agentclientprotocol/sdk';
import { applyCatalogUpdate, catalogFromNewSession, emptyCatalog, translateUpdate } from './updates';

test('updates: toolCallId 配对乱序终态（中间态不发），tool-call text=title/name', () => {
  const e1 = translateUpdate({ sessionUpdate: 'tool_call', toolCallId: 'tc1', title: 'Edit a.ts', kind: 'edit', rawInput: { path: 'a.ts' } } as SessionUpdate, 'L', 1);
  const e2 = translateUpdate({ sessionUpdate: 'tool_call', toolCallId: 'tc2', title: 'Run tests', kind: 'execute' } as SessionUpdate, 'L', 2);
  const mid = translateUpdate({ sessionUpdate: 'tool_call_update', toolCallId: 'tc2', status: 'in_progress' } as SessionUpdate, 'L', 3);
  const done2 = translateUpdate({ sessionUpdate: 'tool_call_update', toolCallId: 'tc2', status: 'completed' } as SessionUpdate, 'L', 4);
  const fail1 = translateUpdate({ sessionUpdate: 'tool_call_update', toolCallId: 'tc1', status: 'failed' } as SessionUpdate, 'L', 5);
  assert.equal(e1.events[0]!.type, 'tool-call');
  assert.deepEqual(e1.events[0]!.payload, { subagent: 'L', callId: 'tc1', input: { path: 'a.ts' }, kind: 'edit', status: 'pending' });
  assert.equal(e2.events[0]!.payload!.callId, 'tc2');
  assert.deepEqual(mid.events, [], '中间态不发事件');
  assert.deepEqual(done2.events[0]!.payload, { subagent: 'L', callId: 'tc2', ok: true });
  assert.match(done2.events[0]!.text ?? '', /tc2/);
  assert.deepEqual(fail1.events[0]!.payload, { subagent: 'L', callId: 'tc1', ok: false }, 'failed → ok:false，按 toolCallId 而非 FIFO');
});

test('updates: reasoning / plan / plan_update / usage 映射；未知 update 忽略', () => {
  const thought = translateUpdate({ sessionUpdate: 'agent_thought_chunk', content: { type: 'text', text: 'thinking' } } as SessionUpdate, 'L', 1);
  assert.deepEqual(thought.events[0], { type: 'reasoning', text: 'thinking', payload: { subagent: 'L' }, ts: 1 });
  assert.equal(thought.replyText, undefined);

  const msg = translateUpdate({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'hi' } } as SessionUpdate, 'L', 2);
  assert.deepEqual(msg.events[0], { type: 'token', text: 'hi', payload: { subagent: 'L' }, ts: 2 });
  assert.equal(msg.replyText, 'hi');

  const plan = translateUpdate({ sessionUpdate: 'plan', entries: [{ content: 'A', priority: 'low', status: 'pending' }] } as unknown as SessionUpdate, 'L', 3);
  assert.equal(plan.events[0]!.type, 'notice');
  assert.equal(plan.events[0]!.payload!.kind, 'plan');
  assert.deepEqual(plan.events[0]!.payload!.entries, [{ content: 'A', priority: 'low', status: 'pending' }]);
  assert.match(plan.events[0]!.text ?? '', /Plan:/);

  const planMd = translateUpdate({ sessionUpdate: 'plan_update', plan: { type: 'markdown', planId: 'p1', content: '# Plan\n- do' } } as unknown as SessionUpdate, 'L', 4);
  assert.equal(planMd.events[0]!.text, '# Plan\n- do');
  assert.equal(planMd.events[0]!.payload!.planId, 'p1');

  const usage = translateUpdate({ sessionUpdate: 'usage_update', used: 120, size: 200000, cost: { amount: 0.1, currency: 'USD' } } as SessionUpdate, 'L', 5);
  assert.deepEqual(usage.events[0]!.payload, { subagent: 'L', turnTotal: 120, contextSize: 200000, cost: { amount: 0.1, currency: 'USD' } });

  const unknown = translateUpdate({ sessionUpdate: 'user_message_chunk', content: { type: 'text', text: 'x' } } as SessionUpdate, 'L', 6);
  assert.deepEqual(unknown.events, []);
});

test('updates: catalog 建自 session/new（select 组展开/boolean）并随 mode/config/commands 更新刷新', () => {
  const base = catalogFromNewSession({
    sessionId: 's1',
    modes: { currentModeId: 'default', availableModes: [{ id: 'default', name: 'Default' }, { id: 'plan', name: 'Plan', description: 'Plan mode' }] },
    configOptions: [
      { id: 'model', name: 'Model', type: 'select', category: 'model', currentValue: 'm1', options: [{ value: 'm1', name: 'M1' }, { value: 'm2', name: 'M2' }] },
      { id: 'thinking', name: 'Thinking', type: 'boolean', category: 'thought_level', currentValue: true },
    ],
  });
  assert.equal(base.modes?.currentModeId, 'default');
  assert.equal(base.modes?.availableModes.length, 2);
  assert.equal(base.configOptions[0]!.type, 'select');
  assert.equal(base.configOptions[0]!.currentValue, 'm1');
  assert.deepEqual(base.configOptions[0]!.options, [{ value: 'm1', name: 'M1' }, { value: 'm2', name: 'M2' }]);
  assert.equal(base.configOptions[1]!.type, 'boolean');
  assert.equal(base.configOptions[1]!.currentValue, true);

  const grouped = catalogFromNewSession({
    sessionId: 's2',
    configOptions: [
      {
        id: 'model',
        name: 'Model',
        type: 'select',
        currentValue: 'a',
        options: [
          { group: 'fast', name: 'Fast', options: [{ value: 'a', name: 'A' }] },
          { value: 'b', name: 'B' },
        ],
      },
    ],
  });
  assert.deepEqual(grouped.configOptions[0]!.options, [{ value: 'a', name: 'A' }, { value: 'b', name: 'B' }], 'select group 展开为扁平选项');

  const withMode = applyCatalogUpdate(base, { sessionUpdate: 'current_mode_update', currentModeId: 'plan' } as SessionUpdate);
  assert.equal(withMode.modes?.currentModeId, 'plan');
  const withConfig = applyCatalogUpdate(withMode, { sessionUpdate: 'config_option_update', configOptions: [{ id: 'model', name: 'Model', type: 'select', currentValue: 'm2', options: [{ value: 'm2', name: 'M2' }] }] } as SessionUpdate);
  assert.equal(withConfig.configOptions[0]!.currentValue, 'm2');
  const withCmd = applyCatalogUpdate(withConfig, { sessionUpdate: 'available_commands_update', availableCommands: [{ name: 'compact', description: 'd' }] } as unknown as SessionUpdate);
  assert.deepEqual(withCmd.commands, ['compact']);
  assert.deepEqual(emptyCatalog(), { configOptions: [], commands: [] });
});
