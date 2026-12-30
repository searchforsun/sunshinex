import { textReplyToChatFace } from '../model/chat-stub';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { Harness } from './index';
import { CodedToolError, ToolRegistry } from './tools';
import { ScriptedAdapter } from '../model/adapter';
import type { ModelAdapter } from '../model/adapter';
import { AgentRegistry, forkDispatch, makeDispatchTool, makeSpawnTool, normalizeSpawnInput, SubagentRunner } from './subagent';
import { WAKE_HINT } from './tasks';
import { readRegistry } from './worktree';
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

/** 外置 runner fake 形态（brief 同款）：run/resolve/enabledIds/validateResume 四件，Result 域同形直返；
 *  sessionCwd/bindTaskAlias 可选（缺席=subagent 按「无存活会话/无绑定面」处理，旧 fake 零改动兼容） */
type FakeExternalRunner = {
  resolve?: (id: string) => ExternalAgentSpec | undefined;
  enabledIds?: () => string[];
  run?: (req: ExternalRunRequest) => Promise<Result<{ reply: string; tokens: number }>>;
  validateResume?: (id: string, resume: string) => Result<void>;
  sessionCwd?: (key: string) => { key: string; specId: string; cwd: string; state: string } | undefined;
  bindTaskAlias?: (taskId: string, key: string) => void;
};

interface ExtHarness {
  tmp: string;
  safety: SafetyChain;
  registry: ToolRegistry;
  context: ContextManager;
  makeRunner(ext: FakeExternalRunner, opts?: { root?: string; onEvent?: (e: unknown) => void; agentsRoot?: string; tasks?: import('./tasks').TaskRegistry }): SubagentRunner;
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
      // agentsRoot：目录注册制 agent.md 装载（frontmatter isolation 声明用例；两 rooted 依赖与 fork 测试同源）
      if (opts?.agentsRoot !== undefined) reg.loadAgents(opts.agentsRoot);
      const runner = new SubagentRunner(
        {
          registry,
          safety,
          context,
          model: new ScriptedAdapter([]),
          ...(opts?.root !== undefined ? { root: opts.root } : {}),
          ...(opts?.onEvent !== undefined ? { onEvent: opts.onEvent as never } : {}),
          ...(opts?.tasks !== undefined ? { tasks: opts.tasks } : {}),
          externalRunner: ext as unknown as ExternalAgentRunner,
        },
        reg,
      );
      runner.attachParent(() => ({ maxSteps: 10 }));
      return runner;
    },
  };
}

/* ---------- 外置分流 worktree 隔离继承夹具（worktree-isolation.test 同款形态镜像） ---------- */

function git(cwd: string, ...args: string[]): void {
  const r = spawnSync('git', ['-C', cwd, ...args], { encoding: 'utf8' });
  assert.equal(r.status, 0, `git ${args.join(' ')} failed: ${r.stderr}`);
}

function makeRepo(): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sunshinex-ext-repo-'));
  git(root, '-c', 'init.defaultBranch=main', 'init', '-q');
  fs.writeFileSync(path.join(root, 'README.md'), 'demo\n');
  git(root, '-c', 'user.email=t@local', '-c', 'user.name=t', 'add', '.');
  git(root, '-c', 'user.email=t@local', '-c', 'user.name=t', 'commit', '-q', '-m', 'init');
  return root;
}

/** unborn HEAD：是仓但无提交（建树应 WORKTREE_GIT_FAIL，非 NOT_A_REPO） */
function makeUnbornRepo(): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sunshinex-ext-unborn-'));
  git(root, '-c', 'init.defaultBranch=main', 'init', '-q');
  return root;
}

/** env 钉扎骨架：数据目录重定向（worktree 登记/收口面随域）+ finally 逐项还原 */
function withIso(fn: (tmp: string) => Promise<void>): Promise<void> {
  return (async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sunshinex-ext-iso-'));
    const prev = process.env.SUNSHINEX_DATA_DIR;
    process.env.SUNSHINEX_DATA_DIR = tmp;
    try {
      await fn(tmp);
    } finally {
      if (prev === undefined) delete process.env.SUNSHINEX_DATA_DIR; else process.env.SUNSHINEX_DATA_DIR = prev;
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  })();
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

test('校验:external+resume 放行(三态薄委托 runner.validateResume) / 未知 id / 禁用 id 各 INVALID_ARG(决议经 runner.resolve 实时读盘)', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sunshinex-spawn-ext-validate-'));
  try {
    const h = makeExtHarness(tmp);
    // 实时读盘形态：resolve 闭包持可变清单（同 runner.test 实时决议口径）——禁用 id 剔出启用清单即当未知
    let enabled = true;
    const runner = h.makeRunner({
      resolve: (id: string) => (id === 'codex' && enabled ? EXT_CODEX : undefined),
      enabledIds: () => (enabled ? ['codex'] : []),
      validateResume: (id: string, resume: string) => (id === 'codex' && resume === 'w' ? { ok: true, value: undefined } : { ok: false, error: { code: 'INVALID_STATE', message: '"zz" is still running — wait for it to finish (task_wait) before resuming' } }),
    });
    // external+resume 合法（2026-12-19 用户裁定逆转原拒绝，spec §4.6/§5.7）：三态校验归 runner 单点
    assert.doesNotThrow(
      () => runner.validateSpawnInput({ prompt: 'x', label: 'x', external: 'codex', resume: 'w' } as SubagentSpawnInput),
      'external+resume 放行',
    );
    assert.throws(
      () => runner.validateSpawnInput({ prompt: 'x', label: 'x', external: 'codex', resume: 'zz' } as SubagentSpawnInput),
      (e: unknown) => e instanceof CodedToolError && e.code === 'INVALID_STATE' && /still running/.test(e.message),
      'runner 三态错误码/文案原样上抛（validate 零状态副本）',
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

test('external+resume 分流:resume/taskId 线程进 runner 请求(双键登记第二键源)', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sunshinex-spawn-ext-resume-'));
  try {
    const h = makeExtHarness(tmp);
    const calls: ExternalRunRequest[] = [];
    const runner = h.makeRunner({
      resolve: () => EXT_CODEX,
      enabledIds: () => ['codex'],
      validateResume: () => ({ ok: true, value: undefined }),
      run: async (req: ExternalRunRequest) => {
        calls.push(req);
        return ok({ reply: 'ext-next', tokens: 3 });
      },
    });
    const r = await runner.runSubagent(
      { external: 'codex', prompt: 'next round brief', label: 'L', resume: 'w' } as SubagentSpawnInput,
      { budget: { maxSteps: 10 }, taskId: 'task-7' },
    );
    assert.equal(r.ok, true, `external+resume 分流应成功:${JSON.stringify(r)}`);
    assert.equal(calls[0]!.resume, 'w', 'resume 键线程进 runner 请求（normalized 入参单点）');
    assert.equal(calls[0]!.taskId, 'task-7', '后台任务 id 透传（runner 双键登记第二键）');
    assert.equal(calls[0]!.prompt, 'next round brief', '简报即下一轮指令，零快照语义不变');
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('normalize:external null/"null" 字面量归一缺席', () => {
  assert.equal(normalizeSpawnInput({ label: 'x', external: null } as unknown as SubagentSpawnInput).external, undefined, '真 JSON null 归一缺席');
  assert.equal(normalizeSpawnInput({ label: 'x', external: 'null' } as SubagentSpawnInput).external, undefined, '字面 "null" 归一缺席');
  assert.equal(normalizeSpawnInput({ label: 'x', external: 'codex' } as SubagentSpawnInput).external, 'codex', '真实 id 原样保留');
});

test('external 分流:timeoutMs 动态墙钟上限——无父预算=now+timeoutMs,与父预算取较早;非法 INVALID_ARG;null 归一缺席', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sunshinex-spawn-ext-timeout-'));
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
    const before = Date.now();
    await runner.runSubagent(
      { external: 'codex', prompt: 'p', label: 'L', timeoutMs: 5000 } as SubagentSpawnInput,
      { budget: { maxSteps: 10 } },
    );
    assert.ok(
      calls[0]!.deadlineAt >= before + 5000 - 200 && calls[0]!.deadlineAt <= Date.now() + 5000 + 200,
      '无父预算:deadline=now+timeoutMs',
    );
    const parentLater = Date.now() + 60_000;
    await runner.runSubagent(
      { external: 'codex', prompt: 'p', label: 'L2', timeoutMs: 5000 } as SubagentSpawnInput,
      { budget: { maxSteps: 10, deadlineAt: parentLater } },
    );
    assert.ok(calls[1]!.deadlineAt < parentLater, 'timeoutMs 早于父预算 → 取 timeoutMs');
    await runner.runSubagent(
      { external: 'codex', prompt: 'p', label: 'L3', timeoutMs: 5000 } as SubagentSpawnInput,
      { budget: { maxSteps: 10, deadlineAt: 12345 } },
    );
    assert.equal(calls[2]!.deadlineAt, 12345, 'timeoutMs 晚于父预算 → 父预算为硬边界');
    assert.equal(normalizeSpawnInput({ label: 'x', timeoutMs: null } as unknown as SubagentSpawnInput).timeoutMs, undefined, 'null 归一缺席');
    for (const bad of [0, -1, 'fast']) {
      assert.throws(
        () => runner.validateSpawnInput({ prompt: 'x', label: 'x', external: 'codex', timeoutMs: bad } as unknown as SubagentSpawnInput),
        (e: unknown) => e instanceof CodedToolError && e.code === 'INVALID_ARG' && /timeoutMs/.test(e.message),
        `timeoutMs=${String(bad)} 拒`,
      );
    }
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('external+sessionOptions:规范化/透传进 runner 请求；坏形状 INVALID_ARG；null 归一缺席', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sunshinex-spawn-sopt-'));
  try {
    const h = makeExtHarness(tmp);
    const runner = h.makeRunner({
      resolve: (id: string) => (id === 'codex' ? EXT_CODEX : undefined),
      enabledIds: () => ['codex'],
      run: async (req) => {
        assert.deepEqual(req.sessionOptions, { model: 'm2', mode: 'plan', config: { thinking: true } });
        return ok({ reply: 'done', tokens: 1 });
      },
    });
    const r = await runner.runSubagent(
      { external: 'codex', prompt: 'p', label: 'L', sessionOptions: { model: 'm2', mode: 'plan', config: { thinking: true } } } as SubagentSpawnInput,
      { budget: { maxSteps: 10 } },
    );
    assert.ok(r.ok, `sessionOptions 应透传:${r.ok ? '' : r.error.message}`);
    assert.equal(normalizeSpawnInput({ label: 'x', sessionOptions: null } as unknown as SubagentSpawnInput).sessionOptions, undefined, 'null 归一缺席');
    assert.throws(
      () => runner.validateSpawnInput({ prompt: 'x', label: 'x', external: 'codex', sessionOptions: { model: 3 } } as unknown as SubagentSpawnInput),
      (e: unknown) => e instanceof CodedToolError && e.code === 'INVALID_ARG' && /sessionOptions\.model/.test(e.message),
    );
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('spawn schema:resume 属性描述补外部续跑一句(装配期常量,§5.7 模型侧可见性)', () => {
  const tool = makeSpawnTool({} as unknown as SubagentRunner);
  const resume = tool.parameters!.properties!.resume as { description: string };
  assert.ok(
    resume.description.includes('for external agents, resume re-invokes the same CLI session via its native resume flag (requires the entry to support it)'),
    `resume 描述补续跑一句，实际：${resume.description.slice(-200)}`,
  );
  // description 主体为装配期常量：不含时变字段（两次构造逐字节一致）
  assert.equal(makeSpawnTool({} as unknown as SubagentRunner).description, tool.description);
});

test('spawn schema:external 属性 + required 数组尾;描述尾装配期实例清单(注入时)/零尾巴(缺省)', () => {
  const tool = makeSpawnTool({} as unknown as SubagentRunner);
  const p = tool.parameters!;
  assert.ok(p.required!.includes('external'), 'external 进 required（strict 口径可选项 null 联合）');
  assert.ok(p.required!.includes('timeoutMs'), 'timeoutMs 进 required（null 联合）');
  assert.deepEqual((p.properties!.timeoutMs as { type: unknown }).type, ['number', 'null'], 'timeoutMs 为 number|null 联合');
  assert.ok(p.required!.includes('sessionOptions'), 'sessionOptions 进 required（null 联合）');
  assert.equal(p.required![p.required!.length - 1], 'sessionOptions', 'sessionOptions 追加在 required 数组尾');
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

/* ---------- external 分流 worktree 隔离继承（F1 评审修复：禁静默丢参，spec §5.1） ---------- */

test('external 分流:isolation=worktree 继承——cwd=专属树,干净树 finally 收口自动删（零 fork 计数/零链行不变量保持）', () =>
  withIso(async (tmp) => {
    const repo = makeRepo();
    try {
      const h = makeExtHarness(tmp);
      const calls: ExternalRunRequest[] = [];
      const runner = h.makeRunner(
        {
          resolve: () => EXT_CODEX,
          run: async (req: ExternalRunRequest) => {
            calls.push(req);
            return ok({ reply: 'ext-done', tokens: 1 });
          },
        },
        { root: repo },
      );
      const r = await runner.runSubagent({ external: 'codex', prompt: 'p', label: 'extw', isolation: 'worktree' } as SubagentSpawnInput, { budget: { maxSteps: 10 } });
      assert.equal(r.ok, true, `外置隔离运行应成功：${r.ok ? '' : r.error.message}`);
      const tree = calls[0]!.cwd;
      assert.match(path.basename(tree!), /^subagent-extw-[a-z0-9]{4}$/, `cwd 应为专属树：${tree}`);
      assert.ok(tree!.startsWith(path.join(repo, '.git', 'sunshinex', 'worktrees') + path.sep), `树应落项目内 worktrees 下：${tree}`);
      assert.equal(fs.existsSync(tree!), false, '干净树 finally 收口自动删');
      assert.equal(readRegistry(tmp).length, 0, '收口登记应移除');
      assert.equal(r.ok ? r.value.reply : '', 'ext-done', '干净收口零 note：reply 原样');
      assert.equal(h.context.chainView().length, 0, '外置路径零主链写入（含隔离面）');
    } finally {
      fs.rmSync(repo, { recursive: true, force: true });
    }
  }));

test('external 分流:非 git 根 isolation=worktree → D3 静默降级 cwd=主工作区（零 throw 零链行）', () =>
  withIso(async (tmp) => {
    const plain = fs.mkdtempSync(path.join(os.tmpdir(), 'sunshinex-ext-nogit-'));
    try {
      const h = makeExtHarness(tmp);
      const calls: ExternalRunRequest[] = [];
      const runner = h.makeRunner(
        {
          resolve: () => EXT_CODEX,
          run: async (req: ExternalRunRequest) => {
            calls.push(req);
            return ok({ reply: 'x', tokens: 0 });
          },
        },
        { root: plain },
      );
      const r = await runner.runSubagent({ external: 'codex', prompt: 'p', label: 'ngw', isolation: 'worktree' } as SubagentSpawnInput, { budget: { maxSteps: 10 } });
      assert.equal(r.ok, true, 'D3 静默降级不炸');
      assert.equal(calls[0]!.cwd, plain, '静默兜底：cwd=主工作区');
      assert.equal(readRegistry(tmp).length, 0, '零树登记');
      assert.equal(h.context.chainView().length, 0, '零隔离链行（静默）');
    } finally {
      fs.rmSync(plain, { recursive: true, force: true });
    }
  }));

test('external 分流:agent.md frontmatter isolation 声明 → 建树（D2 声明通道与 fork 同谓词）', () =>
  withIso(async (tmp) => {
    const repo = makeRepo();
    try {
      fs.mkdirSync(path.join(repo, '.sunshinex', 'agents', 'extiso'), { recursive: true });
      fs.writeFileSync(
        path.join(repo, '.sunshinex', 'agents', 'extiso', 'agent.md'),
        '---\nname: Ext Iso\ndescription: isolation probe agent\nisolation: worktree\n---\nDo isolated work.',
      );
      const h = makeExtHarness(tmp);
      const calls: ExternalRunRequest[] = [];
      const runner = h.makeRunner(
        {
          resolve: () => EXT_CODEX,
          run: async (req: ExternalRunRequest) => {
            calls.push(req);
            return ok({ reply: 'x', tokens: 0 });
          },
        },
        { root: repo, agentsRoot: repo },
      );
      const r = await runner.runSubagent({ external: 'codex', agent_id: 'extiso', prompt: 'p', label: 'declw' } as SubagentSpawnInput, { budget: { maxSteps: 10 } });
      assert.equal(r.ok, true, `声明通道应建树成功：${r.ok ? '' : r.error.message}`);
      assert.match(path.basename(calls[0]!.cwd!), /^subagent-declw-[a-z0-9]{4}$/, `frontmatter 声明应派生专属树：${calls[0]!.cwd}`);
      assert.equal(fs.existsSync(calls[0]!.cwd!), false, '干净树收口自动删');
      assert.equal(readRegistry(tmp).length, 0, '登记应移除');
    } finally {
      fs.rmSync(repo, { recursive: true, force: true });
    }
  }));

test('external 分流:脏树保留说明拼 reply 正文尾（禁 appendChain——本路径零链行不变量）', () =>
  withIso(async (tmp) => {
    const repo = makeRepo();
    try {
      const h = makeExtHarness(tmp);
      const runner = h.makeRunner(
        {
          resolve: () => EXT_CODEX,
          run: async (req: ExternalRunRequest) => {
            // 外置进程在树内留改动（真实写文件——fake 即外部 CLI 的替身）
            fs.writeFileSync(path.join(req.cwd!, 'work.txt'), 'trace\n', 'utf8');
            return ok({ reply: 'ext-dirty-done', tokens: 2 });
          },
        },
        { root: repo },
      );
      const r = await runner.runSubagent({ external: 'codex', prompt: 'p', label: 'dirtyw', isolation: 'worktree' } as SubagentSpawnInput, { budget: { maxSteps: 10 } });
      assert.equal(r.ok, true, `脏树路径应成功：${r.ok ? '' : r.error.message}`);
      const reply = r.ok ? r.value.reply : '';
      assert.ok(reply.startsWith('ext-dirty-done'), `reply 正文在前：${reply}`);
      assert.match(reply, /worktree kept for inspection: .+subagent-dirtyw-[a-z0-9]{4}$/, `保留说明拼 reply 尾（零链行承载）：${reply}`);
      const reg = readRegistry(tmp);
      const kept = reg.find((e) => e.keptReason === 'dirty');
      assert.ok(kept !== undefined, `脏树应保留登记：${JSON.stringify(reg)}`);
      assert.equal(kept!.branch, `worktree-${kept!.name}`, '分支沿统一规则');
      assert.ok(fs.existsSync(kept!.path), '脏树本体保留');
      assert.equal(h.context.chainView().length, 0, '零链行（kept note 走 reply 面）');
    } finally {
      fs.rmSync(repo, { recursive: true, force: true });
    }
  }));

test('external 分流:建树硬失败（unborn HEAD）→ fail INCOMPLETE 零链行（不仿 fork 补丁行——外置路径禁写链）', () =>
  withIso(async (tmp) => {
    const repo = makeUnbornRepo();
    try {
      const h = makeExtHarness(tmp);
      let ran = false;
      const runner = h.makeRunner(
        {
          resolve: () => EXT_CODEX,
          run: async () => {
            ran = true;
            return ok({ reply: 'x', tokens: 0 });
          },
        },
        { root: repo },
      );
      const r = await runner.runSubagent({ external: 'codex', prompt: 'p', label: 'fbw', isolation: 'worktree' } as SubagentSpawnInput, { budget: { maxSteps: 10 } });
      assert.ok(!r.ok && r.error.code === 'INCOMPLETE' && /isolation failed/.test(r.error.message), `建树硬失败应 fail-bounded：${JSON.stringify(r)}`);
      assert.equal(ran, false, '建树失败不得拉起外部进程');
      assert.equal(readRegistry(tmp).length, 0, '失败路径零树登记');
      assert.equal(h.context.chainView().length, 0, '外置路径零链行（失败面走工具观察回流）');
    } finally {
      fs.rmSync(repo, { recursive: true, force: true });
    }
  }));

/* ---------- external 分流 会话多轮（worktree 随会话）：已存活会话续轮复用 cwd 零建树；新会话挂 settle 随会话结算 ---------- */

test('external 分流:已存活会话续轮复用会话 cwd（不建 worktree/不挂 settle）；跨档案 label 冲突 INVALID_ARG', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sunshinex-spawn-reuse-'));
  try {
    const h = makeExtHarness(tmp);
    const calls: ExternalRunRequest[] = [];
    const runner = h.makeRunner({
      resolve: () => EXT_CODEX,
      sessionCwd: () => ({ key: 'extw', specId: 'codex', cwd: '/reused-tree', state: 'ready' }),
      run: async (req: ExternalRunRequest) => {
        calls.push(req);
        return ok({ reply: 'continued', tokens: 1 });
      },
    });
    const r = await runner.runSubagent(
      { external: 'codex', prompt: 'next', label: 'extw', isolation: 'worktree' } as SubagentSpawnInput,
      { budget: { maxSteps: 10 } },
    );
    assert.ok(r.ok, `续轮应成功:${r.ok ? '' : r.error.message}`);
    assert.equal(calls[0]!.cwd, '/reused-tree', '复用已存活会话 cwd（不再新建树）');
    assert.equal(calls[0]!.settle, undefined, '续轮不挂新 settle');

    const conflictRunner = h.makeRunner({
      resolve: () => EXT_CODEX,
      sessionCwd: () => ({ key: 'extw', specId: 'other-agent', cwd: '/x', state: 'ready' }),
      run: async () => ok({ reply: 'x', tokens: 0 }),
    });
    const conflict = await conflictRunner.runSubagent(
      { external: 'codex', prompt: 'p', label: 'extw' } as SubagentSpawnInput,
      { budget: { maxSteps: 10 } },
    );
    assert.ok(!conflict.ok, 'label 绑定另一档案拒绝（不走建树/不混上下文）');
    assert.equal(conflict.error.code, 'INVALID_ARG');
    assert.match(conflict.error.message, /label "extw" is bound to external agent "other-agent"/);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('external 分流:新会话挂 settle 闭包（会话关闭结算）；isolated 新会话保留树由 settle 控制', () =>
  withIso(async (tmp) => {
    const repo = makeRepo();
    try {
      const h = makeExtHarness(tmp);
      const calls: ExternalRunRequest[] = [];
      let created: ExternalRunRequest | undefined;
      const runner = h.makeRunner(
        {
          resolve: () => EXT_CODEX,
          sessionCwd: () => (created !== undefined ? { key: 'neww', specId: 'codex', cwd: created.cwd!, state: 'ready' } : undefined),
          run: async (req: ExternalRunRequest) => {
            created = req;
            calls.push(req);
            return ok({ reply: 'done', tokens: 0 });
          },
        },
        { root: repo },
      );
      const r = await runner.runSubagent({ external: 'codex', prompt: 'p', label: 'neww', isolation: 'worktree' } as SubagentSpawnInput, { budget: { maxSteps: 10 } });
      assert.equal(r.ok, true);
      assert.equal(typeof calls[0]!.settle, 'function', '新会话挂 settle 回调');
      assert.ok(fs.existsSync(calls[0]!.cwd!), '会话存活期树保留（未 finally 删）');
      assert.equal(calls[0]!.settle!(calls[0]!.cwd!), undefined, 'session 关闭调用 settle 后干净树删除');
      assert.equal(fs.existsSync(calls[0]!.cwd!), false);
    } finally {
      fs.rmSync(repo, { recursive: true, force: true });
    }
  }));

/* ---------- D140④ 外置 spawn×promote 组合：让路面在 spawn 工具执行器统一承载内外两通道 ----------
 *  spawnBackground/adoptForegroundRun 对 external 输入同型（台账行 externalAgent 盖戳+settle 结论落账），
 *  假 runner 挂 deps.externalRunner（Result 域直返）——回退「让路面只认内建 fork」旧实现即红。 */

import { TaskRegistry } from './tasks';

function makeGate(): { gate: { pending: () => boolean; subscribe: (fn: () => void) => () => void }; request: () => void } {
  let pending = false;
  let listeners: Array<() => void> = [];
  return {
    gate: {
      pending: () => pending,
      subscribe: (fn: () => void) => {
        listeners.push(fn);
        return () => {
          listeners = listeners.filter((x) => x !== fn);
        };
      },
    },
    request: () => {
      pending = true;
      for (const fn of [...listeners]) fn();
    },
  };
}

async function waitFor(cond: () => boolean, ms = 10_000): Promise<void> {
  const t0 = Date.now();
  while (!cond()) {
    if (Date.now() - t0 > ms) throw new Error('waitFor timeout');
    await new Promise((r) => setTimeout(r, 25));
  }
}

test('D140④ 外置 spawn×promote:pending 先到 → 直接后台化,外置进程后台续跑结论落账', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sunshinex-ext-promote-a-'));
  try {
    const h = makeExtHarness(tmp);
    let releaseExt: (() => void) | undefined;
    let ran = false;
    const ext: FakeExternalRunner = {
      resolve: (id) => (id === 'codex' ? EXT_CODEX : undefined),
      enabledIds: () => ['codex'],
      run: async () => {
        ran = true;
        await new Promise<void>((r) => {
          releaseExt = r;
        });
        return ok({ reply: 'external final report', tokens: 5 });
      },
    };
    const tasks = new TaskRegistry(path.join(tmp, 'data'));
    const runner = h.makeRunner(ext, { tasks });
    const g = makeGate();
    g.request(); // 插入先到（置首在 spawn 发出前已 pending）
    const tool = makeSpawnTool(runner);
    const r = await tool.executor(
      { prompt: 'brief', label: 'ext bg', agent_id: null, tools: null, background: null, isolation: null, resume: null, external: 'codex' } as never,
      { promote: g.gate } as never,
    );
    assert.match(r.stdout, /moved to background \(user inserted a message\)/, 'pending 先到=直接后台化回执');
    assert.ok(ran, '外置 runner 应已在后台被调起');
    const taskId = /^(\S+) moved to background/.exec(r.stdout)![1]!;
    const task = tasks.get(taskId);
    assert.equal(task?.kind, 'subagent');
    assert.equal(task?.status, 'running', '外置进程仍在后台续跑');
    assert.equal(task?.externalAgent, 'codex', '台账行外置盖戳');
    releaseExt?.();
    await waitFor(() => tasks.get(taskId)?.status === 'done');
    const log = fs.readFileSync(task!.outputFilePath, 'utf8');
    assert.match(log, /\[conclusion\] external final report/, '外置终报经 settle 落账');
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('D140④ 外置 spawn×promote:在跑期插入 → adoptForegroundRun 转后台,工具立即返回', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sunshinex-ext-promote-b-'));
  try {
    const h = makeExtHarness(tmp);
    let releaseExt: (() => void) | undefined;
    let ran = false;
    const bound: Array<[string, string]> = [];
    const ext: FakeExternalRunner = {
      resolve: (id) => (id === 'codex' ? EXT_CODEX : undefined),
      enabledIds: () => ['codex'],
      bindTaskAlias: (taskId: string, key: string) => {
        bound.push([taskId, key]);
      },
      run: async () => {
        ran = true;
        await new Promise<void>((r) => {
          releaseExt = r;
        });
        return ok({ reply: 'late conclusion', tokens: 3 });
      },
    };
    const tasks = new TaskRegistry(path.join(tmp, 'data'));
    const runner = h.makeRunner(ext, { tasks });
    const g = makeGate();
    const tool = makeSpawnTool(runner);
    const p = tool.executor(
      { prompt: 'brief', label: 'ext fg', agent_id: null, tools: null, background: null, isolation: null, resume: null, external: 'codex' } as never,
      { promote: g.gate } as never,
    );
    await waitFor(() => ran); // 外置进程已在跑
    const t0 = Date.now();
    g.request(); // 在跑期插入
    const r = await p;
    assert.ok(Date.now() - t0 < 5000, '插入后 spawn 工具应立即返回');
    assert.match(r.stdout, /moved to background \(user inserted a message\)/);
    const taskId = /^(\S+) moved to background/.exec(r.stdout)![1]!;
    assert.deepEqual(bound, [[taskId, 'ext fg']], 'adopt 提交台账后后置绑定 taskId→会话 label');
    const task = tasks.get(taskId);
    assert.equal(task?.status, 'running');
    assert.equal(task?.externalAgent, 'codex');
    releaseExt?.();
    await waitFor(() => tasks.get(taskId)?.status === 'done');
    const log = fs.readFileSync(task!.outputFilePath, 'utf8');
    assert.match(log, /\[moved to background: user inserted a message\]/);
    assert.match(log, /\[conclusion\] late conclusion/);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
