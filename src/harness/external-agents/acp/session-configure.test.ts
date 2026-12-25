// src/harness/external-agents/acp/session-configure.test.ts
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { ExternalAgentSpec } from '../../../config/external-agents';
import type { ToolBackend } from '../../../types';
import { FakeAcpSandbox } from './acp-test-fixtures';
import { ExternalSession } from './session';

const SPEC: ExternalAgentSpec = { id: 'dsh', name: 'DeepSeek Harness', transport: 'acp', command: 'dsh', args: [], dialect: 'acp', enabled: true };

function handlerFor(sb: FakeAcpSandbox): void {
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
      return { jsonrpc: '2.0', id, result: { protocolVersion: 1, agentCapabilities: { loadSession: true, sessionCapabilities: { resume: {}, close: {} } } } };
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
    if (method === 'session/set_config_option') {
      const params = frame['params'] as Record<string, unknown>;
      if (params['configId'] === 'model') modelValue = String(params['value']);
      if (params['configId'] === 'thinking') thinkingValue = params['value'] === true;
      return { jsonrpc: '2.0', id, result: { configOptions: configOptions() } };
    }
    if (method === 'session/set_mode') return { jsonrpc: '2.0', id, result: {} };
    if (method === 'session/set_model') return { jsonrpc: '2.0', id, error: { code: -32601, message: 'Method not found: session/set_model' } };
    if (method === 'session/load') {
      return { jsonrpc: '2.0', id, result: { modes: { currentModeId: 'plan', availableModes: [{ id: 'plan', name: 'Plan' }] }, configOptions: [] } };
    }
    if (method === 'session/resume') {
      return { jsonrpc: '2.0', id, result: { modes: { currentModeId: 'default', availableModes: [{ id: 'default', name: 'Default' }] }, configOptions: [] } };
    }
    if (method === 'session/close') return { jsonrpc: '2.0', id, result: {} };
    return undefined;
  };
}

test('configure: mode 目录校验+set_mode；model 走 model 类 config option；config boolean/select 校验，响应刷新 catalog', async () => {
  const sb = new FakeAcpSandbox();
  handlerFor(sb);
  const s = new ExternalSession({ key: 'L', spec: SPEC, cwd: '/w', sandbox: sb as unknown as ToolBackend });
  assert.ok((await s.start()).ok);

  const okMode = await s.configure({ mode: 'plan', model: 'm2', config: { thinking: true } });
  assert.ok(okMode.ok, `configure 应成功:${okMode.ok ? '' : okMode.error.message}`);
  assert.equal(s.catalog.modes?.currentModeId, 'plan');
  assert.equal(s.catalog.configOptions.find((o) => o.id === 'model')?.currentValue, 'm2');
  assert.equal(s.catalog.configOptions.find((o) => o.id === 'thinking')?.currentValue, true);
  assert.deepEqual(sb.requests('session/set_mode')[0]!['params'], { sessionId: 's-1', modeId: 'plan' });
  const modelReq = sb.requests('session/set_config_option')[0]!['params'] as Record<string, unknown>;
  assert.deepEqual(modelReq, { sessionId: 's-1', configId: 'model', value: 'm2' });
  const boolReq = sb.requests('session/set_config_option')[1]!['params'] as Record<string, unknown>;
  assert.deepEqual(boolReq, { sessionId: 's-1', configId: 'thinking', type: 'boolean', value: true });

  const badMode = await s.configure({ mode: 'nope' });
  assert.ok(!badMode.ok);
  assert.equal(badMode.error.code, 'INVALID_ARG');
  assert.match(badMode.error.message, /mode "nope" is not available; available: default, plan/);
  const badModel = await s.configure({ model: 'm9' });
  assert.ok(!badModel.ok);
  assert.equal(badModel.error.code, 'INVALID_ARG');
  assert.match(badModel.error.message, /model "m9" is not available; available: m1, m2/);
  const badConfig = await s.configure({ config: { thinking: 'yes' } });
  assert.ok(!badConfig.ok);
  assert.equal(badConfig.error.code, 'INVALID_ARG');
  const unknownConfig = await s.configure({ config: { ghost: 'x' } });
  assert.ok(!unknownConfig.ok);
  assert.equal(unknownConfig.error.code, 'INVALID_ARG');
  assert.match(unknownConfig.error.message, /unknown config option "ghost"; available: model, thinking/);
  const badSelect = await s.configure({ config: { model: 'm9' } });
  assert.ok(!badSelect.ok);
  assert.equal(badSelect.error.code, 'INVALID_ARG');
});

test('configure: 无 model 类目时探测 session/set_model 扩展方法，失败归 INVALID_ARG', async () => {
  const sb = new FakeAcpSandbox();
  sb.handler = (frame) => {
    const id = frame['id'];
    if (frame['method'] === 'initialize') return { jsonrpc: '2.0', id, result: { protocolVersion: 1 } };
    if (frame['method'] === 'session/new') return { jsonrpc: '2.0', id, result: { sessionId: 's-1', configOptions: [] } };
    if (frame['method'] === 'session/set_model') return { jsonrpc: '2.0', id, error: { code: -32601, message: 'Method not found' } };
    return undefined;
  };
  const s = new ExternalSession({ key: 'L', spec: SPEC, cwd: '/w', sandbox: sb as unknown as ToolBackend });
  assert.ok((await s.start()).ok);
  const r = await s.configure({ model: 'm2' });
  assert.ok(!r.ok);
  assert.equal(r.error.code, 'INVALID_ARG');
  assert.match(r.error.message, /model selection is not available/);
  assert.deepEqual(sb.requests('session/set_model')[0]!['params'], { sessionId: 's-1', modelId: 'm2' });
});

test('reopen: dead 会话按 capabilities 走 session/load 或 session/resume；无能力 INVALID_ARG', async () => {
  const sb = new FakeAcpSandbox();
  handlerFor(sb);
  const s = new ExternalSession({ key: 'L', spec: SPEC, cwd: '/w', sandbox: sb as unknown as ToolBackend });
  assert.ok((await s.start()).ok);
  sb.exit(1);
  await new Promise((r) => setImmediate(r));
  assert.equal(s.state, 'dead');
  const re = await s.reopen();
  assert.ok(re.ok, `reopen 应成功:${re.ok ? '' : re.error.message}`);
  assert.equal(s.state, 'ready');
  assert.equal(s.sessionId, 's-1');
  assert.deepEqual(sb.requests('session/load')[0]!['params'], { sessionId: 's-1', cwd: '/w', mcpServers: [] });
  assert.equal(sb.cmds.length, 2, '重开新进程');
  assert.equal(s.catalog.modes?.currentModeId, 'plan');

  const sb2 = new FakeAcpSandbox();
  sb2.handler = (frame) => {
    const id = frame['id'];
    const method = frame['method'];
    if (method === 'initialize') return { jsonrpc: '2.0', id, result: { protocolVersion: 1, agentCapabilities: { sessionCapabilities: { resume: {} } } } };
    if (method === 'session/new') return { jsonrpc: '2.0', id, result: { sessionId: 's-2' } };
    if (method === 'session/resume') return { jsonrpc: '2.0', id, result: {} };
    return undefined;
  };
  const s2 = new ExternalSession({ key: 'R', spec: SPEC, cwd: '/w', sandbox: sb2 as unknown as ToolBackend });
  assert.ok((await s2.start()).ok);
  sb2.exit(1);
  await new Promise((r) => setImmediate(r));
  assert.ok((await s2.reopen()).ok);
  assert.deepEqual(sb2.requests('session/resume')[0]!['params'], { sessionId: 's-2', cwd: '/w' });

  const sb3 = new FakeAcpSandbox();
  sb3.handler = (frame) => {
    const id = frame['id'];
    const method = frame['method'];
    if (method === 'initialize') return { jsonrpc: '2.0', id, result: { protocolVersion: 1, agentCapabilities: {} } };
    if (method === 'session/new') return { jsonrpc: '2.0', id, result: { sessionId: 's-3' } };
    return undefined;
  };
  const s3 = new ExternalSession({ key: 'N', spec: SPEC, cwd: '/w', sandbox: sb3 as unknown as ToolBackend });
  assert.ok((await s3.start()).ok);
  sb3.exit(1);
  await new Promise((r) => setImmediate(r));
  const noCap = await s3.reopen();
  assert.ok(!noCap.ok);
  assert.equal(noCap.error.code, 'INVALID_ARG');
  assert.equal(noCap.error.message, 'this external agent does not support resume');
});
