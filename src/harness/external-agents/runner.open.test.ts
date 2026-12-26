// src/harness/external-agents/runner.open.test.ts
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { ExternalAgentSpec } from '../../config/external-agents';
import type { ToolBackend } from '../../types';
import { FakeAcpSandbox, flush } from './acp/acp-test-fixtures';
import { ExternalAgentRunner } from './runner';

const DSH: ExternalAgentSpec = { id: 'dsh', name: 'DeepSeek Harness', transport: 'acp', command: 'dsh', args: [], dialect: 'acp', enabled: true };
const GMI: ExternalAgentSpec = { id: 'gmi', name: 'Gemini', transport: 'acp', command: 'gmi', args: [], dialect: 'acp', enabled: true };
const CLI: ExternalAgentSpec = { id: 'cc', name: 'Claude Code', transport: 'cli', command: 'claude', args: ['-p'], dialect: 'claude-stream-json', enabled: true };

function wire(sb: FakeAcpSandbox): void {
  sb.handler = (frame, self) => {
    const id = frame['id'];
    const method = frame['method'];
    if (method === 'initialize') {
      return { jsonrpc: '2.0', id, result: { protocolVersion: 1, agentCapabilities: { loadSession: true, sessionCapabilities: { resume: {}, close: {} } } } };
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
      return { jsonrpc: '2.0', id, result: { stopReason: 'end_turn' } };
    }
    return undefined;
  };
}

function makeRunner(sb: FakeAcpSandbox, opts?: { maxSessions?: number; entries?: ExternalAgentSpec[] }): ExternalAgentRunner {
  return new ExternalAgentRunner({
    sandbox: sb as unknown as ToolBackend,
    load: () => ({ entries: opts?.entries ?? [DSH] }),
    ...(opts?.maxSessions !== undefined ? { maxSessions: opts.maxSessions } : {}),
    sessionTtlMs: 60_000,
  });
}

test('openSession: open → view ready/sessionId/catalog；listSessions 可见；不发 prompt', async () => {
  const sb = new FakeAcpSandbox();
  wire(sb);
  const runner = makeRunner(sb);
  const r = await runner.openSession({ id: 'dsh', label: 'L' });
  assert.ok(r.ok, `open 应成功:${r.ok ? '' : r.error.message}`);
  if (r.ok) {
    assert.equal(r.value.key, 'L');
    assert.equal(r.value.specId, 'dsh');
    assert.equal(r.value.state, 'ready');
    assert.equal(r.value.sessionId, 's-1');
    assert.equal(r.value.catalog.modes?.currentModeId, 'default');
    assert.equal(r.value.catalog.configOptions.find((o) => o.category === 'model')?.currentValue, 'm1');
    assert.equal(r.value.pinned, false);
  }
  assert.equal(sb.cmds.length, 1, '只拉起一个进程');
  assert.equal(sb.requests('session/prompt').length, 0, 'open 不发 prompt（建会话不续轮）');
  const list = await runner.listSessions();
  assert.equal(list.length, 1);
  assert.equal(list[0]!.sessionId, 's-1');
  assert.equal(list[0]!.state, 'ready');
});

test('openSession: 同 label 二次 open 幂等（同 sessionId、零新进程）；pinned 标记与会话内 sessionOptions apply', async () => {
  const sb = new FakeAcpSandbox();
  wire(sb);
  const runner = makeRunner(sb);
  const r1 = await runner.openSession({ id: 'dsh', label: 'L' });
  assert.ok(r1.ok);
  const r2 = await runner.openSession({ id: 'dsh', label: 'L', pinned: true, sessionOptions: { mode: 'plan' } });
  assert.ok(r2.ok, `二次 open 应幂等成功:${r2.ok ? '' : r2.error.message}`);
  if (r2.ok) {
    assert.equal(r2.value.sessionId, 's-1', '同 sessionId 幂等');
    assert.equal(r2.value.pinned, true, 'pinned 标记落在既有会话');
    assert.equal(r2.value.catalog.modes?.currentModeId, 'plan', 'sessionOptions 对既有会话同样 apply');
  }
  assert.equal(sb.cmds.length, 1, '零新进程');
  assert.equal(sb.requests('session/set_mode').length, 1);
  assert.equal((await runner.listSessions()).length, 1);
});

test('openSession: label 已绑定其他档案 → INVALID_ARG（is bound to external agent）零新进程', async () => {
  const sb = new FakeAcpSandbox();
  wire(sb);
  const runner = makeRunner(sb, { entries: [DSH, GMI] });
  assert.ok((await runner.openSession({ id: 'dsh', label: 'L' })).ok);
  const r = await runner.openSession({ id: 'gmi', label: 'L' });
  assert.ok(!r.ok);
  assert.equal(r.error.code, 'INVALID_ARG');
  assert.match(r.error.message, /label "L" is bound to external agent "dsh"; use another label or close that session first/);
  assert.equal(sb.cmds.length, 1, '跨档案拒绝不拉新进程');
});

test('openSession: 未知 id → EXTERNAL unknown external agent', async () => {
  const sb = new FakeAcpSandbox();
  wire(sb);
  const runner = makeRunner(sb);
  const r = await runner.openSession({ id: 'nope', label: 'L' });
  assert.ok(!r.ok);
  assert.equal(r.error.code, 'EXTERNAL');
  assert.match(r.error.message, /unknown external agent "nope"; configured: dsh/);
  assert.equal(sb.cmds.length, 0);
});

test('openSession: cli 传输无会话面 → INVALID_ARG', async () => {
  const sb = new FakeAcpSandbox();
  wire(sb);
  const runner = makeRunner(sb, { entries: [DSH, CLI] });
  const r = await runner.openSession({ id: 'cc', label: 'L' });
  assert.ok(!r.ok);
  assert.equal(r.error.code, 'INVALID_ARG');
  assert.equal(sb.cmds.length, 0);
});

test('openSession: 满帽（maxSessions:1 首个 pinned）→ EXTERNAL limit', async () => {
  const sb = new FakeAcpSandbox();
  wire(sb);
  const runner = makeRunner(sb, { maxSessions: 1 });
  assert.ok((await runner.openSession({ id: 'dsh', label: 'A', pinned: true })).ok);
  const r = await runner.openSession({ id: 'dsh', label: 'B' });
  assert.ok(!r.ok);
  assert.equal(r.error.code, 'EXTERNAL');
  assert.match(r.error.message, /external session limit reached \(1 active sessions, cap 1\)/);
  assert.equal(sb.cmds.length, 1, '满帽拒绝不拉新进程');
});

test('openSession: sessionOptions {mode} → wire set_mode 帧 + view catalog 更新', async () => {
  const sb = new FakeAcpSandbox();
  wire(sb);
  const runner = makeRunner(sb);
  const r = await runner.openSession({ id: 'dsh', label: 'L', sessionOptions: { mode: 'plan' } });
  assert.ok(r.ok, `open 应成功:${r.ok ? '' : r.error.message}`);
  const modes = sb.requests('session/set_mode');
  assert.equal(modes.length, 1, 'set_mode 帧已上 wire');
  assert.deepEqual(modes[0]!['params'], { sessionId: 's-1', modeId: 'plan' });
  assert.ok(r.ok && r.value.catalog.modes?.currentModeId === 'plan');
});

test('openSession: 既有会话 configure 失败 → 会话保留（幂等面不拆）：错误透传、表内仍在、同 sessionId', async () => {
  const sb = new FakeAcpSandbox();
  wire(sb);
  const runner = makeRunner(sb);
  assert.ok((await runner.openSession({ id: 'dsh', label: 'L' })).ok);
  const r = await runner.openSession({ id: 'dsh', label: 'L', sessionOptions: { mode: 'ghost' } });
  assert.ok(!r.ok);
  assert.equal(r.error.code, 'INVALID_ARG');
  assert.match(r.error.message, /mode "ghost" is not available/);
  assert.equal(sb.requests('session/set_mode').length, 0, '目录校验本地拒绝，零 wire 帧');
  assert.equal(sb.requests('session/close').length, 0, '既有会话不收口');
  assert.equal(sb.cmds.length, 1, '零新进程');
  const list = await runner.listSessions();
  assert.equal(list.length, 1, '会话保留在表');
  assert.equal(list[0]!.sessionId, 's-1');
  assert.equal(list[0]!.state, 'ready');
  const again = await runner.openSession({ id: 'dsh', label: 'L' });
  assert.ok(again.ok, `失败 apply 后会话仍可幂等打开:${again.ok ? '' : again.error.message}`);
  assert.ok(again.ok && again.value.sessionId === 's-1');
});

test('openSession: 新建路径 sessionOptions configure 失败 → close+移除收口（半开不留表、续跑登记撤销）；同 label 再开即全新会话', async () => {
  const sb = new FakeAcpSandbox();
  wire(sb);
  const runner = makeRunner(sb);
  const r = await runner.openSession({ id: 'dsh', label: 'L', sessionOptions: { mode: 'bogus' } });
  assert.ok(!r.ok);
  assert.equal(r.error.code, 'INVALID_ARG');
  assert.match(r.error.message, /mode "bogus" is not available/);
  assert.equal(sb.requests('session/close').length, 1, '半开工会话已 close');
  assert.ok(sb.killed.length >= 1, '进程已收口');
  assert.equal((await runner.listSessions()).length, 0, '会话表已清');
  const resumed = await runner.run({ id: 'dsh', label: 'L2', prompt: 'p', deadlineAt: Date.now() + 5000, resume: 'L' });
  assert.ok(!resumed.ok, '收口后陈旧续跑登记已撤销（resume 不得指向已收口的 sessionId）');
  assert.equal(resumed.error.code, 'INVALID_ARG');
  assert.match(resumed.error.message, /no finished external run matched resume="L"/);
  assert.equal(sb.cmds.length, 1, 'resume 预检拒绝零新进程');
  await flush();
  const r2 = await runner.openSession({ id: 'dsh', label: 'L' });
  assert.ok(r2.ok, `收口后同 label 再开应全新成功:${r2.ok ? '' : r2.error.message}`);
  assert.ok(r2.ok && r2.value.sessionId === 's-2', '新进程新 sessionId');
  assert.equal(sb.cmds.length, 2);
});
