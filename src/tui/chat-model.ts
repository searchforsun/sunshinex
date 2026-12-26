import type { ApprovalDecision, ApprovalRequest, AskUserRequest, AskUserSeam, ModelTier, ReasoningEffort, TodoItem } from '../types';
import { t } from '../i18n';
import { formatDuration, formatTokens } from './format';
import type { ModelSwitcher } from '../model/catalog';
import type { KernelRuntime, KernelRuntimeOpts } from '../session/runtime';
import type { LiveTaskState } from './task-state';
import type { Delegation } from '../delegation/projection';
import type { TaskBoardState } from '../taskboard/model';

// D17 拆分件步1（docs/superpowers/TECH-DEBT-SURVEY.md H1）：会话纯模型层——类型与零 this 依赖的纯函数原样迁出；
// session.ts 转发导出保持既有导入面（组件与测试零改动）。本文件只允许依赖类型与纯工具，不得回引 SessionController。

export type ChatRole = 'user' | 'assistant' | 'tool' | 'system' | 'thinking' | 'step';

export interface ChatItem {
  role: ChatRole;
  text: string;
  ts: number;
  /** 全局单调序号：TUI Static 区 key 的唯一性来源，跨 /new 递增不回绕 */
  seq: number;
  /** tool 行细分：call（● 调用行）/ result（⎿ 结果行） */
  kind?: 'call' | 'result';
  /** tool 结果行成功标记 */
  ok?: boolean;
  /** tool 调用行等待态：已发射调用、结果未回（并发批中各调用行独立呈现 pending→✓/✗） */
  pending?: boolean;
  /** tool 行调用标识：结果行据此插到其调用行之后（并发批内乱序返回时配对不漂移） */
  callId?: string;
  /** system 消息级别：info 状态回执（缺省）/ warn 警示 / error 失败——渲染层据此选色 */
  level?: 'info' | 'warn' | 'error';
  /** 可展开原文：thinking 折叠行的思考全文 / tool 结果行的完整 observation（入档后折叠打印，供后续 transcript 视图） */
  detail?: string;
  /** 子智能体归档摘要（SPAWN call 行专属）：steps=子智能体步数、durationMs=归档时刻-startedAt、tokens=子智能体 token 消耗、
   *  delegatedAt=委派时刻（spawnCalls 入栈时刻，动态区子智能体列表按委派时间排序的单点数据源）；零子事件即败时缺省 */
  subagentMeta?: { steps: number; durationMs: number; tokens: number; delegatedAt?: number; prompt?: string };
  /** markdansi 渲染结果条目：text 承载 ANSI（非 markdown 源），渲染层直嵌 <Text>；
   *  journal 按原样序列化，resume 回放照显 */
  ansi?: true;
  /** user 行随行图片附件（dataURL，≤8 张；图片功能）：渲染面显 [Image 1] 占位标记
   *  （Claude Code 对标），图片本体不入终端——转录/模型面全链 dataURL 透传 */
  images?: string[];
  /** 段中续块（完整流式裁决）：本 assistant 块由上一块逐行入档续接而来（上一块不以空行结尾=
   *  同一 Markdown 段）——渲染层折叠块间 marginBottom，逐行块与整段块呈现恒等 */
  cont?: true;
}

export type { TodoItem, TodoStatus } from '../types';
export type SessionStatus = 'idle' | 'running' | 'awaiting-approval' | 'awaiting-plan' | 'awaiting-question' | 'error';

export interface StatusMetrics {
  turnStartedAt: number;
  turnTokens: number;
  /** 本轮 prompt 缓存命中 tokens（usage 事件 cacheHitTotal 聚合；中间量，不再直接驱动状态栏 cache 段） */
  turnCacheTokens: number;
  /** 本轮 prompt tokens（usage 事件 promptTotal 聚合；与 turnCacheTokens 同量纲） */
  turnPromptTokens: number;
  /** 会话累计缓存命中 tokens（Σcached：同会话跨任务不清零、仅 /new 归零；状态栏 cache 段分子） */
  sessionCacheTokens: number;
  /** 会话累计 prompt tokens（Σprompt：cache 段分母，与 sessionCacheTokens 同量纲） */
  sessionPromptTokens: number;
  /** 会话累计任务轮次（任务起点 +1：跨任务累加、仅 /new 归零；状态栏 turns 段） */
  sessionTurns: number;
  /** 会话累计模型动作步数（step 事件计步、done 收尾帧不计；状态栏 steps 段） */
  sessionSteps: number;
  /** 本轮子智能体 tokens（payload.subagent usage 增量聚合；随任务流起点与 turnTokens 同步归零；状态栏 ↑tokens 合并项） */
  turnChildTokens: number;
  /** 会话累计子智能体 tokens（跨任务不清零、仅 /new 归零；任务收尾统计行的子智能体差值基线） */
  sessionChildTokens: number;
  /** 会话累计总 tokens（主链+子智能体；跨任务不清零、仅 /new 归零；状态栏 ↑tokens 数据源） */
  sessionTotalTokens: number;
  runs: number;
  /** 当前上下文占用水位估算 tokens（最新模型轮装配面估算；分母为 SUNSHINEX_CONTEXT_WINDOW 配置窗口） */
  ctxUsed: number;
}

export interface LiveBlock {
  kind: 'reply' | 'thinking';
  text: string;
  startedAt: number;
  /** 未消费结构起点（markdansi 批次，真机「渲染+原文同屏」回归修复）：mdTailStart 水位镜像——
   *  块缓冲期（表格 hold/围栏开栏/未完行）MdBufferPreview 由此切原文，已入档内容不再以裸文本重演；
   *  undefined = 无未消费结构（预览只显示当前未完行） */
  tailStart?: number;
}

/** 子智能体转录结构行（规格 §4.1）：归档 detail 与全屏查看视图共用同源。
 *  thinking 行对标主 agent ThinkingRow：text=收束摘要（Thought for Ns）、detail=思考全文（Tab 展开呈现）。 */
export interface ChildLine {
  kind: 'call' | 'result' | 'text' | 'thinking' | 'task' | 'message';
  text: string;
  ok?: boolean;
  detail?: string;
  /** call 关联 id（并行结果归位）：call 行带自身 callId、result 行带所配对的 callId——
   *  并行批「先全量 call 后按完成序 result」时视图按 callId 把结果归位到对应调用行下（主 agent ToolRow 同构） */
  callId?: string;
}

/** 并行结果归位（对标主 agent ToolRow 配对形态）：result 行按 callId 归位到对应 call 行之后——
 *  并行批「先全量 call、后按完成序 result」的真实时序下，视图/归档时间线不再「调用块后结果堆叠」；
 *  缺 callId 的 result 按 FIFO 归到最早未配对的 call（延迟入档同口径）；无宿主 call 的孤立 result 原位保留。
 *  text/thinking 行打断配对（已归位组先冲刷，时序不回改）。live 视图与归档序列化同源消费（单点防漂移）。 */
export function pairChildResults(items: ChildLine[]): ChildLine[] {
  const out: ChildLine[] = [];
  const open: { call: ChildLine; results: ChildLine[] }[] = [];
  const byId = new Map<string, { call: ChildLine; results: ChildLine[] }>();
  const flush = (): void => {
    for (const g of open) out.push(g.call, ...g.results);
    open.length = 0;
    byId.clear();
  };
  for (const l of items) {
    if (l.kind === 'call') {
      const g = { call: l, results: [] as ChildLine[] };
      open.push(g);
      if (l.callId) byId.set(l.callId, g);
      continue;
    }
    if (l.kind === 'result') {
      const g = (l.callId ? byId.get(l.callId) : undefined) ?? open.find((x) => x.results.length === 0);
      if (g) g.results.push(l);
      else out.push(l); // 无宿主 call（旧档/孤儿）：原位保留
      continue;
    }
    flush();
    out.push(l);
  }
  flush();
  return out;
}

/** 子智能体运行中面板态（规格 §4.2）：带 payload.subagent 标签的事件路由至此，主链零污染 */
export interface ChildLiveState {
  label: string;
  /** 后台账本任务 id（b1…，payload.subagentTaskId 随事件携带）：UI 停单个子智能体（stopChild）的定位锚；
   *  前台 spawn 无（随主链信号，不可单点停） */
  taskId?: string;
  startedAt: number;
  steps: number;
  tokens: number;
  /** 全量结构行（归档与全屏查看同源）：工具行/结果行/流式文本/思考摘要行 */
  transcript: ChildLine[];
  /** 完成态：done/error 事件置位——并行批中早完成者即时显终标而非一直转圈（归档锚点在主链 tool-result，晚于兄弟完成） */
  done?: boolean;
  /** 完成时刻（done/error 事件置位）：done 行耗时冻结在完成时刻，不随渲染帧跳动 */
  doneAt?: number;
  /** 终稿结论（done/error 事件置位）：与流式正文逐字重复时不进 transcript（去重），归档 detail 的「输出」段数据源 */
  conclusion?: string;
  /** 工具活动行（规格 §4.2 面板增强）：当前未决调用的 {调用名, 起始时刻}——呈现层消费，归档零依赖 */
  calls?: { callId: string; target: string; startedAt: number }[];
  /** 主 agent 委派提示词（spawn input.prompt，全屏视图头部呈现；规格 §4.2） */
  prompt?: string;
  /** 正文流式半行（token 增量未成行）：全屏视图动态区实时预览消费（对标主 agent LiveArea 尾段窗） */
  bufText?: string;
  /** 思考流式尾段（reasoning 增量累积未收束）：全屏视图 6 行滚动窗实时预览；非 reasoning 事件到达即收束为 ✻ 摘要行 */
  bufThink?: string;
  /** 当前思考段起点（收束摘要耗时口径，对标主 agent closeLive） */
  thinkStartedAt?: number;
}

/** spawn 调用关联基名（规格 §4.4）：label 必传（与 Runner 必传校验同源；无回退兜底，消歧后缀不含入内）。
 *  D26/J1 收敛单点：实现迁 tool-verbs（extractTarget 的 spawn 分支共用），此处转发导出保持既有导入面 */
export { spawnBaseLabel } from './tool-verbs';

/** 结构行多行内容续行序列化：续行一律 4 空格缩进（与思考 detail 同一口径）——解析镜像 segmentizeLines
 *  把缩进续行折回上一结构行；不缩进即被按行分流拆散成裸正文（真机「归档后委派词/工具输出整段漏成
 *  独立正文段——多余输入内容/多余工具行」病根）。旧档（无缩进）不回改，解析侧对旧形态维持原样 */
export function serializeMultiline(text: string): string {
  return text.split('\n').join('\n    ');
}

/** 任务收尾统计行（stats-enhancement 规格 §3.2）：done 正常完成路径尾追入档；无子智能体消耗省略子智能体段 */
export function formatTaskStatsLine(durationS: number, steps: number, totalTokens: number, childTokens: number): string {
  const base = `${formatDuration(Math.max(0, durationS))} · ${Math.max(0, steps)} steps · ↑${formatTokens(Math.max(0, totalTokens))} tokens`;
  return childTokens > 0
    ? t(`${base} (subagents ${formatTokens(childTokens)})`, `${base}（含子智能体 ${formatTokens(childTokens)}）`)
    : t(base, base);
}

export interface TuiState {
  messages: ChatItem[];
  approval?: ApprovalRequest;
  todos: TodoItem[];
  status: SessionStatus;
  metrics: StatusMetrics;
  live?: LiveBlock;
  /** 运行中子智能体面板态（规格 §4）：首事件创建、spawn 结果归档移除、回合边界清空 */
  children: ChildLiveState[];
  /** 委派投影(spec §4.5,P0):delegation-* 事件经 applyDelegation 纯函数推导;瞬态不进 journal
   *  (与 task 同口径)——归档回看面仍是消息区 SPAWN 行,投影只承担运行期生命周期 */
  delegations: Delegation[];
  /** 板投影(P1,spec §4.5/§11):task- 前缀与 gate- 前缀事件经 applyBoardEvent 推导;瞬态不进 journal
   *  (真相源是 teams 目录 events.jsonl);Ctrl+T 任务视图是 P2,当前仅状态层就位 */
  board: TaskBoardState;
  /** 活任务三态（规格 §4）：事件流经 applyTaskState 纯函数推导，瞬态不进 journal */
  task: LiveTaskState;
  /** 用户级模型档位（/model-tier 会话内切换；undefined = 缺省档，run 级常量不随步重估） */
  tier?: ModelTier;
  /** 当前模型选择 id（/model 会话内切换，`源/模型`；undefined = 缺省主模型） */
  modelId?: string;
  /** 状态栏模型段实况（选择在场为 `源/模型` id；undefined = 回 banner 主模型标签，与单模型形态一致） */
  modelLabel?: string;
  /** 当前模型窗口 tokens（选择在场且模型带 contextWindow 时；undefined = 回全局 env 分母，既有形态） */
  modelWindow?: number;
  /** 缺省思考强度（/model-effort 会话内切换；undefined = 适配器 cfg/env 缺省，run 级常量） */
  effort?: ReasoningEffort;
  /** AskQuestion 挂起卡（ask_question 工具或本地问询期间非空；渲染层选择器接管键盘） */
  question?: AskUserRequest;
  /** 输入框回填文本（/rewind //fork 锚点轮输入；瞬态不进 journal，App 取走即消费） */
  backfill?: string;
  /** 暂停确认卡（第一次 Ctrl+C 挂起；瞬态不进 journal）：status 保持 running、abort 不触发——任务与子智能体
   *  继续跑，再按 Ctrl+C / 确认项才走 interrupt() 真正中断（「两次 Ctrl+C 确认暂停」） */
  pauseConfirm?: boolean;
  /** full-access 切档确认卡武装位（spec 2026-12-21-exec-isolation-analysis 路线 5；瞬态不进 journal）：
   *  plan 卡 f 路径武装的确认卡渲染投影（在场替换计划卡）——控制器同名字段=键分发真值，
   *  本字段经 armFullAccessConfirm/fullAccessPick/confirmPlanOn 同步（pauseConfirm 同款状态出口清位） */
  fullAccessConfirm: boolean;
  /** 等待队列暂停态（「中断不丢弃队列」；瞬态不进 journal）：中断保留队列并转暂停——
   *  暂停中不自动发送（收口补跑跳过），新提交空闲态直接发送/运行中继续排队；主动恢复（Ctrl+Q 面板 R）
   *  后继续按序自动发送 */
  queuePaused?: boolean;
  /** 唤醒轮 Spinner 前缀（bg-wake spec §6.5；瞬态不进 journal）：唤醒轮 running 期非空（如「后台任务 {名} 唤醒」），
   *  closeTask/runWakeFlow 收尾清空——用户与后续轮零残留；App 透传 Spinner prefix */
  wakePrefix?: string;
}

export interface SessionOpts extends KernelRuntimeOpts {
  /** 启动即续接最近会话（CLI --continue；规格 D1/D5）。无档位时提示并以新会话继续，不静默吞 */
  continueLast?: boolean;
  /** 启动即弹会话选择卡（--resume） */
  resumePicker?: boolean;
  /** 多源多模型切换器（settings providers 键装配）：在场时作为 harness 主模型（/model 会话内切换的内芯） */
  models?: ModelSwitcher;
  /** manual 模式审批回调（终端化审批装配点；渲染层注入交互实现） */
  asker?: (req: ApprovalRequest) => Promise<ApprovalDecision>;
  /** 问询接缝覆盖（headless/脚本注入；缺省会话装配把 seam 接到本控制器问询管线） */
  onAskUser?: AskUserSeam;
  /** 运行时注入位：缺省自建 createKernelRuntime(opts)；测试可注入假实现以隔离长任务 */
  runtime?: KernelRuntime;
  /** 流式 md 渲染宽度源（J6 双源收敛）：装配层/测试注入终端列宽——渲染层经 useStdout 取宽、通道经本源取宽，
   *  两面同源；缺省不注入回退 process.stdout.columns（既有口径，Ink 宿主 stdout 即 process.stdout，生产行为不变） */
  mdColumns?: () => number;
}

/** ctx 水位消费策略：真实 usage 口径（exact）直接采信——压缩回落 / plan 新步骤最小化回落都是真实语义；
 *  估算口径只作向上预告，不得覆盖更准的真实水位（消除同轮内估算↔真实的往复抖动）。
 *  P9 上收内核 session/entry 单点（内核统计面同用此函数），此处 re-export 保持既有导入面 */
export { applyCtxWatermark } from '../session/entry';

/** 状态栏上下文分母解析单点（J6 双源收敛）：TuiState.modelWindow（/model 选择带窗口声明时）在场即取；
 *  缺省回退全局 env SUNSHINEX_CONTEXT_WINDOW（未配置/非法 = 0，状态栏该段不显示——缺省 0 语义与旧
 *  App 渲染层直读点逐字节一致）。渲染层（App.tsx）只消费本单点，不再直读 env——窗口分母从 state +
 *  本模型层单点取值，与 /context 数据面同一条回退链。入参收窄为 modelWindow 视图（纯函数可独立钉测）。 */
export function resolveContextWindow(state: Pick<TuiState, 'modelWindow'>): number {
  return state.modelWindow ?? Number(process.env.SUNSHINEX_CONTEXT_WINDOW ?? 0);
}

// 选择卡翻页口径：More…/Back… 导航行分页退役——
// 所有选择卡超窗翻页由渲染层 OptionSelector 光标跟随滑窗统一承载（命令面板式自动翻页），
// 会话层恒传全量 options

/** 运行中委派行(spec §4.5):投影单源(P1 收敛)——children 只是转录明细存储,成员资格唯一源是投影。
 *  真实路径 Runner 始终发 delegation-started/ended(harness/subagent.ts、graph/engine.ts);
 *  合成事件流(无 Runner)需自补 delegation 事件(受保护测试协议) */
export function runningDelegations(st: Pick<TuiState, 'delegations'>): { label: string; startedAt: number; title?: string }[] {
  return st.delegations
    .filter((d) => d.status === 'running')
    .map((d) => ({ label: d.label, startedAt: d.startedAt, ...(d.title !== undefined ? { title: d.title } : {}) }))
    .sort((a, b) => a.startedAt - b.startedAt);
}

export function slashHelp(): string[] {
  const lines = [
    t('Commands:', '命令：'),
    t('  /init          analyze the project and write AGENTS.md', '  /init          分析项目，生成或完善 AGENTS.md'),
    t('  /goal          set a goal and auto-verify until it is met: /goal <goal>', '  /goal          设定目标，自动验收直到达成：/goal <目标>'),
    t('  /plan          plan first, execute after approval: /plan <goal>', '  /plan          先规划，确认后再执行：/plan <目标>'),
    t('  /scheduler     create a scheduled task: /scheduler <request>', '  /scheduler     创建定时任务：/scheduler <需求>'),
    t('  /agent-team    create an agent team: /agent-team <request>', '  /agent-team    创建智能体团队：/agent-team <需求>'),
    t('  /swarm         assemble a team and complete the task together: /swarm <task>', '  /swarm         组建团队协作完成任务：/swarm <任务>'),
    t('  /new           start a new session (soft reset)', '  /new           开始新会话（软重置）'),
    t('  /resume        resume a saved session (selector, auto-scroll window)', '  /resume        恢复已保存会话（选择卡，滑窗自动翻页）'),
    t('  /rewind        rewind current session to an earlier turn', '  /rewind        回退当前会话到更早的任务轮'),
    t('  /fork          fork a parallel session from any past turn', '  /fork          从任意历史轮分叉出平行会话'),
    t('  /btw <question>  side Q&A on a fork (stays off the main chain)', '  /btw <问题>    辅助问答（fork 旁路，不进主链）'),
    t('  /side <question>  alias of /btw', '  /side <问题>   辅助问答（/btw 别名）'),
    t('  /skill         insert a skill reference (selector, type to filter)', '  /skill         插入技能引用（选择卡，输入筛选）'),
    t('  /compact       compress context: /compact [focus]', '  /compact       压缩上下文：/compact [关注点]'),
    t('  /kb-index [dir] build the knowledge-base index (md/txt, billed embedding)', '  /kb-index [目录] 构建知识库索引（md/txt，走计费 embedding）'),
    t('  /help          show this list', '  /help          本清单'),
    t('  /status        session & ledger summary', '  /status        会话与账本摘要'),
    t('  /context       context usage breakdown (parts, size, share)', '  /context       上下文构成（各段大小与占比）'),
    t('  /tasks         list background tasks (id/kind/status/label, output path)', '  /tasks         列出后台任务（id/类型/状态/标签，输出路径）'),
    t('  /model         switch model (provider list from settings.json)', '  /model         切换模型（settings.json 多源清单选择卡）'),
    t('  /model-tier    switch model tier (selector)', '  /model-tier    切换模型档位（选择卡）'),
    t('  /model-effort  switch reasoning effort (selector)', '  /model-effort  切换思考强度（选择卡）'),
    t('  /mcp           MCP servers panel: list / enable|disable|approve|deny <name>', '  /mcp           MCP 服务器面板：清单/启停/批准/拒绝'),
    t('  /agents        subagents panel: list / enable|disable <id>', '  /agents        子智能体面板：清单/启停'),
    t('  /teams         agent teams panel (read-only listing)', '  /teams         智能体团队面板（只读清单）'),
    t('  /plugins       plugins panel: list / enable|disable <id>', '  /plugins       插件面板：清单/启停'),
    t('  /providers     model providers panel (read-only, edit via CLI)', '  /providers     模型提供方面板（只读，编辑走 CLI）'),
    t('  /add-dir <dir>  extend trusted directories (read+write, this session)', '  /add-dir <dir>  扩展信任目录（读写，本会话内生效）'),
    t('  /add-host <host>  add an allowed network host (live, this session)', '  /add-host <主机>  添加网络放行域名（运行期生效，本会话内）'),
    t('  /terminal-setup configure terminal keys (Shift+Enter newline, Windows Terminal)', '  /terminal-setup 配置终端键位（Shift+Enter 换行，Windows Terminal）'),
    t('  /archive        archive this session (move out of main lists)', '  /archive        归档当前会话（移出主列表）'),
    t('  /delete         delete this session (must be archived first)', '  /delete         删除当前会话（须先归档）'),
    t('  /memory         list persistent memories', '  /memory         列出持久记忆'),
    t('  /memory-add    add a memory: /memory-add <text>', '  /memory-add    添加记忆：/memory-add <内容>'),
    t('  /memory-rm     delete memories (multi-select)', '  /memory-rm     删除记忆（多选卡）'),
    t('  /memory-gc     consolidate memories now', '  /memory-gc     立即整理记忆'),
    t('  /memory-on     enable memory for this session', '  /memory-on     本会话开启持久记忆'),
    t('  /memory-off    disable memory for this session', '  /memory-off    本会话关闭持久记忆'),
  ];
  return lines;
}

/** 空闲兜底节拍判据（规格 §3.5）：仅 idle（且无挂起审批）且后台队列非空才消费——无待办零调用零配额。
 *  抽为导出纯函数以钉死「运行中不消费」的负向证伪力（评审 Important-2）。 */
export function shouldPumpOnIdleBeat(status: string, hasPendingApproval: boolean, pending: number, hasPendingQuestion = false): boolean {
  return status === 'idle' && !hasPendingApproval && !hasPendingQuestion && pending > 0;
}

/** /plan 规划轮任务标签（D10：单源自 harness/plan-flow——规划提示词与宿主任务标签共用;此处 re-export 保持
 *  既有导入面零改动,依赖方向 tui→harness 合法,harness 不得反向 import tui） */
