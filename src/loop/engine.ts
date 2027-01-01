import {
  CriterionResult,
  HistoryStep,
  LoopContext,
  LoopNodeBase,
  LoopTermination,
  ModelTier,
  NodeOutput,
  PromoteGate,
  SessionEvent,
  SteerLine,
  StopReason,
} from '../types';
import { guardrailStop, describeGuardrailHit } from '../harness/guardrail';
import { ModelAdapter, ModelRouter } from '../model/adapter';
import { ToolRegistry } from '../harness/tools';
import { SafetyChain } from '../harness/security/chain';
import { ContextManager } from '../harness/context';
import { RunLedger } from '../harness/ledger';
import { msg } from '../i18n';

/** 节点执行函数：async 或同步返回皆可；input 为上一节点输出（首轮 null） */
export type LoopNodeFn = (ctx: LoopContext, input: NodeOutput | null) => Promise<NodeOutput> | NodeOutput;

/** 节点：公共字段 + 执行函数（淘汰占位 LoopNode 接口） */
export type LoopEngineNode = LoopNodeBase & { run: LoopNodeFn };

/** 依赖容器（T4 收紧：显式五件套；router 可选——档位兜底为渐进装配位） */
export interface LoopDeps {
  safety: SafetyChain;
  registry: ToolRegistry;
  context: ContextManager;
  model: ModelAdapter;
  /** 项目根绝对路径（环境事实注入：提示词告知模型工作目录，杜绝相对路径瞎拼） */
  root?: string;
  /** 活动根提供者：loop 内 Reactor 轮边界环境事实巡检消费——worktree 翻转在
   *  daemon 主链（loop 模板）同样被尾追 env 行；缺席（fork 图等无接缝装配）=巡检自然 no-op */
  activeRoot?: () => string | null;
  router?: ModelRouter;
  /** 事件流旁路（5A TUI/GUI 公共地基）：透传给循环内构造的 Reactor；缺省零副作用 */
  onEvent?: (e: SessionEvent) => void;
  /** per-run 成本账本透传：Loop/Graph 内构造的 Reactor 同样落 runs/<id>（成本观测不分通道） */
  ledger?: RunLedger;
  /** 用户级模型档位（run 级常量，对标 Claude Code：模型档位是用户参数）：装配点注入，agent/角色节点原样下传 Reactor */
  tier?: ModelTier;
  /** 缺省思考强度（run 级常量，对标 tier）：下传循环内构造的 Reactor；请求级参数、不进提示词 */
  effort?: import('../types').ReasoningEffort;
  /** 输出样式分叉（交互面级 run 常量，进稳定段）：装配面注入（TUI=terminal）；缺省回 MARKDOWN_LINE 通用约定 */
  outputStyle?: import('../types').OutputStyle;
  /** 会话形态随主链 Reactor 同源透传（sunx 稳定段分支）：'sunx' = 身份槽替换 +
   *  编排章程行（prompts/shared.ts 单点；agent 节点 childDeps 原样下传 new Reactor）；缺席=standard 字节不变 */
  kind?: import('../types').SessionKind;
  /** 命令 shell 完整路径事实行（会话级环境事实，进稳定段）：agent 节点 childDeps 原样下传 new Reactor */
  shell?: string;
  /** 用户中断信号（Esc/Ctrl+C）：agent 节点下传 Reactor；判据模型调用同样尊重（见 nodes.ts modelJudge） */
  signal?: AbortSignal;
  /** 插入发送让路面（front 置首）：装配根注入，agent 节点原样下传 Reactor（仅 session 作用域消费） */
  promote?: PromoteGate;
  /** 运行中穿插通道（对标 CC queued messages，用户→运行时方向）：下传循环内构造的 Reactor，session 主链步边界 drain 消费；fork 私有面不消费（reactor 侧 scope 闸门） */
  steer?: () => SteerLine[];
  /** 作用域：session=主链追加（缺省）；fork=私有执行（零主链回写，graph loop 节点用） */
  scope?: 'session' | 'fork';
  /** 子智能体执行单元（harness 装配注入，内联 import 规避模块环）：贯通到循环内构造的 Reactor（spawn 预算源挂载） */
  runner?: import('../harness/subagent').SubagentRunner;
  /** 后台沉淀管线（装配层注入；CLI 收尾 await drain 用）：纯类型依赖，内联 import 规避模块环 */
  pipeline?: import('../harness/memory/pipeline').MemoryPipeline;
  /** MCP 装配就绪门槛（Harness 注入）：run 入口统一 await——mcp__ 工具注册完成后才进首节点；拒绝转确定性 failed（装配期 fail-fast 收敛为节点状态）。
   *  返回值=会话内热载漂移说明行（mcp.json 变更重注册后的工具面 diff；引擎按 notice 行落链） */
  mcpReady?: () => Promise<string[] | void>;
  /** MCP 连接收口（Harness 注入）：CLI 命令收尾关闭 stdio 子进程，防悬挂事件循环 */
  mcpClose?: () => Promise<void>;
  /** MCP 装配警告单·链面（Harness 注入）：一次化口径（同文案只进链一次，恢复摘录后重报）——
   *  每轮 append 持续失败 server 的同文案即 O(runs) 刷屏（D59）；展示面（TUI 上屏/自检）走 harness.mcpWarnings 全量 */
  mcpWarnings?: () => string[];
  /** 沉淀双钩子透传（harness 装配注入）：loop 内构造的 Reactor 与单发 Reactor 同语义——收口零等待入队、全终态触发 */
  settle?: (r: import('../harness/reactor').SettlePayload) => import('../types').SettleNotice | void | Promise<import('../types').SettleNotice | void>;
  settleMemory?: (r: import('../harness/reactor').SettlePayload) => import('../types').SettleNotice | void | Promise<import('../types').SettleNotice | void>;
  /** 渲染期图片历史半径（spec §3.2 settings 键 imageHistoryLimit，harness 装配期解析注入）：agent 节点随 deps 下传循环内构造的 Reactor */
  imageHistoryLimit?: number;
}

/** Loop 运行结果：终态三分 done/failed/paused；paused 仅用于预算超支（不伪造完成） */
export interface LoopRunResult {
  status: 'done' | 'failed' | 'paused';
  iterations: number;
  tokensUsed: number;
  /** 输出 tokens 跨节点累加（agent 节点透传；RunOutcome 同名透传——token 速度分子） */
  completionUsed?: number;
  /** 模型请求时长 ms 跨节点累加（agent 节点透传；RunOutcome 同名透传） */
  genMs?: number;
  /** 首字延迟 ms 跨节点累加（agent 节点透传；RunOutcome 同名透传） */
  ttftMs?: number;
  /** 计得首字延迟的模型轮数（agent 节点透传；RunOutcome 同名透传） */
  ttftRounds?: number;
  reply?: string;
  criteria?: CriterionResult[];
  /** 步骤 history（done 时透传 agent 节点产物）：调用方链式 seed 下一 run 的前缀连续基座 */
  history?: HistoryStep[];
  state: Record<string, unknown>;
  error?: string;
  /** 终止原因（新增）：done=验收通过；其余为护栏越限或模型失败 */
  stopReason?: StopReason;
}

/** Loop 引擎：主干顺序执行 + router 跳转；每节点边界四重终止检查（验收→超时→预算→迭代） */
export class LoopEngine {
  private nodes: LoopEngineNode[];
  private index: Map<string, number>;
  private deps: LoopDeps;
  private termination: LoopTermination;
  private hooks: {
    onNodeStart?: (node: LoopEngineNode, ctx: LoopContext) => void;
    onNodeEnd?: (node: LoopEngineNode, out: NodeOutput, ctx: LoopContext) => void;
  };

  constructor(
    nodes: Array<LoopNodeBase & { run: LoopNodeFn }>,
    deps: LoopDeps,
    termination: LoopTermination,
    hooks?: {
      onNodeStart?: (node: LoopEngineNode, ctx: LoopContext) => void;
      onNodeEnd?: (node: LoopEngineNode, out: NodeOutput, ctx: LoopContext) => void;
    },
  ) {
    this.nodes = [...nodes];
    this.index = new Map();
    for (let i = 0; i < nodes.length; i++) this.index.set(nodes[i].id, i);
    this.deps = deps;
    this.termination = termination;
    this.hooks = hooks ?? {};
    if (this.nodes.length === 0) throw new Error('LoopEngine: node list is empty');
  }

  /** 运行至终态 */
  async run(
    goal: string,
    opts?: { state?: Record<string, unknown> },
  ): Promise<LoopRunResult> {
    // MCP 装配就绪门槛（fail-fast 收敛为确定性失败）：mcp__ 工具注册完成后才进首节点
    if (this.deps.mcpReady) {
      try {
        const drift = await this.deps.mcpReady();
        // 会话内热载漂移行落链：mcp.json 变更重注册后的工具面 diff——本轮 Reactor 种子
        // 在其之后捕获（agentNode 逐 run 构造），wire 即携带「新增/移除/更新工具」认知
        for (const line of Array.isArray(drift) ? drift : []) {
          this.deps.context.appendChain([{ action: 'notice', observation: line }]);
        }
      } catch (e) {
        return { status: 'failed', iterations: 0, tokensUsed: 0, state: {}, error: `MCP_ASSEMBLY_FAILED: ${e instanceof Error ? e.message : String(e)}` };
      }
      // 降级警告尾追进链（notice 行）：服务器失败只损失该服务器工具，模型与读者按「后到者优先」感知可用面
      const warnings = this.deps.mcpWarnings?.() ?? [];
      for (const w of warnings) {
        this.deps.context.appendChain([{ action: 'notice', observation: `MCP warning: ${w}` }]);
      }
    }
    const ctx: LoopContext = {
      iteration: 0,
      state: { ...(opts?.state ?? {}), goal },
      tokensUsed: 0,
      completionUsed: 0,
      genMs: 0,
      ttftMs: 0,
      ttftRounds: 0,
      startedAt: Date.now(),
      termination: this.termination,
    };
    let cursor = 0;
    let input: NodeOutput | null = null;

    while (true) {
      const node = this.nodes[cursor];

      // 边界检查（本轮执行前）：统一判定函数，顺序 超时 → 预算 → 迭代（D7 时间优先）
      const hit = guardrailStop({
        now: Date.now(),
        deadlineAt: ctx.startedAt + this.termination.timeoutMs,
        tokensUsed: ctx.tokensUsed,
        tokenCap: this.termination.maxTokens,
        iteration: ctx.iteration,
        maxIterations: this.termination.maxIterations,
      });
      // 用户中断（Esc/Ctrl+C）：节点边界最先检查——agent 节点内部经 Reactor 即刻停，引擎在此不再进入下一节点；
      // 中断走 paused（可续走，同预算语义），修正环保留已完成的上下文，重跑 /goal 继续
      if (this.deps.signal?.aborted) {
        return this.finish(ctx, 'paused', { stopReason: 'interrupted', error: msg('loop.terminal.interrupted') });
      }
      if (hit) {
        // 状态映射与文案单点（describeGuardrailHit）：与 graph 引擎共用，不再各自手写（文案已分叉过）
        const m = describeGuardrailHit(hit, {
          timeoutMs: this.termination.timeoutMs,
          maxTokens: this.termination.maxTokens,
          maxIterations: this.termination.maxIterations,
          tokensUsed: ctx.tokensUsed,
        });
        return this.finish(ctx, m.status, { error: m.error, stopReason: hit });
      }

      this.hooks.onNodeStart?.(node, ctx);
      const out = await node.run(ctx, input);
      ctx.iteration += 1; // iterations = 已完成的节点执行步（所有终态统一按此报告）
      ctx.tokensUsed += out.tokens; // 引擎统一累加，节点不自管
      ctx.completionUsed += out.completionUsed ?? 0; // token 速度两元同口径跨节点累加（时长/输出只在 agent 节点产出）
      ctx.genMs += out.genMs ?? 0;
      ctx.ttftMs += out.ttftMs ?? 0;
      ctx.ttftRounds += out.ttftRounds ?? 0;
      this.hooks.onNodeEnd?.(node, out, ctx);

      // 节点返回后若已被中断（agent 内部 reactor 因 signal 提前收束）：立即 paused，不走 fail/判据分支
      if (this.deps.signal?.aborted) {
        return this.finish(ctx, 'paused', { stopReason: 'interrupted', error: msg('loop.terminal.interrupted') });
      }

      // ① 验收通过：节点自报 done，或 check 节点全过（pass）→ 成功终态（每步后最先判定，优先于失败与上限）
      if (out.status === 'done' || (node.kind === 'check' && out.status === 'pass')) {
        return this.finish(ctx, 'done', { reply: out.reply, criteria: out.criteria, history: out.history, stopReason: 'done' });
      }

      // ①' 节点请求立即终局（check 判据 impossible / 判据不可恢复错误 → failed；可恢复重试耗尽 → paused；规格 §6）
      if (out.terminal) {
        return this.finish(ctx, out.terminal.status, { error: out.terminal.error });
      }

      // check 节点 fail = 验收未过（续流至 router 修正环，fail-bounded 由迭代/超时兜底）；其余节点 fail = 硬失败
      if (out.status === 'fail' && node.kind !== 'check') {
        const detail = out.reply ?? msg('loop.fail.noDetail');
        return this.finish(ctx, 'failed', {
          error: msg('loop.fail.nodeFailed', { node: node.id, detail }),
          ...(out.stopReason !== undefined ? { stopReason: out.stopReason } : {}),
        });
      }
      input = out;

      // 路由：显式 route 优先；否则顺序推进（环式回绕，route 跳转与顺序执行共用同一步进）
      if (out.route !== undefined) {
        const next = this.index.get(out.route);
        if (next === undefined) {
          return this.finish(ctx, 'failed', {
            error: `Unknown route target node id: ${out.route}`,
          });
        }
        cursor = next;
      } else {
        cursor = (cursor + 1) % this.nodes.length;
      }
    }
  }

  /** 终态组装：iterations 取 ctx.iteration 实测值 */
  private finish(
    ctx: LoopContext,
    status: LoopRunResult['status'],
    extra: { reply?: string; criteria?: CriterionResult[]; history?: HistoryStep[]; error?: string; stopReason?: StopReason },
  ): LoopRunResult {
    const r: LoopRunResult = {
      status,
      iterations: ctx.iteration,
      tokensUsed: ctx.tokensUsed,
      state: ctx.state,
      ...(ctx.completionUsed > 0 ? { completionUsed: ctx.completionUsed } : {}),
      ...(ctx.genMs > 0 ? { genMs: Math.round(ctx.genMs) } : {}),
      ...(ctx.ttftMs > 0 ? { ttftMs: Math.round(ctx.ttftMs) } : {}),
      ...(ctx.ttftRounds > 0 ? { ttftRounds: ctx.ttftRounds } : {}),
    };
    if (extra.reply !== undefined) r.reply = extra.reply;
    if (extra.criteria !== undefined) r.criteria = extra.criteria;
    if (extra.history !== undefined) r.history = extra.history;
    if (extra.error !== undefined) r.error = extra.error;
    if (extra.stopReason !== undefined) r.stopReason = extra.stopReason;
    return r;
  }
}
