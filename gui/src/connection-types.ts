import type { GoalRun, I18nSidecar, McpUiResourceMeta, SessionEvent, SurfaceActionPayload, SurfaceCallResult, ToolUiRef } from '../../src/types';
import type { TaskBoardState } from '../../src/taskboard/model';
import type { Delegation } from '../../src/delegation/projection';

/** GUI ↔ daemon wire 类型（D32 批A′ 拆分自 connection.ts）：快照/挂起/清单/设置/agents/skills
 *  各 HTTP 面应答形态与连接选项——纯类型叶子，connection.ts 原路径再导出（消费方 import 路径零变化）。
 */


/**
 * G3.5 gui 连接层（会话维）：daemon 控制面的浏览器侧单点，单连接生命周期状态机
 * （connecting → open ⇄ reconnecting → closed）。骨架平移自 G3 单点版（四态/指数退避/
 * generation guard/seq 过滤），会话维三处改判：
 * - 帧按 sessionId 分发：单 WS 收全会话帧（daemon 无订阅概念，连接建立即补发全部会话缓冲），
 *   连接层不滤会话全交上层 onEvent(sessionId, e, seq)——投影挂哪个会话由上层裁。
 * - seq 过滤改每会话基线：daemon seq 泵全局单调（跨会话不重号），但多会话补发流按会话序
 *   s1..sN 交错到达——全局单 lastSeq 会误丢他会话帧，故 Map<sessionId, lastSeq> 各归各。
 *   基线写点：①每次连接建立清零（重连=全量重放裁定，见下）；②sessionSnapshot(id) 应答
 *   以 lastSeq 抬高（防快照在途帧双应用——种子替换投影后，≤ 快照切割序的迟到帧照投即重）。
 * - 重连 = onReset + 全量重放：连接建立（首连与重连同路径）不再自动拉快照——多会话下由
 *   上层逐会话重拉（sessionSnapshot 供上层），连接层只回调 onReset()（上层清投影）后放行
 *   全部补发帧（基线清零 → 补发帧各会话依序全过）。
 * 退避重连/显式 close/generation guard 语义平移：非显式 close 掉线 → reconnecting →
 * base×2^n 帽 30s 重连，成功建立（open 落定）清零；旧 socket 迟到回调凭代次失效。
 * 会话维 :id 形态唯一（daemon 侧裸端点已移除）。
 * G4 挂起面（审批/问询/reset）：approval/ask 挂起帧无 seq 不入单调序列——pid（daemon 级
 * 铸票，连接生命周期维 Set 去重，重连重发幂等）回调上层；回执走 HTTP（replyApproval/
 * replyAsk，寻址统一帧顶层 pid——req.id 是会话内编号非寻址键）；reset 通知帧帧帧回调
 * （onResetSession）；deleteSession（受控删除端点——归档门禁后真清,daemon 会话 id /
 * journalId 双寻址）供归档页删除与 /delete 命令消费。
 */

/** 粗粒度转录条目(对齐主仓 src/serve/transcript.ts TranscriptEntry;G4 对齐五 kind——
 *  notice/error 归档面在档,三 kind 子集声明会静默窄化种子数据)。images=user 条随行图片附件
 *  (dataURL 形态,daemon KernelEntry 直映——气泡缩略图数据源) */
interface SnapshotMessage {
  seq: number;
  ts: number;
  kind: 'user' | 'assistant' | 'tool' | 'notice' | 'error';
  md: string;
  images?: string[];
  /** user:A2UI 结构化动作元数据（内核条目直序列化） */
  surfaceAction?: SurfaceActionPayload;
  /** tool 消息面（session/entry 模型同形）：配对条名/入参/结果/三态与 callId（折叠行渲染与 e2e 断言消费） */
  callId?: string;
  name?: string;
  input?: Record<string, unknown>;
  /** tool 条配对结果(wire 真值=对象形,src/serve/session.ts 快照序列化只剥 full——8c7be9e 曾误补 string 形) */
  result?: { text: string; ok: boolean; full?: string };
  /** tool:MCP Apps UI 引用 */
  ui?: ToolUiRef;
  status?: 'pending' | 'running' | 'done'; // 对齐 session/entry 内核三态（无 failed：失败语义在 result 内容面）
}

/** G4 审批挂起请求(gui 侧契约声明;对齐 daemon ApprovalFrame.req 即 src/types ApprovalRequest
 *  字面,不引其类型):id 是会话内编号(ap-N)——非回执寻址键,回执统一用帧顶层 pid(T1 契约:
 *  误用 req.id 打 /approval/:pid 会静默 404)。字段全可选:gui 只展示不消费其结构完整性 */
export interface GuiApprovalReq {
  id?: string;
  kind?: string;
  subject?: string;
  reason?: string;
  /** 执行机器身份（远程会话本机访问）：'local'=显式落宿主机执行——卡头追加「本机」标识 */
  host?: string;
}

/** G4 问询挂起请求(对齐 AskUserRequest 实发字段——现场核 daemon 帧形态):customIndex 即
 *  「Other...」自由输入项下标(allowCustom 形态的实载字段,gui 以 customIndex !== undefined
 *  判输入面在场);filterable 仅 TUI 渲染面消费,gui 忽略 */
export interface GuiAskReq {
  question: string;
  options: Array<{ label: string; description?: string }>;
  multiple?: boolean;
  customIndex?: number;
  filterable?: boolean;
  /** 子智能体路由归因(「子智能体支持 ask_question,路由到主对话」):fork 子面
   *  问询经父接缝直通主对话——卡头显发起方超链接(点击开该子智能体转录页签);主链直问无此字段 */
  askedBy?: { label: string; taskId?: string };
}

/** 阶段三 plan-arm 计划审批挂起请求(对齐 serve PlanApprovalFrame.req 字面,spec §5.1;
 *  交稿协议 +name/path):doc=计划书 markdown 全文,items=步骤清单——PlanCard 渲染载荷,
 *  回执寻址仍统一帧顶层 pid;name=计划名(exit_plan 出牌/兜底派生),path=计划文件绝对路径
 *  (落盘成功才有——卡头链接经 /session/:id/file 打开侧栏原文) */
export interface GuiPlanApprovalReq {
  name?: string;
  path?: string;
  doc: string;
  items: string[];
}

/** 阶段三 plan-arm 决策体(与 serve harness PlanDecision 同构):mode=批准落档档位(修订
 *  批准卡三选,缺省 acceptEdits);approved=false 携 feedback 进修订轮,feedback 空=纯拒绝(
 *  修订=放弃本轮流程,armed 保持)。POST /plan-approval/:pid 请求体字面 */
export interface GuiPlanDecision {
  approved: boolean;
  mode?: 'acceptEdits' | 'full-access';
  feedback?: string;
}

/** G4 问询回执三态(对齐 AskUserAnswer):勾选 / 自定义文本 / 放弃(放弃属正常观察非错误) */
export type GuiAskAnswer =
  | { type: 'selected'; labels: string[] }
  | { type: 'custom'; text: string }
  | { type: 'dismissed' };

/** GET /session/:id/snapshot 载荷形态（T1 会话维，gui 侧契约声明）；lastSeq 见 Connection.sessionSnapshot 交集。
 *  G5 扩段:team(teammate 投影——harness.team 同源,Board 侧栏消费;daemon 必发,类型上可选防旧档)、
 *  pending(本会话未决挂起;G7 增 req=挂起表 entry.req 直序列化——连接层 pid 去重拦了重连重发帧,
 *  snapshot 是刷新/reseed 后卡内容的唯一来源,Chat reseed 据此重建卡) */
export interface SnapshotResponse {
  messages: SnapshotMessage[];
  /** 内核流式游标(P4 归位):快照时刻 openRun/openSeg(-1 无)——seed 直用,客户端不再从条目反推 */
  openRun?: number;
  openSeg?: number;
  /** 三期分页(恒在):total=daemon 内核条目全量数;oldestSeq=本页最旧 seq(向前翻页
   *  游标);hasMore=本页之前仍有更早条目。分页响应剥 result.full(按需走 observation 端点) */
  total?: number;
  oldestSeq?: number;
  hasMore?: boolean;
  board: TaskBoardState;
  delegations: Delegation[];
  status: 'idle' | 'running';
  /** G10 切换/队列回显段 */
  model?: string;
  mode?: 'read-only' | 'acceptEdits' | 'full-access' | 'plan';
  tier?: 'small' | 'medium' | 'large';
  effort?: string;
  queued?: Array<{ seq: number; text: string; images?: string[]; surfaceAction?: SurfaceActionPayload }>;
  /** 队列暂停态（「中断同时暂停队列」）：真=轮收束不自动发出,面板显示暂停横幅;
   *  可选防旧 daemon（无此字段=未暂停面） */
  queuePaused?: boolean;
  team?: Array<{ name: string; busy: boolean; teamId?: string; createdAt?: number; externalAgent?: string }>;
  /** 在飞子智能体标签（spawn/后台任务子代不在 team 名册）:悬空 run 封口与 team.busy
   *  取并集——在飞子代不得被误封「已停止」。可选防旧 daemon（无此字段=只按 team.busy 封） */
  subagents?: string[];
  /** 工作区团队注册表（daemon 快照必发） */
  teams?: Array<{ teamId: string; name: string; createdAt: number }>;
  /** 挂起段 kind 三值(阶段三 plan-arm 增 plan-approval):reseed 据此重建挂起卡(卡内容唯一来源) */
  pending?: Array<{ pid: string; kind: 'approval' | 'ask' | 'plan-approval'; req?: unknown }>;
  /** 归档态:旁车 meta archived 回读(顶栏归档钮/徽标三态播种);可选防旧 daemon(无此字段=未归档面) */
  archived?: boolean;
  /** todo 权威投影(「任务历史持久化可见」):daemon journal 全量派生+live 增量,
   *  GUI「待办」页签直显——不再仅靠转录派生(内核环窗/尾窗之外的老批次派生面看不到)。
   *  「一个待办可以跨多个轮次」:载荷带 title(模型自拟清单名)+updatedTs(最近更新),
   *  daemon 已按标题跨轮归并;goal/userKey(用户气泡回链)已退役 */
  todoBatches?: Array<{ key: string; ts: number; updatedTs?: number; title?: string; items: Array<{ text: string; status: 'completed' | 'in_progress' | 'pending' }> }>;
  /** fork 血缘(「分叉于会话」横幅面):daemon 快照 header 读数——kind='fork'
   *  主链分档才有;可选防旧 daemon。title=父档显示题,sessionId=点击横幅回父会话的寻址键 */
  forkedFrom?: { sessionId: string; title: string };
  /** 目标运行记录（/goal 目标模式；一目标一卡）+ 当前目标 id */
  goals?: GoalRun[];
  activeGoalId?: string;
}

/** GET /workspaces 行（T2 工作区注册表，对齐主仓 daemon.ts WorkspaceRow）：root 经 workspace.json
 *  反解——历史工作区（TUI 时代档）无此档 → root undefined（不可 attach，仅统计展示） */
export interface WorkspaceRow {
  root?: string;
  slug: string;
  mtime: number;
  sessionCount: number;
  /** 工作区显示名别名(项目显示名别名面,Task A daemon GET /workspaces 同读档点透出;
   *  空串/缺档不出=可选字段向后兼容)——项目选择行/侧栏组头显示别名优先,无别名回 basename */
  name?: string;
  /** 默认锚点工作区只读标记(2026-12-18 统一收敛;daemon isDefaultWorkspaceSlug 单点按 root
   *  末段算出——默认锚行 true、普通行缺省)。GUI 默认工作区判定统一走 isDefaultWorkspaceRow
   *  单点读本字段(旧 daemon 无字段则 basename 回落) */
  isDefault?: boolean;
  /** 移除(隐藏)标记(「移除项目不影响项目选择下拉框」):侧栏项目组渲染层
   *  滤除(hidden+0 会话),下拉/选择器照常可见 */
  hidden?: boolean;
  /** 注册目录创建时刻(birthtimeMs;旧 daemon 不带=可缺省,排序「创建时间」维度回退 mtime) */
  createdAt?: number;
  /** 工作区形态(remote-workspace-ssh T7,spec §3;daemon root 谓词推导):'remote'=SSH 远程主机
   *  工作区('ssh://' 形态 root)、'local'=本地;缺席=旧 daemon/无档历史行(不参与形态分组)——
   *  侧栏徽标(T14)判据单点 */
  kind?: 'local' | 'remote';
  /** remote 行:主机档案 id(root URI 拆解;缺档/已删主机行仍出列——降级可见) */
  hostId?: string;
  /** remote 行:主机显示名(HostStore 档案查;空串=「主机已删」占位渲染判据) */
  hostName?: string;
  /** 该项目域当前有运行中会话(折叠态蓝点;旧 daemon 缺省=false 客户端实时兜底) */
  running?: boolean;
}

// ─── 远程主机面（remote-workspace-ssh Task 11，spec §4/§9；字段形与 serve remote/handlers.ts 应答同形，gui 不跨层引 serve 类型） ─────────────────────────

/** 远程主机连接池档位（对齐 serve connection-pool PoolEntryPhase）：hosts 列表随行的池最近观测投影 */
export type RemoteHostState = 'idle' | 'connecting' | 'ready' | 'error';

/** GET/POST/PATCH /remote/hosts 行（对齐 serve RemoteHostView 投影）。**凭据不出户**：内联
 *  password/keyPassphrase 永不回传，只报 hasPassword/hasPassphrase 布尔位（HostStore 档 0600
 *  落盘同源裁定）；keyPath 缺席=auth:'key' 未配路径（矛盾在连接期归一化报错，服务端不替用户猜）。
 *  hasPassphrase/hasPassword/state 必有（T13 携带清偿：以 T10 serve handlers.ts hostView 投影为
 *  准——三键恒在场，state 缺池按 'idle' 落键；gui 可选声明与 serve 必有投影不符，收窄对齐）；
 *  lastError=池最近错误，仅 error 行随带（缺席=无错） */
export interface RemoteHost {
  id: string;
  name: string;
  host: string;
  port?: number;
  auth: 'agent' | 'key' | 'password';
  keyPath?: string;
  hasPassphrase: boolean;
  hasPassword: boolean;
  /** 明文凭据回显(编辑表单预填,眼睛可见;空=未设) */
  password?: string;
  keyPassphrase?: string;
  enabled: boolean;
  state: RemoteHostState;
  lastError?: string;
  /** 远端系统描述(test 面 uname 探测回填;缺省=未探测——主机卡片展示用) */
  os?: string;
  /** 最近一次连接/初始化的阶段台账(「点击测试连接有一个过程显示各个
   *  阶段测试结果,从上到下」;卡片 stages 区逐行渲染,缺省=未试/无记录;
   *  i18n=daemon userNotice 铸的旁车增量字段,旧档行/错误行无值零字段) */
  stages?: Array<{ msg: string; level: 'ok' | 'run' | 'err'; ts: number; i18n?: I18nSidecar }>;
}

/** 远程配置镜像新鲜度状态(GET /config-mirror-state 应答,D135⑥ staleness 上屏):daemon 末次
 *  pullRemoteConfig 收尾记账投影——'ok'=末次拉取完整;'incomplete'=超帽跳档(warnings=跳档
 *  相对路径清单);'unavailable'=拉取失败(error=失败原因透传);'unpulled'=本 daemon 进程
 *  从未拉过(徽标不出——状态未知如实不示)。会话信息卡徽标数据源 */
export type ConfigMirrorState =
  | { state: 'ok' }
  | { state: 'unpulled' }
  | { state: 'incomplete'; warnings: string[] }
  | { state: 'unavailable'; error: string };

/** POST（全量）/PATCH（部分）写面载荷（对齐 serve hostFieldError 形状门）：create 必备
 *  name/host/auth；update 走 Partial——缺省字段不动，keyPath/keyPassphrase/password 显式空串=
 *  清除语义（服务端裁定）；port 1-65535 整数、auth 三值由服务端 400 守卫（文案恒中文） */
export interface RemoteHostInput {
  name: string;
  host: string;
  port?: number;
  auth: 'agent' | 'key' | 'password';
  keyPath?: string;
  keyPassphrase?: string;
  password?: string;
  enabled?: boolean;
}

/** GET /sessions?root= 行（T2，对齐主仓 session/journal.ts SessionMeta 实际返回）：id=journal id；
 *  title=自定义会话名 + 会话级统计（G14.17 旁车 meta：runs/steps/tokens/缓存/上文/模型档位，回溯面） */
/** Sunx 会话 kind 判别单点值（wire 由 daemon SessionKind 定死;gui 判据面统一引用—— 补审 J） */
export const SESSION_KIND_SUNX = 'sunx' as const;

export interface SessionRow {
  id: string;
  file: string;
  updatedAt: number;
  firstUser?: string;
  /** 会话工作区根(worktree 会话=树真实路径;悬浮卡路径/复制钮消费) */
  root?: string;
  title?: string;
  /** 会话形态(sunx P1 Task 4,meta 读面):'sunx'=编排会话;'channel'=通道域会话
   *  (channels Task 9,GET /channels/sessions 容器判据钉值);缺席=standard */
  kind?: string;
  /** 通道标(channels Task 9 行透出,meta 读面 SessionSidecarMeta.channel):出生通道配置 id——
   *  侧栏「通道」组平台图标反查键(Task 13,settingsChannels 按 id 对表;缺席=旧会话无标) */
  channel?: string;
  /** 平台聊天会话标识(「hover 显示飞书会话 id」):绑定档反查——飞书 oc_/
   *  Telegram chat id 等,悬浮卡显示+复制;缺席=非通道行/未绑定行 */
  chatId?: string;
  /** 定时任务执行会话(meta 读面):侧栏会话行相对时间左侧挂定时任务钟面图标 */
  scheduled?: boolean;
  /** 归档标(通道归档专域):域枚举面(/sunx/sessions、/channels/sessions)归档行随列
   *  (Fix 4 可达性同款)——GUI 归档层按 scope 取源时滤行;缺席=未归档 */
  archived?: true;
  createdAt?: string;
  runs?: number;
  steps?: number;
  tokens?: number;
  seconds?: number;
  cacheTokens?: number;
  promptTokens?: number;
  childTokens?: number;
  ctxUsed?: number;
  ctxWindow?: number;
  model?: string;
  effort?: string;
  forkedFrom?: { sourceSessionId: string; upToLine: number; kind: 'rewind' | 'fork' };
  /** G14.52:该 journal 当前挂载的活跃会话 id(daemon 反查标注)——侧栏行运行圆点直比,不依赖 attach 本地映射 */
  liveSessionId?: string;
  /** 运行中会话本轮开始时刻（daemon 在座标注）：侧栏右时间运行态计时锚点 */
  runStartedAt?: number;
  /** 会话待确认(主菜单「?」图标):daemon 挂起表非空(approval/ask/plan-approval 任一未决) */
  awaiting?: boolean;
  /** Sunx 所属群（群组规格）：/sunx/sessions 行透出有效归属（缺失由 daemon 补默认群） */
  groupId?: string;

}

// ─── 群组面（群组规格 §3.4）────────────────────────────────────────────────────────────

export interface SunxGroupRow {
  id: string;
  name: string;
  /** 群聊房间磁盘绝对路径（room.jsonl； 会话/群聊 chip 引用消费） */
  file?: string;
  isDefault?: boolean;
  memberCount?: number;
  lastMessageAt?: number;
  createdAt?: number;
  updatedAt?: number;
  /** 群聊级成员私信限流上限（条/分钟，0=不限流；缺席=缺省 5） */
  peerRateLimitPerMinute?: number;
  /** 群聊级连续对等轮数上限（0=不限制；缺席=缺省 8） */
  peerLoopDepthCap?: number;
  /** 排队重复消息拦截（缺席=true） */
  peerDuplicateGuard?: boolean;
  /** 隐藏成员交互消息（成员↔成员私信镜像；缺席=false=显示） */
  hideMemberInteractions?: boolean;
}

/** 群聊级设置局部更新载荷（PATCH /sunx/groups/:id） */
export interface SunxGroupPatch {
  name?: string;
  peerRateLimitPerMinute?: number | null;
  peerLoopDepthCap?: number | null;
  peerDuplicateGuard?: boolean;
  hideMemberInteractions?: boolean;
}

export interface SunxGroupMemberRow {
  id: string;
  name: string;
  live: boolean;
  running: boolean;
  awaiting?: boolean;
  archived?: boolean;
  updatedAt: number;
  root: string;
  runs?: number;
  steps?: number;
  /** 群页 ask 卡：与成员会话同一 pending(pid)；回答走 /ask/:pid/reply，两边同步 */
  asks?: Array<{ pid: string; req: GuiAskReq }>;
}

/** 房间消息里的来源/目标引用（GUI 本地形，字段与 src/types.ts SunxPeerRef 对齐） */
export interface SunxRoomPeerRef {
  id: string;
  name: string;
  runSeq?: number;
  kind?: 'sunx' | 'group';
}

export interface SunxRoomTarget { id: string; name: string }
export interface SunxRoomDelivery { to: string; name: string; ok: boolean; queued?: boolean; error?: string }
export interface SunxRoomReplyPreview { from: SunxRoomPeerRef; text: string }

export interface SunxRoomMessage {
  id: string;
  seq: number;
  ts: number;
  kind: 'human' | 'peer' | 'command';
  from: SunxRoomPeerRef;
  to?: SunxRoomPeerRef;
  text: string;
  images?: string[];
  mentions?: SunxRoomTarget[];
  mentionAll?: boolean;
  replyTo?: string;
  replyPreview?: SunxRoomReplyPreview;
  targets?: SunxRoomTarget[];
  deliveries?: SunxRoomDelivery[];
  command?: string;
  clientMsgId?: string;
  updatedSeq?: number;
  runSeq?: number;
  /** 群控制回执旁车（daemon userNotice 铸,仅 /stop /clear /continue 固定文案随行;
   *  HTTP 纯增量字段——旧档行无值零字段,显示层按词库本地化） */
  i18n?: I18nSidecar;
}

export interface SunxGroupDetail {
  group: SunxGroupRow;
  members: SunxGroupMemberRow[];
  owner: { id: string; name: string; kind: 'group' };
  /** 4B-3 单调版本戳：daemon 对任何 detail 可见变更自增（群记录+成员行指纹单点）。轮询先比 rev，
   *  相等即 O(1) 短路——不 setState 不全量 stringify。 */
  rev: number;
}

export interface SunxGroupMessagesResp {
  group: SunxGroupRow;
  messages: SunxRoomMessage[];
  cursor: number;
  hasMore: boolean;
  reset?: boolean;
}

export interface SunxGroupSearchHit {
  id: string;
  seq: number;
  ts: number;
  kind: 'human' | 'peer' | 'command';
  from: SunxRoomPeerRef;
  text: string;
}

export interface SunxGroupSendBody {
  text: string;
  images?: string[];
  mentions?: string[];
  mentionAll?: boolean;
  replyTo?: string;
  clientMsgId?: string;
  /** 选中模型/权限：daemon 在投递前逐个透传到目标 Sunx */
  model?: string;
  /** 选中思考强度（「模型选择要有强度选择条」）：投递前逐个 setEffort */
  effort?: string;
  mode?: 'read-only' | 'acceptEdits' | 'full-access';
}

export interface SunxGroupSendResp {
  ok: true;
  messageId: string;
  seq: number;
  targets: SunxRoomTarget[];
}

/** GET /dirpicker?path= 载荷（T2 服务端目录选择）：path=绝对路径，parent=上级（盘根=自身），dirs=子目录名 */
export interface DirPickerResp {
  path: string;
  parent: string;
  dirs: string[];
}

/** rewind 寻址：userFromEnd=用户消息倒序序号（编辑重发，0=最后一条），turn=任务轮锚点（回到此轮菜单） */
export type RewindTarget = { turn: number } | { userFromEnd: number };

/** POST /session/:id/rewind 载荷：回退落在新会话对象+新 journal 上（换座同 fork）；
 *  text=被回退的用户原文，atTs=首个被丢弃行时刻（侧栏页签回退基准），restore=文件回退实际结果 */
export interface RewindResult {
  ok: true;
  sessionId: string;
  journalId: string;
  text: string;
  atTs?: number;
  restore?: { restored: string[]; removed: string[]; skipped: string[] };
}

/** GET /session/:id/restore-plan 载荷：该回退点之后记录到的文件改动（deleted=该文件由被丢弃段新建，回退即删） */
export interface RestorePlan {
  files: Array<{ path: string; deleted: boolean }>;
}

/** GET /session/:id/file?path= 载荷（G6 预览面）：path=daemon 侧 resolve 归一后的绝对路径；
 *  truncated=true 表示原文超 512KB、content 为首 512KB 截断（预览语义非全文） */
export interface FileResp {
  path: string;
  /** G14.2xx 目录路径回执:path 为目录时 type=directory(content 缺省);图片扩展名 type=image
   *  (侧栏预览:mime+base64 载荷,无 content——Files 页 dataURL 直显) */
  type?: 'file' | 'directory' | 'image';
  content: string;
  truncated?: boolean;
  /** 图片预览载荷(type='image'):MIME(如 image/png)+base64 裸串(非 dataURL 前缀) */
  mime?: string;
  data?: string;
}

/** GET /session/:id/diff?callId= 载荷（G7 收口交接）：write 调用 pre-image ↔ 磁盘现文件双内容——
 *  oldContent=写前 pre-image blob（新建写无 blob 缺场）;newContent=磁盘现文件(后续写已覆盖时非
 *  本调用的 content——现文件语义);truncated=任一侧超 512KB 截断 */
export interface DiffResp {
  path: string;
  oldContent?: string;
  newContent: string;
  truncated?: boolean;
}

/** GET /session/:id/tree 行（G8b T4 目录面）：name=文件/目录名（单层直读，无路径前缀） */
export interface TreeEntry {
  name: string;
  kind: 'dir' | 'file';
  /** /app/tree 宿主机浏览面（「侧栏本地和远程目录都能打开」）下发的绝对路径——
   *  GUI「此电脑」树开签免二次拼接（会话树不带,载荷零膨胀） */
  abs?: string;
}

/** GET /session/:id/tree?path= 载荷（G8b T4）：path=相对会话 root 的目录路径（缺省 ''=root，
 *  判界一致性由服务端保证——403 越界/404 不存在/400 非目录以 HTTP 失败抛错）；truncated=true
 *  表示超服务端上限截断（T4 定 500 行）——目录树行尾「...已截断」标记的判据 */
export interface TreeResp {
  /** /app/tree 宿主机浏览面回带解析基目录（本地=缺省 homedir 的绝对路径）——命中面 abs→rel
   *  剥离与树定位换算用；会话树不带 */
  base?: string;
  entries: TreeEntry[];
  truncated?: boolean;
}

/** GET /session/:id/tree?query= 命中行（全层级搜索）：path=相对基目录 / 分隔全路径（gitMap
 *  查表/文件行 openTab 直用），name=末段名（图标/展示），kind 同 TreeEntry */
export interface TreeSearchHit {
  path: string;
  name: string;
  kind: 'dir' | 'file';
  /** git 忽略项(搜索非忽略优先,忽略组殿后)——GUI 暗淡渲染判据 */
  ignored?: boolean;
}

/** GET /session/:id/tree?query= 载荷（全层级搜索）：服务端递归有界应答（100 命中/4000 目录
 *  截断）；truncated=true = 上限触顶——结果面「...已截断」标记的判据 */
export interface TreeSearchResp {
  results: TreeSearchHit[];
  truncated?: boolean;
}

/** GET /session/:id/tasks 行形（exec + 后台 spawn/subagent；conn.sessionTasks 滤掉 teammate）：
 *  endedAt=终态时刻（时长计算）；outputTail=输出末 4KB 尾读（结果区直示），outputTruncated=头截断 */
export interface SessionTaskRow {
  id: string;
  kind: string;
  label: string;
  /** 任务名(exec 的 purpose);缺省=无名任务,显示回落 label(命令原文) */
  title?: string;
  /** 外置智能体条目 id（后台 spawn external 参数; 子智能体页产品图标路由） */
  externalAgent?: string;
  status: string;
  /** 取消类型:仅 stopped 行可能携带——manual 人为取消/agent agent 自主
   *  取消/cascade 连带停止/interrupt 异常中断(重启自愈,中断唤醒唯一源) */
  stopReason?: string;
  startedAt: number;
  endedAt?: number;
  exitCode?: number;
  outputTail?: string;
  outputTruncated?: boolean;
}

// ---------- G8c T7：设置面类型（gui 侧契约声明，字段形与 daemon T2-T6 应答同形；不引服务端类型） ----------

/** GET /settings keys 行（T2，对齐 daemon effectiveKeyRow 产物）：source=default 时 value 为
 *  当前运行环境解析出的默认实际值（路径为绝对路径）；null 仅剩「文件有值但未装载」窄缝；
 *  source 四态 effective 归因；envOverride=true 表示真导出环境变量覆盖文件面（GUI 禁编+徽标） */
export interface SettingsKeyRow {
  key: string;
  value: string | null;
  source: 'env' | 'project' | 'global' | 'default';
  envOverride: boolean;
}

/** permissions 单面（对齐主仓 PermissionsConfig）：deny/allow 命令规则 + additionalDirs 可达目录 + additionalHosts 放行主机名 */
export interface PermissionsBlocks {
  deny: string[];
  allow: string[];
  additionalDirs: string[];
  additionalHosts: string[];
}

/** providers.choices 行（对齐主仓 ModelChoice 的 gui 只读投影——reasoningEffort 宽化为 string，
 *  GUI 呈现面不消费其枚举约束） */
export interface ProviderChoice {
  id: string;
  provider: string;
  model: string;
  /** 显示名称（模型弹窗配置；缺省展示 model）——模型菜单/输入框 pill 显示名数据源 */
  displayName?: string;
  baseUrl: string;
  contextWindow?: number;
  reasoningEffort?: string;
  /** 生效视觉能力位（模型级 > 源级缺省；欢迎页/定时任务模型菜单「视觉」提示数据源） */
  supportsImages?: boolean;
}

/** GET /settings providers.entries 的 models 条目（Task 16 源级分组投影，对齐主仓
 *  ParsedProviderEntry.models——文件显式值；tier/reasoningEffort 宽化为 string 同 choices 口径） */
export interface ProviderEntryModel {
  model: string;
  /** 显示名称:列表展示用,缺省回退 model */
  displayName?: string;
  /** 模型级启停(「模型支持单独禁用」):false=停用(/model 不可见,条目保留) */
  enabled?: boolean;
  /** 最大输出 tokens */
  maxOutputTokens?: number;
  /** 视频输入能力 */
  supportsVideo?: boolean;
  contextWindow?: number;
  reasoningEffort?: string;
  supportsImages?: boolean;
  tier?: string;
  /** 自定义请求参数（main 仓 providers models[].params 直传；协议保留键已由服务端校验剔除） */
  params?: Record<string, unknown>;
}

/** POST /settings/providers/model-test 应答（「每个模型测模型名/上下文/JSON/
 *  图片多模态,首个异常进 toast」）：ok=false 时 stage 标失败阶段（config=本地配置、model=模型名/
 *  请求面、image=图片多模态），error 即第一条异常；ok=true 时回上下文窗口与图片实测结论 */
export interface ProviderModelTestResult {
  ok: boolean;
  stage?: 'config' | 'model' | 'image';
  error?: string;
  status?: number;
  contextWindow?: number;
  image?: 'ok' | 'untested';
}

/** GET /settings providers.entries 行（Task 16 增量消费 listProviders 源级分组——文件结构镜像，
 *  对齐主仓 ParsedProviderEntry + catalog listProviders 密钥面富化（每行 apiKey/apiKeyPresent
 *  恒在场）。T9 拆分语义（daemon handler 注释）：entries=文件显式值（GUI 编辑回显走此面——
 *  非继承源级缺省）、生效值看 choices（条目级 > 源级缺省）。
 *  可选防旧 daemon（无该字段时 ProvidersPane 按空清单处理） */
export interface ProviderEntry {
  name: string;
  baseUrl: string;
  /** 源级内联密钥（推翻 D6：密钥随条目存放、读面回显——GUI 密钥框显隐切换）；
   *  可选防旧 daemon（无该字段时按未配置处理，env 槽回退仍在） */
  apiKey?: string;
  /** 源启停：absent/true=启用,false=停用——停用源 models 不进 choices（/model 不可见） */
  enabled?: boolean;
  contextWindow?: number;
  reasoningEffort?: string;
  supportsImages?: boolean;
  models: ProviderEntryModel[];
  /** 密钥在场布尔（条目 apiKey 在场判存——含 choices 无行的畸形源，密钥状态点单点数据源） */
  apiKeyPresent: boolean;
  /** 来源级归因（Task 27.5 富化）：项目 providers 键在场整键遮蔽 → 该面全部条目 'project'
   *  （全局源不可能混列），否则 'global'。可选防旧 daemon（未富化 daemon 无该键） */
  origin?: 'project' | 'global';
}

/** GET /settings 载荷（T2 Settings 页数据源）：keys 按 SEMANTIC_KEYS 键序全量；permissions 三面
 *  {merged=两级拼接去重视图态, project, global}；providers 密钥只报在场布尔不显值。
 *  G8d T5 增 warnings：两级 settings.json 的 flatten 告警（未知/退役键，项目先行拼全局）——
 *  RawPane 顶部告警列表数据源；可选防旧 daemon（无该字段）。
 *  Task 16/26 增 providers.entries（源级分组，可选防旧 daemon） */
export interface SettingsView {
  keys: SettingsKeyRow[];
  permissions: { merged: PermissionsBlocks; project: PermissionsBlocks; global: PermissionsBlocks };
  providers: { choices: ProviderChoice[]; apiKeyPresent: Record<string, boolean>; warnings: string[]; entries?: ProviderEntry[] };
  /** voiceModels 回显（语音输入设置页数据源，可选防旧 daemon）——entries=解析归一条目
   *  （apiKey 随条目回显 + apiKeyPresent 布尔）、activeBatch/activeStream=首启用生效条目名
   *  （null=该引擎无可用端点；语音输入门禁=两者皆 null 时开关强制关） */
  voiceModels?: VoiceModelsView;
  /** externalAgents 回显（外置智能体设置页数据源，可选防旧 daemon）——恒全局档（channels 同
   *  裁定）：entries=解析归一条目、presets=七家预置缺省值数组（GUI 新建预填）、warnings=装载告警单 */
  externalAgents?: ExternalAgentsView;
  /** 隔离后端能力面（GET /settings；可选防旧 daemon）：available=当前操作系统真实可用的选项，
   *  configured=当前配置值、effective=实际生效后端；GUI 下拉按 available 过滤 */
  isolation?: IsolationView;
  warnings?: string[];
}

/** GET /settings isolation 块（按实际操作系统 + 真实探针裁定） */
export interface IsolationView {
  platform: string;
  configured: string;
  effective: string;
  available: string[];
}

/** voiceModels 条目（GET /settings 回显形态，主仓 catalog VoiceModelEntry 同构） */
export interface VoiceModelEntry {
  name: string;
  baseUrl: string;
  model: string;
  mode: 'batch' | 'stream';
  apiKey?: string;
  params?: Record<string, unknown>;
  enabled: boolean;
  apiKeyPresent: boolean;
}

export interface VoiceModelsView {
  entries: VoiceModelEntry[];
  activeBatch: string | null;
  activeStream: string | null;
  warnings: string[];
}

/** PUT /settings/voice-models/op 请求体（主仓 handleVoiceModelsOp 契约镜像）：op 四值；
 *  scope 两级（'project' 必带 root——服务端 400 守卫，'global' 省参）；name=目标条目名；
 *  add|update 携 entry 补丁（add 必备 baseUrl+model，update 增量未提字段不动、apiKey 三态
 *  undefined=保留/''=清空/值=设置）；响应恒 {ok:true} 零密钥回显 */
export interface VoiceModelOpInput {
  op: 'add' | 'update' | 'remove' | 'setEnabled';
  scope: 'project' | 'global';
  root?: string;
  name: string;
  entry?: {
    name?: string;
    baseUrl?: string;
    model?: string;
    mode?: 'batch' | 'stream';
    apiKey?: string;
    params?: Record<string, unknown>;
    enabled?: boolean;
  };
  enabled?: boolean;
}

/* ---- external-agents（外置智能体，spec §6/§7）：恒全局档（op 无 scope/root 参数）---- */

/** GET /settings externalAgents.entries 行形（主仓 ExternalAgentSpec 同构镜像）：解析归一条目
 *  （approval 缺省归 'ask'、enabled 缺省 true、env 值已在解析面做过 ~/$ENV: 展开） */
export interface ExternalAgentEntryView {
  id: string;
  /** 盘上 preset 来源键（预置条目专属；自填/registry 直装条目缺席）——设置页预置卡片按此对位 */
  preset?: string;
  name: string;
  description?: string;
  transport: 'cli' | 'acp';
  command: string;
  args: string[];
  dialect: 'text' | 'claude-stream-json' | 'codex-jsonl' | 'acp';
  approval: 'ask' | 'deny' | 'allow';
  env?: Record<string, string>;
  loginHint?: string;
  probeArgs?: string[];
  /** 会话默认档位（仅 acp 传输消费：session/new 后立即 configure；cli 条目无效果） */
  model?: string;
  mode?: string;
  config?: Record<string, string | boolean>;
  /** 登记来源元信息（registry 目录 id + 版本钉定——预置卡片绑定回退面） */
  registry?: { id: string; version: string };
  enabled: boolean;
}

/** GET /settings externalAgents.presets 行形（主仓 ExternalAgentPreset 同构 + id 预置键）：设置页
 *  一预置一卡片的数据源（20 家全量常驻，非「实例」清单） */
export interface ExternalAgentPresetView {
  id: string;
  name: string;
  transport: 'cli' | 'acp';
  command: string;
  args: string[];
  dialect: 'text' | 'claude-stream-json' | 'codex-jsonl' | 'acp';
  loginHint: string;
  resumeArgs?: string[];
  env?: Record<string, string>;
  /** ACP Registry 对应条目 id（缺席=无 Registry 初始化面） */
  registryId?: string;
}

/** GET /settings externalAgents 块（外置智能体设置页数据源） */
export interface ExternalAgentsView {
  entries: ExternalAgentEntryView[];
  presets: ExternalAgentPresetView[];
  warnings: string[];
}

/** PUT /settings/external-agents/op 请求体（主仓 handleExternalAgentsOp 契约镜像）：op 五值
 *  （initialize=按预置键初始化/安装/验活，应答 {ok:true, id, preset, probe} 走 initializeExternalAgent
 *  读体承载），恒写全局档（voice-models op 同构差异：无 scope/root 参数）；add|update 携 entry 补丁
 *  （add 必备 preset 或 command 其一，update 增量未提字段不动）；其余 op 响应恒 {ok:true} */
export interface ExternalAgentsOpInput {
  op: 'add' | 'update' | 'remove' | 'setEnabled' | 'initialize';
  /** add|update|remove|setEnabled 目标条目 id；initialize 不携（preset 即定位面） */
  id?: string;
  /** initialize 目标预置键（设置页预置卡片「初始化」钮） */
  preset?: string;
  entry?: {
    preset?: string;
    name?: string;
    description?: string;
    command?: string;
    args?: string[];
    env?: Record<string, string>;
    dialect?: 'text' | 'claude-stream-json' | 'codex-jsonl' | 'acp';
    approval?: 'ask' | 'deny' | 'allow';
    loginHint?: string;
    probeArgs?: string[];
    /** 会话默认档位（仅 acp 传输消费；catalog 写面 normalizePatchFields 三键契约镜像） */
    model?: string;
    mode?: string;
    config?: Record<string, string | boolean>;
  };
  enabled?: boolean;
}

/** POST /settings/external-agents/probe 应答（主仓 ExternalAgentProbeResult 状态闭集同构）：
 *  失败即结果非错误码（登录态不预判——运行时报错 + loginHint 呈现归 GUI 面） */
export interface ExternalAgentProbeView {
  status: 'ok' | 'not_installed' | 'handshake_failed' | 'error';
  detail?: string;
  version?: string;
}

/* ---- 外置智能体预置卡片「初始化」面：PUT /settings/external-agents/op {op:'initialize', preset} ---- */

/** initialize op 应答（主仓 handleInitializePresetOp 契约镜像，安装即初始化）：{ok:true, id, preset,
 *  probe}——probe 信息性回执（登录缺失/握手失败是 CLI 首跑常态，不判 op 失败、不回滚初始化），
 *  loginHint 从创建条目带出供 GUI 登录指引 */
export interface ExternalAgentInitializeResultView {
  ok: boolean;
  /** 落档条目 id（新建=预置键；既有条目=原 id） */
  id: string;
  preset?: string;
  probe: {
    status: ExternalAgentProbeView['status'];
    detail?: string;
    loginHint?: string;
  };
}

/* ---- 外置智能体常驻会话面（external-acp P3–P5 Task 6）：/session/:id/external-sessions* 端点契约 ---- */

/** GET /session/:id/external-sessions 行形（主仓 runner ExternalSessionView 结构镜像）：常驻外部
 *  会话外视图——不暴露进程句柄/连接，capabilities 按声明快照展开（sessionCapabilities/
 *  promptCapabilities 宽收 unknown，GUI 呈现面不消费其内部结构）。state 六态闭集对齐
 *  acp/session SessionState；catalog=ACP 会话目录（modes 可选——无模式声明会话缺席；
 *  configOptions 的 select 分组已在服务端展平为扁平 options）。 */
export interface ExternalSessionView {
  key: string;
  specId: string;
  state: 'starting' | 'ready' | 'turn' | 'cancelling' | 'closing' | 'dead';
  sessionId?: string;
  approval: 'ask' | 'deny' | 'allow';
  catalog: {
    modes?: { currentModeId: string; availableModes: Array<{ id: string; name: string; description?: string }> };
    configOptions: Array<{ id: string; name: string; type: 'select' | 'boolean'; category?: string; currentValue: string | boolean; options?: Array<{ value: string; name: string }> }>;
    commands: string[];
  };
  capabilities: { loadSession: boolean; sessionCapabilities: unknown; promptCapabilities: unknown };
  startedAt: number;
  lastActivityAt: number;
  pinned: boolean;
  /** 会话 worktree 隔离树根（随会话保留说明非空时透出；缺席=无 worktree 面） */
  worktreeKept?: string;
}

/** POST /session/:id/external-sessions/op 请求体（serve handleExternalSessionsOp 契约镜像）：
 *  七动作散装判别（服务端按 action 分流，不逐 action 形状门）——open 必带 specId（cwd/
 *  sessionOptions/prompt 可选，prompt 在场即 fire-and-forget 续跑轮）；prompt 必带 key+prompt；
 *  control 五动作必带 key（set 动作另携 set 补丁，approval 闭集可随任意 control 动作）；
 *  sessionOptions/set 形=parseSessionOptions wire 面三键。应答 raw body 形随 action
 *  （view / {started,key} / view），非 200 以 HTTP 失败抛错透出服务端 {error} */
export interface ExternalSessionOpBody {
  action: 'status' | 'set' | 'cancel' | 'close' | 'reopen' | 'open' | 'prompt';
  key?: string;
  specId?: string;
  prompt?: string;
  sessionOptions?: { model?: string | null; mode?: string | null; config?: Record<string, string | boolean> | null } | null;
  set?: { model?: string | null; mode?: string | null; config?: Record<string, string | boolean> | null } | null;
  approval?: 'ask' | 'deny' | 'allow' | null;
  cwd?: string;
  /** 本轮墙钟上限（ms，正整数；open 带 prompt / prompt 轮使用；缺席=SUNSHINEX_EXTERNAL_DEADLINE_MS / 30min） */
  timeoutMs?: number;
}

/** /voice-stream 流式语音通道（GUI↔daemon 归一契约客户端面）：send=文本帧（start/stop JSON），
 *  sendAudio=二进制 PCM16 分片；onMessage=下行 JSON 帧（ready/partial/final/error）；
 *  onClose=连接终局（含 daemon 主动关）。订阅返回退订函数（多订阅者并存） */
export interface VoiceStreamChannel {
  send(frame: string): void;
  sendAudio(chunk: ArrayBuffer): void;
  close(): void;
  onMessage(cb: (text: string) => void): () => void;
  onClose(cb: (code: number) => void): () => void;
}

/** GET /settings/mcp 行（T4 两级遮蔽视图）：env/headers 打码折叠为键名列表（值不回传——PUT 结构化写
 *  全值回写、raw 面另有无打码原文）；transport 缺省归一显形 'stdio'；shadowed=被项目同名遮蔽 */
export interface McpRow {
  name: string;
  transport: 'stdio' | 'http' | 'sse';
  command?: string;
  args?: string[];
  url?: string;
  envKeys: string[];
  /** http/sse 请求头键名列表（值打码） */
  headerKeys: string[];
  enabled?: boolean;
  /** 停用工具短名清单（装配期过滤不注册） */
  disabledTools?: string[];
  source: 'project' | 'global';
  shadowed: boolean;
  /** 项目条目批准阀态（Task 15 GET /settings/mcp 增列）：approved/pending/denied——global 恒 'none'
   *  （用户手配不过阀）。可选防旧 daemon（无该字段时 GUI 按 'none' 显） */
  approval?: 'none' | 'approved' | 'pending' | 'denied';
}

/** PUT /settings/mcp servers 行（T4 结构化写输入）：与 McpRow 的差面=写面收 env/headers 全值（文件本就
 *  承载）、无 source/shadowed（写恒项目级、遮蔽是装载态）；transport 可缺省（daemon 归一 stdio） */
export interface McpRowInput {
  name: string;
  transport?: 'stdio' | 'http' | 'sse';
  command?: string;
  args?: string[];
  url?: string;
  env?: Record<string, string>;
  headers?: Record<string, string>;
  enabled?: boolean;
  disabledTools?: string[];
}

/** PUT /settings/mcp/op 请求体（Task 15 单条目操作端点）：op 六值枚举；scope 必带（'project' 必带
 *  root，'global' 省参——服务端恒忽略）；name=目标服务器名；server=op:'add' 的条目对象（原样透传
 *  catalog upsertMcpServer，形状门 command/url 至少其一在 catalog）。错误语义（T15 裁定；hint
 *  按 code 分流）：400=纯请求形状错误、409=内容/写面错误（COMMENTS →
 *  {error, hint:'use raw editor'} 引流 raw 编辑面；INVALID → {error} 无 hint）——均以 HTTP
 *  失败抛错；成功 200 {ok:true} */
export interface McpOpInput {
  op: 'add' | 'remove' | 'enable' | 'disable' | 'approve' | 'deny';
  scope: 'project' | 'global';
  /** scope='project' 必带（服务端 400 守卫）；'global' 缺省省参 */
  root?: string;
  name: string;
  /** op:'add' 必带（其余 op 不带） */
  server?: Record<string, unknown>;
}

/** POST /settings/mcp/probe 联合应答：ok:true 携 tools 清单（note=身份软提示——serverInfo.name 与
 *  配置键不同不再算失败）；ok:false 携 error（连接失败/超时截断文）——探测是诊断面，失败即结果，
 *  同为 200 非 HTTP 错误码 */
export type McpProbeResult =
  | { ok: true; tools: Array<{ name: string; description?: string }>; note?: string }
  | { ok: false; error: string };

/** GET /settings/agents builtins 行（T5 四预设角色平铺）：role=AgentRole 字面量（gui 侧宽化为
 *  string——呈现面不消费枚举闭包），name/framing 取 ROLE_PRESETS */
export interface BuiltinRole {
  role: string;
  name: string;
  framing: string;
}

/** GET /settings/agents view.entries 行（T5，对齐主仓 AgentEntryView 只读投影）：source 两级
 *  归因 + shadowed 被遮蔽标记 + bodyPreview 正文前 200 字符（防长正文击穿设置面板）。
 *  Task 23 富化面（可选键）：enabled：启停声明（frontmatter enabled 行）。契约=恒布尔（缺省 true
 *  由 daemon 显式化——富化 daemon 每行都带）；缺键=daemon 未富化，AgentsPane 开关不渲染（gating：
 *  字段在场才出开关，富化落地即自动点亮，GUI 侧零改动）。 */
export interface AgentEntryView {
  id: string;
  name: string;
  description?: string;
  memory?: boolean;
  isolation?: string;
  executor?: string;
  /** `executor: external:<id>` 的 id 提取（GUI 执行器下拉回显） */
  externalAgent?: string;
  /** 角色专属模型覆写（GUI 模型下拉回显） */
  model?: string;
  /** 角色专属思考强度覆写（GUI 模型控件强度条回显；缺省=跟随主对话） */
  effort?: string;
  source: 'project' | 'global';
  shadowed: boolean;
  bodyPreview: string;
  enabled?: boolean;
}

/** 两级扫描宽容清单（T5）：生效+被遮蔽全量 + 逐文件告警（畸形文件不抛死，路径入 warnings） */
export interface AgentsView {
  entries: AgentEntryView[];
  warnings: string[];
}

/** GET /settings/agents-doc 响应（设置页「全局规范」面板）：全局 AGENTS.md 原文 +
 *  绝对路径（env SUNSHINEX_GLOBAL_AGENTS 解析口径）+ 存在性（缺失不 404，content 为空串） */
export interface GlobalRulesView {
  content: string;
  path: string;
  exists: boolean;
}

/** PUT /settings/agents upsert 的 frontmatter 面（T5）：name 必填，可选键按需——字符串值须单行
 *  （frontmatter 是单行 KV 词法，多行内容属 body 面；单行约束由 daemon 400 面守卫） */
export interface AgentFrontmatterInput {
  name: string;
  description?: string;
  memory?: boolean;
  isolation?: string;
  executor?: string;
  /** 角色专属模型覆写（model id；缺省=跟随主对话，2026-12-19 用户裁定「预设智能体选模型」） */
  model?: string;
  /** 角色专属思考强度覆写（七档闭集单行；缺省=跟随主对话档） */
  effort?: string;
  /** 显式启停（upsert 整写面携带——缺行会丢既有 enabled:false，2026-12-19 预设行开关） */
  enabled?: boolean;
}

/** PUT /settings/agents 请求体（T5 表单端点、Task 15 扩 op 四值 enable|disable——agents
 *  面无 mcp 式独立 /op 端点，daemon 路由表仅 PUT /settings/agents → handleAgentsPut 单点；
 *  op 四值判别联合——形状门逐 op 钉死）：
 *  - upsert/delete：scope 必带（'project' 必带 root——服务端 400 守卫，'global' 恒忽略省参）；
 *    upsert 携 frontmatter（name 必填）+ body（缺省空串）。
 *  - enable/disable：scope 必带 + id 定位；enabled 可选回显面（服务端校验须与 op 同义，op 是
 *    权威——矛盾体 400）。条目缺失 → 409 无 hint（写面只认标准两级；INVALID 分流无 hint）。
 *  错误语义（T15 裁定；hint 按 code 分流）：400=纯请求形状、409=写面
 *  错误（INVALID → {error} 无 hint）——均以 HTTP 失败抛错；成功 200 {ok:true} */
export type AgentsOpInput =
  | { op: 'upsert'; scope: 'project' | 'global'; root?: string; id: string; frontmatter?: AgentFrontmatterInput; body?: string }
  | { op: 'delete'; scope: 'project' | 'global'; root?: string; id: string }
  | { op: 'enable' | 'disable'; scope: 'project' | 'global'; root?: string; id: string; enabled?: boolean };

/** GET /settings/teams view.entries 行（agents-teams P1 Task 3，对齐 serve handleTeamsGet 只读投影——
 *  镜像 AgentEntryView 排版）：source 两级归因 + shadowed 被遮蔽标记 + bodyPreview 章程前 200 字符
 *  （防长章程击穿设置面板，全文走 /settings/teams/body）。teams 特有面：members 成员 agent id 数组
 *  （接线裁定：wire 序 global→project——pane 侧排显示副本 project 先，仅显示序）；missing=members 中
 *  不在 agents 生效集∪内建四角色的 id 现算（GUI 以警示 chip 呈现）；lead 可选领队（∈ members）；version
 *  可选版本单行；enabled 启停声明（frontmatter enabled 行）——契约=恒布尔（缺省 true 由 daemon 显式化），
 *  enabled 恒由 serve 面携带（handleTeamsGet 恒发 `enabled: e.enabled`，catalog TeamEntry.enabled 非可选
 *  布尔）；TeamsPane 的 typeof 守卫仅为前向兼容防御（缺键面不会出现，守卫不裁行为）。 */
export interface TeamEntryView {
  id: string;
  name: string;
  description?: string;
  version?: string;
  members: string[];
  lead?: string;
  missing: string[];
  source: 'project' | 'global';
  shadowed: boolean;
  bodyPreview: string;
  enabled?: boolean;
}

/** 两级宽容清单（agents-teams P1 Task 2，对齐 serve handleTeamsGet 应答）：生效+被遮蔽全量 +
 *  逐文件告警（畸形文件不抛死，路径入 warnings）。teams 无 builtins（响应只设 view 键）。 */
export interface TeamsView {
  entries: TeamEntryView[];
  warnings: string[];
}

/** PUT /settings/teams upsert 的 frontmatter 面（agents-teams P1，对齐 serve parseTeamFrontmatterInput）：
 *  name/members 必填（members 非空 agent id 数组），可选键按需——字符串值须单行（frontmatter 是单行
 *  KV 词法，多行内容属 body 面；单行约束由 daemon 400 面守卫）；lead 须 ∈ members、去重由 catalog
 *  upsertTeam 层裁决（GUI 提交面预守卫：失效 lead 不落键）。 */
export interface TeamFrontmatterInput {
  name: string;
  description?: string;
  version?: string;
  members: string[];
  lead?: string;
  enabled?: boolean;
}

/** PUT /settings/teams 请求体（agents-teams P1 Task 2/3，TeamsPane 卡片化写面——镜像 AgentsOpInput
 *  排版）：op 四值判别联合——形状门逐 op 钉死：
 *  - upsert/delete：scope 必带（'project' 必带 root——服务端 400 守卫，'global' 恒忽略省参）；
 *    upsert 携 frontmatter（name+members 必填）+ body（缺省空串）。
 *  - enable/disable：scope 必带 + id 定位；enabled 可选回显面（服务端校验须与 op 同义，op 是
 *    权威——矛盾体 400）。条目缺失 → 409 无 hint；delete 缺失幂等 ok。
 *  id 词法=isValidTeamId 严格 kebab（AMENDMENT ：daemon 入口 400 同口径）。错误语义沿
 *  op 族裁定：400=纯请求形状、409=写面——以 HTTP 失败抛错；成功 200 {ok:true} */
export type TeamsOpInput =
  | { op: 'upsert'; scope: 'project' | 'global'; root?: string; id: string; frontmatter?: TeamFrontmatterInput; body?: string }
  | { op: 'delete'; scope: 'project' | 'global'; root?: string; id: string }
  | { op: 'enable' | 'disable'; scope: 'project' | 'global'; root?: string; id: string; enabled?: boolean };

/* ---------- 提示词槽位面（动态提示词槽位 spec §7，Task 18 daemon 四端点 / Task 19 GUI 接线）----------
 * 槽位定义恒 PROMPT_SLOTS 注册表七槽（memory-extraction/memory-consolidation/learned-distill/compaction/
 * init-guide/plan-doc/sunx-strategy，
 * call-time）；覆盖档 global=<userConfigDir>/prompts/<id>.md、project=<root>/.sunshinex/prompts/<id>.md。
 * GUI 侧本地声明（不 import serve/harness 层——house 规矩，形状镜像 catalog/prompts.ts PromptSlotEntry
 * 与 serve handlePromptsGet/Put/Delete 请求应答体） */

/** 覆盖模式（registry parseFrontmatterKV 生效口径）：append=builtin+覆盖拼接、replace=覆盖顶替 builtin */
export type PromptSlotMode = 'append' | 'replace';

/** GET /prompts 行内覆盖视图行（catalog/prompts.ts PromptSlotOverride 同构）：scope 定位层级 +
 * path 透出（手编入口）+ mode=frontmatter 生效口径（缺/非法按 append） */
export interface PromptSlotOverrideRow {
  scope: 'project' | 'global';
  path: string;
  mode: PromptSlotMode;
}

/** GET /prompts 行（registry 序恒七槽，无覆盖也列——槽位菜单完整面）：title 双语随注册表定义、
 * timing=注入时机（call-time / chain-tail / session-frozen 三态）、overrides=两级生效覆盖视图（层序 global→project；坏档
 * warnings 跳过不入列——daemon 消费 entries 裸数组，warnings 不透 GUI） */
export interface PromptSlotRow {
  id: string;
  titleEn: string;
  titleZh: string;
  timing: string;
  overrides: PromptSlotOverrideRow[];
}

/** GET /prompts 应答（bare JSON 数组，brief 契约）：行序=registry 序 */
export type PromptsListView = PromptSlotRow[];

/** GET /prompts/<id>?scope=&root= 应答（编辑器装载端点）：exists=覆盖档在座；content=覆盖文件
 * 原文（**含 frontmatter**，缺档空串）；mode=frontmatter 生效口径（缺档=append 缺省）；
 * builtin=注册表内置默认正文（裸文无 frontmatter） */
export interface PromptView {
  id: string;
  exists: boolean;
  path: string;
  content: string;
  mode: PromptSlotMode;
  builtin: string;
}

/** PUT /prompts/<id> 请求体（覆盖原子写，daemon 双分支）：content 以 `---` 开头=已带 frontmatter
 * 原样直写（raw 回环保真，body mode 不介入）；裸正文=按 mode 组装 `---\nmode: <mode>\n---\n\n<正文>\n`。
 * scope=project 必带 root（服务端 400 守卫，global 恒省参） */
export interface PromptPutBody {
  scope: 'project' | 'global';
  root?: string;
  mode: PromptSlotMode;
  content: string;
}

/** DELETE /prompts/<id> 请求体（恢复默认=删覆盖档；缺档 404 严格非幂等）：scope=project 必带 root */
export interface PromptDeleteBody {
  scope: 'project' | 'global';
  root?: string;
}

/** GET /settings/sunx-templates entries 行（sunx P2 Task 6，对齐 serve handleSunxTemplatesGet 只读投影
 *  ——ruling 2 行形状）：品性模板（<root>/.sunshinex/sunx/{id}/sunx.md 两级装载，项目遮蔽全局）。
 *  charter=章程正文全量（无 bodyPreview 帽——写入钮点击即全文回填，可改）；description 可选键
 *  （frontmatter 空值/缺席省键）；shadowed=true=被更高优先同 id 遮蔽（全局行保留在列，写入只取未遮蔽行） */
export interface SunxTemplateEntry {
  id: string;
  name: string;
  description?: string;
  charter: string;
  source: 'project' | 'global';
  shadowed: boolean;
}

/** GET /settings/sunx-templates 应答（sunx P2 Task 6，宽容视图 {entries, warnings} 直落顶层——
 *  与 /settings/agents 同形的条目+告警两面；无 builtins 键不包 view） */
export interface SunxTemplatesView {
  entries: SunxTemplateEntry[];
  warnings: string[];
}

/** 技能三源分组行（T6，对齐主仓 SkillsGroup）：source 三段 project/user/learned；组内去重沿装载
 *  序、跨组不去重（多源同名两组各在，遮蔽裁决属装配面）；无 frontmatter 的技能行只含 id。
 *  project=项目归属显示名（scope=all 跨项目视图携带——项目筛选数据面；常规视图不载）。
 *  Task 25 富化（可选键，daemon 响应侧附加——catalog listSkills 链上裁决，缺键=行未富化/无遮蔽）：
 *  - shadowedBy：同 id 被更高优先来源遮蔽时的胜者来源名（SkillsPane 据此灰显+角标；字段在场才
 *    渲染——gating 契约沿 T23）。
 *  - sourceDir：条目落盘目录（<链根>/<id>；id 悬停 tip）。 */
export interface SkillsGroup {
  source: 'project' | 'user' | 'learned' | 'plugin'; // 插件分组行：project 槽=插件 id，组头直渲染
  project?: string;
  skills: Array<{ id: string; name?: string; description?: string; shadowedBy?: string; sourceDir?: string; /** 停用标注(加载开关;disabledSkills 绝对路径命中) */ disabled?: boolean; createdMs?: number; /** 原样正文(learned 组专附:技能原文件全文,展开行直读) */ body?: string }>;
}

/** GET /settings/skills/resolve 应答：技能 chip 点击定位——与装配面 loadSkills 同一
 *  优先级链/遮蔽/停用口径；effective=当前真正生效的 SKILL.md/skill.md 绝对路径。 */
export type SkillResolveResp =
  | { state: 'effective'; id: string; file: string; sourceDir: string; source: 'project' | 'user' | 'learned' | 'plugin' }
  | { state: 'disabled'; id: string; sourceDir: string; source: 'project' | 'user' | 'learned' | 'plugin' }
  | { state: 'missing'; id: string };

/** PUT /settings/permissions/op 请求体（Task 16 单条目操作端点，Task 25 PermissionsPane 消费）：
 *  op add|remove 两值；scope 两级（'project' 必带 root——服务端 400 守卫，'global' 省参——服务端
 *  恒忽略）；list=目标数组键（settings permissions 四数组）；value=权限规则串。错误语义（T15
 *  裁定；hint 按 code 分流）：400=纯请求形状错误、409=内容/写面错误
 *  （注释 → COMMENTS {error, hint:'use raw editor'} 引流 raw 编辑面；value 空白/缺失条目 →
 *  INVALID {error} 无 hint）——均以 HTTP 失败抛错；成功 200 {ok:true}，add 幂等去重（已存在
 *  照常 ok），remove 缺失 409 */
export interface PermissionOpInput {
  op: 'add' | 'remove';
  scope: 'project' | 'global';
  /** scope='project' 必带（服务端 400 守卫）；'global' 缺省省参 */
  root?: string;
  list: 'deny' | 'allow' | 'additionalDirs' | 'additionalHosts';
  value: string;
}

/** PUT /settings/providers/op 请求体（Task 16 单条目操作端点，Task 26 ProvidersPane 消费）：
 *  op 七值 add|update|remove|modelAdd|modelRemove|modelMove|setKey；scope 两级（'project' 必带
 *  root——服务端 400 守卫，'global' 省参——服务端恒忽略）；name=目标提供方名。载荷按 op 分形
 *  （对齐 handleProvidersOp 形状门）：add|update 携 provider（upsert patch——add 必备 baseUrl+
 *  非空 models，update 增量未提字段不动、patch.name 改名）；modelAdd 携 entry（{model,...} 对象）；
 *  modelRemove|modelMove 携 model（modelMove 另携 direction:'up'|'down'）；setKey 携 apiKey
 *  （空串清槽；密钥零回显——响应恒 {ok:true}）。错误语义（T15 裁定；hint 按 code 分流
 * ）：400=纯请求形状、409=内容/写面错误（COMMENTS → {error,
 *  hint:'use raw editor'}；INVALID → {error} 无 hint）——均以 HTTP 失败抛错 */
export interface ProviderOpInput {
  op: 'add' | 'update' | 'remove' | 'modelAdd' | 'modelRemove' | 'modelMove' | 'setKey' | 'setEnabled';
  scope: 'project' | 'global';
  /** scope='project' 必带（服务端 400 守卫）；'global' 缺省省参 */
  root?: string;
  name: string;
  /** op:'add'|'update' 的 provider patch（原样透传 catalog upsertProvider） */
  provider?: Record<string, unknown>;
  /** op:'modelRemove'|'modelMove' 的目标模型名 */
  model?: string;
  /** op:'modelAdd' 的模型条目（{ model, tier?, contextWindow?, reasoningEffort?, supportsImages? }） */
  entry?: Record<string, unknown>;
  /** op:'modelMove' 方向 */
  direction?: 'up' | 'down';
  /** op:'setKey' 键值（空串清槽；GUI 侧仅用户当次键入值——零回显零播种） */
  apiKey?: string;
  /** op:'setEnabled' 源启停（「provider 右侧加开关,默认开」）：true=启用（删键归默认）/false=停用 */
  enabled?: boolean;
}

/** GET /settings/plugins 行（插件面，对齐 daemon handlePluginsGet 载荷 = EffectivePlugin
 *  可视化拆解）：manifest 必填五元（id/name/version/description）+ 落位与启用态裁决（source 两级/
 *  enabled/platformSupported——装载层只标记不丢弃，platformSupported=false 照常列示供设置页置灰）
 *  + 装配面摘要（servers=mcpServers 名数组、skillsCount=skills 目录数）+ 设置语义键面（configSchema
 *  展示说明、config=settings plugins[id].config 原值）与逐插件 warnings（manifest 解析告警原值） */
export interface PluginRow {
  id: string;
  name: string;
  version: string;
  description: string;
  source: 'builtin' | 'user';
  enabled: boolean;
  platformSupported: boolean;
  servers: string[];
  skillsCount?: number;
  /** 设置页展示用 config 键说明（v1 仅展示不强校验；daemon 侧仅 manifest 在场时携带；
   *  options=枚举下拉面,multi=逗号多选勾选组） */
  configSchema?: Record<string, { type: string; description?: string; options?: string[]; multi?: boolean }>;
  /** 缺省暴露工具短名清单(工具开关面:卡片计数+配置弹窗开关渲染源;旧 daemon 不带) */
  exposedTools?: string[];
  /** server 缺省配置(表单显示「生效默认」的种子面;旧 daemon 不带) */
  configDefaults?: Record<string, unknown>;
  /** settings 语义键 plugins[id].config 原值（浅对象） */
  config?: Record<string, unknown>;
  warnings: string[];
}

// ---------- 定时任务面类型（scheduled-tasks Task 7；字段形与 daemon /schedules* 应答同形） ----------

/** 重复规则单位（对齐 daemon RecurrenceUnit） */
type ScheduleRecurrenceUnit = 'minute' | 'hour' | 'day' | 'weekday' | 'week' | 'month' | 'year';

/** 存储 recurrence（对齐 daemon ScheduleRecurrence）：at=HH:mm，weekdays=ISO 星期（1=周一..7=周日），
 *  dayOfMonth/month(1-12)/day=各周期锚点字段——cycle.ts 的 recurrenceOf/cycleOf 双映射单点 */
export interface ScheduleRecurrence {
  unit: ScheduleRecurrenceUnit;
  every: number;
  at?: string;
  weekdays?: number[];
  dayOfMonth?: number;
  daysOfMonth?: number[];
  month?: number;
  day?: number;
}

/** 运行档位（与会话 mode 同集，去 plan——定时任务不落 plan 态） */
export type ScheduleMode = 'read-only' | 'acceptEdits' | 'full-access';
/** 运行终态五值+运行中（对齐 daemon ScheduleRunStatus） */
export type ScheduleRunStatus = 'running' | 'succeeded' | 'failed' | 'stopped' | 'skipped' | 'interrupted';
/** 触发来源：定时/错过的补跑/手动立即运行 */
export type ScheduleRunTrigger = 'schedule' | 'catch-up' | 'manual';

/** 指令落点（三种）：project=按工作区新建会话；sunx=发给已选 Sunx 会话；
 *  channel=发给通道聊天会话。缺席=project（旧任务）。 */
export type ScheduleTargetKind = 'project' | 'sunx' | 'channel';

/** 目标选择字段（job/draft 共用；executor 只认 id，label 为展示快照） */
export interface ScheduleTargetFields {
  target?: ScheduleTargetKind;
  targetLabel?: string;
  targetJournalId?: string;
  targetGroupId?: string;
  targetChannelId?: string;
  targetChatId?: string;
  targetPlatform?: string;
}

/** 单次运行行（对齐 daemon ScheduleRunView）：sessionId/journalId 可跳转会话，seconds=时长 */
export interface ScheduleRunView {
  id: string;
  trigger: ScheduleRunTrigger;
  scheduledAt?: number;
  startedAt: number;
  endedAt?: number;
  status: ScheduleRunStatus;
  sessionId?: string;
  journalId?: string;
  root: string;
  error?: string;
  seconds?: number;
  target?: ScheduleTargetKind;
  targetLabel?: string;
  targetPlatform?: string;
}

/** GET /schedules 任务行（对齐 daemon ScheduleJobView）：nextRunAt=null 表示已结束/无后续；
 *  lastRun=最近一次运行（含状态徽标数据源） */
export interface ScheduleJobView extends ScheduleTargetFields {
  id: string;
  name: string;
  prompt: string;
  root: string;
  model?: string;
  effort?: string;
  mode: ScheduleMode;
  recurrence: ScheduleRecurrence;
  startAt: number;
  until?: number;
  enabled: boolean;
  ended?: boolean;
  createdAt: number;
  updatedAt: number;
  nextRunAt: number | null;
  runCount: number;
  lastRun?: ScheduleRunView;
}

/** 创建/更新请求体（对齐 daemon ScheduleDraft）：GUI 编辑表单直发 */
export interface ScheduleDraft extends ScheduleTargetFields {
  name: string;
  prompt: string;
  root: string;
  model?: string;
  effort?: string;
  mode: ScheduleMode;
  recurrence: ScheduleRecurrence;
  startAt: number;
  until?: number;
}

/** GET /schedules 载荷：now=daemon 时钟（相对时间渲染基准），defaultModel=新建表单缺省模型 */
export interface SchedulesView {
  now: number;
  defaultModel: string;
  jobs: ScheduleJobView[];
}

/** 连接状态机：启动 connecting；建立 open；掉线 reconnecting；显式 close 恒 closed */
export type ConnectionState = 'connecting' | 'open' | 'reconnecting' | 'closed';

/** WS 下行帧：`{kind:'event', sessionId, seq, e}`（T1 会话维）；G4 挂起/reset 帧无 seq 不入单调
 *  序列（approval/ask 带 pid+req，reset 只挂 sessionId）；P1 Task 7 batch 合帧（`?batch=1` 声明面，
 *  对齐 serve WsBatchFrame 线格式）内嵌事件帧数组序保持；其余 kind（hello 等）/无 seq/
 *  无 sessionId 帧不入单调序列，忽略 */
export interface WsFrame {
  kind: string;
  sessionId?: string;
  seq?: number;
  e?: SessionEvent;
  pid?: string;
  req?: unknown;
  frames?: Array<{ kind: string; sessionId?: string; seq?: number; e?: SessionEvent }>;
  /** Task 21 config-changed 下行帧（daemon 级无 sessionId——不 seq/不去重）：与 src/serve/
   *  daemon-wire.ts ConfigChangedFrame 同形；resource/scope 宽收 string（transport 轻归一后
   *  转 ConfigChangedInfo，未知资源由订阅侧过滤） */
  resource?: string;
  scope?: string;
  root?: string | null;
  /** expose 状态帧载荷（远程暴露 Task 6，daemon 级无 sessionId——不 seq/不去重）：与 src/serve/
   *  daemon-wire.ts ExposeFrame.snapshot / expose.ts ExposeSnapshot 同形；transport 轻验
   *  status 形后转 onExpose 回调，未注册即忽略 */
  snapshot?: unknown;
  /** 手机端连接态（「显示手机是否连接」）：与 src/serve/daemon-wire.ts
   *  ExposeFrame.phoneConnected 同形——有消费端身份且 WS 存活=true */
  phoneConnected?: unknown;
  /** surface-rpc 帧（daemon→GUI 定向投递；无 seq/不去重） */
  requestId?: string;
  surfaceId?: string;
  callFunction?: unknown;
  timeoutMs?: number;
}

/** daemon surface-rpc 下行帧（A2UI agent→renderer 函数调用） */
export interface SurfaceRpcFrameMsg {
  kind: 'surface-rpc';
  requestId: string;
  sessionId: string;
  surfaceId: string;
  callFunction: { '@call': string; catalogId?: string; args: Record<string, unknown> };
  timeoutMs: number;
}

/** GET /session/:id/mcp-ui 资源载荷 */
export interface McpUiPayload extends McpUiResourceMeta {
  uri: string;
  mimeType: string;
  html: string;
  sandboxOrigin?: string;
}

/** POST /session/:id/mcp-ui/tool-call 应答 */
export type McpUiToolCallResponse =
  | { ok: true; result: { content?: Array<Record<string, unknown>>; ui?: ToolUiRef } }
  | { ok: false; error: { code: string; message: string } };

/** config-changed 通知帧载荷（Task 21 双向实时同步面，useConfigChanged 消费）：resource=资源
 *  种类（ResourceKind 字符串，未知值订阅侧忽略）、scope=作用域、root=项目根（null=全局） */
export interface ConfigChangedInfo {
  resource: string;
  scope: 'global' | 'project';
  root: string | null;
}

/** expose 状态帧载荷（远程暴露 Task 6 装配面；gui 不跨层引 serve 类型——与 src/serve/expose.ts
 *  ExposeSnapshot 结构对齐即契约：ExposeManager 状态迁移（off/starting/running/failed）广播直发，
 *  无 seq 不补发，断线窗口由重连后 GET /expose/status 即读自愈——vendor 内嵌唯一路径，starting
 *  前无网络阶段） */
export interface ExposeSnapshotMsg {
  status: 'off' | 'starting' | 'running' | 'failed';
  /** running 态隧道公网地址（快速隧道=trycloudflare URL；自定义域名=配置的主机名） */
  url?: string;
  /** failed 态失败原因（C 端可读文案） */
  error?: string;
  /** 自定义域名隧道主机名（undefined=快速隧道模式）——配置/状态帧双源携带 */
  customHost?: string;
  /** 命名隧道启用开关（customHost 在场时携带；false=配置保留但停用走临时链接） */
  customEnabled?: boolean;
}

export interface ConnectionOpts {
  baseUrl: string;
  /** token(G10 起可选):在场=Bearer/bearer.<t> 鉴权;空=免鉴权(本地 serve 免鉴权档) */
  token?: string;
  /** 就绪帧投递（已过每会话 seq 过滤，按帧 sessionId 分发——连接层不滤会话，全给上层） */
  onEvent: (sessionId: string, e: SessionEvent, seq: number) => void;
  /** 每次连接建立（首连与重连同路径）回调：上层清各会话投影 + 逐会话重拉 snapshot
   *  （重连=重置投影+全量重放裁定——连接层不再自动拉快照，sessionSnapshot 供上层重建基线） */
  onReset: () => void;
  /** G4 审批挂起帧回调（pid 为 daemon 级回执寻址键，非 req.id；同 pid 重复帧只回调一次——
   *  重连重发幂等；会话过滤归上层） */
  onApproval?: (sessionId: string, pid: string, req: GuiApprovalReq) => void;
  /** G4 问询挂起帧回调（同上 pid 去重；AskUserRequest 无 id 字段——pid 单点承载寻址） */
  onAsk?: (sessionId: string, pid: string, req: GuiAskReq) => void;
  /** 阶段三 plan-arm 计划审批挂起帧回调（同 approval/ask 通道加 kind 分支——pid 去重/重连重发
   *  幂等同口径；req={doc,items} 计划书+步骤，PlanCard 渲染载荷） */
  onPlanApproval?: (sessionId: string, pid: string, req: GuiPlanApprovalReq) => void;
  /** G4 会话 reset 通知帧回调（不去重——每帧都回调：一次 HTTP reset = 一次通知；上层清该
   *  会话投影重播种） */
  onResetSession?: (sessionId: string) => void;
  /** expose 状态帧回调（远程暴露 Task 6）：daemon ExposeManager 状态迁移广播直发——无 seq/
   *  不去重，帧帧转发；可选（旧上层零感知，帧主流程零扰动） */
  onExpose?: (snapshot: ExposeSnapshotMsg, phoneConnected?: boolean) => void;
  /** 隧道单消费槽踢下线：服务端 4001 关闭连接（新消费端接管/链接面变更）
   *  时回调一次——上层显示「链接已在其他设备打开/已失效」；可选（本机面永不触发） */
  onSuperseded?: () => void;
  /** 状态机迁移回调（含初始 connecting） */
  onStateChange?: (s: ConnectionState) => void;
  /** 退避基数 ms（缺省 1000；delay = base×2^连续失败数，帽 30s）——测试注入 1 */
  backoffBaseMs?: number;
  /** surface-rpc 帧回调（A2UI agent→renderer 调用）：缺省由连接层路由到当前会话 SurfaceManager 并回执 */
  onSurfaceRpc?: (frame: SurfaceRpcFrameMsg) => void | Promise<void>;
}

export type { SurfaceCallResult };

// ---------- 存储面（缓存清理；字段形与 daemon /cache 应答同形；不引服务端类型） ----------

export interface CacheCategoryStatus {
  id: string;
  safe: boolean;
  size: number;
  files: number;
}

export interface CacheRetentionInfo {
  days: number;
  lastRunAt: number | null;
  lastPurged: number;
  lastFailed: number;
}

export interface CacheStatusResp {
  total: number;
  categories: CacheCategoryStatus[];
  retention: CacheRetentionInfo;
}

export interface CacheClearResp {
  cleared: Array<{ id: string; freed: number }>;
  failed: Array<{ id: string; error: string }>;
}
