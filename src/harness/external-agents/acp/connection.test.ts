// src/harness/external-agents/acp/connection.test.ts
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { CreateElicitationRequest, RequestPermissionRequest, SessionUpdate } from '@agentclientprotocol/sdk';
import type { ToolBackend } from '../../../types';
import { FakeAcpSandbox, flush, waitFor } from './acp-test-fixtures';
import { buildClientCapabilities, openAcpConnection, type AcpInboundHandlers } from './connection';

function makeHandlers(over?: Partial<AcpInboundHandlers>): AcpInboundHandlers {
  return {
    onUpdate: () => {},
    onPermission: async () => ({ outcome: { outcome: 'cancelled' } }),
    onElicitation: async () => ({ action: 'cancel' }),
    onElicitationComplete: () => {},
    ...over,
  };
}

test('connection: initialize 往返、update/elicitation-complete 通知、permission/elicitation 入向请求分派', async () => {
  const sb = new FakeAcpSandbox();
  const updates: Array<{ sessionId: string; update: SessionUpdate }> = [];
  const completed: string[] = [];
  const permissions: RequestPermissionRequest[] = [];
  const elicitations: CreateElicitationRequest[] = [];
  sb.handler = (frame, self) => {
    const method = frame['method'];
    const id = frame['id'];
    if (method === 'initialize') {
      return { jsonrpc: '2.0', id, result: { protocolVersion: 1, agentCapabilities: { loadSession: true } } };
    }
    if (method === 'session/prompt') {
      self.send({ jsonrpc: '2.0', method: 'session/update', params: { sessionId: 's1', update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'hi' } } } });
      self.send({ jsonrpc: '2.0', method: 'elicitation/complete', params: { elicitationId: 'e1' } });
      return { jsonrpc: '2.0', id, result: { stopReason: 'end_turn' } };
    }
    return undefined;
  };
  const opened = await openAcpConnection({
    command: 'dsh',
    args: ['--profile', 'acp'],
    cwd: '/w',
    sandbox: sb as unknown as ToolBackend,
    handlers: makeHandlers({
      onUpdate: (sessionId, update) => updates.push({ sessionId, update }),
      onElicitationComplete: (elicitationId) => completed.push(elicitationId),
      onPermission: async (req) => {
        permissions.push(req);
        return { outcome: { outcome: 'selected', optionId: req.options[0]!.optionId } };
      },
      onElicitation: async (req) => {
        elicitations.push(req);
        return { action: 'decline' };
      },
    }),
  });
  assert.ok(opened.ok, `open 应成功:${opened.ok ? '' : opened.error.message}`);
  const conn = opened.value;
  assert.equal(sb.cmds[0], `'dsh' '--profile' 'acp'`, 'command+args 逐个 shellQuote');
  assert.equal(sb.cwds[0], '/w');
  assert.equal(sb.envs[0], undefined, 'env 缺席零 env 键');

  const init = await conn.agent.request('initialize', { protocolVersion: 1, clientCapabilities: buildClientCapabilities() });
  assert.equal(init.protocolVersion, 1);
  assert.deepEqual(init.agentCapabilities, { loadSession: true });
  const initFrame = sb.requests('initialize')[0]!['params'] as Record<string, unknown>;
  assert.deepEqual(initFrame['clientCapabilities'], { elicitation: { form: {}, url: {} } }, 'initialize 只声明 elicitation（不声明 fs/terminal）');

  sb.send({
    jsonrpc: '2.0',
    id: 101,
    method: 'session/request_permission',
    params: { sessionId: 's1', toolCall: { toolCallId: 'tc1', title: 'Edit file' }, options: [{ optionId: 'allow1', name: 'Allow', kind: 'allow_once' }] },
  });
  await waitFor(() => sb.responsesTo(101).length === 1, 'permission response');
  assert.equal(permissions.length, 1);
  assert.deepEqual(sb.responsesTo(101)[0]!['result'], { outcome: { outcome: 'selected', optionId: 'allow1' } });

  sb.send({
    jsonrpc: '2.0',
    id: 102,
    method: 'elicitation/create',
    params: { sessionId: 's1', mode: 'form', message: 'Your name?', requestedSchema: { type: 'object', properties: { name: { type: 'string', title: 'Name' } } } },
  });
  await waitFor(() => sb.responsesTo(102).length === 1, 'elicitation response');
  assert.equal(elicitations.length, 1);
  assert.deepEqual(sb.responsesTo(102)[0]!['result'], { action: 'decline' });

  const pr = await conn.agent.request('session/prompt', { sessionId: 's1', prompt: [{ type: 'text', text: 'go' }] });
  assert.equal(pr.stopReason, 'end_turn');
  await waitFor(() => updates.length === 1 && completed.length === 1, 'update/complete handlers');
  const first = updates[0]!.update;
  assert.equal(first.sessionUpdate, 'agent_message_chunk');
  if (first.sessionUpdate === 'agent_message_chunk' && first.content.type === 'text') assert.equal(first.content.text, 'hi');
  assert.equal(completed[0], 'e1');
});

test('connection: 行过滤——stderr 噪声与半截/非 JSON 行不进 SDK 流（不产生 -32700 回写）', async () => {
  const sb = new FakeAcpSandbox();
  sb.handler = (frame) =>
    frame['method'] === 'initialize' ? { jsonrpc: '2.0', id: frame['id'], result: { protocolVersion: 1 } } : undefined;
  const opened = await openAcpConnection({ command: 'x', args: [], sandbox: sb as unknown as ToolBackend, handlers: makeHandlers() });
  assert.ok(opened.ok);
  const conn = opened.value;
  sb.sendRaw('Warning: stderr noise\nplain text line\n');
  sb.sendRaw('{"jsonrpc":"2.0","method":"session/update","params":{"sessionId":"s1","update":{"sessionUpdate":"usage_update","used":1,"size":10}}}');
  const init = await conn.agent.request('initialize', { protocolVersion: 1 });
  assert.equal(init.protocolVersion, 1);
  assert.match(conn.diag(), /stderr noise/, '噪声行进 diag 缓冲');
  assert.equal(sb.stdinLines.some((l) => l.includes('-32700')), false, 'SDK 未因噪声行回写 parse error');
});

test('connection: 未注册入向请求（fs/read_text_file）由 SDK 自动回 -32601，连接不挂死', async () => {
  const sb = new FakeAcpSandbox();
  sb.handler = (frame) =>
    frame['method'] === 'initialize' ? { jsonrpc: '2.0', id: frame['id'], result: { protocolVersion: 1 } } : undefined;
  const opened = await openAcpConnection({ command: 'x', args: [], sandbox: sb as unknown as ToolBackend, handlers: makeHandlers() });
  assert.ok(opened.ok);
  const conn = opened.value;
  sb.send({ jsonrpc: '2.0', id: 55, method: 'fs/read_text_file', params: { sessionId: 's1', path: '/tmp/a' } });
  await waitFor(() => sb.responsesTo(55).length === 1, '-32601 回包');
  const err = sb.responsesTo(55)[0]!['error'] as Record<string, unknown>;
  assert.equal(err['code'], -32601, '未注册请求回 Method not found');
  const init = await conn.agent.request('initialize', { protocolVersion: 1 });
  assert.equal(init.protocolVersion, 1, '连接仍可用');
});

test('connection: execInteractive 缺席（ssh root）→ NOT_SUPPORTED；env 透传；退出兑现 exited；shutdown 幂等', async () => {
  const ssh = await openAcpConnection({ command: 'x', args: [], sandbox: { name: 'ssh' } as unknown as ToolBackend, handlers: makeHandlers() });
  assert.ok(!ssh.ok);
  assert.equal(ssh.error.code, 'NOT_SUPPORTED');
  assert.equal(ssh.error.message, 'external agents require a local process backend');

  const sb = new FakeAcpSandbox();
  sb.handler = (frame) =>
    frame['method'] === 'initialize' ? { jsonrpc: '2.0', id: frame['id'], result: { protocolVersion: 1 } } : undefined;
  const opened = await openAcpConnection({
    command: 'x',
    args: ['--a'],
    env: { K: 'v' },
    sandbox: sb as unknown as ToolBackend,
    handlers: makeHandlers(),
  });
  assert.ok(opened.ok);
  assert.deepEqual(sb.envs[0], { K: 'v' }, 'env 透传给 execInteractive');
  const conn = opened.value;
  await conn.agent.request('initialize', { protocolVersion: 1 });
  sb.exit(2);
  assert.equal(await conn.exited, 2);
  await conn.shutdown();
  await conn.shutdown();
  await flush();
  assert.equal(sb.stdinErrors, 0, 'shutdown 幂等无 EPIPE');
});
