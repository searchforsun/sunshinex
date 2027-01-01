import { ChainAction, ContextItem, ModelTier, OutputStyle, PromoteGate, ReasoningEffort, RouteDecision, SessionEvent, SessionKind, SettleNotice, SteerLine, StopReason, ChatRequest, ChatResult, I18nSidecar } from '../types';
import { msg, userNotice } from '../i18n';
import { guardrailStop } from './guardrail';
import { ModelAdapter, ModelRouter, RouteHint, UsageHooks } from '../model/adapter';
import type { SubagentRunner } from './subagent';
import { ToolRegistry } from './tools';
import { RunLedger } from './ledger';
import { SafetyChain } from './security/chain';
import { BatchRunner } from './batch-runner';
import { toolArgsProgressOf } from './tool-args-progress';
import type { ToolArgsProgress } from './tool-args-progress';
import { stableSegmentOf } from './prompts/shared';
import { entityContainersLineAssembled } from './entity-containers';
import { autoCompactionBudget, chainToHistoryItems, ContextManager, ensureEnvWorkdirFact, runCompaction, type AutoCompactionBudget, type PrivateCompactionHost } from './context';
import { newId } from '../ids';
import { envWorkdirLine } from './prompts/shared';
import { buildMessages, formatToolCallLine, PHASE_ACTION, TOOL_CALL_ACTION, TOOL_RESULT_ACTION } from './context/messages';
import { resolveMemoryConfig } from '../config/memory-config';
import { DEFAULT_IMAGE_HISTORY_LIMIT } from '../config/image-history';
import { reactorMaxStepsEnv, reciteEveryEnv, subagentTokenCapEnv } from '../config/termination-config';

/** 任务输入：goal 为观测标签（ledger/settle 留痕），不进提示词——真实任务文本走链尾「当前指令行」 */
export interface Task { goal: string; }
/** 链行（与会话链 HistoryStep 同构）：reasoning=该轮模型思考原文（思考模式续轮回传载荷，挂 phase 行/批首调用行）；
 *  images=随行图片附件（工具结果截屏回流/用户穿插行，图片通道二经 resultRow 第二参入链）；
 *  action 与 HistoryStep 同收窄 ChainAction（types.ts 单点登记），回写主链零对位转换 */
export interface StepRecord { step: number; action?: ChainAction; observation: string; reasoning?: string; thinkSeconds?: number; images?: string[]; }
export interface RunResult {
  steps: StepRecord[];
  done: boolean;
  reply?: string;
  tokensUsed?: number;
  /** 输出 tokens 累计（completion_tokens；token 速度分子。端点不回传缺场） */
  completionUsed?: number;
  /** 模型请求时长累计 ms（不含工具执行；decode 窗=genMs−ttftMs） */
  genMs?: number;
  /** 首字延迟累计 ms（请求发出→首增量，仅流式轮计；平均 TTFT=ttftMs/ttftRounds） */
  ttftMs?: number;
  /** 计得首字延迟的模型轮数（TTFT 平均的分母） */
  ttftRounds?: number;
  /** 路由观测：本 run 实际生效的最后一次决策（模型偏好覆盖时以偏好为准） */
  route?: RouteDecision;
  /** 终止原因（新增）：done=正常完成；model-error=模型失败；其余为护栏越限 */
  stopReason?: StopReason;
  /** 压缩水位（步骤号）：>0 表示此号之前的步骤已折叠进压缩块 */
  compactedUpTo?: number;
}

/** 显式限额：maxSteps/tokenCap/deadlineAt 为硬边界，budget 仅用于上下文窗口压缩判定（两量纲） */
export interface ReactorLimits {
  maxSteps?: number;
  budget?: AutoCompactionBudget;
  /** 累计 token 硬上限（与编排层 maxTokens 同量纲） */
  tokenCap?: number;
  /** 绝对截止时刻（ms epoch） */
  deadlineAt?: number;
}

export interface ReactorOpts extends ReactorLimits {
  routeHint?: RouteHint;
  /** 用户级档位（run 级常量）：显式指定优先于 hint 推导与缺省；整场恒定，不随步重估、无模型自调通道 */
  tier?: ModelTier;
  /** 缺省思考强度（run 级常量，对标 tier）：run 级覆盖优先，缺省回适配器 cfg/env；请求级参数、不进提示词 */
  effort?: import('../types').ReasoningEffort;
  /** 作用域：session=主链（收束自动回写）；fork=私有执行（零回写，graph 节点/内部任务用） */
  scope?: 'session' | 'fork';
  /** fork 私有前缀（graph 组合角色行/节点任务行用）；缺省 seed = 会话链视图（结构性 fork） */
  seedHistory?: StepRecord[];
}

export interface ReactorDeps {
  registry: ToolRegistry;
  safety: SafetyChain;
  context: ContextManager;
  model: ModelAdapter;
  /** 项目根绝对路径（环境事实注入：提示词告知模型工作目录，杜绝相对路径瞎拼） */
  root?: string;
  /** 活动根提供者（worktree 会话）：仅喂轮边界环境事实巡检 ensureEnvFact——
   *  翻转/压缩折叠/回退错位统一在 session 作用域边界重建；
   *  null/缺省=主根（与 deps.root 同字节） */
  activeRoot?: () => string | null;
  router?: ModelRouter;
  /** 成功沉淀钩子：任一终态收口触发一次（done / failed / stopped，D4 全终态）；返回的说明行（SettleNotice——text 与旁车随行）尾追为链尾 notice 行（规格 §10）+ notice 事件（用户面旁车同文）；抛错被吞并记链行（沉淀失败不倒灌任务成败） */
  settle?: (r: SettlePayload) => SettleNotice | void | Promise<SettleNotice | void>;
  /** 记忆提取挂点（auto memory §4）：与 settle 同点、全终态触发一次（失败/中止任务同样入队）；返回的说明行尾追为链尾 notice 行（规格 §10）；旁路纪律=失败不倒灌任务成败（reactor 侧再兜一层 catch） */
  settleMemory?: (r: SettlePayload) => SettleNotice | void | Promise<SettleNotice | void>;
  /** 运行中穿插通道（对标 CC queued messages，用户→运行时方向、非模型工具面）：每个步边界 drain 一次，返回待投递的用户穿插行（text+随行 images，按入队序、取走即消费）；缺省无通道 */
  steer?: () => SteerLine[];
  /** per-run 成本账本（可选）：run 收尾聚合落 runs/<id>；缺省不落账 */
  ledger?: RunLedger;
  /** 事件流旁路（TUI/GUI 公共地基）：发射即旁路，不注入零副作用；主链/账本语义不受影响 */
  onEvent?: (e: SessionEvent) => void;
  /** 子智能体执行单元（harness/装配根注入）：run 起止挂/摘 spawn 预算源；缺省无 spawn 能力 */
  runner?: SubagentRunner;
  /** 用户中断信号（Esc/Ctrl+C）：步边界最先检查，在途模型调用经 adapter 即刻中止；中止态转 interrupted 终态 */
  signal?: AbortSignal;
  /** 插入发送让路面（front 置首）：仅 session 作用域下传工具面——在途/新起前台阻塞工具转后台/提前返回，
   *  主循环尽快回到步边界消费插入行；fork 子代（子智能体/图节点/队友）不透传 */
  promote?: PromoteGate;
  /** 输出样式分叉（交互面级 run 常量，进稳定段）：装配面注入（TUI=terminal）；缺省回 MARKDOWN_LINE 通用约定、前缀基线字节不变 */
  outputStyle?: OutputStyle;
  /** 会话形态（sunx §17.1，进稳定段）：'sunx' = 身份槽替换 + 编排章程行尾随（stableSegmentOf 单点分叉）；
   *  缺席/standard 前缀基线字节不变。与 HarnessOptions.kind 同名同域；loop 内 Reactor 的同源透传
   *  在装配根（createKernelRuntime LoopDeps，后续任务接线） */
  kind?: SessionKind;
  /** worker 覆写尾行：true=稳定段尾追
   *  SUNX_WORKER_TAIL——chain 通道子执行体继承 sunx 同面稳定段但无 dispatch 工具，身份行
   *  「你没有执行工具」是假命题，子代自认调度器拒活；尾行只保留结构性废黜（编排者规则
   *  不适用+亲自执行，反向约束删除——工具清单自会说话）。装配点：subagent chain 路径，父
   *  kind==='sunx' 才注入；主链/standard/clean 通道恒缺席（clean=standard 面，零旗标） */
  sunxWorker?: boolean;
  /** 渲染期图片历史半径（spec §3.2 settings 键 imageHistoryLimit，config/image-history.ts 装配期解析注入）：
   *  chatRound 透传 buildMessages 第二参；缺省 3（与 buildMessages 参数缺省一致） */
  imageHistoryLimit?: number;
  /** 数据域事实行源（系统上下文说明两个地址）：会话数据目录进稳定段
   *  （resolveDataDir 产物，会话级常量→字节冻结合规）；全域同给含 channels——
   *  隔离只防目录误踩，不防知情；缺席=行不落，逐字节旧行为 */
  dataDir?: string;
  /** 命令执行 shell 完整路径（会话级环境事实，进稳定段；会话装配期一次解析，缺席不落行） */
  shell?: string;
}

/** 收口沉淀载荷（规格 §3.2）：outcome = 终态归一值（done/failed/stopped）；无最终答复时 reply 归一为空串 */
type SettleOutcome = 'done' | 'failed' | 'stopped';
export interface SettlePayload {
  goal: string;
  reply: string;
  outcome: SettleOutcome;
  digest: string;
}

/** 收口步骤摘要（规格 §3.2）：每步 [tool] 观察首行 → 供 learned 提炼与记忆提取自判；
 *  取尾 maxSteps 步（最近的更有价值）、单步截 itemChars、总长截 totalChars（自头部截、保尾部）。 */
export function buildStepDigest(
  steps: StepRecord[],
  cfg: { maxSteps: number; itemChars: number; totalChars: number },
): string {
  const tail = steps.slice(-cfg.maxSteps);
  const lines = tail.map((s) => {
    const action = (s.action ?? 'note').slice(0, 40);
    const first = String(s.observation ?? '').split('\n')[0].slice(0, cfg.itemChars);
    return `[${action}] ${first}`;
  });
  const out = lines.join('\n');
  return out.length > cfg.totalChars ? out.slice(out.length - cfg.totalChars) : out;
}

/** 最小 Reactor：observe → think → act → observe 线性循环（chat 消息视图单通道） */
/** 生成期 write/edit 入参快照 → 部分 input（pending tool-call 行初始态；后续增量经 tool-args 追加） */
function partialToolInput(toolName: string, prog: ToolArgsProgress): Record<string, unknown> {
  const input: Record<string, unknown> = {};
  if (prog.path !== undefined) input.path = prog.path;
  if (toolName === 'write') {
    if (prog.text !== undefined) input.content = prog.text;
  } else if (toolName === 'edit') {
    if (prog.oldText !== undefined) input.oldString = prog.oldText;
    if (prog.text !== undefined) input.newString = prog.text;
  }
  return input;
}

export class Reactor {
  /** 批次执行器（H5 抽件）：签名去重/串并政策/扇出/逐结果回发的执行面单点；Reactor 只持引用，消息装配不进批次面 */
  private readonly batches: BatchRunner;

  constructor(private deps: ReactorDeps) {
    // 构造体接线（勿挪字段初始化器：ES2022 类字段先于构造体赋值，取不到参数属性 deps）；
    // 事件旁路口窄化为批次两类事件直连本类 emit——ts 盖点单点、抽出件不捕 Reactor；
    // i18n 旁车第 4 参透传（P4a：工具回执铸造随行，BatchRunner 只随事件面不触观察文本）
    this.batches = new BatchRunner({
      registry: deps.registry,
      safety: deps.safety,
      emit: (type, text, payload, i18n) => this.emit(type, text, payload, i18n),
    });
  }

  async run(task: Task, opts?: ReactorOpts): Promise<RunResult> {
    this.batches.reset(); // 批次计数按 run 隔离：跨任务不累计
    const maxSteps = opts?.maxSteps ?? reactorMaxStepsEnv() ?? 400;
    const router = this.deps.router ?? new ModelRouter().bindDefault(this.deps.model);
    // 档位（run 级常量，对标 Claude Code：模型档位是用户级参数）：显式 tier > 外部 hint 推导 > 缺省 medium；
    // 整场恒定——不随上下文占比逐步重估，模型无自调档通道（提示词无档位行）；换档即换模型，
    // 属用户显式触发的跨模型重算事件（CLAUDE.md §11 不变量④）
    const derived = router.route(opts?.routeHint);
    const tier: ModelTier = opts?.tier ?? derived.tier;
    const route: RouteDecision = opts?.tier
      ? {
          tier,
          reason: 'user:tier',
          bound: router.boundTiers().includes(tier),
          adapterProvider: router.resolve(tier).provider,
        }
      : derived;
    const adapter = router.resolve(tier);
    // 缺省预算：窗口随当前生效模型走（适配器自带 contextWindow 优先——/model 多源每模型配置；
    // 回退 SUNSHINEX_CONTEXT_WINDOW，再回退内建 200k 长上下文安全水位；状态栏「上下文占用」分母与
    // 压缩占比共用此基准）；非法值 fail-fast（contextWindowEnv，对齐 MAX_STEPS/MAX_LOOP_ITERATIONS 同款口径）
    // 压缩阈值（% 占用，settings 语义键 compactionThreshold / env 槽，缺省 80=占用到 80% 压缩，
    // [10,95] 硬限 fail-fast——用户口径「一个数超过就压」，reserve 由阈值倒推，预算单点 autoCompactionBudget）
    const budget = opts?.budget ?? autoCompactionBudget(adapter);
    const tokenCap = opts?.tokenCap;
    const deadlineAt = opts?.deadlineAt;
    this.emit('route', undefined, { tier: route.tier, reason: route.reason });
    let lastCompactStep = -2; // 滞回：初始可压（step − (−2) ≥ 2 恒成立）
    let reactiveUsed = false; // 反应式压缩兜底：每 run 至多重试一次，防「压缩→仍越限」死循环
    // fork 模型缺省基座：会话链视图即本 run 前缀（结构性 fork，不传 seed 即续接主链）；
    // 新步骤号自链尾续起，prompt 呈「稳定段 → 链前缀 history → 新步尾部追加」形态；guardrail 迭代计数只约束本 run 新增步
    const scope = opts?.scope ?? 'session';
    // fork 私有压缩单写者：fork 子代（子智能体/图节点/队友）只压自己的上下文视图，不写共享压缩块/父链/快照
    const forkCompaction: PrivateCompactionHost | undefined =
      scope === 'fork' ? this.deps.context.forkCompactionHost(this.deps.context.compactedView()) : undefined;
    const compactHost = forkCompaction ?? this.deps.context;
    const compactWindow = forkCompaction?.window ?? this.deps.context.window;
    const compactedView = (): ContextItem[] => (forkCompaction !== undefined ? forkCompaction.compactedView() : this.deps.context.compactedView());
    const assembleFor = (history: ContextItem[]): ContextItem[] =>
      forkCompaction !== undefined
        ? [...this.deps.context.snapshotView(), ...forkCompaction.compactedView(), ...history]
        : this.deps.context.assemble(history);
    // 插入让路面只对主链 session 作用域生效：fork 子代（子智能体/图节点/队友）执行期不透传（防子代内部工具误让路）
    const promote = scope === 'session' ? this.deps.promote : undefined;
    const seed = opts?.seedHistory ?? this.deps.context.chainView();
    const seedLen = seed.length;
    const seedLastStep = seed.length > 0 ? seed[seed.length - 1].step : 0;
    const steps: StepRecord[] = [...seed];
    // 轮边界增量入链游标：appendedCount=局部 steps 已 appendChain 进主链的条目数;
    // trimmedRows=本 run 已由 runCompaction 折链(trimChainFront)的主链条目数——折链余量记账,
    // 压缩折链计数必须传「未折余量」而非累计目标(同 run 多次压缩/收束兜底重复折算即误删在链行)。
    // appendedCount 初值=种子长度:种子步已在主链上(chainView 即主链投影),游标只记「本 run 新增未入链」步;
    // 种子计入折叠目标(foldOf 种子项单独求和)
    let appendedCount = seedLen;
    let trimmedRows = 0;
    // StepRecord→链行映射单点：轮边界与收束两消费面共用一份，防漂移
    const toChainRow = (s: StepRecord) => ({ ...(s.action !== undefined ? { action: s.action } : {}), observation: s.observation, ...(s.reasoning !== undefined ? { reasoning: s.reasoning } : {}), ...(s.thinkSeconds !== undefined ? { thinkSeconds: s.thinkSeconds } : {}), ...(s.images !== undefined ? { images: s.images } : {}) });
    // 主链折叠目标计数（压缩 trim 归 runCompaction 的 chainFoldedCount 单点承载,收束点安全兜底复用）：
    // 主链中步号 ≤ 水位的条目数 = 种子全量(≤水位) + 已入链新步按水位取交——轮边界入链后已入链新步
    // 同在主链上,压缩折链必须一并计入,否则 runCompaction 只折种子部分、新步行「链+压缩块」双份
    const foldOf = (watermark: number): number =>
      seed.filter((s) => s.step <= watermark).length + steps.slice(seedLen, appendedCount).filter((s) => s.step <= watermark).length;
    // 轮边界增量入链(session 作用域限定;fork 短路——零主链回写不变量):已完成轮的链行立即落主链
    // (journal chain 行随 onContextChange 事件即时落盘)——崩溃丢失窗口从整轮收窄到在飞一轮,面板/模型
    // seed 三面随轮一致。append 抛错吞掉、游标不推进(落档尽力而为,后续边界与收束点自然补写——
    // append 未成功即无数据,无双写面;与 settle 吞错纪律同款)
    const appendNewSteps = (): void => {
      if (scope !== 'session' || steps.length <= appendedCount) return;
      try {
        this.deps.context.appendChain(steps.slice(appendedCount).map(toChainRow));
        appendedCount = steps.length;
      } catch {
        /* 吞错:持久化失败不中断任务执行 */
      }
    };
    // 压缩水位线（步骤号口径，0=无折叠）：>0 时此号及之前的 steps 已由摘要代表、不再进入 history；
    // 初值必须为 0——种子链行未经压缩、必须照常进 history（链即记忆），seedLastStep 只用于收尾回写防双写
    let compactedUpToStep = 0;
    // 压缩参拼装单点：主动压缩（滞回门收敛环）与反应式压缩（端点超长兜底）两入口共用同一份第四参
    // （预算对半、折链水位按种子链行数实时求值、摘要模型=当轮 adapter）
    const compactOpts = () => ({
      summaryTokenBudget: budget.summaryTokenBudget,
      rereadTokenBudget: budget.rereadTokenBudget,
      // 折链计数=未折余量（口径见上方游标与 foldOf 注）；fork 私有面不折主链
      chainFoldedCount: forkCompaction !== undefined ? 0 : foldOf(compactedUpToStep) - trimmedRows,
      summaryModel: adapter,
    });
    let done = false;
    // G14.83 终稿轮思考(入链挂 reply 行)
    let doneReasoning: string | undefined;
    let doneThinkSeconds: number | undefined;
    let reply: string | undefined;
    let tokensUsed = 0; // 真实模型用量累计（adapter usage 回传聚合）
    let cacheHitTokens = 0; // prompt 缓存命中累计（adapter onCache 回传聚合）
    let promptTokens = 0; // prompt tokens 累计（缓存命中率分母，与缓存命中同量纲）
    let completionUsed = 0; // 输出 tokens 累计（completion_tokens；token 速度分子——端点不回传恒 0=速度隐藏）
    let genMs = 0; // 模型请求时长累计 ms（请求发出→usage 帧到达；不含工具执行）
    let ttftMs = 0; // 首字延迟累计 ms（请求发出→首增量，仅流式轮计——平均 TTFT=ttftMs/ttftRounds）
    let ttftRounds = 0; // 计得首字延迟的模型轮数（非流式轮整响应一次到达，无 TTFT 语义不计数）
    let usageBase = 0; // per-request 覆盖语义基线：usage 是单请求全量值（流式末帧回传），跨请求累加、请求内覆盖
    let cacheBase = 0;
    let promptBase = 0;
    let completionBase = 0;
    let genMsBase = 0;
    let ttftBase = 0;
    let ttftRoundsBase = 0;
    const startedAt = Date.now();

    // spawn 预算源挂载（仅装配注入 runner 的 reactor）：子智能体 token 硬顶与父级剩余解耦——只认
    // SUNSHINEX_SUBAGENT_TOKEN_CAP（run 级解析一次，缺省不设；预算是兜底不是限制，护栏交给
    // maxSteps/deadline）；run 为单一出口（循环 break 后直达收尾 return），收尾处统一摘除；
    // 即使异常路径遗留挂载，无活动 run 期间 spawn 不可达、下一次 attach 即覆盖，陈旧闭包无害
    const subagentTokenCap = subagentTokenCapEnv();
    if (this.deps.runner) {
      this.deps.runner.attachParent(() => ({
        maxSteps,
        ...(subagentTokenCap !== undefined ? { tokenCap: subagentTokenCap } : {}),
        ...(deadlineAt !== undefined ? { deadlineAt } : {}),
        tier,
      }), this.deps.signal, {
        model: adapter,
        ...(opts?.effort !== undefined ? { effort: opts.effort } : {}),
      });
    }

    let stopReason: StopReason = 'max-steps'; // 循环出口原因：护栏越限（缺省即步数），done / model-error / interrupted 在各自分支覆盖
    for (;;) {
      // 用户中断（Esc/Ctrl+C）：步边界最先检查——在途工具调用完成后立即停，不进下一模型轮
      if (this.deps.signal?.aborted) {
        stopReason = 'interrupted';
        break;
      }
      // 运行中穿插消费（G14.89 两档语义）：步边界 drain 只取「插入发送」条目(置首标记)注入当前轮；
      // 普通排队条目不经此路径——留通道由会话层轮收束自动补跑为下一轮(排队=等当前轮完成)。
      // 用户穿插行以 task 记录尾追加 steps——下一装配面 history 自然携带（尾追、零前缀击穿），
      // session 作用域收束时随全量步骤回写主链（可审计、跨轮可见）。
      // 消费门=本 run 已起步（≥1 新步）：起步前穿插留通道，避免吞进零新步 done 终稿；
      // 仅 session 主链消费：fork 私有面不回写主链，穿插行落进去即静默丢失——交会话层收口兜底补跑
      if (this.deps.steer && scope === 'session' && steps.length > seedLen) {
        const lines = this.deps.steer().filter((l) => l.text.trim().length > 0);
        if (lines.length > 0) {
          const base = steps.length > 0 ? steps[steps.length - 1].step : seedLastStep;
          const injected = lines.map((line, i) => ({ step: base + 1 + i, action: 'task' as const, observation: line.text, ...(line.images !== undefined && line.images.length > 0 ? { images: line.images } : {}) }));
          steps.push(...injected);
          this.emit('step', 'task', { step: injected[injected.length - 1].step });
          appendNewSteps();
        }
      }
      // O4 recitation（SUNSHINEX_RECITE_EVERY,缺省关——形态待长任务 A/B 实验,HARNESS-BACKLOG O4）：
      // 长循环周期性目标重申——Manus todo.md 对标,对抗长任务 lost-in-the-middle。尾追 task 链行
      // （与穿插行同款形态,合法尾追零前缀击穿）;内容=链上最后一条 task 行（goal 是标签不进提示词,
      // 重申「要做什么」的指令文本——Task 注）。重申行占一个步号（guardrail 口径同穿插行,N≥5 时噪声级）
      const reciteEvery = reciteEveryEnv();
      if (reciteEvery > 0) {
        const doneSteps = steps.length - seedLen;
        if (doneSteps > 0 && doneSteps % reciteEvery === 0) {
          const instruction = this.deps.context.lastInstruction();
          if (instruction !== undefined) {
            steps.push({ step: steps[steps.length - 1].step + 1, action: 'task' as const, observation: `[goal reminder] ${instruction}` });
            this.emit('step', 'task', { step: steps[steps.length - 1].step });
            appendNewSteps();
          }
        }
      }
      const step = steps.length > 0 ? steps[steps.length - 1].step + 1 : 1;
      const hit = guardrailStop({
        now: Date.now(),
        ...(deadlineAt !== undefined ? { deadlineAt } : {}),
        tokensUsed,
        ...(tokenCap !== undefined ? { tokenCap } : {}),
        // 本 run 新增完成轮数（模型轮=完成步）：chat 主通道一轮入多条链行（phase/调用/观察共用同一轮步号），按去重步号计
        iteration: new Set(steps.slice(seedLen).map((s) => s.step)).size,
        maxIterations: maxSteps,
      });
      if (hit) {
        stopReason = hit;
        break;
      }
      // observe: 装配 → 估算 → 滞回门 → 收敛环（spec §2.2：压缩当轮即以收敛后上下文组装）
      let items = assembleFor(this.toHistory(steps, compactedUpToStep));
      let est = compactWindow.estimate(items);
      const overThreshold = () =>
        compactWindow.shouldCompact({ total: budget.total, used: est.used, reserve: budget.reserve });
      // 滞回门（跨步节流，环外判定一次）：≥2 新步开闸；est > total 硬越限应急旁路——保证全程 est ≤ total（C1）
      const gateOpen = step - lastCompactStep >= 2 || est.used > budget.total;
      if (gateOpen && overThreshold()) {
        // 异步提示：压缩是带摘要模型调用的异步步骤，先发 /compact 命令行 pending 帧让界面亮起
        // （与提交前置/主动 /compact 同形：GUI CommandEntryView / TUI 活动行消费），完成后回执再进下一步
        const callId = newId('cmd');
        const before = est.used;
        this.emit('tool-call', '/compact', { input: {}, callId, status: 'pending' });
        // 收敛环（环内不受滞回限制）：压缩 → 重注入 → 重装配重估；续环条件为硬越限（est > total）越阈即止，至多 2 轮
        let rounds = 0;
        try {
          do {
            // 水位先算：折叠步骤号只依赖 steps/seed，与压缩结果无关（折链交由 runCompaction 统一执行）
            compactedUpToStep = steps.length > 0 ? steps[steps.length - 1].step : seedLastStep;
            // 压缩折链归 runCompaction 单点（chainFoldedCount=未折余量,compaction.ts 契约）——此处不手动
            // trim:提前清空 chainView 会破坏 runCompaction 的归档切片与折叠选块（实测 4 钉红）;
            // 非 replay 折链生效后按实际折量推进记账（replay 幂等重放不折链、不推进）
            // 压缩协调单点：确定性选块 → 摘要（当前 run 模型，失败回退确定性）→ 门禁重注入 → 折链（防「链+压缩块」双份）
            const compacted = await runCompaction(compactHost, items, compactOpts());
            if (compacted.via !== 'replay') trimmedRows += compactOpts().chainFoldedCount;
            this.ensureEnvFactInSteps(steps, scope, compactedUpToStep); // 折后本地 steps 补 env 行（本轮后续帧恒见当前工作目录）
            lastCompactStep = step;
            items = assembleFor(this.toHistory(steps, compactedUpToStep));
            est = compactWindow.estimate(items);
            rounds++;
          } while (rounds < 2 && est.used > budget.total);
        } catch (e) {
          const cmsg = e instanceof Error ? e.message : String(e);
          // 状态校验：失败文本=原始动态 err（无固定模板）——不铸键（sidecar 缺席=英文原样），绝不铸 done
          this.emit('tool-result', cmsg, { callId, status: 'failed', ok: false });
          throw e;
        }
        // 终态铸造（P4a 四件套）：阈值压缩成功铸 done 键（en 通道=词库唯一英文来源,text 字节不变）
        const compactDone = userNotice('notice.compact.done', { before, after: est.used });
        this.emit('tool-result', compactDone.text, { callId, status: 'completed', ok: true }, compactDone.i18n);
      }

      // 上下文占用水位旁路上屏：think 前为装配面估算（exact:false，只允许向上预告）；
      // 模型回传真实 usage.prompt_tokens 后以 exact:true 覆盖（对标 Claude Code 真实上下文口径）；
      // 事件为旁路遥测不进提示词，前缀缓存零影响
      this.emit('ctx', undefined, { used: est.used, exact: false });

      // 生成期已出生 pending 的 write/edit 调用（callId→名）：异常/中断/终稿轮未执行时统一收口，不留僵尸运行行
      const pendingStreamCalls = new Map<string, string>();
      const closePendingStreamCalls = (reason: string): void => {
        if (pendingStreamCalls.size === 0) return;
        for (const [cid, tool] of pendingStreamCalls) this.emit('tool-result', reason, { callId: cid, ok: false, tool, status: 'failed' });
        pendingStreamCalls.clear();
      };
      // think：chat 消息视图单通道（tools 字段下发、tool_calls 结构化动作）；错误经本 try 统一兜底（中断/超长反应式压缩/model-error）。
      try {
        // usage 为 per-request 全量值：聚合用「基线 + 本请求覆盖」而非盲目累加——
        // 端点在多个流式帧重复携带 usage 时覆盖语义天然幂等，漏算与重复累计两类口径病一次消除
        usageBase = tokensUsed;
        cacheBase = cacheHitTokens;
        promptBase = promptTokens;
        completionBase = completionUsed;
        genMsBase = genMs;
        ttftBase = ttftMs;
        ttftRoundsBase = ttftRounds;
        // 生成计时窗口=本请求发出→usage 帧到达（usage 帧恒流式末帧）：重复帧取 max 幂等；
        // usage 不回传的端点 roundGenMs 恒 0=速度隐藏。仅计模型请求，工具执行不占窗
        const reqStart = Date.now();
        let roundGenMs = 0;
        let roundTtftMs: number | undefined;
        // 生成期工具入参进度门（write/edit 在途行数）：250ms 节流 + 值变才发——解析成本只落在
        // 非节流帧；呈现面瞬态旁路（零链面零 journal），前缀缓存零影响（与 token/reasoning 同族）
        const progressGate = new Map<number, { ms: number; lines: number; path?: string; textLen: number; oldLen: number; callId?: string }>();
        const outcome = await this.chatRound(adapter, steps, step, compactedUpToStep, compactedView(), {
          onCache: (c) => {
            if (c > 0) cacheHitTokens = cacheBase + c;
          },
          onPrompt: (p) => {
            if (p > 0) {
              promptTokens = promptBase + p;
              // 本请求真实 prompt_tokens 即模型实际看到的上下文占用：以 exact 权威覆盖估算预告
              this.emit('ctx', undefined, { used: p, exact: true });
            }
          },
          onCompletion: (c) => {
            if (c > 0) completionUsed = completionBase + c;
          },
          onFirstDelta: () => {
            // TTFT 拆分：首增量时刻−请求起点；每请求至多计一次（适配器侧已去重）
            if (roundTtftMs === undefined) roundTtftMs = Math.max(0, Date.now() - reqStart);
          },
          onUsage: (t) => {
            if (t > 0) tokensUsed = usageBase + t;
            roundGenMs = Math.max(roundGenMs, Date.now() - reqStart);
            genMs = genMsBase + roundGenMs;
            // 流式轮拆 ttft（速度分母=genMs−ttft 纯解码窗）；非流式轮无增量整窗按解码计（ttft 0、不计数）
            const ttft = roundTtftMs ?? 0;
            ttftMs = ttftBase + ttft;
            if (roundTtftMs !== undefined) ttftRounds = ttftRoundsBase + 1;
            this.emit('usage', undefined, { tokens: t, turnTotal: tokensUsed, cacheHitTotal: cacheHitTokens, promptTotal: promptTokens, completionTotal: completionUsed, genMsTotal: Math.round(genMs), ttftMsTotal: Math.round(ttftMs), ttftRoundsTotal: ttftRounds });
          },
          onReasoning: (t) => this.emit('reasoning', t),
          onRetry: (info) => {
            if (info === null) {
              this.emit('model-retry', undefined, { recovered: true });
              return;
            }
            this.emit('model-retry', info.reason, { attempt: info.attempt, max: info.max, delayMs: info.delayMs, reason: info.reason });
          },
          onToolArgs: (calls) => {
            const now = Date.now();
            for (let ord = 0; ord < calls.length; ord += 1) {
              const c = calls[ord]!;
              const name = c.name ?? '';
              const prog = toolArgsProgressOf(name, c.args);
              const isProgress = name === 'write' || name === 'edit';
              const callId = `step:${step}-idx:${ord}`;
              let gate = progressGate.get(c.index);
              if (gate === undefined) {
                // 相变边界帧：任一工具的首片 delta=思考→出牌相变（不依赖 write/edit，reducer 据此封思考段）
                gate = { ms: now, lines: prog.lines ?? -1, ...(prog.path !== undefined ? { path: prog.path } : {}), textLen: 0, oldLen: 0 };
                progressGate.set(c.index, gate);
                this.emit('tool-args', undefined, { index: c.index, ...(c.name !== undefined ? { tool: c.name } : {}), ...(prog.path !== undefined ? { path: prog.path } : {}), ...(prog.lines !== undefined ? { lines: prog.lines } : {}) });
                if (isProgress && prog.path !== undefined) {
                  // 行出生提前到生成期（三态 pending）：与批次运行同 callId，执行/结果原位更新不换行
                  gate.callId = callId;
                  gate.textLen = prog.text?.length ?? 0;
                  gate.oldLen = prog.oldText?.length ?? 0;
                  pendingStreamCalls.set(callId, name);
                  this.emit('tool-call', name, { input: partialToolInput(name, prog), callId, status: 'pending' });
                }
                continue;
              }
              if (!isProgress) continue; // 非进度工具后续帧：边界已发，无进度可报
              if (gate.callId === undefined) {
                if (prog.path === undefined) continue;
                gate.callId = callId;
                gate.ms = now;
                gate.lines = prog.lines ?? -1;
                gate.path = prog.path;
                gate.textLen = prog.text?.length ?? 0;
                gate.oldLen = prog.oldText?.length ?? 0;
                pendingStreamCalls.set(callId, name);
                this.emit('tool-call', name, { input: partialToolInput(name, prog), callId, status: 'pending' });
                this.emit('tool-args', undefined, { index: c.index, tool: name, path: prog.path, ...(prog.lines !== undefined ? { lines: prog.lines } : {}) });
                continue;
              }
              if (prog.lines === undefined && prog.text === undefined && prog.oldText === undefined) continue;
              const textLen = prog.text?.length ?? 0;
              const oldLen = prog.oldText?.length ?? 0;
              const lines = prog.lines ?? -1;
              if (lines === gate.lines && prog.path === gate.path && textLen === gate.textLen && oldLen === gate.oldLen) continue;
              if (now - gate.ms < 250) continue;
              const textDelta = prog.text !== undefined && textLen > gate.textLen ? prog.text.slice(gate.textLen) : '';
              const oldDelta = prog.oldText !== undefined && oldLen > gate.oldLen ? prog.oldText.slice(gate.oldLen) : '';
              gate.ms = now;
              gate.lines = lines;
              if (prog.path !== undefined) gate.path = prog.path;
              gate.textLen = textLen;
              gate.oldLen = oldLen;
              this.emit('tool-args', undefined, {
                index: c.index,
                tool: name,
                callId: gate.callId,
                ...(prog.path !== undefined ? { path: prog.path } : {}),
                ...(prog.lines !== undefined ? { lines: prog.lines } : {}),
                ...(textDelta !== '' ? { textDelta } : {}),
                ...(oldDelta !== '' ? { oldTextDelta: oldDelta } : {}),
              });
            }
          },
        }, opts?.effort, this.deps.signal, promote);
        if (outcome.done) {
          closePendingStreamCalls('Tool call cancelled before execution');
          pendingStreamCalls.clear();
          done = true;
          reply = outcome.reply;
          // G14.83:终稿轮思考原文/时长上抛——链写回时挂 reply 行(刷新回放 Thought 行不丢)
          doneReasoning = outcome.reasoning;
          doneThinkSeconds = outcome.thinkSeconds;
          stopReason = 'done';
          // step done 事件发射契约（session 收束面/TUI 终态依赖此事件，前缀面不受影响）
          this.emit('step', 'done', { step });
          break;
        }
        // 轮边界增量入链:本轮链行已完成即落主链;done 轮归收束点(与 reply 行同批)。
        // 环境事实巡检不放边界(「env 行不得破坏最近前缀缓存」):边界级追加会把 env 行
        // 插进历史中段(后续轮行+reply 在其后落链)——下次 run 从该位置起整段历史失效;统一延迟到收束
        // 块尾(reply 行之后)=链尾纯尾追,翻转零失效。本轮内事实可见性=工具回执行;压缩折后=steps 注入
        appendNewSteps();
        pendingStreamCalls.clear();
      } catch (e) {
        // 用户中断在途模型调用：静默转入中断终态，不 emit error（中断回执由会话层统一发）
        if (this.deps.signal?.aborted) {
          closePendingStreamCalls('Interrupted');
          stopReason = 'interrupted';
          break;
        }
        const errMsg = e instanceof Error ? e.message : String(e);
        closePendingStreamCalls(errMsg);
        // 反应式压缩兜底（规格 F 项，对标 reactive_compact）：端点超长拒绝（本地估算偏差）→
        // 压缩 + 重试本步一次（reactiveUsed 单发射门）；重试请求前缀与失败请求不同 = 合法重写点语义
        if (isContextOverflowError(errMsg) && !reactiveUsed) {
          reactiveUsed = true;
          const overflow = userNotice('error.context.overflow'); // R2 rider：error 面结构化 sidecar 随行（GUI/TUI error 显示面按语言渲染）
          this.emit('error', overflow.text, undefined, overflow.i18n);
          const callId = newId('cmd');
          const before = est.used;
          this.emit('tool-call', '/compact', { input: {}, callId, status: 'pending' });
          compactedUpToStep = steps.length > 0 ? steps[steps.length - 1].step : seedLastStep;
          let reactive: Awaited<ReturnType<typeof runCompaction>>;
          try {
            reactive = await runCompaction(compactHost, items, compactOpts());
          } catch (ce) {
            const cmsg = ce instanceof Error ? ce.message : String(ce);
            // 状态校验：失败文本=原始动态 err——不铸键（sidecar 缺席=英文原样），绝不铸 done
            this.emit('tool-result', cmsg, { callId, status: 'failed', ok: false });
            throw ce;
          }
          if (reactive.via !== 'replay') trimmedRows += compactOpts().chainFoldedCount;
          this.ensureEnvFactInSteps(steps, scope, compactedUpToStep); // 折后本地 steps 补 env 行（同上）
          lastCompactStep = step;
          // 重试本步：步号由链尾派生（steps 未变则下轮同号），重建装配面后 continue
          items = assembleFor(this.toHistory(steps, compactedUpToStep));
          // 终态铸造（P4a 四件套）：反应式压缩成功铸 done 键（text 字节不变）
          const compactDone = userNotice('notice.compact.done', { before, after: compactWindow.estimate(items).used });
          this.emit('tool-result', compactDone.text, { callId, status: 'completed', ok: true }, compactDone.i18n);
          // 退位重试（轮边界入链后收窄）：只移除未入链的末步——已入链行在 append-only 主链上不可撤销
          // （截尾需新 journal 词汇,兜底不值得）；失败轮零产出（steps.length == appendedCount）则保留
          // 原末步、下轮步号顺延（guardrail 多计一轮,可接受）
          if (steps.length > appendedCount) steps.pop();
          continue;
        }
        // 模型失败只走 error 事件行——错误文案不再赋给 reply(经 settle
        // 归一空串,收口契约本支持「无最终答复」),否则 done 事件携错误文案关流,错误行+正文两处同文双显
        this.emit('error', errMsg);
        stopReason = 'model-error';
        break;
      }
    }

    // 主链作用域收束回写（轮边界入链后退化为补尾）：未入链余量 + 结论行/补丁行尾追进链
    // （fork 作用域私有不回写）；折叠目标按水位取交精确计数,减去压缩点已折部分只补余量
    if (scope === 'session') {
      const cut = Math.max(compactedUpToStep, seedLastStep);
      const fold = foldOf(compactedUpToStep) - trimmedRows;
      if (fold > 0) this.deps.context.trimChainFront(fold);
      this.deps.context.appendChain(
        steps
          .slice(appendedCount)
          .filter((s) => s.step > cut)
          .map(toChainRow),
      );
      appendedCount = steps.length;
      if (done && reply) {
        this.deps.context.appendChain([{
          action: 'reply',
          observation: reply,
          // G14.83(口径见上 done 臂):终稿轮思考挂 reply 行
          ...(doneReasoning !== undefined && doneReasoning !== ''
            ? { reasoning: doneReasoning, ...(doneThinkSeconds !== undefined ? { thinkSeconds: doneThinkSeconds } : {}) }
            : {}),
        }]);
      } else {
        this.deps.context.appendChain([{ action: 'note', observation: `Task ended without completion (${stopReason ?? 'unknown'})` }]);
      }
      // 环境事实行收束巡检：末轮翻转/压缩折叠/回退错位在此尾追重建——
      // 位于 reply/note 行之后=链尾纯尾追，下次 run 请求=上次最后请求+纯追加，翻转零缓存失效
      this.ensureEnvFact();
    }

    // 收口说明行（规格 §10）：settle/settleMemory 产出的说明尾追为链尾 notice 行（模型面）+ notice 事件（用户面）；
    // 触发面=全终态（done / failed / stopped，D4）；任何失败不倒灌任务成败（旁路纪律）；本会话新增记忆/技能以此一条行告知（不加工具面）。
    // 双通道同 text（链行英文规范串逐字）；sidecar 随 notice 事件入内核条目（链行为提示词面恒英文,无旁车字段——P2 BatchA）
    const announce = (source: 'memory' | 'skills', notice: SettleNotice): void => {
      this.deps.context.appendChain([{ action: 'notice', observation: notice.text }]);
      this.deps.onEvent?.({ type: 'notice', text: notice.text, ...(notice.i18n !== undefined ? { i18n: notice.i18n } : {}), payload: { source, text: notice.text }, ts: Date.now() });
    };
    // 终态归一 + 收口步骤摘要（规格 §3.2）：失败/中止任务同样入队；材料面三键缺省来自 memory-config
    const cfg = resolveMemoryConfig();
    const outcome: SettleOutcome = done ? 'done' : (stopReason === 'model-error' ? 'failed' : 'stopped');
    const digest = buildStepDigest(steps, {
      maxSteps: cfg.stepDigestMaxSteps,
      itemChars: cfg.stepDigestItemChars,
      totalChars: cfg.stepDigestTotalChars,
    });
    const settlePayload: SettlePayload = { goal: task.goal, reply: reply ?? '', outcome, digest };
    // 沉淀钩子仅主链触发（规格 §3.1 + fork 不变量）：fork 私有执行零主链回写——内部规划/分析/图节点产物不进记忆与技能，
    // 否则收口说明行会击穿 fork 隔离（runtime.test「fork 作用域零主链回写」为钉子）；
    // 技能沉淀：全终态触发一次；抛错吞掉记链行（链即记忆，事件走链），不倒灌任务成败
    if (scope === 'session' && this.deps.settle) {
      try {
        const notice = await this.deps.settle(settlePayload);
        if (notice) announce('skills', notice);
      } catch (e) {
        this.deps.context.appendChain([{ action: 'note', observation: `Settle failed (not propagated to task outcome): ${e instanceof Error ? e.message : String(e)}` }]);
      }
    }
    // 记忆提取钩子（auto memory §4）：同点并行、独立一次性模型调用；任何失败静默（旁路纪律，收口永不因记忆而失败）
    if (scope === 'session' && this.deps.settleMemory) {
      try {
        const notice = await this.deps.settleMemory(settlePayload);
        if (notice) announce('memory', notice);
      } catch {
        // 静默降级：提取抛错/网络失败不影响任务收口
      }
    }
    // per-run 成本账本：tokens/路由决策/时长随收尾落 runs/<id>；落账失败不倒灌任务结果（存储同源，此处吞错）
    if (this.deps.ledger) {
      try {
        this.deps.ledger.record({
          goal: task.goal,
          done,
          steps: steps.length,
          tokensUsed,
          durationMs: Date.now() - startedAt,
          ...(route ? { route: { tier: route.tier, reason: route.reason } } : {}),
        });
      } catch {
        // 账本失败不倒灌任务成败
      }
    }
    // 收尾事件：done 必发（正常/异常路径共用出口）；error 已在失败点提前发出。
    // G14.56:runSteps=本轮自身步数（seedLen 之后，按去重步号计与 maxIterations 同口径；纯问答轮
    // 无工具步,有回复记 1——footer 不出现「0 steps」）；steps 仍为会话累计（旁车 meta/圆环消费）
    const runStepCount = new Set(steps.slice(seedLen).map((s) => s.step)).size;
    this.emit('done', reply, {
      steps: steps.length,
      runSteps: done && reply !== '' ? Math.max(runStepCount, 1) : runStepCount,
      tokensUsed,
      ...(completionUsed > 0 ? { completionUsed } : {}),
      ...(genMs > 0 ? { genMs: Math.round(genMs) } : {}),
      ...(ttftMs > 0 ? { ttftMs: Math.round(ttftMs) } : {}),
      ...(ttftRounds > 0 ? { ttftRounds } : {}),
      stopReason,
    });
    // spawn 预算源摘除：只在 run 存续期有效，防 run 外孤儿派生（Runner INVALID_STATE 兜底）
    this.deps.runner?.detachParent();
    return { steps, done, reply, tokensUsed, route, stopReason, ...(completionUsed > 0 ? { completionUsed } : {}), ...(genMs > 0 ? { genMs: Math.round(genMs) } : {}), ...(ttftMs > 0 ? { ttftMs: Math.round(ttftMs) } : {}), ...(ttftRounds > 0 ? { ttftRounds } : {}), ...(compactedUpToStep > 0 ? { compactedUpTo: compactedUpToStep } : {}) };
  }

  /** 事件发射器：仅旁路通知；onEvent 缺省为零开销空转。i18n 旁车可选随行（无值零字段=旧形态不变，P2 BatchA error 面起用） */
  private emit(type: SessionEvent['type'], text?: string, payload?: Record<string, unknown>, i18n?: I18nSidecar): void {
    this.deps.onEvent?.({ type, text, payload, ...(i18n !== undefined ? { i18n } : {}), ts: Date.now() });
  }

  private toHistory(steps: StepRecord[], fromStep: number): ContextItem[] {
    return chainToHistoryItems(steps.filter((s) => s.step > fromStep));
  }

  /** 稳定段（消息面）：身份/输出约定/工具政策/工作目录——逐字节冻结；薄委托 stableSegmentOf
   *  纯函数（P7 统一入口:观测面出执行器命名空间,Harness.stableSegment 同源零第二拼装）;
   *  kind 随 deps 透传（sunx=身份槽替换+章程行尾随）;sunxWorker=段尾追 worker 覆写行
   *  （子执行体专用,主链恒缺席——子代首帧与父前缀连续,尾追是缓存纪律唯一合法动态通道） */
  stableSegment(): string {
    return stableSegmentOf({
      ...(this.deps.outputStyle ? { outputStyle: this.deps.outputStyle } : {}),
      ...(this.deps.kind ? { kind: this.deps.kind } : {}),
      ...(this.deps.sunxWorker ? { sunxWorkerTail: true } : {}),
      ...(this.deps.root !== undefined ? { root: this.deps.root } : {}),
      contextRoot: this.deps.context.root,
      ...(this.deps.dataDir !== undefined ? { dataDir: this.deps.dataDir } : {}),
      ...(this.deps.shell !== undefined ? { shell: this.deps.shell } : {}),
      containers: entityContainersLineAssembled(),
    });
  }

  /** 环境事实行巡检：链上最新 env 行 vs 当前活动根失配即尾追重建——worktree
   *  翻转（工具回执后下一边界）、压缩折叠（局部/全量折后当前事实恒在场）、回退错位三面同口。
   *  主区且链上从无 env 行 = 静态 workDir 行已表主根，零冗余不追加（ensureEnvWorkdirFact 幂等） */
  private ensureEnvFact(): void {
    ensureEnvWorkdirFact(this.deps.context, this.deps.root ?? this.deps.context.root, this.deps.activeRoot?.() ?? null);
  }

  /** 压缩折后本地 steps 补 env 行：压缩折掉回执行+env 行后，本轮消息视图
   *  （buildMessages 按 local steps 装配）会失忆当前工作目录——在水位上界注入一行 env（reactor
   *  自有行，随后续边界照常入链，链侧由 ensureEnvWorkdirFact 幂等不双写）。仅 session 作用域；
   *  主区（activeRoot=null）静态 workDir 行已表主根，零冗余 */
  private ensureEnvFactInSteps(steps: StepRecord[], scope: 'session' | 'fork', fromStep: number): void {
    if (scope !== 'session') return;
    const active = this.deps.activeRoot?.() ?? null;
    if (active === null) return;
    const line = envWorkdirLine(active, this.deps.root ?? this.deps.context.root);
    if (steps.some((s) => s.action === 'env' && s.observation === line && s.step > fromStep)) return;
    steps.push({ step: fromStep + 1, action: 'env', observation: line });
  }

  /** 模型一轮：buildMessages 消息视图 + tools 字段 → 结构化动作消费。
   *  一轮多条链行（phase/调用/观察）共用同一轮步号（迭代计数按去重步号），role:tool 按序配对回喂；finish=stop 即收束。
   *  H5 拆件后只留消息装配、tools 映射、流式分派、空批纠偏与出牌消费——批次执行面（签名去重/串并政策/扇出/结果回发）委派 BatchRunner */
  private async chatRound(
    adapter: ModelAdapter,
    steps: StepRecord[],
    step: number,
    fromStep: number,
    compacted: ContextItem[],
    hooks: UsageHooks,
    effort: ReasoningEffort | undefined,
    signal: AbortSignal | undefined,
    promote: PromoteGate | undefined,
  ): Promise<{ done: boolean; reply?: string; reasoning?: string; thinkSeconds?: number }> {
    const startedAt = Date.now();
    this.emit('model-start', undefined, { step });
    const messages = buildMessages({
      stableSegment: this.stableSegment(),
      snapshot: this.deps.context.snapshotView(),
      compacted,
      // 压缩水位过滤：压缩点前的链行已折叠进压缩块，不得双份回流（runCompaction 契约）
      chain: steps.filter((s) => s.step > fromStep),
    }, this.deps.imageHistoryLimit ?? DEFAULT_IMAGE_HISTORY_LIMIT);
    const tools = [...this.deps.registry.list()]
      .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
      .map((t) => ({ type: 'function' as const, function: { name: t.name, description: t.description, ...(t.parameters ? { parameters: t.parameters } : {}) } }));
    // G14.24 思考计时:包一层 onReasoning 捕获首增量时刻(思考模式端点才触发);
    // G14.83:同步累计轮内思考原文——终稿轮 reasoning 随 done 上抛入链
    let reasoningStart: number | undefined;
    let roundReasoning = '';
    const timedHooks: UsageHooks = hooks.onReasoning !== undefined
      ? { ...hooks, onReasoning: (t) => { if (reasoningStart === undefined) reasoningStart = Date.now(); roundReasoning += t; hooks.onReasoning?.(t); } }
      : hooks;
    const req: ChatRequest = { messages, tools, ...(signal ? { signal } : {}), ...(effort !== undefined ? { effort } : {}) };
    let result: ChatResult;
    if (adapter.chatStream) {
      result = await adapter.chatStream(req, (t) => this.emit('token', t), timedHooks);
    } else {
      result = await adapter.chat(req, timedHooks);
      // 非流式适配器同一权威源：工具轮叙述以单帧 token 补入正文通道，
      // 与流式轮同一条 flushReply 入档路径（终稿轮除外——reply 经 done 事件既有通道承载）
      if (result.finish !== 'stop' && result.content && result.content.length > 0) this.emit('token', result.content);
    }
    this.emit('model-end', undefined, { step, ms: Date.now() - startedAt });
    // G14.24 思考时长:首条 reasoning 增量→轮收束(整轮模型调用即思考窗口;无思考增量 undefined)
    const thinkSeconds = reasoningStart !== undefined ? Math.max(1, Math.round((Date.now() - reasoningStart) / 1000)) : undefined;
    if (result.finish === 'stop') {
      const reasoning = roundReasoning !== '' ? roundReasoning : result.reasoning;
      return { done: true, reply: result.content || 'Done', ...(reasoning !== undefined && reasoning !== '' ? { reasoning, ...(thinkSeconds !== undefined ? { thinkSeconds } : {}) } : {}) };
    }

    const calls = result.toolCalls;
    if (calls.length === 0) {
      // tool_calls 空批（含非协议文本出牌）：纠偏观察回喂，原文随旁白可见（fail-bounded 不当崩溃）
      const n = steps.length > 0 ? steps[steps.length - 1].step + 1 : 1;
      const obs = result.content
        ? 'No tool calls were returned. If this was meant as a final answer, finish with a stop round instead; otherwise call a tool. Output seen: ' + result.content.slice(0, 200)
        : 'No tool calls were returned; call a tool or finish with a final answer.';
      this.emit('step', msg('harness.run.noAction'), { step: n });
      steps.push({ step: n, observation: obs });
      return { done: false };
    }

    // 出牌消费（消息/链面）：轮步号计账 + phase/调用行入链——reasoning 挂点属消息装配语义，留在本函数
    // 叙述单一权威源：只走 token→正文一条通道
    //（流式轮原生 delta、非流式轮单帧补发），step 事件只承载步号计账不再携带叙述；链行回喂（PHASE_ACTION）照旧
    this.emit('step', calls[0].name, { step });
    // 思考原文随轮入链（链为唯一事实源）：phase 行在场挂 phase 行、否则挂批首调用行——
    // buildMessages 由此把 reasoning_content 回传给交错思考端点（DeepSeek/Qwen 系工具续轮硬约束）；
    // 终稿轮（finish=stop）不入链：回合已收束、后续是新任务轮，回传无消费方
    if (result.content) steps.push({ step, action: PHASE_ACTION, observation: result.content, ...(result.reasoning ? { reasoning: result.reasoning, thinkSeconds } : {}) });
    // 调用行先行入链（批内连续，buildMessages 聚合为 assistant+tool_calls）；被拒/坏参调用同样入链保证 role:tool 配对完整
    for (let i = 0; i < calls.length; i++) steps.push({ step, action: TOOL_CALL_ACTION, observation: formatToolCallLine(calls[i].name, calls[i].argsJson), ...(i === 0 && !result.content && result.reasoning ? { reasoning: result.reasoning, thinkSeconds } : {}) });

    const argsOf = calls.map((c) => {
      try {
        return JSON.parse(c.argsJson) as Record<string, unknown>;
      } catch {
        return null;
      }
    });

    // 批次执行面整体委派 BatchRunner（H5）：签名去重/串行超限政策/串并扇出/逐结果回发。
    // 链行记账（观察行按出牌顺序入链）与文件追踪以回调整块注入——批次面不持链、不捕 Reactor
    await this.batches.runBatch({
      calls,
      argsOf,
      step,
      ...(promote !== undefined ? { promote } : {}),
      ledger: {
        resultRow: (observation, images) => steps.push({ step, action: TOOL_RESULT_ACTION, observation, ...(images !== undefined && images.length > 0 ? { images } : {}) }),
        trackFile: (p) => this.deps.context.trackFile(p),
      },
    });
    return { done: false };
  }
}

/** 端点侧上下文超长错误识别（规格 F 项）：本地估算偏差时端点拒绝（OpenAI 兼容端点常见措辞，
 *  大小写不敏感）；仅匹配明确超限特征串，其余错误走既有 model-error 通道不误触发压缩 */
function isContextOverflowError(message: string): boolean {
  return /prompt[_ ]too long|context length|maximum context|too many tokens|request too large/i.test(message);
}
