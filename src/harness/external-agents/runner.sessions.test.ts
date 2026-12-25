// src/harness/external-agents/runner.sessions.test.ts
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { ExternalAgentSpec } from '../../config/external-agents';
import type { SessionEvent, ToolBackend } from '../../types';
import { FakeAcpSandbox, flush, waitFor } from './acp/acp-test-fixtures';
import { ExternalAgentRunner } from './runner';

const DSH: ExternalAgentSpec = { id: 'dsh', name: 'DeepSeek Harness', transport: 'acp', command: 'dsh', args: [], dialect: 'acp', enabled: true };

function wire(sb: FakeAcpSandbox, opts?: { holdPrompt?: boolean; capabilities?: Record<string, unknown> }): { prompts: Array<{ sessionId: string; text: string }>; promptIds: unknown[] } {
  const prompts: Array<{ sessionId: string; text: string }> = [];
  const promptIds: unknown[] = [];
  sb.handler = (frame, self) => {
    const id = frame['id'];
    const method = frame['method'];
    if (method === 'initialize') {
      return { jsonrpc: '2.0', id, result: { protocolVersion: 1, agentCapabilities: opts?.capabilities ?? { loadSession: true, sessionCapabilities: { resume: {}, close: {} } } } };
    }
    if (method === 'session/new') {
      self.sessionCounter += 1;
      return {
        jsonrpc: '2.0',
        id,
        result: {
          sessionId: `s-${self.sessionCounter}`,
          modes: { currentModeId: 'default', availableModes: [{ id: 'default', name: 'Default' }, { id: 'plan', name: 'Plan' }] },
          configOptions: [{ id: 'model', name: 'Model', type: 'select', category: 'model', currentValue: 'm1', options: [{ value: 'm1', name: 'M1' }, { value: 'm2', name: 'M2' }] }],
        },
      };
    }
    if (method === 'session/set_mode') return { jsonrpc: '2.0', id, result: {} };
    if (method === 'session/set_config_option') return { jsonrpc: '2.0', id, result: { configOptions: [] } };
    if (method === 'session/load' || method === 'session/resume') {
      return { jsonrpc: '2.0', id, result: { modes: { currentModeId: 'default', availableModes: [{ id: 'default', name: 'Default' }] }, configOptions: [] } };
    }
    if (method === 'session/close') return { jsonrpc: '2.0', id, result: {} };
    if (method === 'session/prompt') {
      const p = frame['params'] as { sessionId: string; prompt: Array<{ text?: string }> };
      prompts.push({ sessionId: p.sessionId, text: p.prompt[0]?.text ?? '' });
      if (opts?.holdPrompt === true) { promptIds.push(id); return undefined; }
      self.send({ jsonrpc: '2.0', method: 'session/update', params: { sessionId: p.sessionId, update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'ok' } } } });
      return { jsonrpc: '2.0', id, result: { stopReason: 'end_turn' } };
    }
    if (method === 'session/cancel') {
      const pending = promptIds.shift();
      if (pending !== undefined) self.send({ jsonrpc: '2.0', id: pending, result: { stopReason: 'cancelled' } });
      return undefined;
    }
    return undefined;
  };
  return { prompts, promptIds };
}

function makeRunner(sb: FakeAcpSandbox, opts?: { maxSessions?: number; sessionTtlMs?: number; onEvent?: (e: SessionEvent) => void }): ExternalAgentRunner {
  return new ExternalAgentRunner({
    sandbox: sb as unknown as ToolBackend,
    load: () => ({ entries: [DSH] }),
    ...(opts?.maxSessions !== undefined ? { maxSessions: opts.maxSessions } : {}),
    ...(opts?.sessionTtlMs !== undefined ? { sessionTtlMs: opts.sessionTtlMs } : {}),
    ...(opts?.onEvent !== undefined ? { onEvent: opts.onEvent } : {}),
  });
}

test('runner control: status/set/close/approval + 未知 target；alias 后置绑定', async () => {
  const sb = new FakeAcpSandbox();
  wire(sb);
  const runner = makeRunner(sb, { maxSessions: 4, sessionTtlMs: 60_000 });
  assert.ok((await runner.run({ id: 'dsh', label: 'L', prompt: 'p', deadlineAt: Date.now() + 5000 })).ok);
  const status = await runner.control({ target: 'L', action: 'status' });
  assert.ok(status.ok);
  if (status.ok) {
    assert.equal(status.value.key, 'L');
    assert.equal(status.value.specId, 'dsh');
    assert.equal(status.value.state, 'ready');
    assert.equal(status.value.sessionId, 's-1');
    assert.equal(status.value.approval, 'ask');
    assert.equal(status.value.capabilities.loadSession, true);
    assert.equal(status.value.catalog.modes?.currentModeId, 'default');
  }
  runner.bindTaskAlias('task-1', 'L');
  const alias = await runner.control({ target: 'task-1', action: 'status' });
  assert.ok(alias.ok && alias.value.key === 'L', 'taskId 别名解析同会话');
  const set = await runner.control({ target: 'L', action: 'set', set: { mode: 'plan' } });
  assert.ok(set.ok);
  assert.equal(set.ok && set.value.catalog.modes?.currentModeId, 'plan');
  const approval = await runner.control({ target: 'L', action: 'status', approval: 'allow' });
  assert.ok(approval.ok && approval.value.approval === 'allow');
  const closed = await runner.control({ target: 'L', action: 'close' });
  assert.ok(closed.ok && closed.value.state === 'dead');
  assert.equal(sb.requests('session/close').length, 1);
  const gone = await runner.control({ target: 'L', action: 'status' });
  assert.ok(!gone.ok);
  assert.equal(gone.error.code, 'INVALID_ARG');
  assert.match(gone.error.message, /unknown external session "L"; known: \(none\)/);
  const ghost = await runner.control({ target: 'ghost', action: 'status' });
  assert.ok(!ghost.ok);
  assert.equal(ghost.error.code, 'INVALID_ARG');
});

test('runner control: cancel 停当前轮并保留 ready；dead 会话 reopen 走 session/load', async () => {
  const sb = new FakeAcpSandbox();
  const { prompts, promptIds } = wire(sb, { holdPrompt: true });
  const runner = makeRunner(sb, { maxSessions: 4, sessionTtlMs: 60_000 });
  const run = runner.run({ id: 'dsh', label: 'L', prompt: 'hang', deadlineAt: Date.now() + 5000 });
  await waitFor(() => promptIds.length > 0, 'prompt sent');
  const cancelView = await runner.control({ target: 'L', action: 'cancel' });
  const r = await run;
  assert.ok(!r.ok);
  assert.equal(r.error.code, 'ABORTED');
  assert.ok(cancelView.ok && cancelView.value.state === 'ready', 'cancel 后会话 ready 保留');
  assert.equal(prompts.length, 1);

  sb.exit(1);
  await flush();
  const dead = await runner.control({ target: 'L', action: 'status' });
  assert.ok(dead.ok && dead.value.state === 'dead');
  const reopened = await runner.control({ target: 'L', action: 'reopen' });
  assert.ok(reopened.ok, `reopen 应成功:${reopened.ok ? '' : reopened.error.message}`);
  assert.ok(reopened.ok && reopened.value.state === 'ready');
  assert.equal(sb.cmds.length, 2);
  assert.deepEqual(sb.requests('session/load')[0]!['params'], { sessionId: 's-1', cwd: process.cwd(), mcpServers: [] });
});

test('runner sessions: CAP 满淘汰最旧 ready（LRU）；pinned 不淘汰；无空闲可淘汰 → EXTERNAL 带数量；TTL 惰性清扫', async () => {
  const sb = new FakeAcpSandbox();
  wire(sb);
  const runner = makeRunner(sb, { maxSessions: 2, sessionTtlMs: 60_000 });
  assert.ok((await runner.run({ id: 'dsh', label: 'A', prompt: 'p', deadlineAt: Date.now() + 5000 })).ok);
  await new Promise((r) => setTimeout(r, 5));
  assert.ok((await runner.run({ id: 'dsh', label: 'B', prompt: 'p', deadlineAt: Date.now() + 5000, pinned: true })).ok);
  await new Promise((r) => setTimeout(r, 5));
  const c = await runner.run({ id: 'dsh', label: 'C', prompt: 'p', deadlineAt: Date.now() + 5000 });
  assert.ok(c.ok, `新会话应淘汰最旧 ready A:${c.ok ? '' : c.error.message}`);
  assert.ok(!(await runner.control({ target: 'A', action: 'status' })).ok, 'A 被淘汰');
  assert.ok((await runner.control({ target: 'B', action: 'status' })).ok, 'B pinned 保留');
  assert.ok((await runner.control({ target: 'C', action: 'status' })).ok);
  assert.ok(sb.killed.length >= 1, '被淘汰进程已杀');

  const sb2 = new FakeAcpSandbox();
  wire(sb2);
  const runner2 = makeRunner(sb2, { maxSessions: 1, sessionTtlMs: 60_000 });
  assert.ok((await runner2.run({ id: 'dsh', label: 'P', prompt: 'p', deadlineAt: Date.now() + 5000, pinned: true })).ok);
  const blocked = await runner2.run({ id: 'dsh', label: 'Q', prompt: 'p', deadlineAt: Date.now() + 5000 });
  assert.ok(!blocked.ok);
  assert.equal(blocked.error.code, 'EXTERNAL');
  assert.match(blocked.error.message, /external session limit reached \(1 active sessions, cap 1\)/);

  const sb3 = new FakeAcpSandbox();
  wire(sb3);
  const runner3 = makeRunner(sb3, { maxSessions: 4, sessionTtlMs: 5 });
  assert.ok((await runner3.run({ id: 'dsh', label: 'old', prompt: 'p', deadlineAt: Date.now() + 5000 })).ok);
  await new Promise((r) => setTimeout(r, 20));
  assert.ok((await runner3.run({ id: 'dsh', label: 'new', prompt: 'p', deadlineAt: Date.now() + 5000 })).ok);
  const old = await runner3.control({ target: 'old', action: 'status' });
  assert.ok(!old.ok, 'TTL 过期旧会话被清扫');
  assert.ok(sb3.killed.length >= 1);
});

test('runner dispose: 会话全 close、在飞 turn 收口不悬挂；关闭期 notice 走持久 onEvent 并盖 externalAgent', async () => {
  const sb = new FakeAcpSandbox();
  const { promptIds } = wire(sb, { holdPrompt: true });
  const events: SessionEvent[] = [];
  const runner = makeRunner(sb, { maxSessions: 4, sessionTtlMs: 60_000, onEvent: (e) => events.push(e) });
  const p = runner.run({
    id: 'dsh',
    label: 'L',
    prompt: 'hang',
    deadlineAt: Date.now() + 5000,
    settle: () => 'worktree kept for inspection: /t',
  });
  await waitFor(() => promptIds.length > 0, 'prompt sent');
  await runner.dispose();
  const r = await p;
  assert.ok(!r.ok, '在飞 turn 随 dispose 失败收口');
  assert.ok(sb.killed.length >= 1, '进程被杀');
  assert.ok(!(await runner.control({ target: 'L', action: 'status' })).ok, '会话表已清空');
  assert.ok(
    events.some((e) => e.type === 'notice' && e.payload?.kind === 'worktree-kept' && e.payload?.externalAgent === 'dsh'),
    '关闭期 notice 经持久 sink 并盖 externalAgent',
  );
});

test('runner emitFromSession: deps+req 同一 pump（生产装配同函数）→ 单投递；sink-less 轮回退 base sink', async () => {
  const sb = new FakeAcpSandbox();
  wire(sb);
  const sink: SessionEvent[] = [];
  const pump = (e: SessionEvent): void => { sink.push(e); };
  const runner = makeRunner(sb, { maxSessions: 4, sessionTtlMs: 60_000, onEvent: pump });
  const r = await runner.run({ id: 'dsh', label: 'L', prompt: 'p', deadlineAt: Date.now() + 5000, onEvent: pump });
  assert.ok(r.ok, `run 应成功:${r.ok ? '' : r.error.message}`);
  const tokensAfterTurn1 = sink.filter((e) => e.type === 'token' && e.payload?.externalAgent === 'dsh');
  assert.equal(tokensAfterTurn1.length, 1, '同函数双注册只收一次（turnSink 优先，双投=转录双份）');
  const r2 = await runner.run({ id: 'dsh', label: 'L', prompt: 'p2', deadlineAt: Date.now() + 5000 });
  assert.ok(r2.ok, `sink-less 续轮应成功:${r2.ok ? '' : r2.error.message}`);
  assert.equal(sink.filter((e) => e.type === 'token' && e.payload?.externalAgent === 'dsh').length, 2, '第二轮 token 回退 base sink 恰一次');
});

test('runner sweepSessions: dead 残留超 TTL 先 close 结算再移除（worktree-kept notice 落 base sink）', async () => {
  const sb = new FakeAcpSandbox();
  wire(sb);
  const events: SessionEvent[] = [];
  const runner = makeRunner(sb, { maxSessions: 4, sessionTtlMs: 60_000, onEvent: (e) => events.push(e) });
  const r = await runner.run({
    id: 'dsh',
    label: 'L',
    prompt: 'p',
    deadlineAt: Date.now() + 5000,
    settle: () => 'worktree kept for inspection: /t',
  });
  assert.ok(r.ok);
  sb.exit(1);
  await flush();
  const dead = await runner.control({ target: 'L', action: 'status' });
  assert.ok(dead.ok && dead.value.state === 'dead', '会话死在表上（进程退出不结算）');
  await runner.sweepSessions(Date.now() + 60_000 + 1);
  const kept = events.find((e) => e.type === 'notice' && e.payload?.kind === 'worktree-kept');
  assert.ok(kept !== undefined, '清扫先 close 结算（worktree-kept notice 出 base sink）');
  assert.ok(!(await runner.control({ target: 'L', action: 'status' })).ok, '结算后会话已移除');
});

test('runner raceStart: 不响应 agent start 撞 deadline → EXTERNAL timed out 杀进程；abort → ABORTED 杀进程；判负后槽位释放可再跑', async () => {
  const sb = new FakeAcpSandbox();
  sb.handler = () => undefined; // initialize 无应答：start 悬挂面
  const runner = makeRunner(sb, { maxSessions: 2, sessionTtlMs: 60_000 });
  const t0 = Date.now();
  const r1 = await runner.run({ id: 'dsh', label: 'L', prompt: 'p', deadlineAt: Date.now() + 50 });
  assert.ok(!r1.ok);
  assert.equal(r1.error.code, 'EXTERNAL');
  assert.match(r1.error.message, /timed out/);
  assert.ok(Date.now() - t0 < 5000, 'prompt 未开始即判负（deadline 到点，非长悬挂）');
  assert.ok(sb.killed.length >= 1, '判负收口杀进程');
  wire(sb);
  const r2 = await runner.run({ id: 'dsh', label: 'L', prompt: 'p', deadlineAt: Date.now() + 5000 });
  assert.ok(r2.ok, `判负后会话未登记/槽位已释放，同 label 再跑即新建成功:${r2.ok ? '' : r2.error.message}`);

  const sb2 = new FakeAcpSandbox();
  sb2.handler = () => undefined;
  const runner2 = makeRunner(sb2);
  const ac = new AbortController();
  const p = runner2.run({ id: 'dsh', label: 'M', prompt: 'p', deadlineAt: Date.now() + 5000, signal: ac.signal });
  await waitFor(() => sb2.stdinLines.some((l) => l.includes('initialize')), 'initialize 已发（conn 在座）');
  ac.abort();
  const r3 = await p;
  assert.ok(!r3.ok);
  assert.equal(r3.error.code, 'ABORTED');
  assert.ok(sb2.killed.length >= 1, 'abort 判负收口杀进程');
});
