// src/harness/external-agents/acp/session.test.ts
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { AskUserRequest, AskUserSeam, SessionEvent, ToolBackend } from '../../../types';
import type { ExternalAgentSpec } from '../../../config/external-agents';
import { FakeAcpSandbox, waitFor } from './acp-test-fixtures';
import { ExternalSession } from './session';

const SPEC: ExternalAgentSpec = { id: 'dsh', name: 'DeepSeek Harness', transport: 'acp', command: 'dsh', args: ['--profile', 'acp'], dialect: 'acp', enabled: true };

function baseHandler(): (frame: Record<string, unknown>, sb: FakeAcpSandbox) => unknown | undefined {
  return (frame, self) => {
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
    return undefined;
  };
}

function makeSession(sb: FakeAcpSandbox, over?: Partial<{ spec: ExternalAgentSpec; ask: AskUserSeam; onEvent: (e: SessionEvent) => void; cancelGraceMs: number; settle: (cwd: string) => string | undefined; resumeSessionId: string; approval: 'ask' | 'deny' | 'allow' }>): ExternalSession {
  return new ExternalSession({
    key: 'L',
    spec: over?.spec ?? SPEC,
    cwd: '/w',
    sandbox: sb as unknown as ToolBackend,
    ...(over?.ask !== undefined ? { ask: over.ask } : {}),
    ...(over?.onEvent !== undefined ? { onEvent: over.onEvent } : {}),
    ...(over?.cancelGraceMs !== undefined ? { cancelGraceMs: over.cancelGraceMs } : {}),
    ...(over?.settle !== undefined ? { settle: over.settle } : {}),
    ...(over?.resumeSessionId !== undefined ? { resumeSessionId: over.resumeSessionId } : {}),
    ...(over?.approval !== undefined ? { approval: over.approval } : {}),
  });
}

test('session: start 握手（initialize+clientCapabilities → session/new {cwd,mcpServers:[]}）并建 catalog；prompt 发 prompt 字段、聚合 reply、事件按 toolCallId 配对', async () => {
  const sb = new FakeAcpSandbox();
  const promptIdRef: { id?: unknown } = {};
  sb.handler = (frame, self) => {
    const base = baseHandler();
    const method = frame['method'];
    if (method === 'session/prompt') {
      promptIdRef.id = frame['id'];
      const params = frame['params'] as Record<string, unknown>;
      assert.deepEqual(params['prompt'], [{ type: 'text', text: 'do it' }], 'prompt 字段名（不是 content）');
      self.send({ jsonrpc: '2.0', method: 'session/update', params: { sessionId: 's-1', update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'ACP ' } } } });
      self.send({ jsonrpc: '2.0', method: 'session/update', params: { sessionId: 's-1', update: { sessionUpdate: 'agent_thought_chunk', content: { type: 'text', text: 'plan it' } } } });
      self.send({ jsonrpc: '2.0', method: 'session/update', params: { sessionId: 's-1', update: { sessionUpdate: 'tool_call', toolCallId: 'tc1', title: 'Edit a.ts', kind: 'edit', rawInput: { path: 'a.ts' } } } });
      self.send({ jsonrpc: '2.0', method: 'session/update', params: { sessionId: 's-1', update: { sessionUpdate: 'tool_call', toolCallId: 'tc2', title: 'Run' } } });
      self.send({ jsonrpc: '2.0', method: 'session/update', params: { sessionId: 's-1', update: { sessionUpdate: 'tool_call_update', toolCallId: 'tc2', status: 'completed' } } });
      self.send({ jsonrpc: '2.0', method: 'session/update', params: { sessionId: 's-1', update: { sessionUpdate: 'tool_call_update', toolCallId: 'tc1', status: 'failed' } } });
      self.send({ jsonrpc: '2.0', method: 'session/update', params: { sessionId: 's-1', update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'reply' } } } });
      return { jsonrpc: '2.0', id: frame['id'], result: { stopReason: 'end_turn' } };
    }
    return base(frame, self);
  };
  const events: SessionEvent[] = [];
  const sess = makeSession(sb, { onEvent: (e) => events.push(e) });
  const started = await sess.start();
  assert.ok(started.ok, `start 应成功:${started.ok ? '' : started.error.message}`);
  assert.equal(sess.state, 'ready');
  assert.equal(sess.sessionId, 's-1');
  assert.equal(sess.catalog.modes?.currentModeId, 'default');
  assert.equal(sb.cmds[0], `'dsh' '--profile' 'acp'`);
  assert.equal(sb.cwds[0], '/w');
  const initReq = sb.requests('initialize')[0]!;
  const initParams = initReq['params'] as Record<string, unknown>;
  assert.equal(initParams['protocolVersion'], 1);
  assert.deepEqual(initParams['clientCapabilities'], { elicitation: { form: {}, url: {} } });
  const newReq = sb.requests('session/new')[0]!;
  assert.deepEqual(newReq['params'], { cwd: '/w', mcpServers: [] });

  const r = await sess.prompt('do it', { deadlineAt: Date.now() + 5000, label: 'L' });
  assert.ok(r.ok, `prompt 应成功:${r.ok ? '' : r.error.message}`);
  assert.deepEqual(r.value, { reply: 'ACP reply', tokens: 0, stopReason: 'end_turn' });
  assert.equal(sess.state, 'ready', 'turn 收束回 ready（会话保留）');
  const promptReq = sb.requests('session/prompt')[0]!;
  assert.equal((promptReq['params'] as Record<string, unknown>)['sessionId'], 's-1');
  const types = events.map((e) => e.type);
  assert.deepEqual(types, ['token', 'reasoning', 'tool-call', 'tool-call', 'tool-result', 'tool-result', 'token']);
  assert.equal(events[1]!.text, 'plan it');
  assert.equal(events[2]!.payload!.callId, 'tc1');
  assert.equal(events[2]!.text, 'Edit a.ts');
  assert.equal(events[4]!.payload!.callId, 'tc2');
  assert.equal(events[4]!.payload!.ok, true);
  assert.equal(events[5]!.payload!.callId, 'tc1');
  assert.equal(events[5]!.payload!.ok, false, 'failed 终态 ok:false');
  assert.ok(events.every((e) => e.payload?.subagent === 'L'), 'payload.subagent=事件标签');
});

test('session: stopReason=cancelled 即使有半截 reply 也 ABORTED；空 reply 正常结束 → EXTERNAL finished without a reply', async () => {
  const sb1 = new FakeAcpSandbox();
  sb1.handler = (frame, self) => {
    if (frame['method'] === 'session/prompt') {
      self.send({ jsonrpc: '2.0', method: 'session/update', params: { sessionId: 's-1', update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'half' } } } });
      return { jsonrpc: '2.0', id: frame['id'], result: { stopReason: 'cancelled' } };
    }
    return baseHandler()(frame, self);
  };
  const s1 = makeSession(sb1);
  assert.ok((await s1.start()).ok);
  const r1 = await s1.prompt('p', { deadlineAt: Date.now() + 5000 });
  assert.ok(!r1.ok);
  assert.equal(r1.error.code, 'ABORTED');

  const sb2 = new FakeAcpSandbox();
  sb2.handler = (frame, self) => {
    if (frame['method'] === 'session/prompt') return { jsonrpc: '2.0', id: frame['id'], result: { stopReason: 'end_turn' } };
    return baseHandler()(frame, self);
  };
  const s2 = makeSession(sb2);
  assert.ok((await s2.start()).ok);
  const r2 = await s2.prompt('p', { deadlineAt: Date.now() + 5000 });
  assert.ok(!r2.ok);
  assert.equal(r2.error.code, 'EXTERNAL');
  assert.match(r2.error.message, /finished without a reply/);
});

test('session: prompt 错误帧 / 进程退出 / deadline / abort→cancel 宽限 / cancel 超时升级 close', async () => {
  const sbErr = new FakeAcpSandbox();
  sbErr.handler = (frame, self) => {
    if (frame['method'] === 'session/prompt') return { jsonrpc: '2.0', id: frame['id'], error: { code: -32000, message: 'agent boom' } };
    return baseHandler()(frame, self);
  };
  const sErr = makeSession(sbErr);
  assert.ok((await sErr.start()).ok);
  const rErr = await sErr.prompt('p', { deadlineAt: Date.now() + 5000 });
  assert.ok(!rErr.ok);
  assert.equal(rErr.error.code, 'EXTERNAL');
  assert.match(rErr.error.message, /session\/prompt failed: agent boom/);

  const sbExit = new FakeAcpSandbox();
  let promptId: unknown;
  sbExit.handler = (frame, self) => {
    if (frame['method'] === 'session/prompt') {
      promptId = frame['id'];
      return undefined;
    }
    return baseHandler()(frame, self);
  };
  const sExit = makeSession(sbExit);
  assert.ok((await sExit.start()).ok);
  const pExit = sExit.prompt('p', { deadlineAt: Date.now() + 5000 });
  await waitFor(() => promptId !== undefined, 'prompt sent');
  sbExit.exit(2);
  const rExit = await pExit;
  assert.ok(!rExit.ok);
  assert.equal(rExit.error.code, 'EXTERNAL');
  assert.match(rExit.error.message, /failed \(exit 2\)/);
  assert.equal(sExit.state, 'dead');

  const sbDl = new FakeAcpSandbox();
  sbDl.handler = (frame, self) => {
    if (frame['method'] === 'session/prompt') return undefined;
    return baseHandler()(frame, self);
  };
  const sDl = makeSession(sbDl);
  assert.ok((await sDl.start()).ok);
  const rDl = await sDl.prompt('p', { deadlineAt: Date.now() - 1 });
  assert.ok(!rDl.ok);
  assert.equal(rDl.error.code, 'EXTERNAL');
  assert.match(rDl.error.message, /timed out/);
  assert.deepEqual(sbDl.killed, [200], 'deadline 杀进程树');

  const sbAbort = new FakeAcpSandbox();
  let abortPromptId: unknown;
  sbAbort.handler = (frame, self) => {
    if (frame['method'] === 'session/prompt') { abortPromptId = frame['id']; return undefined; }
    if (frame['method'] === 'session/cancel') {
      self.send({ jsonrpc: '2.0', id: abortPromptId, result: { stopReason: 'cancelled' } });
      return undefined;
    }
    return baseHandler()(frame, self);
  };
  const sAbort = makeSession(sbAbort);
  assert.ok((await sAbort.start()).ok);
  const ac = new AbortController();
  const pAbort = sAbort.prompt('p', { deadlineAt: Date.now() + 5000, signal: ac.signal });
  await waitFor(() => abortPromptId !== undefined, 'prompt sent');
  ac.abort();
  const rAbort = await pAbort;
  assert.ok(!rAbort.ok);
  assert.equal(rAbort.error.code, 'ABORTED');
  assert.equal(sbAbort.requests('session/cancel').length, 1, 'abort 先发 session/cancel');
  assert.equal(sAbort.state, 'ready', '取消后会话保留 ready');
  assert.equal(sbAbort.killed.length, 0, '协作取消未杀进程');

  const sbGrace = new FakeAcpSandbox();
  let gracePromptId: unknown;
  sbGrace.handler = (frame, self) => {
    if (frame['method'] === 'session/prompt') { gracePromptId = frame['id']; return undefined; }
    if (frame['method'] === 'session/cancel') return undefined; // 不回响应：宽限超时
    return baseHandler()(frame, self);
  };
  const sGrace = makeSession(sbGrace, { cancelGraceMs: 20 });
  assert.ok((await sGrace.start()).ok);
  const pGrace = sGrace.prompt('p', { deadlineAt: Date.now() + 5000 });
  await waitFor(() => gracePromptId !== undefined, 'prompt sent');
  void sGrace.cancel();
  const rGrace = await pGrace;
  await waitFor(() => sbGrace.killed.length > 0, '宽限后 kill');
  assert.ok(!rGrace.ok);
  assert.equal(rGrace.error.code, 'ABORTED');
  assert.equal(sGrace.state, 'dead');
});

test('session: close 发 session/close（有能力）→ kill、settle 一次并出脏树 notice；无 execInteractive → NOT_SUPPORTED；坏 sessionId 拒收', async () => {
  const sb = new FakeAcpSandbox();
  sb.handler = baseHandler();
  const events: SessionEvent[] = [];
  let settleCalls = 0;
  const s = makeSession(sb, {
    onEvent: (e) => events.push(e),
    settle: () => {
      settleCalls += 1;
      return 'worktree kept for inspection: /tree';
    },
  });
  assert.ok((await s.start()).ok);
  await s.close();
  await s.close();
  assert.equal(s.state, 'dead');
  assert.equal(sb.requests('session/close').length, 1, 'close 声明时发一次 session/close');
  assert.equal(sb.killed.length, 1, 'killBackground(pid) 一次');
  assert.equal(settleCalls, 1, 'settle 只调一次');
  assert.equal(s.worktreeKept, 'worktree kept for inspection: /tree');
  assert.ok(events.some((e) => e.type === 'notice' && (e.payload as { kind?: string }).kind === 'worktree-kept'));

  const noBackend = new ExternalSession({ key: 'L', spec: SPEC, cwd: '/w', sandbox: { name: 'ssh' } as unknown as ToolBackend });
  const r = await noBackend.start();
  assert.ok(!r.ok);
  assert.equal(r.error.code, 'NOT_SUPPORTED');

  const sbBad = new FakeAcpSandbox();
  sbBad.handler = (frame, self) => {
    if (frame['method'] === 'session/new') return { jsonrpc: '2.0', id: frame['id'], result: {} };
    return baseHandler()(frame, self);
  };
  const bad = makeSession(sbBad);
  const br = await bad.start();
  assert.ok(!br.ok);
  assert.equal(br.error.code, 'EXTERNAL');
  assert.match(br.error.message, /session\/new returned no sessionId/);
});

test('session: permission 走 approval 策略；elicitation 经 ask 弹卡并写回响应帧', async () => {
  const sb = new FakeAcpSandbox();
  const base = baseHandler();
  let promptId: unknown;
  sb.handler = (frame, self) => {
    if (frame['method'] === 'session/prompt') {
      promptId = frame['id'];
      self.send({ jsonrpc: '2.0', id: 900, method: 'session/request_permission', params: { sessionId: 's-1', toolCall: { toolCallId: 'tc1', title: 'Edit a.ts' }, options: [{ optionId: 'r1', name: 'Reject', kind: 'reject_once' }, { optionId: 'a1', name: 'Allow', kind: 'allow_once' }] } });
      self.send({ jsonrpc: '2.0', id: 901, method: 'elicitation/create', params: { sessionId: 's-1', mode: 'form', message: 'Name?', requestedSchema: { type: 'object', properties: { name: { type: 'string', title: 'Name' } } } } });
      return undefined;
    }
    if (frame['method'] === 'session/cancel') return undefined;
    return base(frame, self);
  };
  const asks: AskUserRequest[] = [];
  const ask: AskUserSeam = async (req) => {
    asks.push(req);
    if (req.question.includes('Name?')) return { type: 'custom', text: 'Ada' };
    return { type: 'selected', labels: ['Allow'] };
  };
  const s = makeSession(sb, { ask, approval: 'ask' });
  assert.ok((await s.start()).ok);
  const p = s.prompt('go', { deadlineAt: Date.now() + 5000 });
  await waitFor(() => sb.responsesTo(900).length === 1 && sb.responsesTo(901).length === 1, 'ask responses');
  const perm = sb.responsesTo(900)[0]!['result'] as { outcome: { outcome: string; optionId?: string } };
  assert.deepEqual(perm, { outcome: { outcome: 'selected', optionId: 'a1' } });
  const elic = sb.responsesTo(901)[0]!['result'] as { action: string; content?: Record<string, unknown> };
  assert.deepEqual(elic, { action: 'accept', content: { name: 'Ada' } });
  assert.ok(asks.some((a) => a.question.includes('requests permission: Edit a.ts')));
  sb.send({ jsonrpc: '2.0', method: 'session/update', params: { sessionId: 's-1', update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'done' } } } });
  sb.send({ jsonrpc: '2.0', id: promptId, result: { stopReason: 'end_turn' } });
  const r = await p;
  assert.ok(r.ok, `prompt ok:${r.ok ? '' : r.error.message}`);
});

test('session: 档案 model/mode/config 默认值在 session/new 后立即 configure；无效默认值 start 失败并回 dead', async () => {
  const sb = new FakeAcpSandbox();
  let modelValue = 'm1';
  let thinkingValue = false;
  const configOptions = (): unknown[] => [
    { id: 'model', name: 'Model', type: 'select', category: 'model', currentValue: modelValue, options: [{ value: 'm1', name: 'M1' }, { value: 'm2', name: 'M2' }] },
    { id: 'thinking', name: 'Thinking', type: 'boolean', category: 'thought_level', currentValue: thinkingValue },
  ];
  sb.handler = (frame) => {
    const id = frame['id'];
    const method = frame['method'];
    if (method === 'initialize') {
      return { jsonrpc: '2.0', id, result: { protocolVersion: 1, agentCapabilities: { sessionCapabilities: { close: {} } } } };
    }
    if (method === 'session/new') {
      return {
        jsonrpc: '2.0',
        id,
        result: {
          sessionId: 's-1',
          modes: { currentModeId: 'default', availableModes: [{ id: 'default', name: 'Default' }, { id: 'plan', name: 'Plan' }] },
          configOptions: configOptions(),
        },
      };
    }
    if (method === 'session/set_mode') return { jsonrpc: '2.0', id, result: {} };
    if (method === 'session/set_config_option') {
      const p = frame['params'] as Record<string, unknown>;
      if (p['configId'] === 'model') modelValue = String(p['value']);
      if (p['configId'] === 'thinking') thinkingValue = p['value'] === true;
      return { jsonrpc: '2.0', id, result: { configOptions: configOptions() } };
    }
    return undefined;
  };
  const spec: ExternalAgentSpec = { ...SPEC, model: 'm2', mode: 'plan', config: { thinking: true } };
  const s = makeSession(sb, { spec });
  const started = await s.start();
  assert.ok(started.ok, `默认值 configure 应成功:${started.ok ? '' : started.error.message}`);
  assert.equal(s.catalog.modes?.currentModeId, 'plan');
  assert.deepEqual(sb.requests('session/set_mode')[0]!['params'], { sessionId: 's-1', modeId: 'plan' });
  const cfgReqs = sb.requests('session/set_config_option').map((r) => r['params'] as Record<string, unknown>);
  assert.equal(cfgReqs.length, 2, 'model + thinking 两次 configure');
  assert.deepEqual(cfgReqs[0], { sessionId: 's-1', configId: 'model', value: 'm2' });
  assert.deepEqual(cfgReqs[1], { sessionId: 's-1', configId: 'thinking', type: 'boolean', value: true });

  const sb2 = new FakeAcpSandbox();
  sb2.handler = sb.handler;
  const bad = makeSession(sb2, { spec: { ...SPEC, mode: 'ghost' } });
  const failed = await bad.start();
  assert.ok(!failed.ok);
  assert.equal(failed.error.code, 'INVALID_ARG');
  assert.match(failed.error.message, /mode "ghost" is not available; available: default, plan/);
  assert.equal(bad.state, 'dead', '默认值应用失败回 dead 并清理进程');
});
