// src/harness/tools/external-control-tool.test.ts
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { Harness } from '../index';
import { ScriptedAdapter } from '../../model/adapter';
import { CodedToolError } from '../tools';
import { EXTERNAL_CONTROL_TOOL_NAME, makeExternalControlTool } from './external-control-tool';
import type { ExternalAgentSpec } from '../../config/external-agents';
import type { ToolBackend } from '../../types';
import { FakeAcpSandbox } from '../external-agents/acp/acp-test-fixtures';
import { ExternalAgentRunner } from '../external-agents/runner';

const DSH: ExternalAgentSpec = { id: 'dsh', name: 'DeepSeek Harness', transport: 'acp', command: 'dsh', args: [], dialect: 'acp', enabled: true };

function wire(sb: FakeAcpSandbox): void {
  sb.handler = (frame, self) => {
    const id = frame['id'];
    const method = frame['method'];
    if (method === 'initialize') return { jsonrpc: '2.0', id, result: { protocolVersion: 1, agentCapabilities: { loadSession: true, sessionCapabilities: { close: {} } } } };
    if (method === 'session/new') return { jsonrpc: '2.0', id, result: { sessionId: 's-1', modes: { currentModeId: 'default', availableModes: [{ id: 'default', name: 'Default' }, { id: 'plan', name: 'Plan' }] }, configOptions: [] } };
    if (method === 'session/set_mode') return { jsonrpc: '2.0', id, result: {} };
    if (method === 'session/prompt') {
      self.send({ jsonrpc: '2.0', method: 'session/update', params: { sessionId: 's-1', update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'ok' } } } });
      return { jsonrpc: '2.0', id, result: { stopReason: 'end_turn' } };
    }
    if (method === 'session/close') return { jsonrpc: '2.0', id, result: {} };
    return undefined;
  };
}

test('external_control 工具：status/set/cancel/close/reopen 文本 JSON 回执 + 错误分支', async () => {
  const sb = new FakeAcpSandbox();
  wire(sb);
  const runner = new ExternalAgentRunner({ sandbox: sb as unknown as ToolBackend, load: () => ({ entries: [DSH] }), maxSessions: 4, sessionTtlMs: 60_000 });
  assert.ok((await runner.run({ id: 'dsh', label: 'L', prompt: 'p', deadlineAt: Date.now() + 5000 })).ok);
  const tool = makeExternalControlTool(runner);
  const out = async (input: Record<string, unknown>): Promise<Record<string, unknown>> => {
    const r = await tool.executor(input, undefined as never);
    return JSON.parse((r as { stdout: string }).stdout) as Record<string, unknown>;
  };
  const status = await out({ target: 'L', action: 'status', set: null, approval: null });
  assert.equal(status['key'], 'L');
  assert.equal(status['state'], 'ready');
  assert.equal(status['specId'], 'dsh');
  const set = await out({ target: 'L', action: 'set', set: { model: null, mode: 'plan', config: null }, approval: null });
  assert.equal((set['modes'] as { currentModeId: string }).currentModeId, 'plan', 'set 回刷后的 catalog');
  const approval = await out({ target: 'L', action: 'status', set: null, approval: 'allow' });
  assert.equal(approval['approval'], 'allow');
  const closed = await out({ target: 'L', action: 'close', set: null, approval: null });
  assert.equal(closed['state'], 'dead');
  await assert.rejects(
    tool.executor({ target: 'L', action: 'status', set: null, approval: null }, undefined as never),
    (e: unknown) => e instanceof CodedToolError && e.code === 'INVALID_ARG',
  );
});

test('external_control: 注册条件（externalAgents 非空）与 fork 派生面剔除', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sunshinex-ext-ctl-h-'));
  try {
    const h = new Harness({ root: tmp, mode: 'full-access', model: new ScriptedAdapter([]), learnSkills: false, externalAgents: [DSH] });
    assert.ok(h.tools.get(EXTERNAL_CONTROL_TOOL_NAME) !== undefined, '外部条目非空时注册');
    assert.equal(h.runner.deriveChildRegistry().get(EXTERNAL_CONTROL_TOOL_NAME), undefined, 'fork 子面剔除');
    const h2 = new Harness({ root: tmp, mode: 'full-access', model: new ScriptedAdapter([]), learnSkills: false });
    assert.equal(h2.tools.get(EXTERNAL_CONTROL_TOOL_NAME), undefined, '无外部条目不注册');
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
