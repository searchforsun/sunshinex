import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { Harness } from './index';
import { ScriptedAdapter } from '../model/adapter';
import type { ExternalAgentSpec } from '../config/external-agents';
import type { ToolBackend } from '../types';
import { FakeAcpSandbox } from './external-agents/acp/acp-test-fixtures';

const DSH: ExternalAgentSpec = { id: 'dsh', name: 'DeepSeek Harness', transport: 'acp', command: 'dsh', args: [], dialect: 'acp', enabled: true };

test('Harness.dispose: externalRunner 字段持有且 dispose 关闭全部 ACP 会话', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sunshinex-h-ext-dispose-'));
  const sb = new FakeAcpSandbox();
  sb.handler = (frame, self) => {
    const id = frame['id'];
    const method = frame['method'];
    if (method === 'initialize') return { jsonrpc: '2.0', id, result: { protocolVersion: 1, agentCapabilities: { sessionCapabilities: { close: {} } } } };
    if (method === 'session/new') return { jsonrpc: '2.0', id, result: { sessionId: 's-1', configOptions: [] } };
    if (method === 'session/prompt') {
      self.send({ jsonrpc: '2.0', method: 'session/update', params: { sessionId: 's-1', update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'ok' } } } });
      return { jsonrpc: '2.0', id, result: { stopReason: 'end_turn' } };
    }
    if (method === 'session/close') return { jsonrpc: '2.0', id, result: {} };
    return undefined;
  };
  try {
    const h = new Harness({ root: tmp, mode: 'full-access', model: new ScriptedAdapter([]), learnSkills: false, externalAgents: [DSH], backend: sb as unknown as ToolBackend });
    const r = await h.externalRunner.run({ id: 'dsh', label: 'L', prompt: 'p', deadlineAt: Date.now() + 5000 });
    assert.ok(r.ok, `首轮 ok:${r.ok ? '' : r.error.message}`);
    await h.dispose();
    assert.ok(sb.killed.length >= 1, 'dispose 关闭并杀掉 ACP 会话进程');
    assert.ok(!(await h.externalRunner.control({ target: 'L', action: 'status' })).ok, 'dispose 后会话表清空');
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
