import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { AgentRegistry, forkDispatch, makeDispatchTool, SubagentRunner } from './subagent';
import type { SubagentSpawnInput } from '../types';
import { ProcessSandbox } from './security/sandbox';
import { SecurityGuard } from './security/guard';
import { PolicyEngine } from './security/policy';
import { SafetyChain } from './security/chain';
import { ToolRegistry } from './tools';
import { builtinTools } from './tools/builtin';
import { ContextManager } from './context';
import { FileStore } from '../storage/adapter';
import { ScriptedAdapter } from '../model/adapter';
import { SessionEvent } from '../types';

function assemble(model: ScriptedAdapter, events: SessionEvent[], root: string): SubagentRunner {
  const store = new FileStore(path.join(root, '.data'));
  const safety = new SafetyChain(new SecurityGuard(new PolicyEngine(), 'full-access'), new ProcessSandbox(), root);
  const registry = new ToolRegistry();
  for (const t of builtinTools(safety, root)) registry.register(t);
  const context = new ContextManager(root, store);
  const agents = new AgentRegistry();
  agents.registerBuiltins();
  return new SubagentRunner(
    { registry, safety, context, model, root, onEvent: (e) => events.push(e) },
    agents,
  );
}

test('前台 spawn:started/ended(done+tokens)成对,kind=subagent', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sunshinex-del-fg-'));
  try {
    const events: SessionEvent[] = [];
    const model = new ScriptedAdapter([JSON.stringify({ done: true, reply: '子结论' })]);
    const runner = assemble(model, events, tmp);
    const r = await runner.runSubagent(
      { prompt: '干活', label: 'w' },
      { budget: { maxSteps: 3 } },
    );
    assert.equal(r.ok, true);
    const seq = events.filter((e) => e.type.startsWith('delegation-')).map((e) => e.type);
    assert.deepEqual(seq, ['delegation-started', 'delegation-ended']);
    const started = events.find((e) => e.type === 'delegation-started')!.payload as Record<string, unknown>;
    const ended = events.find((e) => e.type === 'delegation-ended')!.payload as Record<string, unknown>;
    assert.equal(started.delegationId, 'w');
    assert.equal(started.kind, 'subagent');
    assert.equal(ended.status, 'done');
    assert.equal(typeof ended.tokens, 'number');
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('forkDispatch external 穿参：dispatch/到点派发同源单点——input.external 透传 spawnBackground spec.external；null/缺席=内建 fork', () => {
  const calls: Array<{ input: SubagentSpawnInput; opts?: { clean?: boolean } }> = [];
  const stub = {
    validateSpawnInput: (): void => {},
    spawnBackground: (input: SubagentSpawnInput, opts?: { clean?: boolean }) => {
      calls.push({ input, ...(opts !== undefined ? { opts } : {}) });
      return { taskId: 'task-x-ts01-ab12', outputFilePath: 'out.log', name: input.label };
    },
  } as unknown as SubagentRunner;
  forkDispatch(stub, { spec: 'brief', label: 'L', external: 'codex' });
  assert.equal(calls[0]!.input.external, 'codex', 'external 穿参（零 fork 分流随 spec 进 spawnBackground）');
  forkDispatch(stub, { spec: 'brief', label: 'L2' });
  assert.equal(calls[1]!.input.external, undefined, '缺席=内建 fork（零字段）');
  forkDispatch(stub, { spec: 'brief', label: 'L3', external: null } as never);
  assert.equal(calls[2]!.input.external, undefined, 'null 字面=缺席（normalizeSpawnInput 同缝归一）');
  assert.equal(calls[0]!.opts?.clean, true, 'external 分派与普通 forkDispatch 同走 clean 通道');
  forkDispatch(stub, { spec: 'brief', label: 'L4', timeoutMs: 60000 });
  assert.equal(calls[3]!.input.timeoutMs, 60000, 'timeoutMs 穿参进 spawnBackground');
});

test('dispatch_task schema：external 属性（string|null 联合）进 required 数组尾——strict function calling 口径', () => {
  const stub = {
    validateSpawnInput: (): void => {},
    spawnBackground: (): never => { throw new Error('must not spawn'); },
  } as unknown as SubagentRunner;
  const tool = makeDispatchTool(stub);
  const params = (tool.parameters ?? {}) as { required?: string[]; properties: Record<string, { type?: unknown; description?: string }> };
  assert.ok(params.required!.includes('external'), 'external 进 required（可选项 null 联合进 required）');
  assert.ok(params.required!.includes('timeoutMs'), 'timeoutMs 进 required');
  assert.deepEqual(params.properties.timeoutMs?.type, ['number', 'null'], 'timeoutMs 为 number|null 联合');
  assert.ok(params.required!.includes('sessionOptions'));
  assert.equal(params.required![params.required!.length - 1], 'sessionOptions', 'sessionOptions 追加在 required 数组尾');
  assert.deepEqual(params.properties.external?.type, ['string', 'null'], 'external 为 string|null 联合');
  assert.match(params.properties.external!.description!, /it receives ONLY the spec/, '描述与 spawn 同款语义（简报即全部上下文）');
});

test('并发上限早退:不发射任何 delegation 事件(未 started 即退)', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sunshinex-del-lim-'));
  try {
    const events: SessionEvent[] = [];
    const model = new ScriptedAdapter([]);
    const runner = assemble(model, events, tmp);
    // 直接用非法入参走早退路径(INVALID_ARG 在 label 消歧前返回)
    const r = await runner.runSubagent({ prompt: '' , agent_id: 'no-such-agent' } as never, { budget: { maxSteps: 1 } });
    assert.equal(r.ok, false);
    assert.equal(events.filter((e) => e.type.startsWith('delegation-')).length, 0);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
