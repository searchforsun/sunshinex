import { textReplyToChatFace } from '../model/chat-stub';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { Harness } from './index';
import { CodedToolError, ToolRegistry } from './tools';
import { ScriptedAdapter } from '../model/adapter';
import type { ModelAdapter } from '../model/adapter';
import { AgentRegistry, forkDispatch, makeDispatchTool, makeSpawnTool, normalizeSpawnInput, SubagentRunner } from './subagent';
import { WAKE_HINT } from './tasks';
import type { ModelTier, SubagentSpawnInput } from '../types';
import { builtinTools } from './tools/builtin';
import { SafetyChain } from './security/chain';
import { SecurityGuard } from './security/guard';
import { PolicyEngine } from './security/policy';
import { ProcessSandbox } from './security/sandbox';
import { ContextManager } from './context';
import { FileStore } from '../storage/adapter';
import type { ExternalAgentRunner, ExternalRunRequest } from './external-agents/runner';
import type { ExternalAgentSpec } from '../config/external-agents';
import { ok, type Result } from '../result';

const SPAWN_ENVELOPE = JSON.stringify({ tool: 'spawn', input: { prompt: '子任务：产出报告', label: 'w' } });

test('spawn 端到端：同步报告 = 该轮工具观察，Runner 结论行入主链（full-access）', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sunshinex-spawn-e2e-'));
  try {
    const model = new ScriptedAdapter([
      SPAWN_ENVELOPE,
      JSON.stringify({ done: true, reply: '子任务报告' }),
      JSON.stringify({ done: true, reply: '主链完成' }),
    ]);
    const h = new Harness({ root: tmp, mode: 'full-access', model, learnSkills: false });
    const r = await h.reactor.run({ goal: '主任务' }, { maxSteps: 5 });
    assert.equal(r.done, true);
    const spawnResultRow = r.steps.find((s) => s.action === 'tool-result' && s.observation.includes('子任务报告'));
    assert.ok(spawnResultRow, 'spawn 报告应作为该轮观察回流（role:tool 配对面）');
    const chain = h.context.chainView();
    assert.ok(
      chain.some((s) => s.action === 'node' && s.observation.startsWith('[w] ') && s.observation.includes('子任务报告')),
      `Runner 终态应回写一行 [label] 结论行，实际链：${JSON.stringify(chain)}`,
    );
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('spawn 免审批：acceptEdits 模式不弹审批卡照常派生（asker 零调用；子面无 spawn 防递归）', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sunshinex-spawn-acceptedits-'));
  try {
    const model = new ScriptedAdapter([
      SPAWN_ENVELOPE,
      JSON.stringify({ done: true, reply: '子任务报告' }),
      JSON.stringify({ done: true, reply: '主链完成' }),
    ]);
    const h = new Harness({ root: tmp, mode: 'acceptEdits', model, learnSkills: false });
    let asks = 0;
    h.security.setAsker(async () => {
      asks++;
      return 'deny';
    });
    const r = await h.reactor.run({ goal: '主任务' }, { maxSteps: 5 });
    assert.equal(r.done, true, 'acceptEdits 下 spawn 免审批应照常完成');
    assert.equal(asks, 0, 'asker 不得被调用（spawn 无直接 IO 副作用）');
    // 子智能体工具面收口：Runner 子面恒无 spawn（Task 3 deriveChildRegistry 已测）；此处验证主链面 spawn 存在
    assert.ok(h.tools.has('spawn'), '主链工具面持有 spawn');
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('read-only 模式：spawn 被只读闸门拦截（子智能体可产生写副作用，不属于只读面）', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sunshinex-spawn-readonly-'));
  try {
    const h = new Harness({ root: tmp, mode: 'read-only', model: new ScriptedAdapter([]), learnSkills: false });
    const r = await h.tools.execute('spawn', { prompt: 'x' }, h.safety);
    assert.ok(!r.ok && r.error.code === 'COMMAND_DENIED', `read-only 模式应拒绝 spawn，实际 ${JSON.stringify(r)}`);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('spawn 输入校验：双缺 INVALID_ARG / background 两段式开通（D6）/ tools 未知名 INVALID_ARG', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sunshinex-spawn-args-'));
  try {
    const h = new Harness({ root: tmp, mode: 'full-access', model: new ScriptedAdapter([]), learnSkills: false });
    const spawn = h.tools.get('spawn');
    assert.ok(spawn, 'spawn 应已注册');
    await assert.rejects(
      spawn!.executor({}),
      (e: unknown) => e instanceof CodedToolError && e.code === 'INVALID_ARG',
    );
    // 名称必传(2026-12-17 用户裁定):缺名/null/空白即 INVALID_ARG,不做兜底
    await assert.rejects(
      spawn!.executor({ prompt: 'x' }),
      (e: unknown) => e instanceof CodedToolError && e.code === 'INVALID_ARG' && /label is required/.test(e.message),
      '缺 label 拒',
    );
    await assert.rejects(
      spawn!.executor({ prompt: 'x', label: null }),
      (e: unknown) => e instanceof CodedToolError && e.code === 'INVALID_ARG' && /label is required/.test(e.message),
      'null label 拒',
    );
    await assert.rejects(
      spawn!.executor({ prompt: 'x', label: '   ' }),
      (e: unknown) => e instanceof CodedToolError && e.code === 'INVALID_ARG' && /label is required/.test(e.message),
      '空白 label 拒',
    );
    // T2 起 background:true 走两段式（规格 D6）：不再 NOT_SUPPORTED，改为立即返回任务回执
    const bg = (await spawn!.executor({ prompt: 'x', label: 'x', background: true })) as { stdout: string };
    assert.match(bg.stdout, /^\S+ started in background/, '两段式立即返回任务回执（动态 id：业务-时间-随机方言；2026-11-17 根治裸 id 起头+携任务名）');
    // 2026-11-14 spawn tools 口封闭:模型传 tools 亦被 normalize 剥除(不校验不生效)
    const narrowed = (await spawn!.executor({ prompt: 'x', label: 'x', tools: ['ghost'] })) as { stdout: string };
    assert.ok(narrowed.stdout.length > 0, 'tools 幽灵名不再 INVALID_ARG——参数已从模型面撤除,归一即剥');
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('同轮 8 个 spawn 并行：批上限与并发上限同量级对齐，8 个全部完成（护栏零误伤）', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sunshinex-spawn-conc-'));
  try {
    let gateResolve!: () => void;
    const gate = new Promise<void>((res) => {
      gateResolve = res;
    });
    let calls = 0;
    const model: ModelAdapter = {
      provider: 'probe',
      chat: textReplyToChatFace(async () => {
        calls++;
        if (calls === 1) {
          return JSON.stringify({
            tools: [1, 2, 3, 4, 5, 6, 7, 8].map((i) => ({ tool: 'spawn', input: { prompt: `p${i}`, label: 'w' } })),
            done: false,
          });
        }
        if (calls <= 9) {
          await gate;
          return JSON.stringify({ done: true, reply: '子完成' });
        }
        return JSON.stringify({ done: true, reply: '主链完成' });
      }),
    } as ModelAdapter;
    const h = new Harness({ root: tmp, mode: 'full-access', model, learnSkills: false });
    const runP = h.reactor.run({ goal: '主任务' }, { maxSteps: 5 });
    // 确定性等待：等主链 1 帧 + 8 个子智能体全部进入挂起（calls>=9）再放闸，替代固定 50ms 在高并发下的竞态窗口
    for (let i = 0; i < 200 && calls < 9; i++) await new Promise((res) => setTimeout(res, 10));
    gateResolve();
    const r = await runP;
    const obs = r.steps.map((s) => s.observation).join('\n');
    assert.ok(r.steps.some((s) => (s.action ?? '').includes('spawn') || s.observation.includes('spawn')), '并行 spawn 步应存在');
    assert.equal((obs.match(/子完成/g) ?? []).length, 8, '8 个并发子智能体应全部正常完成（上限提升后批内不触顶）');
    assert.ok(!/limit reached|已达上限/.test(obs), '批上限 8 = 并发上限 8，同量级下护栏不误伤');
    // 第 9 个并发的拒绝路径由 runner 缝专项用例锁定（subagent.test.ts 并发护栏），reactor 单批无法超过批上限 8
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

// ── sunx 工具面（2026-11-15 P1 Task 3）：dispatch_task 分派即返回（spawn 家族同缝，恒后台两段式）──

test('dispatch_task executor：spec→spawnBackground 带 tier 覆盖透传；回执含 taskId 与 wakeHint；双缺 INVALID_ARG；schema 无 tools 参数', async () => {
  const calls: Array<{ input: SubagentSpawnInput; opts?: { tier?: ModelTier } }> = [];
  const stub = {
    validateSpawnInput: (raw: SubagentSpawnInput): void => {
      const i = normalizeSpawnInput(raw);
      if (!i.agent_id && !i.prompt) throw new CodedToolError('INVALID_ARG', 'agent_id and prompt are both missing');
    },
    spawnBackground: (input: SubagentSpawnInput, opts?: { tier?: ModelTier }) => {
      calls.push({ input, ...(opts !== undefined ? { opts } : {}) });
      return { taskId: 'task-x-ts01-ab12', outputFilePath: path.join('tmp', 'x.log'), wakeHint: WAKE_HINT };
    },
  } as unknown as SubagentRunner;
  const tool = makeDispatchTool(stub);
  assert.equal(tool.name, 'dispatch_task', '工具名单点：dispatch_task');
  // spawn tools 口已封闭（2026-11-14 裁定）：分派工具不携带 tools 参数（模型面无工具清单分叉口）
  const props = (tool.parameters?.properties ?? {}) as Record<string, unknown>;
  assert.equal(
    props.tools,
    undefined,
    'dispatch_task schema 不得有 tools 参数（spawn tools 口封闭）',
  );
  assert.equal((props.label as { type?: unknown }).type, 'string', 'dispatch_task label 为非空联合外的必传 string');
  const r = await tool.executor({ spec: 'do the thing with acceptance', agent_id: null, label: 'w', tier: 'large', isolation: null });
  assert.equal(calls.length, 1, '分派即返回：恰一次 spawnBackground');
  assert.equal(calls[0]!.input.prompt, 'do the thing with acceptance', 'spec 承载自包含简报');
  assert.equal(calls[0]!.input.agent_id, undefined, 'JSON null 归一为缺席（normalizeSpawnInput 同缝）');
  assert.equal(calls[0]!.opts?.tier, 'large', 'tier 覆盖透传 spawnBackground');
  assert.match(r.stdout, /^task-x-ts01-ab12 started in background /, '回执与 spawn 后台分支同形：<id> started in background — <名> (output: <path>)（2026-11-17 根治:裸 id+携任务名）');
  assert.ok(r.stdout.includes('You need not wait for it'), '回执尾追 wakeHint（收轮等唤醒）');
  // tier 缺席（null/字面缺）→ 不覆盖（继承会话档）
  await tool.executor({ spec: 'second', label: 'w2', tier: null });
  assert.equal(calls[1]!.opts?.tier, undefined, 'tier=null 归一缺席，零覆盖');
  // 双缺（spec 与 agent_id 均缺）→ INVALID_ARG fail-fast
  await assert.rejects(
    tool.executor({ spec: null, agent_id: null }),
    (e: unknown) => e instanceof CodedToolError && e.code === 'INVALID_ARG',
  );
  // 缺名/null 名 → INVALID_ARG（标签必传，无兼容回退）
  await assert.rejects(
    tool.executor({ spec: 's', label: null }),
    (e: unknown) => e instanceof CodedToolError && e.code === 'INVALID_ARG' && /label is required/.test(e.message),
  );
  await assert.rejects(
    tool.executor({ spec: 's' }),
    (e: unknown) => e instanceof CodedToolError && e.code === 'INVALID_ARG' && /label is required/.test(e.message),
  );
});

test('forkDispatch 名称必传：内部调用缺名/空白 label 即 INVALID_ARG（不落 spawnBackground）', () => {
  let spawned = false;
  const stub = {
    validateSpawnInput: (): void => {},
    spawnBackground: (): never => { spawned = true; throw new Error('must not spawn'); },
  } as unknown as SubagentRunner;
  assert.throws(
    () => forkDispatch(stub, { spec: 'x' } as never),
    (e: unknown) => e instanceof CodedToolError && e.code === 'INVALID_ARG' && /label is required/.test(e.message),
    '缺 label 内部调用拒',
  );
  assert.throws(
    () => forkDispatch(stub, { spec: 'x', label: '   ' }),
    (e: unknown) => e instanceof CodedToolError && e.code === 'INVALID_ARG' && /label is required/.test(e.message),
    '空白 label 内部调用拒',
  );
  assert.equal(spawned, false, '拒绝先于 spawnBackground');
});

/* ---------- external 分流（外置智能体 spec §5：零 fork、简报即全部上下文）测试脚手架 ---------- */

const EXT_CODEX: ExternalAgentSpec = { id: 'codex', name: 'Codex', transport: 'cli', command: 'codex', args: ['exec', '--json', '-'], dialect: 'codex-jsonl', enabled: true };

/** 外置 runner fake 形态（brief 同款）：run/resolve/enabledIds 三件，Result 域同形直返 */
type FakeExternalRunner = {
  resolve?: (id: string) => ExternalAgentSpec | undefined;
  enabledIds?: () => string[];
  run?: (req: ExternalRunRequest) => Promise<Result<{ reply: string; tokens: number }>>;
};

interface ExtHarness {
  tmp: string;
  safety: SafetyChain;
  registry: ToolRegistry;
  context: ContextManager;
  makeRunner(ext: FakeExternalRunner, opts?: { root?: string; onEvent?: (e: unknown) => void }): SubagentRunner;
}

function makeExtHarness(tmp: string): ExtHarness {
  const store = new FileStore(path.join(tmp, '.data'));
  const safety = new SafetyChain(new SecurityGuard(new PolicyEngine(), 'full-access'), new ProcessSandbox(), tmp);
  const registry = new ToolRegistry();
  for (const t of builtinTools(safety, tmp)) registry.register(t);
  const context = new ContextManager(tmp, store);
  const reg = new AgentRegistry();
  reg.registerBuiltins();
  return {
    tmp,
    safety,
    registry,
    context,
    makeRunner: (ext, opts) => {
      const runner = new SubagentRunner(
        {
          registry,
          safety,
          context,
          model: new ScriptedAdapter([]),
          ...(opts?.root !== undefined ? { root: opts.root } : {}),
          ...(opts?.onEvent !== undefined ? { onEvent: opts.onEvent as never } : {}),
          externalRunner: ext as unknown as ExternalAgentRunner,
        },
        reg,
      );
      runner.attachParent(() => ({ maxSteps: 10 }));
      return runner;
    },
  };
}

/** registry.derive 计数剥点：外置分流必须零 fork——派生子注册表一旦发生即被点名 */
function spyDerive(registry: ToolRegistry): { calls(): number } {
  let n = 0;
  const orig = registry.derive.bind(registry);
  (registry as { derive: unknown }).derive = (...args: Parameters<ToolRegistry['derive']>) => {
    n++;
    return orig(...args);
  };
  return { calls: () => n };
}

test('external 分流:不建种子历史(registry.derive 零调用),回写走外部 runner', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sunshinex-spawn-ext-'));
  try {
    const h = makeExtHarness(tmp);
    const deriveSpy = spyDerive(h.registry);
    const calls: ExternalRunRequest[] = [];
    const runner = h.makeRunner(
      {
        resolve: (id: string) => (id === 'codex' ? EXT_CODEX : undefined),
        enabledIds: () => ['codex'],
        run: async (req: ExternalRunRequest) => {
          calls.push(req);
          return ok({ reply: 'ext-done', tokens: 5 });
        },
      },
      { root: h.tmp },
    );
    const before = Date.now();
    const r = await runner.runSubagent({ external: 'codex', prompt: 'brief text', label: 'L' } as SubagentSpawnInput, { budget: { maxSteps: 10 } });
    assert.equal(r.ok, true, `外置分流应成功：${JSON.stringify(r)}`);
    assert.deepEqual(r.ok ? r.value : null, { reply: 'ext-done', tokens: 5 });
    assert.equal(calls.length, 1, '恰一次外部 runner 调用');
    assert.equal(calls[0]!.id, 'codex');
    assert.equal(calls[0]!.prompt, 'brief text', '简报原文直投（零快照零包装）');
    assert.equal(calls[0]!.label, 'L');
    assert.equal(calls[0]!.cwd, h.tmp, 'cwd 取装配根（deps.root）');
    assert.equal(calls[0]!.signal, undefined, '缺省零信号透传');
    assert.equal(calls[0]!.onEvent, undefined, '缺省零事件透传');
    assert.ok(calls[0]!.deadlineAt >= before + 30 * 60_000 - 200, 'deadline 缺省回退 now+30min（长任务缺省量级）');
    assert.equal(deriveSpy.calls(), 0, '零 fork:子注册表派生不得发生');
    assert.equal(h.context.chainView().length, 0, '外置分流零主链写入（私有步骤不回链）');
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('external 分流:signal/onEvent 透传;deadline 显式预算优先', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sunshinex-spawn-ext-passthru-'));
  try {
    const h = makeExtHarness(tmp);
    const calls: ExternalRunRequest[] = [];
    const seenEvents: unknown[] = [];
    const ac = new AbortController();
    const runner = h.makeRunner(
      {
        resolve: () => EXT_CODEX,
        run: async (req: ExternalRunRequest) => {
          calls.push(req);
          return ok({ reply: 'x', tokens: 0 });
        },
      },
      { onEvent: (e) => seenEvents.push(e) },
    );
    await runner.runSubagent(
      { external: 'codex', prompt: 'p', label: 'L' } as SubagentSpawnInput,
      { budget: { maxSteps: 10, deadlineAt: 12345 }, signal: ac.signal },
    );
    assert.equal(calls[0]!.deadlineAt, 12345, '显式预算 deadline 优先于 30min 缺省');
    assert.equal(calls[0]!.signal, ac.signal, '父中断信号透传');
    assert.equal(typeof calls[0]!.onEvent, 'function', 'deps.onEvent 在场即透传（方言翻译事件出口）');
    assert.ok(seenEvents.length === 0, '透传的是出口引用，外部 runner 未发事件则主链零事件');
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('external+agent_id:角色框定拼简报首行(prompt=roleLine+空行+taskLine)', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sunshinex-spawn-ext-role-'));
  try {
    const h = makeExtHarness(tmp);
    const calls: ExternalRunRequest[] = [];
    const runner = h.makeRunner({
      resolve: () => EXT_CODEX,
      run: async (req: ExternalRunRequest) => {
        calls.push(req);
        return ok({ reply: 'x', tokens: 0 });
      },
    });
    const r = await runner.runSubagent({ external: 'codex', agent_id: 'reviewer', prompt: 'brief text', label: 'L' } as SubagentSpawnInput, { budget: { maxSteps: 10 } });
    assert.equal(r.ok, true);
    assert.ok(
      calls[0]!.prompt.startsWith('Your role: Reviewer (reviewer); duties: convention, logic and security review'),
      `框定行拼简报首行，实际：${calls[0]!.prompt}`,
    );
    assert.ok(calls[0]!.prompt.includes('\n\nbrief text'), '框定行与简报以空行分隔');
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('校验:external+resume / 未知 id / 禁用 id 各 INVALID_ARG(未知列可用清单;决议经 runner.resolve 实时读盘)', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sunshinex-spawn-ext-validate-'));
  try {
    const h = makeExtHarness(tmp);
    // 实时读盘形态：resolve 闭包持可变清单（同 runner.test 实时决议口径）——禁用 id 剔出启用清单即当未知
    let enabled = true;
    const runner = h.makeRunner({
      resolve: (id: string) => (id === 'codex' && enabled ? EXT_CODEX : undefined),
      enabledIds: () => (enabled ? ['codex'] : []),
    });
    assert.throws(
      () => runner.validateSpawnInput({ prompt: 'x', label: 'x', external: 'codex', resume: 'w' } as SubagentSpawnInput),
      (e: unknown) => e instanceof CodedToolError && e.code === 'INVALID_ARG' && /external subagents do not support resume/.test(e.message),
      'external+resume 拒（外置进程无状态，无续跑面）',
    );
    assert.throws(
      () => runner.validateSpawnInput({ prompt: 'x', label: 'x', external: 'ghost' } as SubagentSpawnInput),
      (e: unknown) => e instanceof CodedToolError && e.code === 'INVALID_ARG' && /unknown external agent "ghost"; configured: codex/.test(e.message),
      '未知 id 拒并列可用清单',
    );
    enabled = false; // 禁用后实时读盘：同 id 立即当未知
    assert.throws(
      () => runner.validateSpawnInput({ prompt: 'x', label: 'x', external: 'codex' } as SubagentSpawnInput),
      (e: unknown) => e instanceof CodedToolError && e.code === 'INVALID_ARG' && /unknown external agent "codex"; configured: \(none\)/.test(e.message),
      '禁用 id 当未知（enabled 过滤 + 空清单 (none)）',
    );
    // agent_id 同传合法（2026-12-18 放宽裁定：框定拼简报）
    enabled = true;
    assert.doesNotThrow(
      () => runner.validateSpawnInput({ prompt: 'x', label: 'x', external: 'codex', agent_id: 'reviewer' } as SubagentSpawnInput),
      'external+agent_id 合法',
    );
    // 未接线装配：externalRunner 缺席 → 同归 unknown with (none)
    const bare = new SubagentRunner({ registry: h.registry, safety: h.safety, context: h.context, model: new ScriptedAdapter([]) }, new AgentRegistry());
    assert.throws(
      () => bare.validateSpawnInput({ prompt: 'x', label: 'x', external: 'codex' } as SubagentSpawnInput),
      (e: unknown) => e instanceof CodedToolError && e.code === 'INVALID_ARG' && /unknown external agent "codex"; configured: \(none\)/.test(e.message),
      '未接线装配拒',
    );
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('normalize:external null/"null" 字面量归一缺席', () => {
  assert.equal(normalizeSpawnInput({ label: 'x', external: null } as unknown as SubagentSpawnInput).external, undefined, '真 JSON null 归一缺席');
  assert.equal(normalizeSpawnInput({ label: 'x', external: 'null' } as SubagentSpawnInput).external, undefined, '字面 "null" 归一缺席');
  assert.equal(normalizeSpawnInput({ label: 'x', external: 'codex' } as SubagentSpawnInput).external, 'codex', '真实 id 原样保留');
});

test('spawn schema:external 属性 + required 数组尾;描述尾装配期实例清单(注入时)/零尾巴(缺省)', () => {
  const tool = makeSpawnTool({} as unknown as SubagentRunner);
  const p = tool.parameters!;
  assert.ok(p.required!.includes('external'), 'external 进 required（strict 口径可选项 null 联合）');
  assert.equal(p.required![p.required!.length - 1], 'external', '追加在 required 数组尾');
  assert.deepEqual((p.properties!.external as { type: unknown }).type, ['string', 'null'], 'external 为 string|null 联合');
  assert.ok(!tool.description.includes('Configured external agents'), '缺省装配零实例清单尾巴');
  const externals: ExternalAgentSpec[] = [
    { id: 'zz', name: 'ZZ', transport: 'cli', command: 'zz', args: [], dialect: 'text', enabled: true },
    { id: 'aa', name: 'AA', description: 'runs review', transport: 'cli', command: 'aa', args: [], dialect: 'text', enabled: true },
  ];
  const tool2 = makeSpawnTool({} as unknown as SubagentRunner, externals);
  assert.ok(
    tool2.description.includes('Configured external agents — pick one per task via the external parameter:'),
    '描述尾注入装配期实例清单头',
  );
  const aaAt = tool2.description.indexOf('- aa (AA): runs review');
  const zzAt = tool2.description.indexOf('- zz (ZZ)');
  assert.ok(aaAt > 0 && zzAt > aaAt, '每实例一行、按 id 字母序、含 description 用途说明');
});

test('装配:externalAgents 注入 → spawn 描述携带实例清单;校验决议走注入清单（替换 loadExternalAgents）', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sunshinex-spawn-ext-assembly-'));
  try {
    const h = new Harness({ root: tmp, mode: 'full-access', model: new ScriptedAdapter([]), learnSkills: false, externalAgents: [EXT_CODEX] });
    const spawn = h.tools.get('spawn');
    assert.ok(spawn, 'spawn 应已注册');
    assert.ok(spawn!.description.includes('- codex (Codex)'), '装配期清单进描述尾');
    await assert.rejects(
      spawn!.executor({ prompt: 'x', label: 'x', external: 'ghost' }),
      (e: unknown) => e instanceof CodedToolError && e.code === 'INVALID_ARG' && /configured: codex/.test(e.message),
      '校验决议走注入清单（非全局档）',
    );
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
