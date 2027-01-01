import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SurfaceRpcBroker, type SurfaceRpcFrame } from './surface-rpc';
import { SurfaceAgentFunctionRegistry } from './surface-agent-functions';
import { makeSurfaceCallTool } from '../harness/tools/surface-call-tool';
import { builtinTools } from '../harness/tools/builtin';
import { CodedToolError } from '../harness/tools';
import { SecurityGuard } from '../harness/security/guard';
import { PolicyEngine } from '../harness/security/policy';
import { SafetyChain } from '../harness/security/chain';
import { ProcessSandbox } from '../harness/security/sandbox';
import type { SurfaceCallResult } from '../types';

test('SurfaceRpcBroker：定向下发帧、回执收敛、重复 409、未知 404、坏形 400、超时与断连', async () => {
  const frames: SurfaceRpcFrame[] = [];
  let timeout = 1000;
  let seq = 0;
  const broker = new SurfaceRpcBroker({
    sendToFocus: (_sessionId, frame) => { frames.push(frame); return 1; },
    timeoutMs: () => timeout,
    randomId: () => `req-${++seq}`,
  });
  const pending = broker.callRendererFunction('s1', 'surf', 'formatString', 'cat', { value: 'x' });
  assert.equal(frames.length, 1);
  assert.deepEqual(frames[0], {
    kind: 'surface-rpc',
    requestId: 'req-1',
    sessionId: 's1',
    surfaceId: 'surf',
    callFunction: { '@call': 'formatString', catalogId: 'cat', args: { value: 'x' } },
    timeoutMs: 1000,
  });
  assert.equal(broker.settle('s1', 'req-1', { ok: true }).status, 400, '缺 value 坏形 400');
  assert.equal(broker.settle('s1', 'req-1', { ok: true, value: 'V', extra: 1 }).status, 400, '闭集额外键 400');
  assert.equal(broker.settle('s1', 'req-1', { ok: true, value: 'V' }).status, 200);
  assert.deepEqual(await pending, { ok: true, value: 'V' });
  assert.equal(broker.settle('s1', 'req-1', { ok: true, value: 'V' }).status, 409, '重复回执 409');
  assert.equal(broker.settle('s1', 'missing', { ok: true, value: 'V' }).status, 404, '未知 requestId 404');
  assert.equal(broker.settle('s1', 'req-1', { ok: false, error: { code: 'X', message: 'bad' } }).status, 409);

  // timeout
  timeout = 10;
  const timed = await broker.callRendererFunction('s1', 'surf', 'slow', 'cat', {});
  assert.equal(timed.ok, false);
  assert.equal(!timed.ok && timed.error.code, 'SURFACE_RPC_TIMEOUT');
  assert.equal(broker.pendingCount(), 0);

  // disconnect / reset rejection
  timeout = 1000;
  const disconnected = broker.callRendererFunction('s2', 'surf', 'slow', 'cat', {});
  broker.rejectSession('s2', 'SURFACE_RPC_DISCONNECTED', 'closed');
  assert.deepEqual(await disconnected, { ok: false, error: { code: 'SURFACE_RPC_DISCONNECTED', message: 'closed' } });
  broker.dispose();
});

test('SurfaceRpcBroker：无聚焦连接立即 SURFACE_UNAVAILABLE', async () => {
  const broker = new SurfaceRpcBroker({ sendToFocus: () => 0, timeoutMs: () => 5000 });
  const r = await broker.callRendererFunction('s1', 'surf', 'fmt', undefined, {});
  assert.equal(r.ok, false);
  assert.equal(!r.ok && r.error.code, 'SURFACE_UNAVAILABLE');
  assert.equal(broker.pendingCount(), 0);
});

test('SurfaceAgentFunctionRegistry：注册表权限/参数校验与执行', async () => {
  const reg = new SurfaceAgentFunctionRegistry();
  reg.register('cat', 'echo', (args) => `echo:${String(args.text)}`, {
    parameters: { type: 'object', required: ['text'], properties: { text: { type: 'string' } }, additionalProperties: false },
  });
  reg.register('cat', 'agentOnly', () => 'x', { allowedCallers: 'agentOnly' });
  reg.register('cat', 'activated', () => 'x', { requiresUserActivation: true });
  reg.register('cat', 'boom', () => { throw new Error('boom'); });
  const ctx = { sessionId: 's1', surfaceId: 'surf', requestId: 'r1' };

  assert.deepEqual(await reg.call('cat', 'echo', { text: 'hi' }, ctx), { ok: true, value: 'echo:hi' });
  const badArgs = await reg.call('cat', 'echo', { text: 1 }, ctx);
  assert.equal(!badArgs.ok && badArgs.error.code, 'INVALID_ARG');
  const extra = await reg.call('cat', 'echo', { text: 'hi', x: 1 }, ctx);
  assert.equal(!extra.ok && extra.error.code, 'INVALID_ARG');
  const unknown = await reg.call('cat', 'nope', {}, ctx);
  assert.equal(!unknown.ok && unknown.error.code, 'INVALID_FUNCTION_CALL');
  const agentOnly = await reg.call('cat', 'agentOnly', {}, ctx);
  assert.equal(!agentOnly.ok && agentOnly.error.code, 'INVALID_FUNCTION_CALL');
  const activated = await reg.call('cat', 'activated', {}, ctx);
  assert.equal(!activated.ok && activated.error.code, 'INVALID_FUNCTION_CALL');
  assert.deepEqual(await reg.call('cat', 'activated', {}, { ...ctx, userActivated: true }), { ok: true, value: 'x' });
  const boom = await reg.call('cat', 'boom', {}, ctx);
  assert.deepEqual(boom, { ok: false, error: { code: 'EXECUTION_ERROR', message: 'boom' } });
});

test('surface_call 工具：两态注册、strict schema、成功/失败/坏入参回执', async () => {
  const safety = new SafetyChain(new SecurityGuard(new PolicyEngine(), 'full-access'), new ProcessSandbox(), process.cwd());
  const bare = builtinTools(safety, process.cwd());
  assert.equal(bare.find((t) => t.name === 'surface_call'), undefined, 'seam 缺席不注册');
  const calls: Array<{ surfaceId: string; callFunction: string; catalogId: string | undefined; args: Record<string, unknown> }> = [];
  let result: SurfaceCallResult = { ok: true, value: 'Hi' };
  const seam = {
    callRendererFunction: async (surfaceId: string, callFunction: string, catalogId: string | undefined, args: Record<string, unknown>) => {
      calls.push({ surfaceId, callFunction, catalogId, args });
      return result;
    },
  };
  const withTool = builtinTools(safety, process.cwd(), { surfaceCall: seam });
  const tool = withTool.find((t) => t.name === 'surface_call');
  assert.ok(tool);
  assert.equal(tool.parameters?.additionalProperties, false);
  assert.deepEqual([...(tool.parameters?.required ?? [])].sort(), ['argsJson', 'callFunction', 'catalogId', 'surfaceId']);
  const ok = await tool.executor({ surfaceId: 's', callFunction: 'fmt', catalogId: 'cat', argsJson: '{"x":1}' }, {} as never);
  assert.equal(ok.exitCode, 0);
  assert.equal(ok.stdout, '{"value":"Hi"}');
  assert.deepEqual(calls[0], { surfaceId: 's', callFunction: 'fmt', catalogId: 'cat', args: { x: 1 } });

  result = { ok: false, error: { code: 'INVALID_FUNCTION_CALL', message: 'denied' } };
  await assert.rejects(
    () => tool.executor({ surfaceId: 's', callFunction: 'fmt', catalogId: null, argsJson: null }, {} as never),
    (e: unknown) => e instanceof CodedToolError && e.code === 'SURFACE_RPC_ERROR' && e.message === 'INVALID_FUNCTION_CALL: denied',
  );
  await assert.rejects(
    () => tool.executor({ surfaceId: 's', callFunction: 'fmt', catalogId: null, argsJson: '[]' }, {} as never),
    (e: unknown) => e instanceof CodedToolError && e.code === 'INVALID_ARG',
  );
  await assert.rejects(
    () => tool.executor({ surfaceId: '', callFunction: 'fmt', catalogId: null, argsJson: null }, {} as never),
    (e: unknown) => e instanceof CodedToolError && e.code === 'INVALID_ARG',
  );
  await assert.rejects(
    () => makeSurfaceCallTool(undefined).executor({ surfaceId: 's', callFunction: 'f', catalogId: null, argsJson: null }, {} as never),
    (e: unknown) => e instanceof CodedToolError && e.code === 'NOT_SUPPORTED',
  );
});
