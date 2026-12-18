/** 子智能体模型/思考强度覆写（settings.subagentModel / subagentReasoningEffort）：
 *  - 缺省（两键均空）跟随主对话：父对话模型 + 父对话显式强度（无显式则继承父模型缺省档）
 *  - 覆写存在时子智能体独立使用；模型覆写经 Harness 注入的 ModelSwitcher 解析
 *  - 未知模型 id 回退主对话模型（不中断分派） */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { ChatRequest, ChatResult, ReasoningEffort } from '../types';
import type { ModelAdapter } from '../model/adapter';
import { ModelSwitcher } from '../model/catalog';
import type { ModelChoice } from '../config/providers';
import { ScriptedAdapter } from '../model/adapter';
import { Harness } from './index';
import { AgentRegistry, SubagentRunner } from './subagent';
import { SafetyChain } from './security/chain';
import { SecurityGuard } from './security/guard';
import { PolicyEngine } from './security/policy';
import { ProcessSandbox } from './security/sandbox';
import { ContextManager } from './context';
import { FileStore } from '../storage/adapter';
import { ToolRegistry } from './tools';
import { builtinTools } from './tools/builtin';

class RecordingAdapter implements ModelAdapter {
  readonly provider = 'recording';
  readonly requests: Array<{ effort?: ReasoningEffort }> = [];
  constructor(readonly label: string, private readonly defaultEffort?: ReasoningEffort) {}
  async chat(req: ChatRequest): Promise<ChatResult> {
    this.requests.push(req.effort !== undefined ? { effort: req.effort } : {});
    return { finish: 'stop', content: `${this.label} done`, toolCalls: [] };
  }
  resolveEffort(): ReasoningEffort | undefined {
    return this.defaultEffort;
  }
}

function withEnv<T>(vars: { model?: string; effort?: string }, fn: () => Promise<T> | T): Promise<T> {
  const prevModel = process.env.SUNSHINEX_SUBAGENT_MODEL;
  const prevEffort = process.env.SUNSHINEX_SUBAGENT_REASONING_EFFORT;
  if (vars.model === undefined) delete process.env.SUNSHINEX_SUBAGENT_MODEL;
  else process.env.SUNSHINEX_SUBAGENT_MODEL = vars.model;
  if (vars.effort === undefined) delete process.env.SUNSHINEX_SUBAGENT_REASONING_EFFORT;
  else process.env.SUNSHINEX_SUBAGENT_REASONING_EFFORT = vars.effort;
  const restore = (): void => {
    if (prevModel === undefined) delete process.env.SUNSHINEX_SUBAGENT_MODEL;
    else process.env.SUNSHINEX_SUBAGENT_MODEL = prevModel;
    if (prevEffort === undefined) delete process.env.SUNSHINEX_SUBAGENT_REASONING_EFFORT;
    else process.env.SUNSHINEX_SUBAGENT_REASONING_EFFORT = prevEffort;
  };
  try {
    const r = fn();
    return Promise.resolve(r).finally(restore);
  } catch (e) {
    restore();
    throw e;
  }
}

function makeRunner(
  tmp: string,
  defaultModel: ModelAdapter,
  opts?: { resolveSubagentModel?: (id: string) => ModelAdapter | undefined },
): SubagentRunner {
  const store = new FileStore(path.join(tmp, '.data'));
  const safety = new SafetyChain(new SecurityGuard(new PolicyEngine(), 'full-access'), new ProcessSandbox(), tmp);
  const registry = new ToolRegistry();
  for (const t of builtinTools(safety, tmp)) registry.register(t);
  const context = new ContextManager(tmp, store);
  const agents = new AgentRegistry();
  agents.registerBuiltins();
  return new SubagentRunner(
    {
      registry,
      safety,
      context,
      model: defaultModel,
      ...(opts?.resolveSubagentModel !== undefined ? { resolveSubagentModel: opts.resolveSubagentModel } : {}),
    },
    agents,
  );
}

test('子智能体默认跟随主对话：继承父模型与父显式思考强度', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sx-submodel-default-'));
  try {
    await withEnv({}, async () => {
      const parent = new RecordingAdapter('parent');
      const fallback = new RecordingAdapter('fallback');
      const runner = makeRunner(tmp, fallback);
      runner.attachParent(() => ({ maxSteps: 4 }), undefined, { model: parent, effort: 'high' });
      const r = await runner.runSubagent({ prompt: 'do work', label: 'w' });
      assert.equal(r.ok, true);
      assert.equal(parent.requests.length, 1, '默认使用主对话模型');
      assert.equal(parent.requests[0]!.effort, 'high', '默认继承主对话显式思考强度');
      assert.equal(fallback.requests.length, 0, '回退模型不被使用');
    });
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('子智能体默认跟随主对话：父未显式设强度时继承父模型缺省档', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sx-submodel-parent-default-'));
  try {
    await withEnv({}, async () => {
      const parent = new RecordingAdapter('parent', 'low');
      const runner = makeRunner(tmp, new RecordingAdapter('fallback'));
      runner.attachParent(() => ({ maxSteps: 4 }), undefined, { model: parent });
      const r = await runner.runSubagent({ prompt: 'do work', label: 'w' });
      assert.equal(r.ok, true);
      assert.equal(parent.requests.length, 1);
      assert.equal(parent.requests[0]!.effort, 'low', '继承父模型缺省思考强度');
    });
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('子智能体覆写模型与思考强度：独立于主对话生效', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sx-submodel-override-'));
  try {
    await withEnv({ model: 'alt/m2', effort: 'xhigh' }, async () => {
      const parent = new RecordingAdapter('parent');
      const alt = new RecordingAdapter('alt');
      const runner = makeRunner(tmp, new RecordingAdapter('fallback'), {
        resolveSubagentModel: (id) => (id === 'alt/m2' ? alt : undefined),
      });
      runner.attachParent(() => ({ maxSteps: 4 }), undefined, { model: parent, effort: 'low' });
      const r = await runner.runSubagent({ prompt: 'do work', label: 'w' });
      assert.equal(r.ok, true);
      assert.equal(parent.requests.length, 0, '主对话模型不被调用');
      assert.equal(alt.requests.length, 1, '覆写模型被调用');
      assert.equal(alt.requests[0]!.effort, 'xhigh', '覆写思考强度生效');
    });
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('仅覆写模型：思考强度仍跟随主对话显式强度', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sx-submodel-model-only-'));
  try {
    await withEnv({ model: 'alt/m2' }, async () => {
      const parent = new RecordingAdapter('parent');
      const alt = new RecordingAdapter('alt');
      const runner = makeRunner(tmp, new RecordingAdapter('fallback'), {
        resolveSubagentModel: (id) => (id === 'alt/m2' ? alt : undefined),
      });
      runner.attachParent(() => ({ maxSteps: 4 }), undefined, { model: parent, effort: 'low' });
      const r = await runner.runSubagent({ prompt: 'do work', label: 'w' });
      assert.equal(r.ok, true);
      assert.equal(alt.requests.length, 1);
      assert.equal(alt.requests[0]!.effort, 'low', '未覆写强度 → 继承主对话强度');
      assert.equal(parent.requests.length, 0);
    });
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('仅覆写思考强度：模型仍跟随主对话', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sx-submodel-effort-only-'));
  try {
    await withEnv({ effort: 'max' }, async () => {
      const parent = new RecordingAdapter('parent');
      const runner = makeRunner(tmp, new RecordingAdapter('fallback'));
      runner.attachParent(() => ({ maxSteps: 4 }), undefined, { model: parent, effort: 'low' });
      const r = await runner.runSubagent({ prompt: 'do work', label: 'w' });
      assert.equal(r.ok, true);
      assert.equal(parent.requests.length, 1, '模型跟随主对话');
      assert.equal(parent.requests[0]!.effort, 'max', '覆写强度生效');
    });
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('Harness 自动以 ModelSwitcher.adapterFor 解析 subagentModel', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sx-submodel-harness-'));
  try {
    await withEnv({ model: 'alt/m2', effort: 'high' }, async () => {
      const built: RecordingAdapter[] = [];
      const choices: ModelChoice[] = [
        { id: 'alt/m2', provider: 'alt', model: 'm2', baseUrl: 'https://example.invalid/v1' },
      ];
      class TestSwitcher extends ModelSwitcher {
        protected buildAdapter(choice: ModelChoice): ModelAdapter {
          const a = new RecordingAdapter(choice.id);
          built.push(a);
          return a;
        }
      }
      const main = new ScriptedAdapter([
        JSON.stringify({ tool: 'spawn', input: { prompt: '子任务', label: 'w' } }),
        JSON.stringify({ done: true, reply: '主链完成' }),
      ]);
      const switcher = new TestSwitcher({ choices, default: main });
      const h = new Harness({ root: tmp, mode: 'full-access', model: switcher, learnSkills: false });
      const r = await h.reactor.run({ goal: '主任务' }, { maxSteps: 4 });
      assert.equal(r.done, true);
      const alt = built.find((a) => a.label === 'alt/m2');
      assert.ok(alt !== undefined, 'ModelSwitcher 已为 choices 构建适配器');
      assert.equal(alt!.requests.length, 1, '子智能体经 Harness 自动解析的切换器适配器运行');
      assert.equal(alt!.requests[0]!.effort, 'high', '子智能体思考强度覆写生效');
    });
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
