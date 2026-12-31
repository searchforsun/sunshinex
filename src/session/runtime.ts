import type { AskUserSeam, SurfaceCallSeam } from '../types';
import { Harness, SESSION_FACE_PROFILES } from '../harness';
import { buildHarness } from '../runtime';
import type { PermissionMode } from '../harness/security/modes';
import type { ToolDisplayMeta } from '../harness/tools';
import { makeCreateScheduledTaskTool } from '../harness/tools/schedule-create-tool';
import type { ScheduleCreateDefaults, ScheduleCreateSeam } from '../harness/tools/schedule-create-tool';
import type { SunxPeersSeam } from '../harness/tools/sunx-peer-tools';
import { settingsEnvForRoot, runWithSettingsEnv } from '../config/settings';
import { LoopDeps, LoopRunResult } from '../loop/engine';
import type { BackgroundTask } from '../harness/tasks';
import { DEFAULT_GOAL_TEMPLATE, longTaskTemplate, resolveTemplate } from '../loop/templates';
import { ModelAdapter } from '../model/adapter';
import { ApprovalDecision, ApprovalRequest, HistoryStep, LoopContext, ModelTier, NodeOutput, OutputStyle, PromoteGate, ReasoningEffort, RunOutcome, SessionEvent, SessionKind, TodoItem } from '../types';

export interface KernelRuntimeOpts {
  /** 问询接缝（ask_question 消费方）：SessionController 缺省接自身问询管线；外部注入用于 headless/脚本 */
  onAskUser?: AskUserSeam;
  root: string;
  model?: ModelAdapter;
  /** 事件流旁路注入：TUI 渲染层经 SessionController 消费；缺省零副作用 */
  onEvent?: (e: SessionEvent) => void;
  /** 权限模式（缺省 full-access）；acceptEdits 时配合 onApproval 走终端化审批——内核档位恒三档，
   *  'plan' 只存在于 serve SessionMode 层（流程标记），装配映射后传入（spec §3.2） */
  mode?: PermissionMode;
  /** D3：CLI --add-dir 透传（与 settings permissions.additionalDirs 合并，三面同源） */
  addDirs?: string[];
  /** 用户级模型档位（run 级常量，对标 Claude Code 的模型选择）：/model-tier 会话内切换经 runTask 逐次覆盖 */
  tier?: ModelTier;
  /** 缺省思考强度（run 级常量，对标 tier）：/model-effort 会话内切换经 runTask 逐次覆盖；缺省回适配器 cfg/env */
  effort?: ReasoningEffort;
  /** manual 模式审批回调（guard asker 装配点）；会话结束由调用方 clearSessionAllows */
  onApproval?: (req: ApprovalRequest) => Promise<ApprovalDecision>;
  /** todo_write 接缝（todo_write 规格 D6）：模型更新清单的会话回调（setTodos）；缺省不注入＝Harness no-op */
  onTodos?: (items: TodoItem[]) => void;
  /** bg-wake 接缝透传（spec §3.1）：daemon/TUI 注入，CLI buildDeps 不注入＝无唤醒 */
  wake?: { onFinished(t: BackgroundTask): void; hint?: boolean };
  /** 输出样式分叉（交互面级，进稳定段）：缺省恒 terminal（TUI 面专属约束）；留参数仅为显式覆盖语义 */
  outputStyle?: OutputStyle;
  /** exit_plan 出牌接缝：awaitDecision 弹卡阻塞等裁决,
   *  裁决即工具结果回喂——透传 buildHarness plan seam;缺省不注册 */
  plan?: {
    awaitDecision(name: string, doc: string): Promise<{ approved: boolean; mode?: string; feedback?: string }>;
  };
  /** 定时调度接缝：schedule_wakeup/schedule_task 的 arm 出口——
   *  透传 buildHarness schedule seam（宿主 TimerController 承载）；缺省不注入=执行期 NOT_SUPPORTED */
  schedule?: {
    arm(rec: { fireAt: number; note: string; taskSpec?: string; external?: string }): { id: string; replacedId?: string };
  };
  /** 定时任务创建接缝：create_scheduled_task 工具的宿出口（daemon ScheduleEngine）。
   *  缺省不注入=工具不注册（TUI/CLI 无 daemon 调度器；场景不适用即诚实缺席） */
  scheduleCreate?: ScheduleCreateSeam;
  /** 工具缺省配置活值（同上，随会话输入框当前选择变化）：模型省 effort/mode 时取此面；
   *  缺省=工具内建 medium/full-access 兜底 */
  scheduleCreateDefaults?: () => ScheduleCreateDefaults;
  /** 会话形态：与 HarnessOptions.kind 同名同域的装配接缝（TUI/daemon 装配单点入参面）。
   *  透传：buildHarness（→ 稳定段观测面 + 单发 Reactor）与 loopDeps
   *  （→ loop 主链 agent 节点 childDeps → Reactor）同源携带；缺席=standard */
  kind?: SessionKind;
  /** 实例品性原文（charter）：与 HarnessOptions.charter 同名同域。透传：
   *  buildHarness → ContextManager 会话冻结层（全局 → 项目 → 品性，随 ctx-snap 导出/回种）；缺席=无此层 */
  charter?: string;
  /** 持久化域目录（注入缝）：与 HarnessOptions.dataDir 同名同域——透传
   *  buildHarness（装配单点收编其内）；缺席=resolveDataDir(root) 既有推导（零变化）。后续任务给
   *  sunx 会话注入 ~/.sunshinex/sunx/<journalId>/data */
  dataDir?: string;
  /** 学习沉淀开关：与 HarnessOptions.learnSkills 同名同域——sunx 装配
   *  传 false（编排轮不沉淀伪技能，P2 遗留义务清偿）；缺席=既有推导（resolveMemoryConfig）零变化 */
  learnSkills?: boolean;
  /** send_channel_message 接缝：与 HarnessOptions.channelSend 同名同域——透传
   *  buildHarness（接缝在场即注册工具）；缺席=工具不注册（TUI/CLI）。
   *  excess-property 陷阱警示：对象字面量含展开即免 excess-property 检查——接缝必须显式进本接口
   *  并转发 buildHarness，漏转发即静默丢弃 */
  channelSend?: { send(text: string): Promise<boolean> };
  /** 跨 Sunx 对等消息接缝（两个工具实现 sunx 之间的聊天）：与
   *  HarnessOptions.sunxPeers 同名同域——透传 buildHarness；缺席=两件执行期 NOT_SUPPORTED 降级。
   *  同 channelSend 的转发根修（首版漏转发致新建 sunx 报 NOT_SUPPORTED） */
  sunxPeers?: SunxPeersSeam;
  /** 执行后端接缝：`ssh://` root 的远程会话由 serve
   *  装配链经 backendForRoot 解析后注入（SshBackend）；缺席=Harness 缺省 ProcessSandbox,本地零变化 */
  backend?: import('../types').ToolBackend;
  /** 子智能体模型覆写解析：settings.subagentModel → 已构建适配器（daemon 固定模型会话经此仍可解析） */
  resolveSubagentModel?: (id: string) => ModelAdapter | undefined;
  /** 插入发送让路面（front 置首转后台）：会话层装配注入，Harness/loop 双路同源透传 */
  promote?: PromoteGate;
  /** surface_call 接缝（A2UI agent→renderer 函数 RPC）：daemon 注入；缺席工具不注册 */
  surfaceCall?: SurfaceCallSeam;
}

/** `RunOutcome` 按全局约束登记在 `src/types.ts`（跨模块共享）；此处按原路径再导出，既有 `./runtime` 导入点无需改动 */
export type { RunOutcome };

export interface KernelRuntime {
  harness: Harness;
  /** 本会话根的有效 settings env（显式 env > 项目 settings > 全局 settings）：会话级语义键
   *  （上下文与限额 / 记忆 等）按对应项目生效；runTask/runLoop 与装配期已绑定本作用域 */
  readonly settingsEnv?: NodeJS.ProcessEnv;
  /** 呈现表：effective face 的 displayMeta 装配快照
   *  （sunx=白名单面 / standard=主链全量）。TUI 持有运行时的消费点显式注入本表（toolCallLine 第三参 /
   *  applyTaskState 透传）——混合 kind 两次 assemble 各自返回各自表互不覆盖；进程级 setToolDisplayMeta
   *  保留为 TUI 单会话兼容兜底，daemon 路径不再依赖（serve/GUI 零消费进程级表） */
  readonly toolDisplay: Readonly<Record<string, ToolDisplayMeta>>;
  /** scope 线程：session=主链（缺省）；fork=私有执行（零主链回写）——/init 与规划轮 fork 隔离用 */
  runTask(goal: string, opts?: { maxSteps?: number; seedHistory?: HistoryStep[]; tier?: ModelTier; effort?: ReasoningEffort; scope?: 'session' | 'fork'; signal?: AbortSignal }): Promise<RunOutcome>;
  /** /goal 完整修正环入口（规格 D2/D3）：resolveTemplate → engine.run，LoopRunResult 原样透传（零新类型）；不开放 scope/seedHistory——修正环恒主链 */
  runLoop(goal: string, opts?: {
    template?: string;
    tier?: ModelTier;
    effort?: ReasoningEffort;
    signal?: AbortSignal;
    /** 目标进度观测钩子（SessionRuntime 目标页签/进度采集用;不改变闭环行为） */
    onNodeStart?: (node: import('../loop/engine').LoopEngineNode, ctx: LoopContext) => void;
    onNodeEnd?: (node: import('../loop/engine').LoopEngineNode, out: NodeOutput, ctx: LoopContext) => void;
  }): Promise<LoopRunResult>;
}

/** 内核运行时接缝（§10-5 正名,原 TuiRuntime):TUI 与 daemon 共用的装配单点——buildHarness 取
 *  Harness + Loop 主链入口（runTask/runLoop),随内核落位 src/session。D27 收敛：Harness 构造经共享
 *  装配单点 buildHarness（root/kb 共用面收编于该单点，新增 Harness 接缝只改那一处）；差异面
 *  （ask/model/mode/onEvent/todos/addDirs）经 opts 注入，接缝语义逐一保留 */
export function createKernelRuntime(opts: KernelRuntimeOpts): KernelRuntime {
  const settingsEnv = settingsEnvForRoot(opts.root);
  const harness = runWithSettingsEnv(settingsEnv, () => buildHarness(opts.root, {
    ...(opts.onAskUser ? { ask: opts.onAskUser } : {}),
    ...(opts.plan ? { plan: opts.plan } : {}),
    ...(opts.schedule !== undefined ? { schedule: opts.schedule } : {}),
    ...(opts.model ? { model: opts.model } : {}),
    ...(opts.mode ? { mode: opts.mode } : {}),
    ...(opts.onEvent ? { onEvent: opts.onEvent } : {}),
    ...(opts.onTodos ? { todos: { set: opts.onTodos } } : {}),
    ...(opts.addDirs ? { addDirs: opts.addDirs } : {}),
    ...(opts.wake !== undefined ? { wake: opts.wake } : {}),
    // sunx 提示词面透传：kind→稳定段分支（观测面 + 单发 Reactor 同源，
    // prompts/shared.ts 单点）、charter→ContextManager 会话冻结层（全局 → 项目 → 品性）
    ...(opts.kind !== undefined ? { kind: opts.kind } : {}),
    ...(opts.charter !== undefined ? { charter: opts.charter } : {}),
    // 持久化域目录透传：缺席=既有推导零变化
    ...(opts.dataDir !== undefined ? { dataDir: opts.dataDir } : {}),
    // 学习沉淀开关透传：缺席=既有推导零变化
    ...(opts.learnSkills !== undefined ? { learnSkills: opts.learnSkills } : {}),
    // 通道推送/跨 Sunx 对等消息接缝透传（根修详情见上方 channelSend 注）
    ...(opts.channelSend !== undefined ? { channelSend: opts.channelSend } : {}),
    ...(opts.sunxPeers !== undefined ? { sunxPeers: opts.sunxPeers } : {}),
    ...(opts.surfaceCall !== undefined ? { surfaceCall: opts.surfaceCall } : {}),
    // 执行后端透传（Task 6,buildHarness 的 Omit<Partial<HarnessOptions>,'kb'> 形态自动收）：
    // 缺席=undefined,Harness 缺省 ProcessSandbox,本地装配逐字节不变
    ...(opts.backend !== undefined ? { backend: opts.backend } : {}),
    ...(opts.resolveSubagentModel !== undefined ? { resolveSubagentModel: opts.resolveSubagentModel } : {}),
    ...(opts.promote !== undefined ? { promote: opts.promote } : {}),
  }));
  // 定时任务创建工具：接缝在场即注册（标准会话全量面/太阳面白名单各自生效），
  // 先于 face 派生——sunx 白名单面按 derive 快照取交集，晚注册不会进白名单面
  if (opts.scheduleCreate !== undefined) {
    harness.tools.register(makeCreateScheduledTaskTool(opts.scheduleCreate, opts.root, Date.now, opts.scheduleCreateDefaults));
  }
  // 工具面选择：主链 face=会话形态档案表白名单
  // 派生（SESSION_FACE_PROFILES 单点,与装配注册钩同源）——loop 主链模型面（loopDeps.registry）与
  // TUI 呈现表（displayMeta）同源消费 effective face；无白名单档案恒 harness.tools 原样（face 基线字节不变）
  const faceTools = SESSION_FACE_PROFILES[opts.kind ?? 'standard'].faceTools;
  const face = faceTools !== undefined ? harness.tools.derive({ only: [...faceTools] }) : harness.tools;
  // 审批注入不限 acceptEdits(完全访问也要弹特殊确认):asker 只服务
  // guard ask:true 决策(acceptEdits 交互面 + 插件 act 类强制问线——后者任何档位不自动放行);
  // full-access 的常规 ask 仍在 guard 层自动放行(不经 asker),注入无档位副作用
  if (opts.onApproval) harness.security.setAsker(opts.onApproval);
  // 工具呈现表接线（内核不触呈现层——呈现表随 effective face 装配快照下发）：
  // 表随 effective face 装配快照进返回值（toolDisplay）——消费点显式注入（TUI 显式传参为主）；
  // 进程级单例兜底接线归 TUI 装配侧（tui/session.ts 构造段 setToolDisplayMeta），daemon 路径不依赖
  // （混合 kind 两次 assemble 各自返回各自表，末装配者不再覆盖先装配者）
  const toolDisplay = face.displayMeta();

  // 主链唯一入口（D5）：提交经 Loop 长任务模板（内嵌 Reactor），不再直连 harness.reactor
  const loopDeps: LoopDeps = {
    safety: harness.safety,
    registry: face,
    context: harness.context,
    model: harness.model,
    root: opts.root,
    runner: harness.runner,
    ...(harness.ledger ? { ledger: harness.ledger } : {}),
    ...(opts.onEvent ? { onEvent: opts.onEvent } : {}),
    // 运行中穿插（对标 CC queued messages）：循环内构造的 Reactor 与单发 Reactor 同源消费通道
    // （P5 内核化：取走口为可换插缝，会话层装配后挂内核实现——缺省空即无穿插）
    steer: () => harness.steerSource(),
    // 数据域事实行源（系统上下文说明两个地址）：loop 内构造的 Reactor 与单发
    // Reactor 同源消费——agent 节点 childDeps 原样下传（全域同给含 channels）
    // 活动根接缝：loop 内 Reactor 轮边界环境事实巡检同源消费——worktree 翻转
    // 在 daemon 主链（loop 模板）同样被巡检尾追；fork 作用域由 reactor 内 scope 守卫拦截零写入
    activeRoot: () => harness.safety.activeRoot,
    ...(harness.segmentDataDir !== undefined ? { dataDir: harness.segmentDataDir } : {}),
    ...(harness.segmentShell !== undefined ? { shell: harness.segmentShell } : {}),
    // 沉淀双钩子与收尾管线（规格 §3.1/§3.5）：TUI 主链经 loop 构造 Reactor，钩子必须随 LoopDeps 透传才会触发
    ...harness.settleHooks,
    // 渲染期图片历史半径透传（spec §3.2 settings 键）：loop 内构造的 Reactor 与单发 Reactor 同源消费
    imageHistoryLimit: harness.imageHistoryLimit,
    // MCP 装配生命周期透传：run 入口 await ready（工具注册完成才进首节点），dispose 收口防 stdio 子进程悬挂
    mcpReady: harness.mcpReady,
    mcpClose: harness.mcpClose,
    mcpWarnings: harness.mcpWarningsOnce, // 链面一次化（D59）：同文案只进链一次；TUI 展示面走全量
    // 输出样式分叉：TUI 文字面缺省恒 terminal——围栏带语言标签、图示走 ASCII（CLI 不注入、保持缺省通用约定）
    outputStyle: opts.outputStyle ?? 'terminal',
    // 会话形态随主链 Reactor 同源透传（sunx 稳定段分支）：loop 内构造的
    // Reactor 与单发 Reactor 同源消费——agent 节点 childDeps 原样下传（LoopDeps.kind）
    ...(opts.kind !== undefined ? { kind: opts.kind } : {}),
    ...(opts.promote !== undefined ? { promote: opts.promote } : {}),
    pipeline: harness.pipeline,
  };

  // run 级覆盖统一构造：/model-tier 档位与 /model-effort 逐次覆盖、scope 线程、中断 signal（runTask/runLoop 共用，防两处漂移）
  const buildRunDeps = (o?: { tier?: ModelTier; effort?: ReasoningEffort; scope?: 'session' | 'fork'; signal?: AbortSignal }): LoopDeps => ({
    ...loopDeps,
    ...(o?.tier ? { tier: o.tier } : {}),
    ...(o?.effort ? { effort: o.effort } : {}),
    ...(o?.scope ? { scope: o.scope } : {}),
    ...(o?.signal ? { signal: o.signal } : {}),
  });

  return {
    harness,
    settingsEnv,
    toolDisplay,
    // 会话 run 作用域绑定：整轮（模板/Reactor/工具/子智能体/记忆管线）在 settingsEnv 内执行——
    // 上下文与限额 / 记忆 等语义键按本会话对应项目生效（并发会话各自作用域互不串槽）
    runTask: (goal, o) => runWithSettingsEnv(settingsEnv, async () => {
      // 档位（run 级常量）：/model-tier 的会话级切换以逐次覆盖下传（缺省沿用装配点 tier）；scope 线程至 LoopDeps
      const runDeps = buildRunDeps(o);
      const tpl = longTaskTemplate(runDeps, o?.maxSteps !== undefined ? { agentMaxSteps: o.maxSteps } : {});
      const r = await tpl.engine.run(
        goal,
        o?.seedHistory && o.seedHistory.length > 0 ? { state: { seedHistory: o.seedHistory } } : undefined,
      );
      return {
        done: r.status === 'done',
        ...(r.reply !== undefined ? { reply: r.reply } : {}),
        tokensUsed: r.tokensUsed,
        ...(r.completionUsed !== undefined ? { completionUsed: r.completionUsed } : {}),
        ...(r.genMs !== undefined ? { genMs: r.genMs } : {}),
        ...(r.ttftMs !== undefined ? { ttftMs: r.ttftMs } : {}),
        ...(r.ttftRounds !== undefined ? { ttftRounds: r.ttftRounds } : {}),
        ...(r.stopReason !== undefined ? { stopReason: r.stopReason } : {}),
        ...(r.history !== undefined && r.history.length > 0 ? { history: r.history } : {}),
      };
    }),
    runLoop: (goal, o) => runWithSettingsEnv(settingsEnv, async () => {
      const runDeps = buildRunDeps(o);
      const tpl = resolveTemplate(runDeps, o?.template ?? DEFAULT_GOAL_TEMPLATE, {
        ...(o?.onNodeStart !== undefined ? { onNodeStart: o.onNodeStart } : {}),
        ...(o?.onNodeEnd !== undefined ? { onNodeEnd: o.onNodeEnd } : {}),
      });
      return tpl.engine.run(goal);
    }),
  };
}
