// src/harness/external-agents/runner.acp.test.ts
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { ExternalAgentSpec } from '../../config/external-agents';
import type { SessionEvent, ToolBackend } from '../../types';
import { FakeAcpSandbox } from './acp/acp-test-fixtures';
import { ExternalAgentRunner } from './runner';

const DSH: ExternalAgentSpec = { id: 'dsh', name: 'DeepSeek Harness', transport: 'acp', command: 'dsh', args: ['--profile', 'acp'], dialect: 'acp', enabled: true };
const OTHER: ExternalAgentSpec = { id: 'other', name: 'Other', transport: 'acp', command: 'other', args: [], dialect: 'acp', enabled: true };

function makeRunner(entries: ExternalAgentSpec[], sb: FakeAcpSandbox, opts?: { onEvent?: (e: SessionEvent) => void; cancelGraceMs?: number }): ExternalAgentRunner {
  return new ExternalAgentRunner({
    sandbox: sb as unknown as ToolBackend,
    load: () => ({ entries }),
    ...(opts?.onEvent !== undefined ? { onEvent: opts.onEvent } : {}),
    ...(opts?.cancelGraceMs !== undefined ? { cancelGraceMs: opts.cancelGraceMs } : {}),
  });
}

/** 标准 ACP fake：初始化/session/new/prompt 回帧；promptCount 记录 prompt 次数（reply=`reply-<n>`） */
function wireAgent(sb: FakeAcpSandbox, prompts: Array<{ sessionId: string; text: string }>): void {
  sb.handler = (frame, self) => {
    const id = frame['id'];
    const method = frame['method'];
    if (method === 'initialize') return { jsonrpc: '2.0', id, result: { protocolVersion: 1, agentCapabilities: { loadSession: true, sessionCapabilities: { resume: {}, close: {} } } } };
    if (method === 'session/new') {
      self.sessionCounter += 1;
      return { jsonrpc: '2.0', id, result: { sessionId: `s-${self.sessionCounter}`, modes: { currentModeId: 'default', availableModes: [{ id: 'default', name: 'Default' }] }, configOptions: [] } };
    }
    if (method === 'session/prompt') {
      const p = frame['params'] as { sessionId: string; prompt: Array<{ text?: string }> };
      prompts.push({ sessionId: p.sessionId, text: p.prompt[0]?.text ?? '' });
      const n = prompts.length;
      self.send({ jsonrpc: '2.0', method: 'session/update', params: { sessionId: p.sessionId, update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: `reply-${n}` } } } });
      return { jsonrpc: '2.0', id, result: { stopReason: 'end_turn' } };
    }
    if (method === 'session/cancel') return undefined;
    return undefined;
  };
}

test('runner ACP: 同 label 第二次 run 隐式续轮（同一进程/同一 sessionId），done 带 stopReason，事件盖 externalAgent/subagent', async () => {
  const sb = new FakeAcpSandbox();
  const prompts: Array<{ sessionId: string; text: string }> = [];
  wireAgent(sb, prompts);
  const events: SessionEvent[] = [];
  const runner = makeRunner([DSH], sb, { onEvent: (e) => events.push(e) });
  const r1 = await runner.run({ id: 'dsh', label: 'L', prompt: 'first', deadlineAt: Date.now() + 5000, onEvent: (e) => events.push(e) });
  assert.ok(r1.ok, `首轮应成功:${r1.ok ? '' : r1.error.message}`);
  assert.equal(r1.ok && r1.value.reply, 'reply-1');
  assert.equal(r1.ok && r1.value.stopReason, 'end_turn');
  const r2 = await runner.run({ id: 'dsh', label: 'L', prompt: 'second', deadlineAt: Date.now() + 5000 });
  assert.ok(r2.ok, `续轮应成功:${r2.ok ? '' : r2.error.message}`);
  assert.equal(r2.ok && r2.value.reply, 'reply-2');
  assert.equal(sb.cmds.length, 1, '同 label 续轮复用同一进程');
  assert.equal(prompts.length, 2);
  assert.equal(prompts[0]!.sessionId, prompts[1]!.sessionId, '同一 sessionId');
  const done = events.filter((e) => e.type === 'done');
  assert.equal(done.length, 2);
  assert.equal(done[0]!.payload!.stopReason, 'end_turn', 'done.payload 成功带 stopReason');
  const token = events.find((e) => e.type === 'token')!;
  assert.equal(token.payload!.subagent, 'L');
  assert.equal(token.payload!.externalAgent, 'dsh', 'runner 盖条目 id');
  const baseSinkNotices = events.filter((e) => e.type === 'token' && e.payload!.externalAgent === 'dsh').length;
  assert.ok(baseSinkNotices >= 2, '持久 sink 收到会话事件');
});

test('runner ACP: 不同 label 新建会话；label 已绑定另一档案 → INVALID_ARG（不混上下文）', async () => {
  const sb = new FakeAcpSandbox();
  const prompts: Array<{ sessionId: string; text: string }> = [];
  wireAgent(sb, prompts);
  const runner = makeRunner([DSH, OTHER], sb);
  assert.ok((await runner.run({ id: 'dsh', label: 'A', prompt: 'p', deadlineAt: Date.now() + 5000 })).ok);
  assert.ok((await runner.run({ id: 'dsh', label: 'B', prompt: 'p', deadlineAt: Date.now() + 5000 })).ok);
  assert.equal(sb.cmds.length, 2, '不同 label 各起一个进程');
  assert.notEqual(prompts[0]!.sessionId, prompts[1]!.sessionId);
  const conflict = await runner.run({ id: 'other', label: 'A', prompt: 'p', deadlineAt: Date.now() + 5000 });
  assert.ok(!conflict.ok);
  assert.equal(conflict.error.code, 'INVALID_ARG');
  assert.match(conflict.error.message, /label "A" is bound to external agent "dsh"/);
  assert.equal(sb.cmds.length, 2, '冲突不新起进程');
});

test('runner ACP: turn 中同 label 再 run → INVALID_STATE；abort → cancel 宽限 → ABORTED', async () => {
  const sb = new FakeAcpSandbox();
  let promptId: unknown;
  sb.handler = (frame, self) => {
    const id = frame['id'];
    const method = frame['method'];
    if (method === 'initialize') return { jsonrpc: '2.0', id, result: { protocolVersion: 1, agentCapabilities: { sessionCapabilities: { close: {} } } } };
    if (method === 'session/new') return { jsonrpc: '2.0', id, result: { sessionId: 's-1', configOptions: [] } };
    if (method === 'session/prompt') { promptId = id; return undefined; }
    if (method === 'session/cancel') {
      self.send({ jsonrpc: '2.0', id: promptId, result: { stopReason: 'cancelled' } });
      return undefined;
    }
    return undefined;
  };
  const runner = makeRunner([DSH], sb);
  const ac = new AbortController();
  const p1 = runner.run({ id: 'dsh', label: 'L', prompt: 'hang', deadlineAt: Date.now() + 5000, signal: ac.signal });
  await new Promise((r) => setImmediate(r));
  const busy = await runner.run({ id: 'dsh', label: 'L', prompt: 'again', deadlineAt: Date.now() + 5000 });
  assert.ok(!busy.ok);
  assert.equal(busy.error.code, 'INVALID_STATE');
  ac.abort();
  const r1 = await p1;
  assert.ok(!r1.ok);
  assert.equal(r1.error.code, 'ABORTED');
  assert.equal(sb.requests('session/cancel').length, 1, 'abort 经 session/cancel 协作取消');
});

test('runner ACP resume: ready 会话显式 resume 续轮（同进程/sessionId，事件用当前 spawn label）', async () => {
  const sb = new FakeAcpSandbox();
  const prompts: Array<{ sessionId: string; text: string }> = [];
  wireAgent(sb, prompts);
  const events: SessionEvent[] = [];
  const runner = makeRunner([DSH], sb);
  const r1 = await runner.run({ id: 'dsh', label: 'A', prompt: 'one', deadlineAt: Date.now() + 5000 });
  assert.ok(r1.ok);
  const r2 = await runner.run({
    id: 'dsh',
    label: 'B',
    prompt: 'two',
    resume: 'A',
    deadlineAt: Date.now() + 5000,
    onEvent: (e) => events.push(e),
  });
  assert.ok(r2.ok, `ready resume 应成功:${r2.ok ? '' : r2.error.message}`);
  assert.equal(sb.cmds.length, 1, 'ready resume 不新起进程');
  assert.equal(prompts.length, 2);
  assert.equal(prompts[0]!.sessionId, prompts[1]!.sessionId);
  const token = events.find((e) => e.type === 'token')!;
  assert.equal(token.payload!.subagent, 'B', 'resume 轮事件标签取当前 spawn label');
});

test('runner ACP resume: dead 会话按 loadSession 走 session/load 重开；无能力 → INVALID_ARG', async () => {
  const sb = new FakeAcpSandbox();
  const prompts: Array<{ sessionId: string; text: string }> = [];
  sb.handler = (frame, self) => {
    const id = frame['id'];
    const method = frame['method'];
    if (method === 'initialize') return { jsonrpc: '2.0', id, result: { protocolVersion: 1, agentCapabilities: { loadSession: true } } };
    if (method === 'session/new') return { jsonrpc: '2.0', id, result: { sessionId: 's-1', configOptions: [] } };
    if (method === 'session/load') return { jsonrpc: '2.0', id, result: { modes: { currentModeId: 'default', availableModes: [{ id: 'default', name: 'Default' }] }, configOptions: [] } };
    if (method === 'session/prompt') {
      const p = frame['params'] as { sessionId: string; prompt: Array<{ text?: string }> };
      prompts.push({ sessionId: p.sessionId, text: p.prompt[0]?.text ?? '' });
      const n = prompts.length;
      self.send({ jsonrpc: '2.0', method: 'session/update', params: { sessionId: p.sessionId, update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: `reply-${n}` } } } });
      return { jsonrpc: '2.0', id, result: { stopReason: 'end_turn' } };
    }
    return undefined;
  };
  const runner = makeRunner([DSH], sb);
  assert.ok((await runner.run({ id: 'dsh', label: 'A', prompt: 'one', deadlineAt: Date.now() + 5000 })).ok);
  sb.exit(1);
  await new Promise((r) => setImmediate(r));
  const r2 = await runner.run({ id: 'dsh', label: 'B', prompt: 'two', resume: 'A', deadlineAt: Date.now() + 5000 });
  assert.ok(r2.ok, `dead load resume 应成功:${r2.ok ? '' : r2.error.message}`);
  assert.equal(sb.cmds.length, 2, '重开新进程');
  assert.deepEqual(sb.requests('session/load')[0]!['params'], { sessionId: 's-1', cwd: process.cwd(), mcpServers: [] });
  assert.equal(prompts[1]!.sessionId, 's-1');

  const sbNo = new FakeAcpSandbox();
  sbNo.handler = (frame, self) => {
    const id = frame['id'];
    const method = frame['method'];
    if (method === 'initialize') return { jsonrpc: '2.0', id, result: { protocolVersion: 1, agentCapabilities: {} } };
    if (method === 'session/new') return { jsonrpc: '2.0', id, result: { sessionId: 's-2', configOptions: [] } };
    if (method === 'session/prompt') {
      self.send({ jsonrpc: '2.0', method: 'session/update', params: { sessionId: 's-2', update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'ok' } } } });
      return { jsonrpc: '2.0', id, result: { stopReason: 'end_turn' } };
    }
    return undefined;
  };
  const runnerNo = makeRunner([DSH], sbNo);
  assert.ok((await runnerNo.run({ id: 'dsh', label: 'A', prompt: 'one', deadlineAt: Date.now() + 5000 })).ok);
  sbNo.exit(1);
  await new Promise((r) => setImmediate(r));
  const noCap = await runnerNo.run({ id: 'dsh', label: 'B', prompt: 'two', resume: 'A', deadlineAt: Date.now() + 5000 });
  assert.ok(!noCap.ok);
  assert.equal(noCap.error.code, 'INVALID_ARG');
  assert.equal(noCap.error.message, 'this external agent does not support resume');
});

test('runner ACP resume: 跨档案归属错配 INVALID_ARG；未知键带可续跑清单', async () => {
  const sb = new FakeAcpSandbox();
  wireAgent(sb, []);
  const runner = makeRunner([DSH, OTHER], sb);
  assert.ok((await runner.run({ id: 'dsh', label: 'A', prompt: 'p', deadlineAt: Date.now() + 5000 })).ok);
  const cross = await runner.run({ id: 'other', label: 'B', prompt: 'p', resume: 'A', deadlineAt: Date.now() + 5000 });
  assert.ok(!cross.ok);
  assert.equal(cross.error.code, 'INVALID_ARG');
  assert.equal(cross.error.message.includes('session "A" belongs to dsh, not other'), true);
  const ghost = await runner.run({ id: 'dsh', label: 'C', prompt: 'p', resume: 'ghost', deadlineAt: Date.now() + 5000 });
  assert.ok(!ghost.ok);
  assert.equal(ghost.error.code, 'INVALID_ARG');
  assert.match(ghost.error.message, /no finished external run matched resume="ghost".*resumable: A \(dsh\)/);
});
