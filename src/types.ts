import type { Result } from './result';
import type { FrontmatterValue } from './frontmatter';

/** 多角色子智能体 角色枚举 */
export type AgentRole = 'planner' | 'developer' | 'tester' | 'reviewer';

/** 极简 JSON Schema 形态（工具 parameters 与后续消息面共用；不覆盖全量规范，只登记声明面用到的关键字段） */
export interface JsonSchema {
  type?: string | string[];
  description?: string;
  properties?: Record<string, JsonSchema>;
  required?: string[];
  items?: JsonSchema;
  enum?: unknown[];
  additionalProperties?: boolean | JsonSchema;
  minItems?: number;
  maxItems?: number;
}

/** 模型侧单次工具调用（消息视图形态；wire 层 tool_calls 由 adapter 聚合为此形态） */
export interface ToolCallSpec {
  id: string;
  name: string;
  /** 模型产出的原始入参 JSON 串；非法 JSON 不在类型层解析，由消费面 role:tool 回喂纠偏 */
  argsJson: string;
}

/** OpenAI 协议兼容消息（D1：链为唯一事实源，消息为 buildMessages 的派生视图形态）。
 *  assistant.reasoning 是思考模式的协议扩展载荷（DeepSeek/Qwen 系 reasoning_content）：交错思考端点
 *  的硬约束是字段在场——''（空串）表示该轮零思考但字段须传、undefined 表示不传（旧任务轮/非思考端点，
 *  OpenAI 本尊无此字段） */
export type ChatMessage =
  | { role: 'system'; content: string }
  | { role: 'user'; content: string; images?: string[] }
  /** reasoningSignature：anthropic thinking 签名载体（带工具轮 Anthropic 硬约束——缺签名 400）；旧协议 undefined 零穿参 */
  | { role: 'assistant'; content: string | null; toolCalls?: ToolCallSpec[]; reasoning?: string; reasoningSignature?: string }
  | { role: 'tool'; content: string; toolCallId: string };

/** 跨 Sunx 来源归属（send_sunx_messages 前缀携带）：
 *  id=发送方 journalId（GUI 归因行点击跳转的寻址键），name=发送方实例名（显示面）。
 *  随 user 事件 payload 进内核条目 → seg 行 → 快照/replay 全链原样贯通；旧档无此字段=普通用户条。
 *  kind（群组规格）：'sunx'=真实实例；'group'=群主虚拟身份（id=群 id，GUI 点击开群聊页）。
 *  缺席=旧档，按 'sunx' 处理。 */
export type SunxPeerKind = 'sunx' | 'group';
export interface SunxPeerRef {
  id: string;
  name: string;
  /** 发送方发送时刻的在飞轮次锚（kernel run 条目 seq；点击气泡上蓝色 sunx
   *  名字定位到对应发送气泡的轮次中）——接收方点击归因行时打开发送方会话并滚到该轮；缺席=只能
   *  打开会话（发送方已空闲/旧档） */
  runSeq?: number;
  /** 来源类型（群组规格）：'group'=群主虚拟身份；缺席/'sunx'=真实实例 */
  kind?: SunxPeerKind;
}

/** A2UI v1.0 action 载荷（GUI 结构化提交与回放元数据；正文仍由规范文本承载） */
export interface SurfaceActionPayload {
  version: '1.0';
  action: {
    name: string;
    surfaceId: string;
    sourceComponentId: string;
    timestamp: string;
    context?: Record<string, unknown>;
    userMessage?: string;
    catalogId?: string;
    metadata?: Record<string, unknown>;
  };
  /** createSurface sendDataModel=true 时随动作附带 */
  dataModel?: { surfaceId: string; dataModel: unknown };
}

/** MCP Apps UI 资源引用（tool-result 随行元数据；不进模型提示词） */
export interface ToolUiRef {
  server: string;
  resourceUri: string;
}

/** MCP Apps 资源元数据（csp 域名白名单/权限声明/首选尺寸；来自 resources/read content._meta） */
export interface McpUiResourceMeta {
  csp?: {
    connectDomains?: string[];
    resourceDomains?: string[];
    frameDomains?: string[];
    baseUriDomains?: string[];
  };
  permissions?: Record<string, unknown>;
  preferredSize?: { width?: number; height?: number };
}

/** A2UI renderer 函数/agent 函数同步 RPC 结果（daemon↔GUI 共享形） */
export type SurfaceCallResult =
  | { ok: true; value: unknown }
  | { ok: false; error: { code: string; message: string } };

/** surface_call 工具注入 seam（daemon 会话按 sessionId 绑定）：agent→renderer 函数执行 */
export interface SurfaceCallSeam {
  callRendererFunction(
    surfaceId: string,
    callFunction: string,
    catalogId: string | undefined,
    args: Record<string, unknown>,
  ): Promise<SurfaceCallResult>;
}

/** 用户穿插行（GUI/TUI 提交与等待队列共载形）：text 正文；images 随行图片附件。
 *  图片一律 dataURL 形态（`data:image/<fmt>;base64,<b64>`，上限 8 张）——自 HTTP 提交面起原样贯穿
 *  转录条目/链 task 行/wire image_url 块，任何一层不再二次转码。
 *  fromSunx=跨 Sunx 投递来源（排队期随行——drain 出队时归因不丢，出队气泡同显来源行）
 *  surfaceAction=A2UI 结构化动作元数据（随行入档/回放；不进模型上下文） */
export interface SteerLine {
  text: string;
  images?: string[];
  fromSunx?: SunxPeerRef;
  surfaceAction?: SurfaceActionPayload;
}

/** function calling 的 tools 字段下发形态（注册表 parameters 逐工具映射） */
export interface ChatTool {
  type: 'function';
  function: { name: string; description: string; parameters?: JsonSchema };
}

/** chat 轮请求（消息视图 + 工具下发面；tool_choice 由适配器缺省 auto） */
export interface ChatRequest {
  messages: ChatMessage[];
  tools?: ChatTool[];
  signal?: AbortSignal;
  effort?: ReasoningEffort;
}

/** chat 轮聚合结果：finish=stop 时 content 即 reply；finish=tool_calls 时 content 为旁白、toolCalls 为动作批；
 *  reasoning=本轮思考增量聚合（思考模式端点返回、续轮须随 assistant 消息回传；未返回端点恒 undefined） */
export interface ChatResult {
  finish: 'stop' | 'tool_calls';
  content: string;
  toolCalls: ToolCallSpec[];
  reasoning?: string;
  /** anthropic thinking 签名回传载体（续轮随 assistant 消息回传；旧协议恒 undefined 零穿参） */
  reasoningSignature?: string;
}

/** 统一执行面上的工具描述 */
export interface ToolSpec {
  name: string;
  description: string;
  /** 参数 JSON Schema（function calling：API tools 字段下发形态；注册时逐工具声明，strict 兼容口径——additionalProperties:false、全字段 required、可选项 null 联合；确属自由入参的口子登记宽松点） */
  parameters?: JsonSchema;
}

/** 技能清单（skills/{id}/skill.md 解析结果） */
export interface SkillManifest {
  id: string;
  name: string;
  description: string;
  version: string;
  /** 技能模板形参名列表（skill 工具 resolve 时按 manifest.params 白名单过滤） */
  params?: string[];
  /** 技能形态（阶段四：prompt = 上下文注入模板；缺省视作 prompt） */
  kind?: 'prompt';
  /** 技能所在目录绝对路径（装载/解析时带上）：技能
   *  正文引用的伴随文件（脚本/资源）须按此目录解析，缺来源标注时模型按项目根解析找不到文件 */
  sourceRoot?: string;
  /** frontmatter 全量元数据（原始键→值：含块标量折叠后的 description、kind/params 及任意自定义键；
   *  GUI 展开体/预览元数据块全量展示，不丢非标准字段） */
  metadata?: Record<string, FrontmatterValue>;
}

/** 智能体团队清单（teams/{id}/team.md 解析结果）：成员按 id 引用 agents 注册表，
 *  missing=装载期解析失败的成员 id（fail-soft，UI 警示、卡片只列存活成员） */
export interface TeamManifest {
  id: string;
  name: string;
  description: string;
  version: string;
  /** 成员 agent id 白名单（空格分隔 frontmatter 词法，词法同 skills.params） */
  members: string[];
  /** 领队 member id（缺省 members 首个；必须 ∈ members） */
  lead?: string;
  enabled: boolean;
  source: 'project' | 'user';
  sourceDir: string;
  /** members 中未解析到的 id（仅调用方提供 agentIds 时填充） */
  missing: string[];
}

/** 项目上下文（AGENTS.md 解析结果） */
export interface ProjectContext {
  name: string;
  rules: string[];
  architecture: string[];
}

/** Loop 节点类型 */
type LoopNodeKind = 'agent' | 'check' | 'gate' | 'router';

/** Loop 迭代上下文（预算账户：tokensUsed 累计、startedAt 起始时钟、termination 终止参数） */
export interface LoopContext {
  iteration: number;
  state: Record<string, unknown>;
  tokensUsed: number;
  /** 输出 tokens 跨节点累加（agent 节点透传；LoopRunResult 同名透传） */
  completionUsed: number;
  /** 模型请求时长 ms 跨节点累加（agent 节点透传；LoopRunResult 同名透传） */
  genMs: number;
  /** 首字延迟 ms 跨节点累加（agent 节点透传；LoopRunResult 同名透传） */
  ttftMs: number;
  /** 计得首字延迟的模型轮数跨节点累加（agent 节点透传；LoopRunResult 同名透传） */
  ttftRounds: number;
  startedAt: number;
  termination: LoopTermination;
}

/** Loop 终止参数（迭代上限 / token 硬顶（缺省不设，SUNSHINEX_MAX_TOKENS 显式注入）/ 超时） */
export interface LoopTermination {
  maxIterations: number;
  maxTokens?: number;
  timeoutMs: number;
}

/** 验收标准单条判定结果 */
export interface CriterionResult {
  id: string;
  desc: string;
  passed: boolean;
  evidence?: string;
  /** 模型判据三值裁决（规则谓词不产生；缺省按 passed 推导 met/not-yet） */
  verdict?: 'met' | 'not-yet' | 'impossible';
}

/** Loop 节点结构化输出 */
export interface NodeOutput {
  status: LoopResult;
  reply?: string;
  criteria?: CriterionResult[];
  route?: string;
  tokens: number;
  /** 输出 tokens（agent 节点透传 Reactor 的 completionUsed；引擎跨节点累加——token 速度分子） */
  completionUsed?: number;
  /** 模型请求时长 ms（agent 节点透传 Reactor 的 genMs；引擎跨节点累加） */
  genMs?: number;
  /** 首字延迟 ms（agent 节点透传 Reactor 的 ttftMs；引擎跨节点累加） */
  ttftMs?: number;
  /** 计得首字延迟的模型轮数（agent 节点透传；引擎跨节点累加） */
  ttftRounds?: number;
  /** 内层步骤 history（agent 节点透传，供调用方链式 seed 下一 run） */
  history?: HistoryStep[];
  /** 内层执行的终止原因（agent 节点透传 Reactor 的 stopReason） */
  stopReason?: StopReason;
  /** 节点请求引擎立即终局（check 判据 impossible / 判据不可恢复错误 → failed；可恢复重试耗尽 → paused） */
  terminal?: { status: 'failed' | 'paused'; error: string };
}

/** Loop 节点公共字段 */
export interface LoopNodeBase {
  id: string;
  kind: LoopNodeKind;
}

/** Loop 节点执行结果（NodeOutput.status 引用） */
type LoopResult = 'pass' | 'fail' | 'done';

/* ===== Graph 编排层（阶段三） ===== */

/** Graph 节点类型 */
export type GraphNodeKind = 'loop' | 'agent' | 'gate';

/** 节点执行产物（节点间数据流载体） */
export interface GraphNodeOutput {
  nodeId: string;
  status: 'pass' | 'failed' | 'skipped' | 'paused';
  reply?: string;
  tokens: number;
  criteria?: CriterionResult[];
}

/** Graph 运行上下文：状态 + 预算账户 + 数据流表 */
export interface GraphContext {
  state: Record<string, unknown>;
  tokensUsed: number;
  startedAt: number;
  results: Record<string, GraphNodeOutput>;
  /** 当前生效终止参数（引擎注入；resume 调预算后同步）——节点预算换算的依据 */
  termination: GraphTermination;
}

/** Graph 运行结果（results 为数据流观测面，随结果返回） */
export interface GraphRunResult {
  status: 'done' | 'failed' | 'paused';
  iterations: number;
  tokensUsed: number;
  failedNodes: string[];
  pendingGates: string[];
  reply?: string;
  results: Record<string, GraphNodeOutput>;
  /** 终止原因契约（D8）：护栏类终止（deadline/budget/max-steps）必带对应原因；
   *  gate 挂起与节点失败不携带——undefined = 非护栏越限，下游不得将其解释为护栏触发 */
  stopReason?: StopReason;
}

/** Graph 终止参数 */
export interface GraphTermination {
  maxNodes: number;
  maxTokens: number;
  timeoutMs: number;
}

/** Graph 节点依赖容器（结构复用 LoopDeps 五件套，模型/工具/上下文同源零旁路） */
export type GraphDeps = import('./loop/engine').LoopDeps;

/** 三档算力档位（模型路由） */
export type ModelTier = 'small' | 'medium' | 'large';

/** 思考强度七档（OpenAI 兼容 reasoning_effort，请求级参数、不进提示词）：类型登记于 types.ts（新增共享类型须登记先例） */
export type ReasoningEffort = 'none' | 'minimal' | 'low' | 'medium' | 'high' | 'xhigh' | 'max';

/** wire 协议闭集（model/wire-profile resolveProfile 单点消费；providers protocol 键值域同此） */
export type Protocol = 'openai' | 'anthropic' | 'google';

/** 输出样式分叉（交互面级 run 常量，进稳定段）：terminal=TUI 文字面（围栏带语言标签、图示走 ASCII）；缺省=仅 Markdown 通用约定 */
export type OutputStyle = 'terminal';

/** 会话形态（profile 化会话按 kind 装配分叉）——'sunx'=编排会话
 *  （章程提示词 + 分派工具白名单面），'standard'=既有普通会话；缺席=standard（可选性即兼容故事，
 *  普通会话恒不落键不落档） */
export type SessionKind = 'standard' | 'sunx';

/** todo_write 条目状态（规格 D5）：三态——「同刻恰一个 in_progress」为使用纪律，由工具 description 承载 */
export type TodoStatus = 'pending' | 'in_progress' | 'completed';

/** 会话 todo 清单条目（原 TUI 局部类型升格共享：harness 工具面与 TUI 状态面同源，规格 D2 单点状态面） */
export interface TodoItem {
  text: string;
  status: TodoStatus;
}

/** 工具类别（阶段四扩容：network=webfetch 等网络工具，external=MCP 服务器工具，subagent=spawn 子智能体派生；
 *  plan=exit_plan 交稿（交稿协议：批次面串行独占 + 子面剔除） */
export type ToolCategory = 'read' | 'write' | 'bash' | 'network' | 'external' | 'subagent' | 'ask' | 'worktree' | 'todo' | 'task' | 'plan';

/** AskQuestion 问询请求（ask_question 工具入参钳制后的装配面；customIndex=「Other...」末项下标，allowCustom 时存在） */
export interface AskUserRequest {
  question: string;
  options: Array<{ label: string; description?: string }>;
  /** 多选形态：Space 勾选、Enter 提交全部勾选 */
  multiple?: boolean;
  /** 「Other...」自由输入项下标（allowCustom 时由工具执行面合成于末项） */
  customIndex?: number;
  /** 筛选卡标记（规格 D6，仅 TUI 渲染面消费）：调用方按 items.length > 8 设置；CLI stdin 编号回落与 headless 桩忽略降级 */
  filterable?: boolean;
  /** 子智能体路由归因（子智能体 ask_question 路由到主对话）：fork 子面
   *  ask_question 经父 ask 接缝直通主对话挂起卡——askedBy=发起方标签(+板任务 id),GUI 卡头超链接
   *  跳子智能体转录;主链直问无此字段 */
  askedBy?: { label: string; taskId?: string };
}

/** AskQuestion 裁决三态：勾选 / 自定义文本 / 放弃（放弃属正常观察非错误，模型据此调整策略） */
export type AskUserAnswer =
  | { type: 'selected'; labels: string[] }
  | { type: 'custom'; text: string }
  | { type: 'dismissed' };

/** 问询接缝：工具执行面经此挂起等用户裁决（TUI=会话问询管线 / CLI=TTY 编号输入 / headless=dismissed 桩） */
export type AskUserSeam = (req: AskUserRequest) => Promise<AskUserAnswer>;


/** 外部会话动态参数（档案默认值 / spawn sessionOptions / external_control.set 共用） */
export interface ExternalSessionOptions {
  model?: string;
  mode?: string;
  config?: Record<string, string | boolean>;
}

/** 子智能体 spawn 入参（三形态：agent_id=注册/预设引用；prompt=内联临时；可同传=框定+任务） */
export interface SubagentSpawnInput {
  agent_id?: string;
  prompt?: string;
  /** 时间线卡片短标题（必传：无名称分派即 INVALID_ARG，不做回退兜底） */
  label: string;
  /** 隔离声明（规格 2026-09-23-subagent-worktree-isolation D2）：'worktree' = fork 前程序建专属树并在树内执行，收口随树生命周期；
   * 入参优先于 agent.md frontmatter；工作区非 git 仓时静默降级为主工作区执行（D3） */
  isolation?: 'worktree';
  /** 预留语义位：v1 传 true 报 NOT_SUPPORTED（后台两段式后批开通） */
  background?: boolean;
  /** 追加消息目标（spawn 追加消息）：会话内已终态子智能体的 label 或后台任务 id。
   * 在场 = 不 fork 新实例——新任务行尾追到该执行体的累计步（RunResult.steps 含种子行）作种子续跑，
   * 复用其上下文；在飞/未知名 fail-fast（不静默降级为新建） */
  resume?: string;
  /** 外置智能体 id（settings externalAgents）；缺省=内置 fork。
   * 在场 = 零 fork 分流——简报原文直投外部进程（无会话快照/无本会话工具），终报即工具观察 */
  external?: string;
  /** 外置 ACP 会话本轮前的动态参数（仅 external 有效；内置 fork 忽略） */
  sessionOptions?: ExternalSessionOptions;
  /** 本次 spawn 的墙钟上限（毫秒，正整数；外部智能体与内置子智能体通用）——与父运行预算
   *  deadlineAt 取较早者；缺席/继承父预算（外部缺省走 SUNSHINEX_EXTERNAL_DEADLINE_MS / 30min） */
  timeoutMs?: number;
}

/** 模型路由决策留痕（tier + reason + 实际承载适配器，随 run 结果可观测） */
export interface RouteDecision {
  tier: ModelTier;
  reason: string;
  /** 该档是否显式绑定适配器（false = 回退默认档） */
  bound: boolean;
  /** 实际承载适配器的 provider（回退时为默认适配器的 provider） */
  adapterProvider: string;
}

/** TUI/GUI 公共事件面（阶段五 5A SessionEvents；运行时唯一旁路，缺省不发射） */
type SessionEventType =
  | 'token' | 'reasoning' | 'usage' | 'tool-call' | 'tool-result' | 'step'
  | 'route' | 'approval-request' | 'approval-resolved'
  | 'ctx' | 'done' | 'error' | 'notice' | 'model-start' | 'model-end'
  // 模型请求自动重连瞬态旁路（网络/408/409/425/429/5xx 退避重试计数；recovered=true 清除指示）——
  // 不进转录/链/journal，只供 TUI/GUI 运行态呈现
  | 'model-retry'
  // G14.89 user 回显帧:仅 daemon 队列自动续发 pump(HTTP 提交路径不产——GUI 本地回显)
  | 'user'
  // G14.100 runmeta 帧:run 收尾元数据广播(实时轮尾汇总条;journal 落档同步 pump)
  | 'runmeta'
  // 生成期工具入参进度帧(reactor 节流发射;write/edit 在途行数与目标路径):呈现面瞬态旁路——
  // 不产转录条目(reducer no-op 不封段)、零 journal;GUI 流区进度行,tool-call 出牌即替换
  | 'tool-args'
  // P5 等待队列变更帧(spec §12):队列任何变更广播全量列表(payload.items)——TUI/GUI 实时识别,
  // 退役快照轮询;不经 pump 主链(旁路帧:不喂转录内核/影子投影,防边界误闭合)
  | 'queue'
  // 委派/任务事件:delegation-* 为委派生命周期;task-* 为任务板(创建/状态/解锁/阻塞/加边/指派);
  // teammate-created 为长驻成员名册直播(与 team-created 队卡同形);agent-message 为同队消息
  | 'task-created' | 'task-status-changed' | 'task-unlocked' | 'task-blocked'
  | 'task-dep-added' | 'task-assigned'
  | 'team-created'
  | 'teammate-created'
  | 'delegation-started' | 'delegation-ended'
  | 'agent-message'
  // 后台任务账本直播(TaskRegistry submit/finish;GUI 后台任务页签/顶栏计数)
  | 'bg-task'
  // 记忆/学习技能清单变点(memory_write·沉淀管线落盘;GUI 对应页签主动重拉)
  | 'catalog-changed'
  // journal 铸造推送(主动推送是基本能力):首条实质事件建档即广播
  // journalId(payload.journalId)——欢迎页升级链 GUI 即刻回填稳定身份,免对账轮询窗口
  | 'journal-minted'
  // 目标态旁路帧(2026-12-26 目标模式):payload.goals=GoalRun[] 全量、payload.activeGoalId——GUI 顶栏/目标页签实时更新;
  // 不进转录/链/journal(展示态旁路;持久化走旁车 meta.goals,重开快照回填)
  | 'goal';

/** daemon 产出侧旁车字段（i18n）：notice/error/tool-result 行附带的结构化本地化键与参数——
 *  写链英文不变（链行 md/观察文本零影响），显示层按词库以 key+params 本地化；
 *  无值时零字段（旧形态逐字节不变），永不进模型视图 */
export interface I18nSidecar {
  readonly key: string;
  readonly params?: Readonly<Record<string, string | number>>;
}

/** 沉淀族说明行（P2 Task 4）：settle/settleMemory/记忆管线双通道的产出形态——text=链行英文规范串
 *  （与链行/事件正文逐字节同文），i18n=userNotice 铸的旁车（缺席=无键，未迁移旧形态英文兜底） */
export interface SettleNotice {
  readonly text: string;
  readonly i18n?: I18nSidecar;
}

export interface SessionEvent {
  type: SessionEventType;
  /** token/reasoning 增量文本 / step 动作摘要 / error 原因 */
  text?: string;
  /** user 事件随行图片附件（dataURL 形态，≤8 张）：转录 user 条原样承载（快照/回放/链行全链贯通） */
  images?: string[];
  /** user 事件随行的 A2UI 结构化动作元数据（旁路元数据；不进模型上下文） */
  surfaceAction?: SurfaceActionPayload;
  /** 结构化载荷：tool 名与输入摘要、RouteDecision、done 统计等 */
  payload?: Record<string, unknown>;
  /** daemon 产出侧旁车字段（i18n）：写链英文不变，显示层按词库本地化；无值零字段=旧形态不变 */
  i18n?: I18nSidecar;
  ts: number;
}

/** 目标运行态（2026-12-26 目标模式，GUI 目标页签/顶栏/侧栏共用）：一次 /goal 目标从开始到结束的记录；
 *  每次 /goal 新建一条（一目标一卡），调整目标=结束旧目标并开新目标；暂停后可继续同一记录。 */
type GoalStatus = 'running' | 'done' | 'failed' | 'paused' | 'ended';
/** 单轮迭代态：running=执行中 / verifying=验收中 / passed=验收通过 / failed=验收未通过待修正 / impossible=判定不可满足 / paused=暂停中断 */
type GoalIterationStatus = 'running' | 'verifying' | 'passed' | 'failed' | 'impossible' | 'paused';
interface GoalCriterionResult {
  desc: string;
  passed: boolean;
  evidence?: string;
}
export interface GoalIteration {
  /** 1-based 轮次（每轮=执行者完成一次工作 + 一次验收） */
  round: number;
  /** 轮次来源标记（落档面）：adjust=首次调整轮（前缀「目标调整」）；iteration=后续调整轮（前缀「目标迭代」，
   *  2026-12-28 用户裁定「第一次调整是目标调整，下面就是目标迭代了」）；resume=续走轮——payload 面只传
   *  adjust/resume（无 kind=「目标迭代」分支，GUI 零改） */
  kind?: 'adjust' | 'iteration' | 'resume';
  startedAt: number;
  endedAt?: number;
  status: GoalIterationStatus;
  criteria?: GoalCriterionResult[];
}
export interface GoalRun {
  id: string;
  /** 目标名称（程序性小调用蒸馏的一行短名,2026-12-28 用户裁定「调整和新的目标发出时程序性调用直接生成目标名称」）：
   *  显示链（目标卡标题/顶栏 tab/goal 气泡）优先显示,缺失回退 text 原文 */
  name?: string;
  text: string;
  status: GoalStatus;
  startedAt: number;
  endedAt?: number;
  iterations: GoalIteration[];
  /** 终态失败/暂停原因（原文；GUI 按状态给用户向摘要） */
  error?: string;
}

/** model-retry 事件载荷：无 recovered 时表示第 attempt/max 次重连等待（delayMs/reason 供呈现），
 *  recovered=true 表示已恢复正常（清除重连指示） */
export interface ModelRetryPayload {
  recovered?: true;
  attempt?: number;
  max?: number;
  delayMs?: number;
  reason?: string;
}

/** TaskBoard / 委派投影共享类型登记点（§3「新增共享类型一律在此登记」）：类型本体随域 reducer
 *  单点（taskboard/model、delegation/projection）保持内聚，此处 type-only re-export 供跨层消费方
 *  按唯一登记处引用（编译期擦除，零运行时环）。 */
export type {
  TaskStatus,
  BoardTask,
  TaskBoardState,
  BoardEvent,
} from './taskboard/model';
export type {
  DelegationKind,
  DelegationStatus,
  Delegation,
  DelegationEventPayload,
} from './delegation/projection';

/** 工作区未提交变动文件行（共享登记点；本体自 serve/session-changes 上收——内核 RunMeta.changes
 *  与 git 探测面共引此形，gui 侧另有同形局部声明不引） */
export interface ChangeFile {
  /** 仓库相对路径（/ 分隔） */
  path: string;
  status: 'modified' | 'added' | 'deleted' | 'untracked' | 'renamed';
  /** numstat 增删行数（untracked 为 null——前端示「新建」） */
  added: number | null;
  deleted: number | null;
  /** G14.100 untracked 新文件的行数（合计用——numstat 无 untracked） */
  newLines?: number;
}

/** 轮次 checkpoint 文件行（每轮精确看到自己的改动、能撤销）：hash 寻址
 *  <dataDir>/sessions/_blobs/<sha256>（write-snapshot 同库）；before=本轮首个 write/edit 前像
 *  （缺场=非快照族改动如 bash——不支持本轮撤销）；after=轮末磁盘后像（撤销 staleness 闸门比对基准） */
export interface TurnFileChange {
  /** 项目根相对路径（/ 分隔） */
  path: string;
  /** 本轮改动前内容 blob hash（缺场=无前像，不可本轮撤销） */
  before?: string;
  /** 前像为「文件不存在」（本轮新建）——撤销=删文件 */
  beforeDeleted?: boolean;
  /** 轮末内容 blob hash */
  after: string;
  /** 轮末文件已不存在（本轮删除） */
  afterDeleted?: boolean;
}

/** 产物来源：write/edit=工具面写盘声明；bash=收尾差集/mtime 网兜底；tool=模型 report_artifacts 显式声明 */
type ArtifactSource = 'write' | 'edit' | 'bash' | 'tool';

/** 产物 kind 三类判别联合（文件锚定狭隘——网址/启动命令/入口
 *  类产物非文件可表达）：file=项目内文件(自动三网只产此类且限白名单;声明面不限白名单);
 *  url=网址(在线服务/部署页);command=启动/复现命令。title/desc 仅声明面携带(模型给的
 *  人话名与说明,卡面第一/二行优先展示) */
export type Artifact =
  | { kind: 'file'; path: string; source: ArtifactSource; callId?: string; title?: string; desc?: string }
  | { kind: 'url'; url: string; source: 'tool'; title?: string; desc?: string }
  | { kind: 'command'; command: string; source: 'tool'; title?: string; desc?: string };

/** 产物身份键（合流/去重单点）：file=path(归一 /),url=原串,command=trim 原串 */
export function artifactKey(a: Artifact): string {
  if (a.kind === 'file') return `f:${a.path.replaceAll('\\', '/')}`;
  if (a.kind === 'url') return `u:${a.url}`;
  return `c:${a.command.trim()}`;
}

/** 交付物扩展名白名单（非代码口径）：内核声明钩与 bash 兜底
 *  共用单点；GUI 侧类目标签副本在 gui/src/artifacts.ts */
const ARTIFACT_EXTS: ReadonlySet<string> = new Set([
  'md', 'txt', 'pdf', 'rst',
  'png', 'jpg', 'jpeg', 'webp', 'gif', 'svg',
  'xlsx', 'xls', 'csv', 'tsv',
  'pptx', 'ppt', 'docx', 'doc',
  'json', 'yaml', 'yml', 'toml', 'xml',
]);

/** 项目根相对路径是否交付物（基名扩展名判，大小写不敏感；点开头顶格不认） */
export function isDeliverablePath(relPath: string): boolean {
  const base = relPath.replaceAll('\\', '/').split('/').pop() ?? '';
  const dot = base.lastIndexOf('.');
  return dot > 0 && ARTIFACT_EXTS.has(base.slice(dot + 1).toLowerCase());
}

/** 审批卡种类（spec 5.2）：'read' 为读围栏（D1）新增通道 */
type ApprovalKind = 'command' | 'mcp' | 'webfetch' | 'websearch' | 'write' | 'read';

/** 终端化审批请求（guard asker 注入点契约，Task 2 接入） */
export interface ApprovalRequest {
  id: string;
  kind: ApprovalKind;
  subject: string;
  reason?: string;
  /** 执行机器身份（远程会话本机访问）：'local'=显式落宿主机执行（远程会话 exec
   *  `host:'local'` 时盖章）——审批卡据此显「本机执行」徽标、会话放行键随 host 分离；缺席=会话
   *  缺省后端（本地形态或远程缺省臂），不盖章 */
  host?: string;
}

export type ApprovalDecision = 'allow' | 'always' | 'deny';

/** 知识库命中条目（kb_search 出参；score 为归一化相似度） */
export interface KbHit {
  id: string;
  text: string;
  score: number;
  /** 来源文件相对路径（D28 下泄）：索引期随 meta 落库、检索期回填——模型引用命中出处全靠它；
   *  旧索引/无 meta 的命中不带该键（可选字段，消费方不得假定在场） */
  file?: string;
}

/** MCP 服务器装配配置（项目级 .sunshinex/mcp.json 与全局 ~/.sunshinex/mcp.json 的 `mcpServers` 键解析产物，项目级 id 撞名遮蔽全局）。transport 缺省 = stdio；url 仅远程传输（http/sse）使用，command/args 仅 stdio 使用。
 *  第三种主流实测形态：`{ url, headers, enabled }`（gitnexus 风格）——headers 随 http/sse
 *  请求透传（Bearer 鉴权面）、enabled=false 整机停用（装配与 guard 名单同跳过）、无 scheme url 容错补 http:// */
export interface McpServerConfig {
  name: string;
  command?: string;
  args?: string[];
  /** 仅 stdio 传输使用（子进程环境，叠加继承宿主环境，cfg 键覆盖宿主同名）；http/sse 无子进程不消费 */
  env?: Record<string, string>;
  /** 仅插件贡献 server 使用（用户 mcp.json 无此面）：manifest 中 '.' 表示插件目录，名单合成期（pluginMcpServers）已解析为插件根绝对路径，此处直传 stdio spawn */
  cwd?: string;
  transport?: 'stdio' | 'http' | 'sse';
  url?: string;
  /** 仅 http/sse 传输使用：随请求透传的 HTTP 头（Authorization 等），值域 string→string */
  headers?: Record<string, string>;
  /** false = 整机停用：装配跳过（工具不注册）；缺省/true = 启用 */
  enabled?: boolean;
  /** 停用的工具名清单（短名，非 mcp__server__tool 全名）：装配期过滤不注册 */
  disabledTools?: string[];
}

/** Embedding 供给端接缝（阶段四向量知识库：local-json 后端与未来远端实现均实现此接口） */
export interface EmbeddingProvider {
  embed(texts: string[]): Promise<number[][]>;
}

/** 工具输入 */
export interface ToolInput {
  [key: string]: unknown;
}

/** 沙箱执行结果 */
export interface ExecResult {
  exitCode: number;
  stdout: string;
  stderr: string;
  timedOut: boolean;
  /** 超时转后台（后台任务线规格 D5）：timedOut=true 时携带仍存活的子进程，调用方登记后台任务并接管输出流 */
  child?: import('child_process').ChildProcess;
  /** 远程形态进程句柄：SshBackend 无本机 child——超时转后台时以通道
   *  execId 承载存活远程进程（与 child 互斥单出），后台任务线经 SshBackend.waitBackground(execId)
   *  收口输出流与退出码、收割经通道 execKill */
  execId?: string;
  /** 转后台触发源（timedOut=true 携带 child/execId 时）:insert=插入发送让路,timeout=前台窗口到点(缺省=timeout,旧形态) */
  backgroundedBy?: 'timeout' | 'insert';
  /** 工具结果随行图片（dataURL，MCP image content/截屏回流）：链行 images 通道的数据源；
   *  生产者负责视觉规范编码（≤1568 边/JPEG q0.85），harness 层零转码 */
  images?: string[];
  /** 工具回执 i18n 旁车（P4a：exit_plan 裁决回执等固定提示随行）——只随 tool-result 事件旁车
   *  字段下行（内核条目/快照/回放面），观察文本与链行零接触（写链英文逐字=词库 en 通道；
   *  缺席=旧形态不变，永不进模型视图） */
  i18n?: I18nSidecar;
  /** MCP Apps UI 引用（工具声明 _meta.ui.resourceUri）：tool-result payload.ui 数据源；不进模型提示词 */
  ui?: ToolUiRef;
}

/** 插入发送（front steer）让路面:会话层在置首插入时通知,工具执行期消费——pending=有待注入的置首条目,
 *  subscribe=新插入请求回调（返回退订）。Reactor 仅 session 作用域下传工具面（fork 子代不透传） */
export interface PromoteGate {
  pending(): boolean;
  subscribe(listener: () => void): () => void;
}

/** exec 透传选项（后台任务线 T2）：timeoutToBackground=true 时超时不杀进程，把存活子进程经 ExecResult.child 交回调用方 */
export interface ExecOpts {
  cwd?: string;
  timeoutMs?: number;
  timeoutToBackground?: boolean;
  /** 插入转后台让路面（可选）:在途/新起前台 exec 在 pending 成真时提前转后台（不杀进程） */
  promote?: PromoteGate;
  /** 子进程 env 整体替换（spec 2026-12-21-exec-isolation-analysis 路线 1）：由安全链注入（denylist
   *  剥凭据+SUNSHINEX_*，full-access 豁免——链侧 execEnvLocal 单点）；undefined=继承宿主环境（旧行为）。
   *  远程 backend 不消费本字段（跨机 env 无意义）；外置 agent 面走 execBackground 的条目合并 env，不经此处 */
  env?: Record<string, string>;
  /** Landlock launcher 前缀（spec 5.4）：由安全链组装、ProcessSandbox 消费；缺省无围栏 */
  wrap?: { file: string; args: string[] };
}

/** 执行面 shell 方言：POSIX sh（含 Git Bash）/ PowerShell / cmd（外置 agent 命令引用与输出解码按此分流） */
export type ShellDialect = 'posix' | 'powershell' | 'cmd';

/** Tool 执行后端：命令与文件 IO 的统一执行面（process/SshBackend 现行）
 *  文件三面（readFile/writeFile/listFiles）异步化——SFTP 天生异步，
 *  同步签名装不下远程通道往返，远程形态由 SshBackend 以 SFTP 承载（本地 ProcessSandbox 包 async，行为零变化） */
export interface ToolBackend {
  /** 后端标识，如 process / docker / ssh */
  readonly name: string;
  /** 命令执行面 shell 方言（缺省 posix；ProcessSandbox 随本机 shell 决议，远程/假件按 posix 处理） */
  readonly shellDialect?: ShellDialect;
  exec(cmd: string, opts?: ExecOpts): Promise<Result<ExecResult>>;
  /** 后台执行（后台任务线）：提交即返回 pid；stdout/stderr 经 onData 增量回调，进程退出经 onExit 回调（exitCode 语义同 exec）。
   *  input 在场即一次性 stdin 投递（write→end 收口，stdio[0] 换 pipe）；缺省行为零变化。
   *  env 在场即合并注入子进程环境（外置 agent 条目 env 透传——多账号/多端点隔离；合并式不吞宿主环境）。
   *  平台形态（spawn/detached/进程组收割）只允许落 ProcessSandbox 本文件（AGENTS.md §13） */
  execBackground?(cmd: string, opts?: { cwd?: string; wrap?: { file: string; args: string[] }; onData?: (chunk: string) => void; onExit?: (exitCode: number) => void; input?: string; /** 整环境替换（spec 隔离路线 1：后台任务剥离通道，链侧注入）——在场即整体替换，与条目合并 env 互斥单出 */ envAll?: Record<string, string>; env?: Record<string, string> }): Promise<Result<{ pid: number }>>;
  /** 交互执行（外部 agent acp 传输的执行底座）：stdio 三管道常开，返回 pid 与常开 stdin——ACP 等协议
   *  对子进程多次往返写 stdin，execBackground 的一次性投递承载不了。收割复用 killBackground。
   *  env 在场即合并注入子进程环境（外置 agent acp 条目 env 透传，cli 面同律——多账号/多端点隔离；
   *  合并式不吞宿主环境）；缺席继承宿主环境。
   *  可选成员——SshBackend 不实现（远程通道无本地交互管道形态），缺席即 acp 传输在 ssh root 报
   *  NOT_SUPPORTED 的判据；平台形态收敛 ProcessSandbox 单文件（AGENTS.md §13） */
  execInteractive?(cmd: string, opts?: { cwd?: string; onData?: (chunk: string) => void; onExit?: (exitCode: number) => void; env?: Record<string, string> }): Promise<Result<{ pid: number; stdin: NodeJS.WritableStream }>>;
  /** 按进程组/进程树终止后台任务（task_stop 单点后端） */
  killBackground?(pid: number): void;
  /** 读文件（异步化裁定见接口头注）：utf8 串；缺档/权限按实现抛原始错误（SshBackend 归一缺档
   *  为 code:'ENOENT'，Task 8——builtin edit 的缺档引导文案特判依赖 err.code，远程通道原始错误
   *  无 code 会漏判）。可选成员（随 sandbox:ToolBackend 拓宽上收）——假件/后续后端可缺席 */
  readFile(absPath: string): Promise<string>;
  /** 二进制整量读（Task 8 可选面,图片直读承载,报告裁定同记）：readFile 的 utf8 串装不下二进制
   *  （有损替换字符),builtin read 图片分支原为本地 fs Buffer 直读——远程通道化由此面承载
   *  （ProcessSandbox=fs.readFileSync 无编码,行为逐字节等价;SshBackend=通道 sftpRead 原生 Buffer,
   *  缺档同归一 code:'ENOENT'）。缺席=旧假件/后续后端零改动,builtin 回落本地 fs 直读(仅假件可达) */
  readFileBuffer?(absPath: string): Promise<Buffer>;
  /** 写入含父目录自动创建（维持现行 write 语义）；调用方必须 await */
  writeFile(absPath: string, content: string): Promise<void>;
  /** 递归枚举（相对路径串数组，node_modules/.git/dist 跳过，glob 分段语义） */
  listFiles(root: string, pattern: string): Promise<string[]>;
  /** 当前 run 的中止信号装配（运行中断面，两实现 ProcessSandbox/SshBackend 同语义）：submit 装入、
   *  轮收束/重置清空。可选成员（随 sandbox:ToolBackend 拓宽上收）——假件/后续后端可缺席 */
  setRunSignal?(signal: AbortSignal | undefined): void;
  /** 在跑 run 信号外窥（前台阻塞型工具经工厂 getter 接入中断面；无 run 在途 undefined）。可选，缺席=无中断面 */
  readonly currentRunSignal?: AbortSignal | undefined;
  /** 远程后台收口透传：超时转后台的 ExecResult.execId 承载存活远程进程——
   *  后台账本经它继续等退出与流（SshBackend 实现=channel.execWait 直通）；缺席=后端无远程后台面 */
  waitBackground?(execId: string, onStream?: (stream: 'stdout' | 'stderr', chunk: string) => void): Promise<{ exitCode: number; aborted?: boolean }>;
  /** 远程后台收割（Task 6 接线）：按通道 execKill 杀远程进程树（task_stop 承接）；缺席=无远程后台面 */
  killExec?(execId: string, signal?: string): void;
}

/** PTY 通道句柄（serve pty 路由消费；中性 types 单点）：channel 即 ssh2 原生 ClientChannel（stdin/stdout 复用）。 */
export interface PtyStreamHandle {
  channel: import('ssh2').ClientChannel;
  /** 进程退出(解析 exit code/signal;通道关闭未收到 exit 时 exitCode=null) */
  exited: Promise<{ exitCode: number | null; signal?: string }>;
  /** 发信号杀进程(缺省 SIGKILL;信号不被服务器支持时连带关通道兜底) */
  kill(signal?: string): void;
  resize(cols: number, rows: number): void;
}

/** 远程通道（SshBackend 与 serve 路由共用面，task-3 简报 Interfaces 节形状逐字兑现——共用契约随
 *  中性 types 单点，双向消费面直连）。ping/onLost 两面为 Task 10 扩展的**可选**面（协议通道
 *  LauncherChannel 实现；裸 RawChannel 与既有假件不实现即自动降级，零涟漪）。 */
export interface RemoteChannel {
  execStart(params: { cmd: string; cwd: string; env?: Record<string, string>; timeoutMs?: number }): Promise<{ execId: string }>;
  execWait(execId: string, onStream?: (stream: 'stdout' | 'stderr', chunk: string) => void): Promise<{ exitCode: number; aborted?: boolean }>;
  execKill(execId: string, signal?: string): Promise<void>;
  sftpRead(p: string): Promise<Buffer>;
  /** 写文件,含父目录逐级 mkdir(ProcessSandbox.writeFile 同语义) */
  sftpWrite(p: string, content: Buffer): Promise<void>;
  /** 缺档(ENOENT 族)回 null 单义「在不在」;他错(权限拒绝/连接断)上抛不吞为缺席(错类区分,
   *  pool sftpStatOf 单点) */
  sftpStat(p: string): Promise<{ isDirectory: boolean } | null>;
  sftpReaddir(p: string): Promise<string[]>;
  sftpUnlink(p: string): Promise<void>;
  /** ssh2 channel {pty:true}(openPty 绝不用于协议帧——协议走裸 exec) */
  openPty(opts: { cwd: string; cols: number; rows: number }): Promise<PtyStreamHandle>;
  close(): void;
  /** 协议 ping(池通道级心跳探活面,Task 10 ②):server v1 方法面 ping 直通;缺席=裸通道,池跳过 */
  ping?(): Promise<void>;
  /** 通道死亡监视(池通道级自愈面,Task 10 ③):协议会话断链(server 进程死亡/协议帧解析失败
   *  等任何原因)即回传 err——池 end Client 后走既有断线重连。缺席=裸通道(连接死亡由 ssh2
   *  Client 事件兜),池不挂监视 */
  onLost?(cb: (err: Error) => void): void;
}

/** 权限决策 */
export type PermissionDecision = 'allow' | 'ask' | 'deny';

/** 上下文条目（kind 联合只登记有生产者的四类；tool/result 权重无生产者已随 S8① 清出） */
export interface ContextItem {
  kind: 'system' | 'instruction' | 'memory' | 'history';
  content: string;
  meta?: Record<string, unknown>;
}

/** 工具执行期安全缝（registry 注入，规格 2026-09-23-subagent-worktree-isolation D6）：结构最小面——
 * exec 借它锚定**运行期链**的 execCwd 与命令判界（fork 子链 withRoot 换根克隆注入即生效）；
 * 可选参数缺省即旧行为，闭包捕获装配链的既有工具零改动 */
export interface RuntimeSafetyGate {
  execCwd(): string;
  execCommandAllowed(cmd: string): { allowed: true } | { allowed: false; reason: string };
  /** 后台 exec 分支的 landlock 包装（spec 5.4；前台经 run 转发在链内取围栏；缺省无围栏） */
  execWrap?(cmd: string): Promise<{ file: string; args: string[] } | null>;
  /** 后台 exec 分支的 env 剥离出口（spec 2026-12-21 路线 1）：本地执行面返回剥凭据 env
   *  （整替换语义，经 execBackground envAll）；full-access 豁免/远程会话返 undefined；缺省无剥离 */
  execEnv?(): Record<string, string> | undefined;
  /** 前台 exec 执行面转发（D19-a）：判界+landlock 包装在链内 run 单点——隔离子链（withRoot 克隆）的
   *  写围栏随执行期链锚专属树，不再锚闭包装配链（其可写根恒主根）；缺省回落调用方闭包链（旧行为） */
  run?(cmd: string, opts?: ExecOpts): Promise<Result<ExecResult>>;
  /** 插入转后台让路面（Reactor session 作用域下传；spawn/task_wait 经此感知 front 插入并让路） */
  promote?: PromoteGate;
}

/** 工具执行器签名（经安全链执行；第二参为执行期安全缝，registry 注入） */
export type ToolExecutor = (input: ToolInput, runtimeSafety?: RuntimeSafetyGate) => Promise<ExecResult>;

/** 终止原因：done=正常完成；model-error=模型调用失败；其余为护栏触发（D7 顺序：超时 → 预算 → 迭代/步数）；
 *  interrupted=用户主动中断：Esc/Ctrl+C 触发，模型与工具调用经 AbortSignal 尽快停下 */
export type StopReason = 'done' | 'max-steps' | 'deadline' | 'budget' | 'model-error' | 'interrupted';

/** 护栏可返回的越限原因（不含「正常完成」与「模型失败」——那两类由调用方判定） */
export type LimitReason = Extract<StopReason, 'max-steps' | 'deadline' | 'budget'>;

/** 链行动作词汇（N11③ 单点登记）：写链方按此登记；收窄 HistoryStep.action 使新动作进链前须在此扩员，
 *  消费面（messages.ts buildMessages）按动作分流——note/notice 同义分裂由此可检 */
export type ChainAction =
  | 'task' /* 指令行：任务/plan 步/goal（reactor/subagent/tui/context/graph） */
  | 'plan' /* 计划书全文（历史档回放兼容词位:现行计划书经 exit_plan 协议以 note 行入链;messages 按 task 同形态透出） */
  | 'reply' /* 收束正文（reactor） */
  | 'note' /* 运行备注（reactor/subagent/tui/graph） */
  | 'notice' /* 用户可见提示（reactor/loop/harness/context/tui） */
  | 'phase' /* 模型旁白（reactor，messages.ts PHASE_ACTION） */
  | 'tool-call' /* 工具调用行（reactor，messages.ts TOOL_CALL_ACTION） */
  | 'tool-result' /* 工具观察行（reactor，messages.ts TOOL_RESULT_ACTION） */
  | 'deficit' /* 修正环验收缺口（loop check） */
  | 'node' /* graph/子智能体节点结论行（graph nodes/subagent） */
  | 'memory' /* 记忆注入行（subagent fork 前缀） */
  | 'role' /* 角色框定行（subagent fork 前缀） */
  | 'env'; /* 环境事实行（worktree 翻转/回退对齐/压缩重建——当前工作目录权威行,尾追 supersedes,局部压缩折后由 ensure 重建） */

/** 跨 run 链式执行的步骤记录（与 Reactor StepRecord 同形；类型自包含，types 层不反向依赖 harness） */
export interface HistoryStep {
  step: number;
  action?: ChainAction;
  observation: string;
  /** 该行随行图片附件（用户任务行/穿插行；dataURL 形态）：buildMessages 按 task/plan 行透出为
   *  image_url 内容块；随 journal chain 行整对象落档——restore 后旧轮图片同样回放 */
  images?: string[];
  /** 该轮模型思考原文（思考模式端点的 reasoning_content）：工具调用续轮回传的载荷载体，
   *  挂在 phase 行（在场时）或批首 tool-call 行；buildMessages 仅当前任务轮透出（旧轮剥离防膨胀） */
  reasoning?: string;
  /** 思考持续秒数（首条 reasoning 增量→轮收束；G14.24 回放思考行时长面,与 reasoning 同行伴生） */
  thinkSeconds?: number;
}

/** TUI 提交的收口投影：只暴露会话层需要的「是否完成 / 终答 / 用量 / 终止原因」，不泄漏引擎结果内部形态 */
export interface RunOutcome {
  done: boolean;
  reply?: string;
  tokensUsed: number;
  /** 输出 tokens 累计（completion_tokens；token 速度分子。端点不回传缺场） */
  completionUsed?: number;
  /** 模型请求时长累计 ms（不含工具执行；decode 窗=genMs−ttftMs） */
  genMs?: number;
  /** 首字延迟累计 ms（仅流式轮计；平均 TTFT=ttftMs/ttftRounds） */
  ttftMs?: number;
  /** 计得首字延迟的模型轮数 */
  ttftRounds?: number;
  stopReason?: StopReason;
  /** 本 run 的步骤 history：/plan 逐步执行经 seedHistory 续入下一 run（前缀缓存连续性） */
  history?: HistoryStep[];
}
