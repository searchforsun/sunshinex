import { CriterionResult, HistoryStep, LoopContext, NodeOutput, ChatRequest, ChatResult } from '../types';
import { buildJudgePrompt, JUDGE_TOOLS } from '../harness/prompts/judge';
import { buildGoalDistillPrompt, GOAL_DISTILL_TOOLS } from '../harness/prompts/goal-distill';
import type { DistilledGoal } from '../harness/prompts/goal-distill';
import { ModelRouter } from '../model/adapter';
import { Reactor } from '../harness/reactor';
import { SPAWN_TOOL_NAME } from '../harness/subagent';
import { FORK_CATALOG_LOAD_EXCLUDED, FORK_EXCLUDED_TOOLS, SUNX_ORCHESTRATION_TOOLS } from '../harness/tools/taskboard-tools';
import { EXTERNAL_CONTROL_TOOL_NAME } from '../harness/tools/external-control-tool';
import { LoopDeps, LoopEngineNode } from './engine';
import { reactorBudgetOf, type AutoCompactionBudget } from '../harness/context';

/** 独立小调用 chat 桩形态（T5 共用）：判据/压缩/记忆/提炼四个一次性调用共用的窄接口 */
interface ChatCaller {
  chat?(req: ChatRequest): Promise<ChatResult>;
}


/** 剩余预算 → Reactor 预算（纯函数）：total 保底 1，阈值倒推与摘要/重读对半走 reactorBudgetOf 单点（与 reactor 缺省预算同源） */
export function toReactorBudget(remaining: number): AutoCompactionBudget {
  return reactorBudgetOf(Math.max(remaining, 1));
}

/** /goal 内嵌验收段解析：`验收标准：c1=描述1; c2=描述2`（容忍中英文分号与空白）；无段返回 null */
export function parseCriteria(goal: string): CriterionResult[] | null {
  const m = goal.match(/验收标准[:：]\s*([^\n]+)/);
  if (!m) return null;
  const items = m[1]
    .split(/[;；]/)
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
  if (items.length === 0) return null;
  const out: CriterionResult[] = [];
  for (const item of items) {
    const pair = item.match(/^([^=＝]+)[=＝]\s*(.+)$/);
    if (!pair) continue;
    out.push({ id: pair[1].trim(), desc: pair[2].trim(), passed: false });
  }
  return out.length > 0 ? out : null;
}

/** check 节点输入清单：CriterionResult 形状（id+desc）优先 */
type CriteriaInput = Array<{ id?: unknown; desc?: unknown }>;

function isCriteriaInput(v: unknown): v is CriteriaInput {
  return Array.isArray(v) && v.every((c) => c !== null && typeof c === 'object' && 'id' in c && 'desc' in c);
}

/** 判据错误分级：fatal（认证/配额/模型不存在 → 立即清除）与 recoverable（超时/断连/过载/限流 → 重试后暂停）；fatal 模式优先，均未中按 recoverable（保守暂停） */
function classifyJudgeError(message: string): 'fatal' | 'recoverable' {
  if (/401|402|403|unauthorized|forbidden|quota|insufficient|billing|invalid api key|model not found/i.test(message)) return 'fatal';
  return 'recoverable';
}

/** 判据客观证据派生（批三 Judge 证据接缝,spec 2026-12-14-dynamic-prompt-slots §6,纯函数确定性）：
 *  从本轮 Reactor 步记录（NodeOutput.history）提取 exec 调用与关键输出摘要——tool-call 行以
 *  `[tool] exec ` 起手为 exec 面,吸收紧随的 tool-result 观察行（截 400 字/行）；无 exec 步或
 *  空历史返回 undefined（判据 prompt 不插节,两态锚）。整体 4000 字帽（判据 prompt 尺寸防失控）。 */
export function deriveExecEvidence(history: HistoryStep[] | undefined): string | undefined {
  if (!Array.isArray(history) || history.length === 0) return undefined;
  const out: string[] = [];
  let pendingCmd: string | null = null;
  for (const s of history) {
    if (s.action === 'tool-call') {
      pendingCmd = s.observation;
      continue;
    }
    if (s.action === 'tool-result') {
      if (pendingCmd !== null && pendingCmd.startsWith('[tool] exec')) {
        const result = s.observation.length > 400 ? `${s.observation.slice(0, 400)}…` : s.observation;
        out.push(`- ${pendingCmd}\n  → ${result}`);
      }
      pendingCmd = null;
    }
  }
  if (out.length === 0) return undefined;
  const joined = out.join('\n');
  return joined.length > 4000 ? `${joined.slice(0, 4000)}\n…(truncated)` : joined;
}

/** 判据评估内部结果：judged=判定成功（含 impossible）；blocked=调用失败（分级后终止评估） */
type JudgeOutcome =
  | { kind: 'judged'; result: CriterionResult }
  | { kind: 'blocked'; severity: 'fatal' | 'recoverable'; message: string };

const MAX_JUDGE_RETRIES = 3; // 可恢复错误重试上限（不含初次；对标 CC「retry 3 times then pause」）

/** 模型判据：构造判据 prompt（准则描述 + goal + agentReply 证据），期望 {"passed":bool,"impossible":bool,"evidence":str}；调用失败按分级处置（fatal 不重试、recoverable 重试 ≤3 次后 blocked） */
export async function modelJudge(
  adapter: ChatCaller,
  criterion: { id: string; desc: string },
  goal: string,
  agentReply: string,
  evidence?: string,
): Promise<JudgeOutcome> {
  const prompt = buildJudgePrompt(criterion, goal, agentReply, evidence);
  const callOnce = async (): Promise<{ passed: boolean; verdict: 'met' | 'not-yet' | 'impossible'; evidence?: string } | null> => {
    const chat = adapter.chat;
    if (!chat) return null;
    const res = await chat.call(adapter, { messages: [{ role: 'user', content: prompt }], tools: JUDGE_TOOLS });
    const call = res.toolCalls.find((t) => t.name === 'submit_verdict');
    if (!call) return null;
    try {
      const j = JSON.parse(call.argsJson) as { passed?: unknown; verdict?: unknown; evidence?: unknown };
      const verdict = j.verdict === 'met' || j.verdict === 'not-yet' || j.verdict === 'impossible' ? j.verdict : null;
      if (verdict === null) return null;
      return {
        passed: j.passed === true,
        verdict,
        ...(typeof j.evidence === 'string' ? { evidence: j.evidence } : {}),
      };
    } catch {
      return null;
    }
  };
  let judged: { passed: boolean; verdict: 'met' | 'not-yet' | 'impossible'; evidence?: string } | null | undefined;
  try {
    judged = await callOnce();
  } catch (e) {
    const message = e instanceof Error ? e.message : 'Model judge call failed';
    if (classifyJudgeError(message) === 'fatal') {
      return { kind: 'blocked', severity: 'fatal', message };
    }
    for (let retry = 0; retry < MAX_JUDGE_RETRIES; retry++) {
      try {
        judged = await callOnce();
        break;
      } catch (e2) {
        const m2 = e2 instanceof Error ? e2.message : 'Model judge call failed';
        if (classifyJudgeError(m2) === 'fatal') {
          return { kind: 'blocked', severity: 'fatal', message: m2 };
        }
      }
    }
    if (judged === undefined) {
      return { kind: 'blocked', severity: 'recoverable', message };
    }
  }
  if (judged === undefined || judged === null) {
    // fail-bounded：判据输出不可解析 → 判不通过，不静默放行（不算调用失败）
    return { kind: 'judged', result: { id: criterion.id, desc: criterion.desc, passed: false, evidence: 'judge returned no usable verdict' } };
  }
  return {
    kind: 'judged',
    result: {
      id: criterion.id,
      desc: criterion.desc,
      passed: judged.passed,
      ...(judged.verdict === 'impossible' ? { verdict: 'impossible' as const } : {}),
      evidence: judged.evidence,
    },
  };
}

/** 判定通道：ruleCheckers 谓词优先；否则 router.resolve('small')，抛错回退 deps.model */
async function judgeOne(
  deps: LoopDeps,
  ruleCheckers: Record<string, (io: { ctx: LoopContext; goal: string }) => Promise<boolean> | boolean>,
  criterion: { id: string; desc: string },
  ctx: LoopContext,
  goal: string,
  evidence?: string,
): Promise<JudgeOutcome> {
  const rule = ruleCheckers[criterion.id];
  if (rule) {
    const passed = await rule({ ctx, goal });
    return { kind: 'judged', result: { id: criterion.id, desc: criterion.desc, passed } };
  }
  let adapter: ChatCaller;
  try {
    adapter = (deps.router ?? new ModelRouter()).resolve('small');
  } catch {
    adapter = deps.model; // 回退主模型（报告登记：router 未绑定小档时判据走主通道）
  }
  return modelJudge(adapter, criterion, goal, typeof ctx.state.agentReply === 'string' ? ctx.state.agentReply : '', evidence);
}

/** agent 节点：Reactor 执行（修正要求走链行/私有前缀，goal 已降级为观测标签），预算按剩余 token 换算 */
export function agentNode(deps: LoopDeps, opts?: { maxSteps?: number }): LoopEngineNode {
  return {
    id: 'agent',
    kind: 'agent',
    run: async (ctx: LoopContext): Promise<NodeOutput> => {
      // 注：NodeOutput 无 goal 字段（计划笔误），engine.run 已把 goal 写入 ctx.state，agentNode 从 state 取
      const goal = typeof ctx.state.goal === 'string' ? ctx.state.goal : '';
      const scope = deps.scope ?? 'session';
      const rawSeed = ctx.state.seedHistory;
      const seedHistory = Array.isArray(rawSeed) ? (rawSeed as HistoryStep[]) : undefined;
      // 修正要求走链（主链）/并入私有前缀（fork）：goal 不再承载任务文本改写（goal 已降级为观测标签）
      const deficits = Array.isArray(ctx.state.deficits) ? (ctx.state.deficits as Array<{ id: string; desc: string }>) : [];
      if (deficits.length > 0) {
        const line = `Fix requirements from last review:\n${deficits.map((d) => `- ${d.id}: ${d.desc}`).join('\n')}`;
        if (scope === 'session') {
          deps.context.appendChain([{ action: 'deficit', observation: line }]);
        } else if (seedHistory) {
          const next = (seedHistory.length > 0 ? seedHistory[seedHistory.length - 1].step : 0) + 1;
          seedHistory.push({ step: next, action: 'deficit', observation: line });
        }
      }
      // token 硬顶只在 termination.maxTokens 显式在场时下传（缺省不设——预算是兜底不是限制，
      // 护栏交给 maxSteps/墙钟）；窗口 budget 不再随硬顶换算——压缩水位回归 reactor 内建上下文窗口
      // 基准（与子智能体/裸 Reactor 同一口径），两量纲解耦：调硬顶不再悄悄放大/收紧压缩水位
      const remaining =
        ctx.termination.maxTokens !== undefined
          ? Math.max(0, ctx.termination.maxTokens - ctx.tokensUsed)
          : undefined;
      // 「spawn 只在主链工具面」全局不变量收口 + fork 面剔除族闭合(L2 终审 Important):fork 私有面派生
      // 剔 spawn 且不携 runner(无嵌套挂载),并同源剔 FORK_EXCLUDED_TOOLS(send_agent_team_message /
      // create_agent_teammate / 板四件套——防 lead 冒充,与 subagent/graph 同一常量)与
      // SUNX_ORCHESTRATION_TOOLS(dispatch_task/task_status——编排件不下放,防子生孙/自派发,
      // 2026-11-15 sunx P1 Task 3 fix round 1,与 subagent/graph 同一常量);
      // external_control 主链 only(外部 ACP 会话控制权不进 fork 面,四点按名剔除、不入 FORK_EXCLUDED_TOOLS 板面族契约)
      const childDeps: LoopDeps =
        scope === 'fork'
          ? { ...deps, registry: deps.registry.derive({ exclude: [SPAWN_TOOL_NAME, ...SUNX_ORCHESTRATION_TOOLS, ...FORK_CATALOG_LOAD_EXCLUDED, ...FORK_EXCLUDED_TOOLS, EXTERNAL_CONTROL_TOOL_NAME] }) }
          : deps;
      // 会话形态/输出样式随 childDeps 原样下传（LoopDeps.kind → ReactorDeps.kind 结构同形，2026-11-15 sunx
      // 稳定段分支 fix round 1）：两作用域 spread/直传皆零丢字段——主链 Reactor 稳定段与装配面同源
      const reactor = new Reactor(childDeps);
      const r = await reactor.run(
        { goal },
        {
          maxSteps: opts?.maxSteps,
          ...(remaining !== undefined ? { budget: toReactorBudget(remaining) } : {}),
          ...(remaining !== undefined ? { tokenCap: remaining } : {}),
          deadlineAt: ctx.startedAt + ctx.termination.timeoutMs,
          ...(deps.tier ? { tier: deps.tier } : {}),
          ...(deps.effort ? { effort: deps.effort } : {}),
          scope,
          ...(seedHistory && seedHistory.length > 0 ? { seedHistory } : {}),
        },
      );
      // fork 作用域跨轮接续：步骤经 state.seedHistory 累积（主链作用域由链自然续接，不线程）
      if (scope === 'fork') ctx.state.seedHistory = r.steps;
      return {
        status: r.done ? 'done' : 'fail',
        reply: r.reply,
        tokens: r.tokensUsed ?? 0,
        ...(r.completionUsed !== undefined ? { completionUsed: r.completionUsed } : {}),
        ...(r.genMs !== undefined ? { genMs: r.genMs } : {}),
        ...(r.ttftMs !== undefined ? { ttftMs: r.ttftMs } : {}),
        ...(r.ttftRounds !== undefined ? { ttftRounds: r.ttftRounds } : {}),
        history: r.steps,
        ...(r.stopReason !== undefined ? { stopReason: r.stopReason } : {}),
      };
    },
  };
}

/** 目标提炼节点（/goal 显示口径 2026-12-28 用户裁定「显示提取后的目标,不要显示原文」）：
 *  goal 循环首步前置一次独立小调用（judge 同款 chat 桩形态），把用户原始请求提炼成正式目标——
 *  submit_distilled_goal 工具协议强约束；ctx.state.goal 原地更新（后续 agent/check 消费提炼后），
 *  criteria 产物走 NodeOutput.criteria（check 输入清单第一优先级直用）并同时织回文本验收段
 *  （parseCriteria 协议段标,显示链与判据链共用同一提炼后文本）；解析失败按原文回退（fail-bounded） */
export function distillGoalNode(deps: LoopDeps): LoopEngineNode {
  return {
    id: 'distill',
    kind: 'agent',
    run: async (ctx: LoopContext, _input: NodeOutput | null): Promise<NodeOutput> => {
      const raw = typeof ctx.state.goal === 'string' ? ctx.state.goal : '';
      if (raw.trim() === '') return { status: 'pass', tokens: 0 };
      let distilled: DistilledGoal | null = null;
      try {
        const chat = deps.model.chat;
        if (chat) {
          const res = await chat.call(deps.model, {
            messages: [{ role: 'user', content: buildGoalDistillPrompt(raw) }],
            tools: GOAL_DISTILL_TOOLS,
            ...(deps.signal !== undefined ? { signal: deps.signal } : {}),
          });
          const call = res.toolCalls.find((t) => t.name === 'submit_distilled_goal');
          if (call) {
            const j = JSON.parse(call.argsJson) as { goal?: unknown; criteria?: unknown };
            if (typeof j.goal === 'string' && j.goal.trim() !== '') {
              const criteria = Array.isArray(j.criteria)
                ? j.criteria
                    .filter((c): c is Record<string, unknown> => c !== null && typeof c === 'object')
                    .map((c) => ({ id: String(c['id'] ?? '').trim(), desc: String(c['desc'] ?? '').trim() }))
                    .filter((c) => c.id !== '' && c.desc !== '')
                : null;
              distilled = { goal: j.goal.trim(), criteria: criteria !== null && criteria.length > 0 ? criteria : null };
            }
          }
        }
      } catch {
        // fail-bounded：提炼调用失败按原文回退（不阻断循环）
      }
      if (distilled === null) return { status: 'pass', tokens: 0 };
      const goalText =
        distilled.criteria !== null
          ? `${distilled.goal}（验收标准：${distilled.criteria.map((c) => `${c.id}=${c.desc}`).join('; ')}）`
          : distilled.goal;
      ctx.state.goal = goalText;
      return {
        status: 'pass',
        reply: goalText,
        tokens: 0,
        ...(distilled.criteria !== null
          ? { criteria: distilled.criteria.map((c) => ({ id: c.id, desc: c.desc, passed: false })) }
          : {}),
      };
    },
  };
}

/** check 节点：准则三优先级（输入清单 > goal 内嵌段 > goal 隐式条件）；规则谓词优先、模型判据兜底；全过 done、未过写 deficits */
export function checkNode(
  deps: LoopDeps,
  opts?: { ruleCheckers?: Record<string, (io: { ctx: LoopContext; goal: string }) => Promise<boolean> | boolean> },
): LoopEngineNode {
  return {
    id: 'check',
    kind: 'check',
    run: async (ctx: LoopContext, input: NodeOutput | null): Promise<NodeOutput> => {
      // 准则来源三优先级：显式输入清单 > goal 内嵌段 > goal 整体隐式条件（规格 §4 条件自由化）
      let criteria: CriterionResult[];
      if (isCriteriaInput(input?.criteria)) {
        criteria = input.criteria.map((c) => ({
          id: String(c.id),
          desc: String(c.desc),
          passed: false,
        }));
      } else {
        const goal = typeof ctx.state.goal === 'string' ? ctx.state.goal : '';
        const parsed = parseCriteria(goal);
        // 条件自由化（规格 §4）：无内嵌段时 goal 整体作为单一隐式条件（走模型判据），替代「立即 fail 空转」
        criteria = parsed ?? [{ id: 'condition', desc: goal, passed: false }];
      }

      const goal = typeof ctx.state.goal === 'string' ? ctx.state.goal : '';
      const outcomes: JudgeOutcome[] = [];
      for (let i = 0; i < criteria.length; i++) {
        const evidence = deriveExecEvidence(Array.isArray(input?.history) ? (input.history as HistoryStep[]) : undefined);
        const outcome = await judgeOne(deps, opts?.ruleCheckers ?? {}, criteria[i], ctx, goal, evidence);
        outcomes.push(outcome);
        if (outcome.kind === 'judged' && outcome.result.verdict === 'impossible') break; // 短路：不可满足即整体终局（规格 §5）
      }

      // 聚合优先级（规格 §5）：impossible 短路 > fatal > recoverable 耗尽 > 常规 done/deficits
      const judged = outcomes
        .filter((o): o is Extract<JudgeOutcome, { kind: 'judged' }> => o.kind === 'judged')
        .map((o) => o.result);
      const imp = judged.find((c) => c.verdict === 'impossible');
      if (imp) {
        return {
          status: 'fail',
          criteria: judged,
          tokens: 0,
          terminal: { status: 'failed', error: `Goal judged unsatisfiable: ${imp.evidence ?? imp.desc}` },
        };
      }
      const fatal = outcomes.find(
        (o): o is Extract<JudgeOutcome, { kind: 'blocked' }> => o.kind === 'blocked' && o.severity === 'fatal',
      );
      if (fatal) {
        return {
          status: 'fail',
          criteria: judged,
          tokens: 0,
          terminal: { status: 'failed', error: `Judge unavailable (auth/quota/model): ${fatal.message}` },
        };
      }
      const exhaust = outcomes.find((o): o is Extract<JudgeOutcome, { kind: 'blocked' }> => o.kind === 'blocked');
      if (exhaust) {
        return {
          status: 'fail',
          criteria: judged,
          tokens: 0,
          terminal: { status: 'paused', error: `Judge temporarily unavailable (retried ${MAX_JUDGE_RETRIES} times): ${exhaust.message}` },
        };
      }

      const failed = judged.filter((c) => !c.passed);
      if (failed.length === 0) return { status: 'done', criteria: judged, tokens: 0 };
      ctx.state.deficits = failed;
      return {
        status: 'fail',
        criteria: judged,
        reply: `failed: ${failed.map((c) => `${c.id}=${c.desc}`).join('; ')}`,
        tokens: 0,
      };
    },
  };
}

/** gate 节点：外部断言谓词，passed → pass，否则 fail + reason */
export function gateNode(
  opts?: { assert?: (ctx: LoopContext) => Promise<{ passed: boolean; reason?: string }> | { passed: boolean; reason?: string } },
): LoopEngineNode {
  return {
    id: 'gate',
    kind: 'gate',
    run: async (ctx: LoopContext): Promise<NodeOutput> => {
      const assert = opts?.assert ?? (() => ({ passed: true }));
      const r = await assert(ctx);
      if (r.passed) return { status: 'pass', tokens: 0 };
      return { status: 'fail', reply: r.reason, tokens: 0 };
    },
  };
}

/** router 节点：产出 route 跳转目标；undefined → 顺序续流 */
export function routerNode(
  opts?: { route?: (io: { ctx: LoopContext; prev: NodeOutput | null }) => string | undefined },
): LoopEngineNode {
  return {
    id: 'router',
    kind: 'router',
    run: (ctx: LoopContext, prev: NodeOutput | null): NodeOutput => {
      const route = opts?.route?.({ ctx, prev });
      return route !== undefined ? { status: 'pass', route, tokens: 0 } : { status: 'pass', tokens: 0 };
    },
  };
}
