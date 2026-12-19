import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { Reactor, ReactorDeps } from './reactor';
import { SubagentBudget, SubagentRunner } from './subagent';
import { ModelAdapter, ScriptedAdapter, UsageHooks } from '../model/adapter';
import type { ChatRequest, ChatResult } from '../types';
import { ContextManager } from './context';
import { FileStore } from '../storage/adapter';
import { SafetyChain } from './security/chain';
import { SecurityGuard } from './security/guard';
import { PolicyEngine } from './security/policy';
import { ProcessSandbox } from './security/sandbox';
import { ToolRegistry } from './tools';
import { builtinTools } from './tools/builtin';

/** 测试装配：真实安全链 / 注册表 / 上下文 + 注入适配器（对齐 reactor.test.ts 样板） */
function makeDeps(tmp: string, model: ReactorDeps['model']): ReactorDeps {
  const safety = new SafetyChain(new SecurityGuard(new PolicyEngine(), 'acceptEdits'), new ProcessSandbox(), tmp);
  const registry = new ToolRegistry();
  for (const t of builtinTools(safety, tmp)) registry.register(t);
  return { safety, registry, context: new ContextManager(tmp, new FileStore(tmp)), model };
}

const CALL = '{"tool":"glob","input":{"pattern":"*"},"done":false}';
const DONE = '{"done":true,"reply":"好了"}';

/** 用量适配器：脚本回放 + 固定 token 用量回传（tokenCap 是累计量纲，判定依赖真实 usage 流动而非夹具恒零） */
class UsageAdapter implements ModelAdapter {
  readonly provider = 'usage-scripted';
  constructor(private inner: ModelAdapter, private perCall: number) {}
  async chat(req: ChatRequest, hooks?: UsageHooks): Promise<ChatResult> {
    hooks?.onUsage?.(this.perCall);
    return this.inner.chat(req);
  }
}

function withTmp(fn: (tmp: string) => Promise<void>): Promise<void> {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sunshinex-guard-'));
  return fn(tmp).finally(() => fs.rmSync(tmp, { recursive: true, force: true }));
}

test('Reactor：步数上限耗尽 → done=false 且 stopReason=max-steps', async () => {
  await withTmp(async (tmp) => {
    const r = await new Reactor(makeDeps(tmp, new ScriptedAdapter([CALL, CALL, CALL]))).run(
      { goal: '一直调工具' },
      { maxSteps: 2 },
    );
    assert.equal(r.done, false);
    assert.equal(r.stopReason, 'max-steps');
    assert.equal(new Set(r.steps.map((s) => s.step)).size, 2, '步数上限 2 应恰好跑 2 模型轮（chat 面一轮多条链行）');
  });
});

test('Reactor：deadline 已过 → 一步都不跑即收敛', async () => {
  await withTmp(async (tmp) => {
    const r = await new Reactor(makeDeps(tmp, new ScriptedAdapter([DONE]))).run(
      { goal: '来不及了' },
      { deadlineAt: Date.now() - 1 },
    );
    assert.equal(r.done, false);
    assert.equal(r.stopReason, 'deadline');
    assert.equal(r.steps.length, 0);
  });
});

test('Reactor：tokenCap=0 → 立即按预算收敛（累计量纲，与窗口 budget 无关）', async () => {
  await withTmp(async (tmp) => {
    const r = await new Reactor(makeDeps(tmp, new ScriptedAdapter([DONE]))).run(
      { goal: '预算为零' },
      { tokenCap: 0 },
    );
    assert.equal(r.done, false);
    assert.equal(r.stopReason, 'budget');
    assert.equal(r.steps.length, 0);
  });
});

test('Reactor：正量用量累计触达 tokenCap（D7 对照：换回忽略 usage 的实现必红）', async () => {
  await withTmp(async (tmp) => {
    const model = new UsageAdapter(new ScriptedAdapter([CALL, DONE]), 1);
    const r = await new Reactor(makeDeps(tmp, model)).run(
      { goal: '每步 1 token' },
      { tokenCap: 1 },
    );
    assert.equal(r.done, false);
    assert.equal(r.stopReason, 'budget');
    assert.equal(new Set(r.steps.map((s) => s.step)).size, 1, '第 1 轮用满 1 token 后，第 2 轮前按预算收敛（链行按轮步号去重计）');
  });
});

test('Reactor：未给 tokenCap 时窗口 budget 不构成硬停（收于 max-steps）', async () => {
  await withTmp(async (tmp) => {
    const r = await new Reactor(makeDeps(tmp, new ScriptedAdapter([CALL, CALL, CALL]))).run(
      { goal: '调两次工具后被步数拦住' },
      { maxSteps: 2, budget: { total: 200_000, reserve: 40_000, summaryTokenBudget: 20_000, rereadTokenBudget: 20_000 } },
    );
    assert.equal(r.stopReason, 'max-steps', '窗口预算不得冒名顶替为累计硬停');
  });
});

test('Reactor：模型抛错 → stopReason=model-error 且不抛给调用方', async () => {
  await withTmp(async (tmp) => {
    const boom = {
      provider: 'boom',
      async chat(): Promise<ChatResult> {
        throw new Error('模型挂了');
      },
    };
    const r = await new Reactor(makeDeps(tmp, boom)).run({ goal: '触发模型失败' }, { maxSteps: 3 });
    assert.equal(r.done, false);
    assert.equal(r.stopReason, 'model-error');
    // 2026-10-22 用户裁定:模型失败只走 error 事件行,错误文案不再当 reply 双显正文
    assert.equal(r.reply, undefined);
  });
});

/** 假 runner：只接 attachParent 闭包（run 期间仅触 attach/detach 两点），捕获 spawn 预算源供断言 */
function fakeRunner() {
  let captured: (() => SubagentBudget) | undefined;
  const runner = {
    attachParent: (fn: () => SubagentBudget) => {
      captured = fn;
    },
    detachParent: () => {},
  } as unknown as SubagentRunner;
  return {
    runner,
    budget: () => {
      if (captured === undefined) throw new Error('attachParent 未被调用');
      return captured();
    },
  };
}

test('Reactor spawn 预算源：子智能体 token 硬顶与父级剩余解耦——env 未设不下发，env 设置下发独享值', async () => {
  await withTmp(async (tmp) => {
    delete process.env.SUNSHINEX_SUBAGENT_TOKEN_CAP;
    const a = fakeRunner();
    // 父级自身 tokenCap=5 在场：旧形态把剩余快照下发给子智能体，新形态必须原样不下发
    const ra = await new Reactor({ ...makeDeps(tmp, new ScriptedAdapter([DONE])), runner: a.runner }).run(
      { goal: 'env 未设' },
      { tokenCap: 5 },
    );
    assert.equal(ra.done, true);
    assert.equal(a.budget().tokenCap, undefined, 'env 未设 → 子智能体无 token 硬顶（父级剩余不贯通）');

    process.env.SUNSHINEX_SUBAGENT_TOKEN_CAP = '777';
    try {
      const b = fakeRunner();
      const rb = await new Reactor({ ...makeDeps(tmp, new ScriptedAdapter([DONE])), runner: b.runner }).run(
        { goal: 'env 已设' },
        { tokenCap: 5 },
      );
      assert.equal(rb.done, true);
      assert.equal(b.budget().tokenCap, 777, 'env 设置 → 子智能体拿独享硬顶（非父级剩余换算）');
    } finally {
      delete process.env.SUNSHINEX_SUBAGENT_TOKEN_CAP;
    }
  });
});
