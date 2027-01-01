import type { AskUserSeam, ExternalSessionOptions, OutputStyle, PromoteGate, SessionKind, SteerLine, SubagentSpawnInput, SurfaceCallSeam, TodoItem, ToolBackend } from '../types';
import { RateGuard } from '../rate-guard';
import { newId } from '../ids';
import * as path from 'path';
import { PerceptionEngine } from './perception';
import { CodedToolError, ToolRegistry, jsonAbsent } from './tools';
import { builtinTools } from './tools/builtin';
import { createReadGuard, type ReadGuard } from './tools/read-guard';
import { makeWriteSnapshotSink } from './tools/write-snapshot';
import { ArtifactCollector } from './tools/artifact-collector';
import { createToolOutputArchive } from './tools/output-archive';
import { AgentRegistry, SubagentRunner, makeDispatchTool, makeSpawnTool, requireSpawnLabel } from './subagent';
import { makeExternalControlTool } from './tools/external-control-tool';
import { makeAgentTeamTaskStopTool, makeTaskStopTool } from './tools/task-stop';
import { makeAgentTeamTaskWaitTool, makeTaskStatusTool, makeTaskWaitTool } from './tools/task-wait';
import { makeScheduleWakeupTool, makeScheduleTaskTool } from './tools/schedule-tools';
import type { ScheduleArmSeam } from './tools/schedule-tools';
import { makeListSunxPeersTool, makeSendSunxMessagesTool } from './tools/sunx-peer-tools';
import type { SunxPeersSeam } from './tools/sunx-peer-tools';
import { makeTaskBoardTools } from './tools/taskboard-tools';
import { SecurityGuard } from './security/guard';
import { PolicyEngine } from './security/policy';
import { ProcessSandbox, resolveShell } from './security/sandbox';
import { PermissionMode } from './security/modes';
import { SessionEvent } from '../types';
import { SafetyChain, networkPolicyEnabled } from './security/chain';
import { startNetProxy, type NetProxyHandle } from './security/net-proxy';
import { Reactor } from './reactor';
import { stableSegmentOf } from './prompts/shared';
import { resolvePromptSlot } from './prompts/registry';
import { entityContainersLineAssembled } from './entity-containers';
import { ContextManager } from './context';
import { FileStore } from '../storage/adapter';
import { ModelAdapter, StubAdapter } from '../model/adapter';
import { ModelSwitcher } from '../model/catalog';
import { SkillsFacade, createSkillsFacade } from './skills';
import { TeamsFacade, createTeamsFacade } from './teams';
import { TaskRegistry, type BackgroundTask } from './tasks';
import { TaskBoard } from '../taskboard/board';
import { AgentTeamRegistryStore, MemoryTeamStore, TeamStore, TeammateRosterStore, type TeammateRosterRecord } from '../taskboard/store';
import { AgentTeamRegistry, MemoryAgentTeamStore } from '../taskboard/team-registry';
import { LEADER_RECIPIENT, TeamRegistry, Teammate, teammateSendTargets } from '../taskboard/teammate';
import { InboxCursorStore } from '../taskboard/inbox-cursors';
import { deriveTeammateRegistry } from '../taskboard/teammate-tools';
import { makeSendMessageTool } from '../taskboard/message-tools';
import { FileInbox } from '../taskboard/file-inbox';
import { fail, ok, Result } from '../result';
import { MemoryPipeline } from './memory/pipeline';
import { writeMemoryFact } from './memory/extractor';
import { guardMemoryWrite } from './memory/writer';
import type { SettleNotice } from '../types';
import type { SettlePayload } from './reactor';
import { resolveDataDir, sessionTeamsRoot } from '../config/data-dir';
import { userConfigDir } from '../config/env';
import { resolveMemoryConfig } from '../config/memory-config';
import { teamTokenCapEnv } from '../config/termination-config';
import { DEFAULT_IMAGE_HISTORY_LIMIT } from '../config/image-history';
import { RunLedger } from './ledger';
import { loadMcpServers } from '../config';
import { pluginMcpServers } from '../config/plugins';
import { loadPermissions } from '../config/permissions';
import { resolveImageHistoryLimit } from '../config/image-history';
import { agentTeamsEnabled } from '../config/agent-teams';
import { loadExternalAgents, type ExternalAgentSpec } from '../config/external-agents';
import { ExternalAgentRunner, unknownExternalAgentMessage } from './external-agents/runner';
import * as fs from 'fs';
import { isRemoteRoot } from '../config/root-scheme';
import { McpHost, type ReadMcpResourceResult } from './mcp/client';
import { hostedPluginServer, isHostedServer } from './plugin-host';
import type { KnowledgeBase } from './knowledge';

/** headless 缺省问询接缝：无交互面即视为用户跳过（观察回 dismissal，任务不因问询挂死——AskQuestion 线 D7） */
const headlessAskStub: AskUserSeam = async () => ({ type: 'dismissed' });

/** sunx 会话主链工具面白名单（sunx P1 Task 3；P2 Task 2 增板监视面；P2 Task 3 增定时调度两件）：
 *  常量单点——装配注册（kind==='sunx' 分叉）、内核运行时 face 派生（session/runtime createKernelRuntime
 *  的 derive({only})）与测试三方同源。编排器不做执行（身份行即「never do the work yourself」）：只持分派
 *  （dispatch_task，只分派一次性子智能体）/台账窥视与停止（task_status/task_stop）/问询（ask_question）/
 *  清单（todo_write）/技能（skill）/产物（report_artifacts）/板监视（get_agent_team_board——板通道的监视
 *  伴面，随板通道一起进面）/定时调度（schedule_wakeup·schedule_task——到点唤醒/派发，宿主 TimerController
 *  承载）十件；standard 会话零消费（主链 face 基线不变量） */
export const SUNX_FACE_TOOLS: readonly string[] = [
  'dispatch_task', 'task_status', 'task_stop',
  'ask_question', 'todo_write', 'skill', 'report_artifacts',
  // 智能体团队控制面(「sunx 现在不支持随意控制智能体团队吗」):编排者要能
  // 读章程卡/建队建单/指派改单/取消/给成员发消息,全部为编排动作,
  // 不违反「不亲做」;fork 子面仍经 FORK_EXCLUDED_TOOLS 剔除(子生孙依旧禁止)
  'load_agent_teams', 'load_subagent', 'get_agent_team_board', // 子智能体章程卡(sunx 委派前读卡)
  'create_agent_team', 'create_agent_teammate', 'create_agent_team_task',
  'update_agent_team_task', // assign|depend 两 action 合一
  'agent_team_task_stop', 'send_agent_team_message',
  'schedule_wakeup', 'schedule_task',
  // 跨 Sunx 对等消息两件(「两个工具实现 sunx 之间的聊天」):发现活实例/投递消息。
  // 对等协作属编排动作(不亲做);fork 子面经 SUNX_ORCHESTRATION_TOOLS 剔除(子智能体互聊=绕过防子生孙)
  'list_sunx_peers', 'send_sunx_messages',
];

/** 会话形态装配档案（D74 收敛）：kind→主链 face 白名单+专属工具注册钩键控映射——
 *  新增会话类=types 联合扩值+本表加一条；装配注册（Harness 构造期末段查表调钩）与内核 face
 *  派生（session/runtime createKernelRuntime derive({only})）不再各自 if 分叉。standard=空档案
 *  （主链 face 基线不变量：非 sunx 注册表不含 dispatch_task/task_status） */
interface SessionFaceProfile {
  /** 主链 face 白名单（runtime 消费；undefined=主链 face 原样） */
  faceTools?: readonly string[];
  /** 专属工具注册钩（构造期末段调，实参=装配中的 Harness；仅本表装配钩消费） */
  register?: (h: Harness) => void;
}
export const SESSION_FACE_PROFILES: Record<SessionKind, SessionFaceProfile> = {
  standard: {},
  sunx: { faceTools: SUNX_FACE_TOOLS, register: (h) => h.registerOrchestrationTools() },
};

export interface HarnessOptions {
  /** 问询接缝（ask_question 消费方）：缺省 headlessAskStub——headless 下工具恒在清单且诚实告知不可达 */
  ask?: AskUserSeam;
  /** exit_plan 出牌接缝（无感化;泛化为通用提案工具）：awaitDecision 弹卡
   *  阻塞等裁决,裁决即工具结果回喂——审批面=计划卡本体（按钮集按当前档自适应,宿主侧承载）。
   *  接缝缺省不注册（ask 先例） */
  plan?: {
    awaitDecision(name: string, doc: string): Promise<{ approved: boolean; mode?: string; feedback?: string }>;
  };
  /** 定时调度接缝（sunx P2 Task 3）：schedule_wakeup/schedule_task 的 arm 出口——
   *  宿主（serve/session.ts）持 TimerController（单活跃调度位+id 铸造+journal 机制行落档），
   *  harness 只透传。缺省不注册=工具执行期 NOT_SUPPORTED 确定降级（dispatch team 缝先例） */
  schedule?: {
    arm(rec: { fireAt: number; note: string; taskSpec?: string; external?: string; sessionOptions?: ExternalSessionOptions; timeoutMs?: number }): { id: string; replacedId?: string };
  };
  /** send_channel_message 接缝（spec §6;「补上 send_channel_message」）：
   *  通道绑定会话的主动推送出口（daemon lifecycleIo channelSendFor 按 sessionId 注入）——
   *  接缝在场才注册工具（ask/memoryWrite 先例）；send=false=会话未绑定任何聊天 */
  channelSend?: {
    send(text: string): Promise<boolean>;
  };
  /** surface_call 接缝（A2UI agent→renderer 函数 RPC）：daemon 会话按 sessionId 注入——接缝在场才注册 */
  surfaceCall?: SurfaceCallSeam;
  /** 跨 Sunx 对等消息接缝（「两个工具实现 sunx 之间的聊天」）：
   *  daemon lifecycleIo sunxPeersFor 按 sessionId 注入（活实例枚举+投递，归因由宿主按 caller 补全）
   *  ——两件恒注册（face 白名单精确集合不变量），接缝缺席执行期 NOT_SUPPORTED 确定降级 */
  sunxPeers?: SunxPeersSeam;
  /** 基准根目录；缺省=process.cwd()。指定时为「项目空间模式」，缺省时为「当前目录模式」 */
  root?: string;
  /** 配置族读取根（远程配置面,spec 2026-12-15-remote-config-plane §2.1）：AGENTS.md/技能/团队/子智能体/
   *  提示词槽位的读取根——缺席=root（本地会话逐字节不变）；ssh:// 会话=daemon 预拉的远端镜像目录 */
  configRoot?: string;
  model?: ModelAdapter;
  /** 权限模式，默认 full-access（原 dontAsk,档改名）：不询问、自动批准未 deny 的操作（最大权限，供测试/受信场景） */
  mode?: PermissionMode;
  /** 事件流旁路（5A TUI/GUI 公共地基）：透传给 Reactor；缺省零副作用 */
  onEvent?: (e: SessionEvent) => void;
  /** bg-wake 接缝（spec §3.1）：后台任务终态分流（在 boardDispatch 显示过滤**之前**——板任务也纳入唤醒，
   *  GUI bg-task 帧与后台任务页签的 11-03 显示裁定不受影响）；hint=true 时后台分派回执追加唤醒提示 */
  wake?: { onFinished(t: BackgroundTask): void; hint?: boolean };
  /** 学习惯例沉淀开关（缺省=随控制面 SUNSHINEX_LEARNED_SKILLS）：成功任务沉淀学习技能至全局数据目录；测试/纯执行场景可关 */
  learnSkills?: boolean;
  /** 会话内持久记忆覆盖（/memory on|off 会话级开关；undefined=随控制面 SUNSHINEX_AUTO_MEMORY）：仅本会话生效、不改盘 */
  memoryOverride?: boolean;
  /** todo_write 接缝（todo_write 规格 D6）：TUI 注入会话实接（setTodos）；缺省 no-op——CLI/headless 下模型可正常维护清单（观察行进链），仅无 UI 卡 */
  todos?: { set(items: TodoItem[]): void };
  /** 输出样式分叉（交互面级，进稳定段）：交互面装配点注入（TUI=terminal）；缺省回 MARKDOWN_LINE 通用约定 */
  outputStyle?: OutputStyle;
  /** D3：CLI/TUI 显式扩目录（与 settings permissions.additionalDirs 合并，三面同源） */
  addDirs?: string[];
  /** KB 知识库实例（D18 整栈接线）：由装配根（runtime.ts buildDeps / selfcheck）经 assembleKnowledgeBase 构造注入；
   *  缺省 undefined → kb_search 维持 kb_not_configured 确定降级（「未配置」是合法确定态，非缺陷） */
  kb?: KnowledgeBase;
  /** 会话团队根键（journalId）。缺省未绑定时团队/板/inbox 驻内存；daemon/TUI 在 journal 铸造后
   *  经 adoptSessionTeams 收养。测试可直接传入以落盘。 */
  teamsSessionId?: string;
  /** 定时分派清单接缝（「定时任务也要在任务状态中显示,显示何时执行」）：
   *  按工作区根回列启用中的分派（daemon 装配自 ScheduleEngine,root 过滤）——task_status 空闲窥视
   *  路径（taskIds=null ∧ running ∧ 零在跑）回执附「scheduled dispatches」段;缺席=无接缝零输出 */
  schedulesFor?: (root: string) => Array<{ name: string; nextRunAt: number | null }>;
  /** 会话形态（sunx 设计：装配期按 kind 分叉 profile）。提示词面已消费：
   *  'sunx' = 稳定段身份槽替换 + 编排章程行（prompts/shared.ts 单点，stableSegment 观测面与单发
   *  Reactor 同源）；缺席=standard 零变化。工具面/serve 生命周期分叉在后续任务 */
  kind?: SessionKind;
  /** 实例品性原文（sunx 会话用户自撰物料原样直存；「用户面=品性、代码面=charter」）。
   *  提示词面已消费：构造注入 ContextManager 会话冻结层（全局 → 项目 → 品性），随
   *  ctx-snap 导出/回种逐字节随行；缺席=无此层。standard 会话恒缺席 */
  charter?: string;
  /** 持久化域目录（sunx P3 Task 1：一 Sunx 一持久化项目域）：FileStore/write 快照/任务账本/
   *  输出归档/插件宿主/MCP 日志/记忆装配链（含子智能体与成员记忆）全部落本目录；缺席=resolveDataDir(root)
   *  既有推导（逐字节同今日）。**工作 root 语义不可漂移**——sandbox cwd/safePath 信任根/perception/
   *  worktree 锚仍绑 base，只有持久化数据面走本接缝 */
  dataDir?: string;
  /** 执行后端接缝（spec 远程工作区 SSH §7,Task 6）：root scheme 为 `ssh://` 的远程会话
   *  由 serve 装配链（daemon → session-lifecycle → SessionRuntime.assemble → createKernelRuntime）
   *  经 backendForRoot 解析后注入 SshBackend——exec/文件工具链全部落 SSH 通道远端。缺席=本地
   *  ProcessSandbox（既有形态,本地路径零变化）；安全判界仍本地 root 字符串不变（spec §7 治理清单
   *  的通道化/降级面归后续任务） */
  backend?: ToolBackend;
  /** 宿主机本机后端（远程会话本机访问）：远程会话（`ssh://` root）exec/read 显式
   *  `host:'local'` 时的执行后端——Sunshinex 宿主机自身文件面（会话日志/技能/配置所在机器）。
   *  缺席=构造期 `new ProcessSandbox()`（本地形态该参数无分叉，零变化）；安全判界仍锚会话 root
   *  字符串不变 */
  localBackend?: ToolBackend;
  /** 子智能体模型覆写解析接缝：settings.subagentModel → 已构建适配器。缺省若 model 本身是
   *  ModelSwitcher 则取其 adapterFor（daemon/TUI 公共路径）；缺席=子智能体跟随主对话模型 */
  resolveSubagentModel?: (id: string) => ModelAdapter | undefined;
  /** 外置 agent 清单测试注入口：在场=整体替换 loadExternalAgents（runner 决议与 spawn 描述注入同源）；缺席=全局 settings */
  externalAgents?: ExternalAgentSpec[];
  /** 插入发送让路面（front 置首转后台）：会话装配注入，单发 Reactor 同源透传；缺席=无让路面 */
  promote?: PromoteGate;
}

/** Harness 门面：聚合五大能力，上层只依赖此门面 */
export class Harness {
  /** 配置族读取根（configRoot 接缝公开面）：宿主 plan-doc 等槽位解析消费——缺席=root */
  get configRoot(): string {
    return this.harnessConfigRoot;
  }

  readonly perception: PerceptionEngine;
  readonly tools: ToolRegistry;
  readonly security: SecurityGuard;
  /** 执行后端（ToolBackend 单点:ProcessSandbox | SshBackend）——SafetyChain/backend 工具面/exec
   *  后台账本统一消费;Task 6 起随 opts.backend 注入,缺席=本地形态零变化 */
  readonly sandbox: ToolBackend;
  readonly safety: SafetyChain;
  readonly context: ContextManager;
  /** 主模型适配器（TUI/GUI 装配 planner 等子运行时复用） */
  readonly model: ModelAdapter;
  /** 单发执行缝（D5 裁定的测试/工具面残留):生产主链唯一入口=KernelRuntime.runTask→Loop 模板
   *  (P7 形态钉锁死——生产源码零 `.reactor.run` 直跑);本实例仅供 harness 级测试驱动执行器,
   *  与 loop 内构造的 Reactor 同源接线(settleHooks/steer/ledger)不漂移 */
  readonly reactor: Reactor;
  /** 稳定段 outputStyle 装配口径（P7,构造期缓存——run 级常量） */
  private readonly stableOutputStyle?: OutputStyle;
  /** 稳定段 kind 装配口径（sunx 提示词面,构造期缓存——run 级常量）：'sunx' = 身份槽替换 + 编排章程行 */
  private readonly stableKind?: SessionKind;
  /** 定时调度 arm 缝镜像（同上；缺席=调度两件执行期 NOT_SUPPORTED 确定降级） */
  private readonly scheduleArmOpt?: { arm(rec: { fireAt: number; note: string; taskSpec?: string; external?: string; sessionOptions?: ExternalSessionOptions; timeoutMs?: number }): { id: string; replacedId?: string } };
  /** 跨 Sunx 对等消息缝镜像（缺席=两件不注册——TUI/CLI/子面零工具面变化） */
  private readonly sunxPeersOpt?: SunxPeersSeam;
  readonly skills: SkillsFacade;
  /** 团队门面（team 工具接缝；spec §3.3）：live 只读视图——每次 resolve 现读两级目录链，
   *  会中新建/停用即时可见（skills 同款惰性纪律，纯构造零副作用） */
  readonly teams: TeamsFacade;
  /** write 影子快照单点（rewind/fork 规格 §6.1）：write 工具落盘前捕获 pre-image，任务收口随 user 事件落盘 */
  readonly writeSnapshot: ReturnType<typeof makeWriteSnapshotSink>;
  /** 产物收集器单点（spec §3.3）：write/edit 落盘声明进 pending，tool-result 回执回标 callId，轮末 drain 进产物卡 */
  readonly artifacts: ArtifactCollector;
  /** 子智能体执行单元（spawn 已注册进主链工具面；fork 子面一律派生剔除） */
  readonly runner: SubagentRunner;
  /** 外置智能体执行单元（Runner 同款：会话 control/status 与 dispose 的宿主持有面） */
  readonly externalRunner: ExternalAgentRunner;
  /** 板通道成员实例化缝（teamAdapter：agent_id 角色框定+mountTeammate 全链）——八件套
   *  create_agent_teammate 执行面唯一消费 */
  private readonly teamAdapter: { spawn(input: SubagentSpawnInput, teamId: string): Result<{ name: string }> };
  /** 统一后台任务账本（后台任务线规格 D1）：exec/spawn 后台任务的 ID 空间/生命周期/状态单点 */
  readonly tasks: TaskRegistry;
  /** edit 先读守卫（read-guard.ts）：read 记录快照 / edit 校验，NOT_READ·STALE_READ 硬闸 */
  readonly readGuard: ReadGuard;
  /** 智能体团队板协调器：会话内单物理板，任务按 teamId 聚合；成员认领/消息仅队内 */
  readonly taskboard: TaskBoard;
  /** AgentTeam 注册表：create_agent_team / create_agent_teammate / create_agent_team_task 共用同一实例（按会话落盘） */
  readonly agentTeams: AgentTeamRegistry;
  /** teammate 注册表（P2 spec §5 T3;create_agent_teammate 独立动词创建）
   *  建出的长驻执行体登记处；注入 TaskBoard 派发路由（assignee 命中/留 claim）与 spawn 分流接缝 */
  readonly team: TeamRegistry;
  /** agent 间消息收件箱：会话 teams 根下 main/inbox/<agent>.jsonl；主链与 teammate 面共用 */
  readonly inbox: FileInbox;
  /** 团队消息发送限流闸（「智能体团队之间也加上限流」）：harness 单实例两面共享
   *  （leader 面与 teammate 派生面同一 FileInbox 同理）；仅拦 teammate→teammate 平级互发——teammate→
   *  leader（逃生=主 agent）与 leader→teammate（主 agent 协调当前执行体）双向豁免（message-tools 内判） */
  private readonly teamMsgRateGuard = new RateGuard();
  /** 成员 inbox 消费位点（与 inbox 同会话根；adoptSessionTeams 同批切换） */
  private readonly inboxCursors: InboxCursorStore;
  /** 工作区数据根（adoptSessionTeams 拼会话 teams 路径） */
  private readonly dataDir: string;
  /** 稳定段数据域事实行源（「系统上下文说明两个地址」；channels 域同给）：
   *  workspace+data 双地址+内容清单行进稳定段（主链 Reactor/loop/fork 子代/teammate 同源同面）。
   *  公开只读：createKernelRuntime LoopDeps 装配点同源消费（loop 内 Reactor 与单发同面） */
  readonly segmentDataDir: string | undefined;
  /** 稳定段命令 shell 事实行源（会话装配期一次解析；本地 ProcessSandbox 才消费本机 shell，
   *  远程 SshBackend 走远端 POSIX sh 不声明本机路径）；主链 Reactor/loop/fork 子代/teammate 同面透传 */
  readonly segmentShell: string | undefined;
  /** 已绑定的会话团队键；同键重复收养幂等 */
  private teamsBoundJournalId: string | undefined;
  /** 定时分派清单接缝（见 HarnessOpts.schedulesFor 注） */
  private readonly schedulesFor?: (root: string) => Array<{ name: string; nextRunAt: number | null }>;
  /** 工作区根（schedulesFor 过滤键——job.root 同源;ctor base 定格） */
  private readonly harnessBase: string;
  /** 未落盘前的内存板（adopt 时若盘空则回流事件） */
  private memoryBoardStore: MemoryTeamStore | undefined;
  /** 未绑 journal 时的成员名册（首绑回流）；绑后改写 TeammateRosterStore */
  private memoryRoster: TeammateRosterRecord[] = [];
  /** 会话成员名册落盘（teammates.json）；未绑时 undefined */
  private rosterStore: TeammateRosterStore | undefined;
  /** 成员重建工厂（adopt 读盘复原；与 create_agent_teammate 同构造路径） */
  private restoreTeammate: ((rec: TeammateRosterRecord) => Result<{ name: string }>) | undefined;
  /** per-run 成本账本（聚合本实例全部 run 的 tokens/路由决策） */
  readonly ledger: RunLedger;
  /** 后台沉淀管线（规格 §3.1）：CLI/TUI 共用，收口入队 → 空闲/收尾消化 */
  readonly pipeline: MemoryPipeline;
  /** 步边界穿插源(P5 内核化,spec §12):等待队列态归会话内核,会话层装配时
   *  挂入取走口(缺省空——不挂即无穿插);Reactor 步边界经此取走置首条目(text+随行 images)注入当前轮 */
  steerSource: () => SteerLine[] = () => [];
  /** 浏览器会话身份(serve 会话挂载):key=浏览器状态键(journalId),seat=GUI 页签座位(运行时 id)。
   *  缺省(TUI/测试)由浏览器插件装配回落进程级随机键 */
  browserSession: (() => { key: string; seat: string }) | undefined = undefined;
  /** 沉淀双钩子单点（规格 §3.1/§3.5）：单发 Reactor 与 loop 内构造的 Reactor 同源透传，防两处拼装漂移 */
  readonly settleHooks: {
    settle: (r: SettlePayload) => SettleNotice | undefined;
    settleMemory: (r: SettlePayload) => SettleNotice | undefined;
  };
  /** MCP 装配就绪门槛（两级 mcp.json → McpHost 注册链）：loop 引擎 run 入口统一 await，单发/loop/graph 嵌套全覆盖。
   *  每次调用重读两级 mcp.json 比对装配基线（「MCP 生效时下次执行追加新工具描述」）——
   *  配置变更即整链重注册（旧 host close 撤牌 → 新 host 注册，guard 名单/safety 表同步对齐），返回应尾追
   *  进链的漂移说明行（added/removed 工具面 diff；引擎按 notice 行落链，本轮 wire 即携带）；未变更零开销直通。
   *  注册链 fail-fast（连接/握手/拉取任一失败即 run 入口转确定性失败），配置为空时零开销直通 */
  readonly mcpReady: () => Promise<string[]>;
  /** MCP 连接收口（stdio 子进程防悬挂事件循环）：CLI 命令收尾与 TUI dispose 调用；未连接时幂等 no-op */
  readonly mcpClose: () => Promise<void>;
  /** MCP 装配警告单（降级语义）：服务器连接/握手/重名失败只损失该服务器工具，警告收集后继续装配其余服务器。
   *  全量口径（TUI 上屏/selfcheck 报表消费） */
  readonly mcpWarnings: () => string[];
  /** 警告单链面一次化（D59）：持续失败 server 的同文案只返回一次——每轮 run 重建失败警告单刷新为同内容,
   *  链面每轮 append 即 O(runs) 刷屏（engine 置 notice 行）；恢复（内容收缩）即摘其上报记录——
   *  「恢复后再失败」是状态变更须重新尾追。展示面走 mcpWarnings 全量 */
  readonly mcpWarningsOnce: () => string[];
  /** MCP Apps UI 资源读取（resources/read；仅 ui://，≤2MB，缓存） */
  readonly readMcpResource: (server: string, uri: string) => Promise<ReadMcpResourceResult>;
  /** 沙箱视图 tools/call 代理：经既有 MCP 工具安全链（策略/审批/超时）执行 */
  readonly callMcpTool: (server: string, tool: string, args: Record<string, unknown>) => Promise<{
    ok: boolean;
    value?: { stdout: string; images?: string[]; ui?: import('../types').ToolUiRef };
    error?: { code: string; message: string };
  }>;

  /** 配置族读取根（get configRoot 消费） */
  private readonly harnessConfigRoot: string;

  constructor(opts: HarnessOptions) {
    const base = opts.root ?? process.cwd();
    // 配置族读取根（configRoot 接缝）：缺省=base（本地零变化）；远端镜像目录由 serve 装配链预拉后下发
    const configRoot = opts.configRoot ?? base;
    this.harnessConfigRoot = configRoot;
    this.scheduleArmOpt = opts.schedule;
    this.sunxPeersOpt = opts.sunxPeers;
    // 持久化域单点（sunx P3 Task 1 装配单点化）：构造期一次推导，下方全部持久化数据面消费点
    // 同源取本变量；缺席=resolveDataDir(base) 既有推导（零变化）。base 保持工作树共享面锚（sandbox/safePath/
    // perception/worktree），不随注入漂移
    const dataDir = opts.dataDir ?? resolveDataDir(base);
    // 数据域事实行（「系统上下文说明两个地址」；「还有通道 channels 的」：
    // channels 域同样给行——隔离裁定只防目录误踩，不防知情）：workspace+data 双地址行进稳定段，
    // 主链 Reactor/Harness.stableSegment()/loop 透传/fork 子代/teammate 全部同源消费本字段（同面不漂移）。
    // 赋值先于 runner/teamAdapter 构造（两处 deps 同消费）
    this.segmentDataDir = dataDir;
    const store = new FileStore(dataDir);
    const ledger = new RunLedger(store);
    this.perception = new PerceptionEngine(base);
    this.tools = new ToolRegistry();
    // 装配点一行分支(spec §7 BackendFactory 锚,Task 6):注入后端优先,缺席=本地 ProcessSandbox——
    // SafetyChain/skill/团队 facade 的 base 不动,安全判界仍本地 root 字符串
    this.sandbox = opts.backend ?? new ProcessSandbox();
    // 命令 shell 事实源：装配期一次解析入稳定段（settingsEnv 作用域内由 createKernelRuntime 绑定，
    // CLI/TUI 由 settings 装载链已写槽）——新会话生效，运行期不逐轮改写前缀
    this.segmentShell = this.sandbox instanceof ProcessSandbox ? resolveShell().file : undefined;
    // MCP 登记制闸门构造期同步注入（两级 mcp.json ∪ 插件贡献，一次合成避免双算——userServerNames 传用户名单名集合，
    // 插件同名 server 被用户遮蔽）：guard 在工具注册前即持名单。
    // enabled=false 整机停用：guard 名单与装配面同跳过——停用服务器的工具既不注册也不放行
    // （插件贡献 server 无 enabled 键，不受此滤影响；停用走 settings plugins.<id>.enabled 整插件面）
    const userServers = loadMcpServers(base);
    // safety 声明合成（Task 9 接线）：pluginMcp.safety（server 名 → act/confirm/observe 三类声明，仅启用且平台
    // 可用插件、未声明 server 不落键）注入 guard 问线驱动面
    const pluginMcp = pluginMcpServers(base, { userServerNames: new Set(userServers.map((s) => s.name)) });
    const mcpServers = [...userServers, ...pluginMcp.servers].filter((s) => s.enabled !== false);
    // 用户权限规则面（spec 5.2）：两级装载合并不遮蔽；非路径通道（Bash/mcp/web）注入 PolicyEngine，路径通道由链消费
    const perms = loadPermissions(base);
    const policy = new PolicyEngine();
    for (const rule of perms.config.deny) policy.add('deny', rule);
    for (const rule of perms.config.allow) policy.add('allow', rule);
    this.security = new SecurityGuard(policy, opts.mode ?? 'full-access', mcpServers.map((s) => s.name));
    // safety 表注入（Task 9）：与 mcpServers 名单同一装配单点——插件贡献 server 的三类安全声明驱动 guard 问线
    // （act 强制 ask 绕档位/observe 白名单/confirm 走通用 ask+always）；未声明 server 不落键，guard 行为零变化
    this.security.setMcpSafety(pluginMcp.safety);
    // 域绑定注入缝：链记忆判界随域（窄口+闸内复核同走 boundary 单点）——
    // sunx 注入域后，旧 projects 推导区 memory/** 越界写在链侧即拦（纵深防御恢复）；缺席=既有推导字节不变；
    // 宿主机本机后端（host:'local' 路由面）随构造缝透传，缺席=ProcessSandbox（本地形态零变化）
    this.safety = new SafetyChain(this.security, this.sandbox, base, undefined, opts.dataDir, opts.localBackend);
    this.safety.setPermissions(perms.config);
    this.safety.setAdditionalDirs([...perms.config.additionalDirs, ...(opts.addDirs ?? [])]);
    this.safety.setAdditionalHosts(perms.config.additionalHosts);
    this.permissionWarningList = perms.warnings;
    // 网络出口策略装配（隔离路线 3，opt-in 红线复核⑦）：仅 policy on 且本地会话起本地过滤代理——
    // 远程会话 env 注入无消费面（链 run 分流 env=undefined）不起；off 恒不起（存量用户第一天
    // 逐字节不受影响）。hosts 回调持链面视图现场求值（附加主机变更即时生效）。端口异步在座
    // （亚秒窗）：窗内 exec 无代理变量=advisory 平台 fail-open（流量直连）、macOS seatbelt 强制档
    // fail-closed（profile 无端口放行行=network* 全 deny）——台账裁定接受面。启动失败静默降级
    // （引导面不阻断装配）；句柄留 netProxy 随 dispose 收口。
    if (!this.safety.isRemote && networkPolicyEnabled()) {
      void startNetProxy({ hosts: () => this.safety.defaultNetHostsView() })
        .then((proxy) => {
          // disposed 旗（dispose×启动回填竞态收口）：回填前查旗——dispose 已收口（端口已摘、
          // 既有句柄已关）则直接关新句柄，不回填端口（防 dispose 后端口箱复活出代理变量）
          if (this.disposed) {
            void proxy.close();
            return;
          }
          this.netProxy = proxy;
          this.safety.setNetworkProxyPort(proxy.port);
        })
        .catch(() => undefined);
    }
    // 技能门面先于工具装配创建（skill 工具经它按 id 解析正文；纯构造无副作用）
    this.skills = createSkillsFacade(base);
    // 团队门面先于工具装配创建（team 工具经它按 id 解析章程，spec §3.3；纯构造无副作用——list/get/resolve 全惰性现读）
    this.teams = createTeamsFacade(base);
    // 子智能体注册表（hoist 自 runner 装配点，§3.3）：team/agent 工具接缝与下方 SubagentRunnerDeps
    // 共用同一同名局部（同实例零二义）；启动装载 fail-fast 作装配校验（项目遮蔽全局），显式解析
    // （load_subagent/spawn/create_agent_teammate/团队成员名）按需 live 读盘——会中新写 agent 即时可用，
    // available agents 清单仍会话快照 + 漂移尾追
    const agents = new AgentRegistry();
    agents.registerBuiltins();
    agents.loadAgents(base, userConfigDir());
    // write 影子快照单点（rewind/fork 规格 §6.1）：blob 落数据目录，清单随任务收口进 user 事件
    this.writeSnapshot = makeWriteSnapshotSink(dataDir, base);
    // 产物收集器单点（spec §3.3）：write-snapshot 同模式——纯构造零副作用，随工具面注入声明接缝
    this.artifacts = new ArtifactCollector();
    // 统一后台任务账本（后台任务线规格 D1）：任务日志落 <dataDir>/tasks/;账本持久化走会话维
    // adoptLedger 收养（serve/session.ts syncTasksLedger,journalId 推导路径）——纯构造零注入面
    this.tasks = new TaskRegistry(dataDir);
    // bg-wake 宿主闸①（spec §4.2）：hint=true 装配分派回执唤醒提示（daemon/TUI 注入；CLI 缺省无提示）
    if (opts.wake?.hint === true) this.tasks.wakeHint = true;
    // 后台任务账本直播(GUI 侧栏/顶栏计数):submit/finish 旁路;adopt 重放不经 onChange。
    // 板任务派发登记(boardDispatch)不直播(「等待团队任务不进后台任务面」)——
    // 团队任务呈现归任务板,/tasks 端点同口径过滤。
    // bg-wake 终态分流汇（spec §3.1）：终态先行分流 onFinished（板任务也纳入，过滤归
    // WakeController），在 boardDispatch 显示过滤**之前**——GUI 显示裁定不受影响。
    // 「后台命令和子智能体异常结束也要支持唤醒」：stopped（含 interrupt/
    // cascade 级联终止）一并分流，不再只 done/failed——收口原因随回执透出（receiptBody）
    if (opts.onEvent !== undefined || opts.wake !== undefined) {
      const emit = opts.onEvent;
      this.tasks.setOnChange((task) => {
        if (task.status !== 'running' && opts.wake !== undefined) {
          opts.wake.onFinished(task); // 唤醒汇：终态全量（含板任务），过滤归 WakeController（§3.1）
        }
        if (task.boardDispatch === true) return; // 既有 GUI 显示过滤（11-03 裁定）原样保留
        emit?.({
          type: 'bg-task',
          ts: Date.now(),
          payload: {
            id: task.id,
            kind: task.kind,
            label: task.label,
            ...(task.title !== undefined ? { title: task.title } : {}),
            ...(task.externalAgent !== undefined ? { externalAgent: task.externalAgent } : {}),
            status: task.status,
            ...(task.stopReason !== undefined ? { stopReason: task.stopReason } : {}), // 取消类型
            startedAt: task.startedAt,
            ...(task.endedAt !== undefined ? { endedAt: task.endedAt } : {}),
            ...(task.exitCode !== undefined ? { exitCode: task.exitCode } : {}),
          },
        });
      });
    }
    // edit 先读守卫(read 记录快照/edit 校验 NOT_READ·STALE_READ):随运行时铸造——setMode/reset 换铸
    // 即新守卫,换铸后目标文件须重读再改(与快照出生重建同族语义);写入面(write 工具)不设闸(全量覆写
    // 自带完整内容,无 old_string 错位面)
    this.readGuard = createReadGuard();
    // memory 接缝注入记忆写入（规格 §4.4 落点表，原第 7 参）：模型会中经既有 write 自写记忆走校验/规范化/索引/容量单点；工具清单零变化
    // kb 接缝（D18 接线，原第 3 参）：装配根构造的 KnowledgeBase 注入——缺省 undefined 时 kb_search 按既有契约降级 kb_not_configured
    // 装配接缝具名注入（D25/H6）：原 13 位置参收敛为 opts 对象，接缝错位由编译期失配兜底（webSearch 生产不注入，缺键即省）
    for (const t of builtinTools(this.safety, base, {
      kb: opts.kb,
      archive: createToolOutputArchive(() => dataDir),
      skills: this.skills,
      // 记忆写入接缝（write 工具写 <dataDir>/memory/** 的判界+落盘单点）：注入域时判界随域——
      // 包一层透传 dataDir（缺席=原函数引用原样，逐字节同今日）
      memory: opts.dataDir !== undefined ? (req) => guardMemoryWrite({ ...req, dataDir: opts.dataDir }) : guardMemoryWrite,
      memoryWrite: (input) => {
        // 注入键置尾（sunx P3 Task 2 清偿加固）：dataDir/root 展开在 input 之后——工具入参
        // 面永远覆盖不了域绑定与安全根（此前 dataDir 在前,input 携带同名键即可静默改道落盘区）；
        // 缺席（undefined）与缺席键同形（writeMemoryFact/MemoryStore 内 ?? 推导,逐字节同今日）
        const r = writeMemoryFact({ ...input, root: base, dataDir: opts.dataDir });
        // 记忆清单变点直播(GUI 记忆页签主动重拉;与沉淀管线 catalog-changed 同形)
        if (r.ok) opts.onEvent?.({ type: 'catalog-changed', payload: { kind: 'memory' }, ts: Date.now() });
        return r;
      },
      ask: opts.ask ?? headlessAskStub,
      writeSnapshot: this.writeSnapshot,
      artifacts: this.artifacts, // 产物声明接缝:唯一来源=report_artifacts 声明,serve 侧轮末 drain
      activeRoot: () => this.safety.activeRoot,
      todos: opts.todos ?? { set: () => {} },
      tasks: this.tasks,
      readGuard: this.readGuard, // edit 先读守卫:随运行时铸造,换铸后须重读再改
      plan: opts.plan, // exit_plan 挂起接缝(无感化):宿主 awaitDecision 弹卡等裁决
      teams: this.teams, // team 工具接缝(spec §3.3):live 只读门面,接缝在场即注册
      channelSend: opts.channelSend, // send_channel_message 接缝(spec §6):在场才注册工具
      surfaceCall: opts.surfaceCall, // surface_call 接缝:在场才注册(A2UI agent→renderer RPC)
      // agent 工具接缝(spec §3.3):Registry.resolve 是 throw 语义,包 try/catch 适配成三态 undefined——
      // 内建/目录条目统一出卡面,装配面其余字段(memory/isolation/executor)不透模型
      agents: { get: (id: string) => { try { return agents.resolve(id); } catch { return undefined; } } },
    })) this.tools.register(t);
    // 品性层构造注入（sunx §17.1）：charter 随装配面入会话冻结层（全局 → 项目 → 品性）；
    // 缺席=standard 无层。kind 透传 Reactor 与稳定段观测面（下方 stableKind）
    // B-P1 批二 sunx-strategy（spec §3 session-frozen）：仅 sunx 会话解析槽位（standard 零感知），
    // 解析体经 ContextManagerOpts.strategy 进冻结快照（AGENTS.md 之后、charter 之前）；会中改盘由
    // DriftDetector 第七基线尾追（registry 现读回调由 ContextManager 注入 DriftDetector deps）
    const sunxStrategy = opts.kind === 'sunx' ? resolvePromptSlot('sunx-strategy', configRoot).body : undefined;
    this.context = new ContextManager(base, store, undefined, { charter: opts.charter, configRoot, ...(opts.dataDir !== undefined ? { dataDir: opts.dataDir } : {}), ...(sunxStrategy !== undefined ? { strategy: sunxStrategy } : {}) });
    this.model = opts.model ?? new StubAdapter();
    const modelSwitcher = this.model instanceof ModelSwitcher ? this.model : undefined;
    const resolveSubagentModel = opts.resolveSubagentModel ?? (modelSwitcher !== undefined ? (id: string) => modelSwitcher.adapterFor(id) : undefined);
    // 后台沉淀管线（规格 §3.1/§3.5）：收口零等待入队 → 空闲/收尾消化；notify 双通道=链尾 notice 行（模型面）+ notice 事件（用户面），
    // 与 reactor announce 逐字同形；两个开关逐项消费时求值（/memory on|off 与 --learn 语义贯通）
    this.pipeline = new MemoryPipeline({
      model: this.model,
      // 记忆/存储域根（remote-config-plane 规格 §4：记忆域不在远程配置面,projects data 已本地）——
      // 恒工作区根语义,不经 configRoot 缝（configRoot=远端镜像读根时记忆落盘随镜像会被 pull 覆写）
      root: base,
      // 持久化域目录（sunx P3）：记忆提取/整理与容量提醒面随域——缺席=既有推导
      dataDir: opts.dataDir,
      notify: (source, notice) => {
        this.context.appendChain([{ action: 'notice', observation: notice.text }]);
        opts.onEvent?.({ type: 'notice', text: notice.text, ...(notice.i18n !== undefined ? { i18n: notice.i18n } : {}), payload: { source, text: notice.text }, ts: Date.now() });
        // 记忆/学习技能落盘变点→侧栏清单直播(跳过「未应用」说明行等非清单变文案:仅 skills/memory 源)
        if (source === 'memory') opts.onEvent?.({ type: 'catalog-changed', payload: { kind: 'memory' }, ts: Date.now() });
        if (source === 'skills') opts.onEvent?.({ type: 'catalog-changed', payload: { kind: 'learned' }, ts: Date.now() });
      },
      learnedEnabled: () => opts.learnSkills ?? resolveMemoryConfig().learnedSkills,
      memoryEnabled: () => (opts.memoryOverride ?? resolveMemoryConfig().autoMemory) === true,
    });
    // MCP 装配链（两级 mcp.json → McpHost）：注册链 fail-fast（连接/握手/拉取任一失败即 run 入口转确定性失败），guard 名单已构造期注入；懒连接——首次 run 前才发起，空配置零开销。
    // 会话内热载：mcpReady 每次 run 入口重读两级配置比对基线（mcpSig），变更即 close 撤旧牌
    // → 重建 host 注册 → guard 名单/safety 表对齐 → 返回工具面 diff 漂移行（引擎落 notice 链行，本轮 wire 携带——
    // 追加发生在 Reactor 种子捕获之前）；未变更且已注册零开销直通
    let mcpHost: McpHost | undefined;
    let mcpWarnings: string[] = [...pluginMcp.warnings]; // 合成期告警（用户遮蔽/插件撞名/装载告警）并入既有警告单通道
    const reportedMcpWarnings = new Set<string>(); // 链面已上报集合（mcpWarningsOnce 去重账，恢复摘录见 mcpReady）
    let mcpSig = JSON.stringify(mcpServers); // 装配基线（合并后 server 配置集；plugin 贡献随合成入列）
    let mcpEverRegistered = false; // 是否曾真实注册过工具面（未注册过的新配置不产漂移行——模型没见过旧面）
    const mcpToolSnapshot = (): Map<string, string> =>
      new Map(this.tools.list().filter((t) => t.name.startsWith('mcp__')).map((t) => [t.name, t.description]));
    /** 无会话身份(TUI/测试)时的浏览器键:本 harness 实例专属(会话间隔离,不跨进程持久);
     *  统一随机单点 newId('proc')——旧 proc-<pid>-<8 位 base36> 退役 */
    const fallbackBrowserKey = newId('proc');
    this.mcpReady = async (): Promise<string[]> => {
      const freshUser = loadMcpServers(base);
      const freshPlugin = pluginMcpServers(base, { userServerNames: new Set(freshUser.map((s) => s.name)) });
      // 内置插件(浏览器/桌面操作)改写为本进程单宿主的 HTTP 连接(带本会话键)——会话态隔离、一宿主服务全部会话;
      // 宿主起不来只损失该插件工具(警告),不拖垮整轮装配
      const hostWarnings: string[] = [];
      const pluginServers = await Promise.all(freshPlugin.servers.map(async (s) => {
        if (!isHostedServer(s.name)) return s;
        try {
          return await hostedPluginServer(s, this.browserSession?.() ?? { key: fallbackBrowserKey, seat: '' }, dataDir);
        } catch (e) {
          hostWarnings.push(`${s.name} plugin unavailable: ${e instanceof Error ? e.message : String(e)}`);
          return undefined;
        }
      }));
      const fresh = [...freshUser, ...pluginServers.filter((s) => s !== undefined)].filter((s) => s.enabled !== false);
      const sig = JSON.stringify(fresh);
      // 失败重建(「失败连接被缓存永不重试」根修):连接失败的 server 留在 host 的死连接里,
      // sig 未变直通即永不重试(模型侧表现=工具永不挂载,重启会话才恢复)——存在失败 server 时
      // 走下方重建(close 撤旧牌→重连重注册),成功 server 同步重注册(幂等,漂移零行)
      await mcpHost?.livenessCheck(); // 每轮连通性验证(stdio 存活探测+http/sse 协议 ping,并行 1s 封顶)——server 中途死亡入失败名单触发同轮重建
      if (sig === mcpSig && (mcpHost !== undefined || fresh.length === 0) && mcpHost?.hasFailedServers() !== true) return []; // 未变更：已注册直通/空配置零开销
      const before = mcpEverRegistered ? mcpToolSnapshot() : null;
      if (mcpHost) {
        await mcpHost.close(); // 撤旧牌（registeredNames 逐名 unregister——移除/变更 server 的工具下架）
        mcpHost = undefined;
      }
      if (fresh.length === 0) {
        this.security.setMcpServers([]); // 名单收口：已卸载 server 的工具放行面同步关闭
        const drift = mcpEverRegistered ? ['[mcp] all MCP servers removed — their tools are no longer available'] : [];
        mcpSig = sig;
        mcpEverRegistered = false;
        return drift;
      }
      // stderr 日志面:<dataDir>/plugins/logs/<server>.log——插件崩退/有头启动失败诊断源
      mcpHost = new McpHost(fresh, this.tools, { logDir: path.join(dataDir, 'plugins', 'logs') });
      try {
        const report = await mcpHost.registerTools();
        mcpWarnings = [...freshPlugin.warnings, ...hostWarnings, ...report.warnings];
      } catch (e) {
        mcpHost = undefined; // 注册链失败复位，下次 run 重试连接（失败经 run 入口转确定性 failed，不静默直通）
        throw e;
      }
      // 已上报集合随单收敛（D59）：警告内容收缩（某 server 恢复出单）即摘其上报记录——
      // 「恢复后再失败」对链面是状态变更须重新可见；持续失败同文案保持已上报（每轮静默）
      for (const w of [...reportedMcpWarnings]) {
        if (!mcpWarnings.includes(w)) reportedMcpWarnings.delete(w);
      }
      // guard 名单/safety 表对齐新配置（注册成功才对齐——失败路径保留旧名单，下次 run 重试）
      this.security.setMcpServers(fresh.map((s) => s.name));
      this.security.setMcpSafety(freshPlugin.safety);
      const drift: string[] = [];
      if (before !== null) {
        const after = mcpToolSnapshot();
        const added: string[] = [];
        const removed: string[] = [];
        const updated: string[] = [];
        for (const [name, desc] of after) {
          const prev = before.get(name);
          if (prev === undefined) added.push(desc.length > 0 ? `${name} — ${desc.slice(0, 128)}` : name);
          else if (prev !== desc) updated.push(name);
        }
        for (const name of before.keys()) if (!after.has(name)) removed.push(name);
        if (added.length > 0) drift.push(`[mcp] tools added: ${added.join(', ')}`);
        if (removed.length > 0) drift.push(`[mcp] tools removed: ${removed.join(', ')} (no longer available)`);
        if (updated.length > 0) drift.push(`[mcp] tools updated: ${updated.join(', ')} (tool list refreshed from mcp.json)`);
      }
      mcpSig = sig;
      mcpEverRegistered = true;
      return drift;
    };
    this.mcpClose = async () => {
      const h = mcpHost;
      mcpHost = undefined;
      if (h) await h.close();
    };
    this.mcpWarnings = () => mcpWarnings;
    this.mcpWarningsOnce = () => {
      const fresh = mcpWarnings.filter((w) => !reportedMcpWarnings.has(w));
      for (const w of fresh) reportedMcpWarnings.add(w);
      return fresh;
    };
    this.readMcpResource = async (server, uri) => {
      if (mcpHost === undefined) {
        try {
          await this.mcpReady();
        } catch (e) {
          return { ok: false, error: { code: 'MCP_CONNECT_FAILED', message: e instanceof Error ? e.message : String(e) } };
        }
      }
      if (mcpHost === undefined) return { ok: false, error: { code: 'MCP_SERVER_NOT_CONNECTED', message: `MCP server not connected: ${server}` } };
      return mcpHost.readUiResource(server, uri);
    };
    this.callMcpTool = async (server, tool, args) => {
      if (mcpHost === undefined) {
        try {
          await this.mcpReady();
        } catch (e) {
          return { ok: false, error: { code: 'MCP_CONNECT_FAILED', message: e instanceof Error ? e.message : String(e) } };
        }
      }
      if (mcpHost === undefined) return { ok: false, error: { code: 'MCP_SERVER_NOT_CONNECTED', message: `MCP server not connected: ${server}` } };
      const fqName = `mcp__${server}__${tool}`;
      if (!this.tools.has(fqName)) {
        return { ok: false, error: { code: 'INVALID_FUNCTION_CALL', message: `MCP tool not available: ${fqName}` } };
      }
      const r = await this.tools.execute(fqName, args, this.safety);
      if (!r.ok) return { ok: false, error: { code: r.error.code, message: r.error.message } };
      return {
        ok: true,
        value: {
          stdout: r.value.stdout,
          ...(r.value.images !== undefined ? { images: r.value.images } : {}),
          ...(r.value.ui !== undefined ? { ui: r.value.ui } : {}),
        },
      };
    };
    // AGENTS.md 通道预热合成（Task 8;审查 I-1 控制器裁定「每 run 重 warm」,loader.ts 头注同记）:
    // 远程 root 的装配链全同步,SFTP 读只能落异步点——mcpReady 是每 run 入口恒经的 await 点
    // (engine.run 首节点前),借它合成「重 warm(≤5 次 sftpRead/run 根档+import)→ 内容变更才重建快照」:
    // 一致不 reload(防 ctx-snap 刷屏),/init 经通道写盘后下一 run 即生效(本地 /init reloadContext
    // 刷新点语义对齐)。回种过的快照不重建(冻结语义=本地 attach 同款:回种基线随档走,磁盘 diff 交
    // 漂移检测如实尾追)。预热失败不挡 run(降级=无项目指令层,与缺档同形——通道抖动不应炸装配);
    // 本地形态 warmRemote no-op,合成层恒零开销直通。
    const agentsWarmReady = isRemoteRoot(base)
      ? async (): Promise<void> => {
          try {
            const changed = await this.context.loader.warmRemote(this.sandbox);
            if (changed && !this.context.snapshotRestored) this.context.reloadContext();
          } catch {
            /* 预热失败降级为无项目指令层(缺档同形),不挡 run */
          }
        }
      : undefined;
    if (agentsWarmReady !== undefined) {
      const baseMcpReady = this.mcpReady;
      this.mcpReady = async () => {
        await agentsWarmReady();
        return baseMcpReady();
      };
    }
    this.settleHooks = {
      settle: (r: SettlePayload) => this.pipeline.enqueue({ kind: 'learned', ...r }),
      settleMemory: (r: SettlePayload) => this.pipeline.enqueue({ kind: 'memory', ...r }),
    };
    // 外置 agent（spec §5）：runner 恒构造（resolve 每次实时读盘,配置变更下轮即生效）；描述注入用装配期
    // 清单（tools 数组整场冻结,启用集确定性展开）。opts.externalAgents 注入=整体替换 loadExternalAgents
    // （runner load 与描述清单同源,测试钉决议源）；ask 接缝透传 = ACP 审批路由（§5.4）
    const externalEntries = opts.externalAgents ?? loadExternalAgents().entries;
    const externalEnabled = externalEntries.filter((e) => e.enabled);
    this.externalRunner = new ExternalAgentRunner({
      sandbox: this.sandbox,
      ...(dataDir !== undefined ? { dataDir } : {}),
      ...(opts.ask !== undefined ? { ask: opts.ask } : {}),
      ...(opts.externalAgents !== undefined ? { load: () => ({ entries: opts.externalAgents!, warnings: [] }) } : {}),
      ...(opts.onEvent !== undefined ? { onEvent: opts.onEvent } : {}),
    });
    const externalRunner = this.externalRunner;
    // 子智能体执行单元：注册表/安全链/上下文/模型同源装配（registry 实例于工具装配点前 hoist 构造——同上引用同名局部）
    this.runner = new SubagentRunner(
      {
        registry: this.tools,
        safety: this.safety,
        context: this.context,
        model: this.model,
        root: base,
        rootProvider: () => this.safety.activeRoot,
        externalRunner,
        tasks: this.tasks,
        ledger,
        ...(opts.onEvent ? { onEvent: opts.onEvent } : {}),
        ...(opts.outputStyle ? { outputStyle: opts.outputStyle } : {}),
        // 子智能体 ask 路由:父链真实接缝在座才透传——headless 装配
        // (opts.ask 缺省=工具注册面落 headlessAskStub)不透传,fork 维持剔除旧制
        ...(opts.ask ? { ask: opts.ask } : {}),
        // fork 子代 kind 继承(sunx P1 Task 3,spec §17.2):sunx 装配的 fork 子 Reactor
        // 稳定段与父逐字节同面(身份行/章程行随 Reactor kind);缺席=standard
        ...(opts.kind ? { kind: opts.kind } : {}),
        // 持久化域目录(sunx P3 Task 1):子智能体自有记忆(memory:true 的 agent.md)随域——
        // 缺席=resolveDataDir(root) 既有推导
        ...(opts.dataDir !== undefined ? { dataDir: opts.dataDir } : {}),
        // 存储适配器(clean 派发通道):clean 子代自有 fresh ContextManager 构造入参——
        // 与主链同仓 FileStore 单例(ContextManager 构造入参 _store 现阶段未消费,透传为形态完备)
        store,
        // 子智能体模型覆写解析(settings.subagentModel):daemon/TUI 的 ModelSwitcher 缺省自动注入;
        // 缺席/未知 id 回退主对话模型
        ...(resolveSubagentModel !== undefined ? { resolveSubagentModel } : {}),
        // 数据域事实行源:fork 子代稳定段与主链同面(channels 域装配缝已裁缺席)
        ...(this.segmentDataDir !== undefined ? { segmentDataDir: this.segmentDataDir } : {}),
        // 命令 shell 事实源：fork 子代稳定段与主链同面（首帧前缀连续）
        ...(this.segmentShell !== undefined ? { segmentShell: this.segmentShell } : {}),
      },
      agents,
    );
    // TeamRegistry(P2 T3):先于 spawn 注册构造——teamAdapter 闭包经 this 引用注册表与任务板(执行期才解引用);
    // 同点注入 TaskBoard 派发路由(T2 接缝 team?:TeamRegistry)
    this.team = new TeamRegistry();
    // 团队/板/inbox 按会话隔离：构造期驻内存（或显式 teamsSessionId 立即落盘）；daemon/TUI
    // 在 journal 铸造后 adoptSessionTeams(journalId)。成员名会话内唯一（inbox 按名落档）；
    // 认领与 send_agent_team_message 仅同 teamId——不跨队共享。
    // 字段语义=「本会话持久化域目录」：注入时=域目录，缺席=resolveDataDir(base) 既有推导
    // （与上方 7 处消费同源单点）
    this.dataDir = dataDir;
    this.memoryBoardStore = new MemoryTeamStore();
    // 未绑 journal：零盘面占位；adoptSessionTeams 才切到会话根（不写 teams/.unbound）
    this.inbox = new FileInbox();
    this.inboxCursors = new InboxCursorStore();
    this.teamsBoundJournalId = undefined;
    this.schedulesFor = opts.schedulesFor;
    this.harnessBase = base;
    // teammate 创建接缝(P2 T3):spawn 分流命中(makeSpawnTool executor)在此构造长驻 Teammate——
    // 名 = label(必传,无回退);框定 = 角色行(目录注册制 agent.md)或内联 prompt 前 300 字符;
    // 工具面 = deriveTeammateRegistry 派生(剔 spawn/todo_write/worktree/板面五件套 + 注
    // get_agent_team_board/get_task;路由版 ask_question 按接缝在场条件注册——P2 Task 1 收口)。
    // 重名裁定(T2 register 为替换语义,spawn 通道在其上收紧):活名重复 spawn → INVALID_ARG fail-fast
    // (模型换名/先停后建;静默替换会停掉在跑 teammate 且台账悬空);已停同名 → 替换重建(register 原语义)。
    // 台账登记:kind 'subagent' + label = teammate 名,stop 句柄接 tm.stop——板派发中止/成员打断由 agent_team_task_stop,日志承载启动行
    const persistRoster = (rec: TeammateRosterRecord): void => {
      if (this.rosterStore !== undefined) {
        const rows = this.rosterStore.load().filter((r) => r.name !== rec.name);
        rows.push(rec);
        this.rosterStore.save(rows);
      } else {
        this.memoryRoster = [...this.memoryRoster.filter((r) => r.name !== rec.name), rec];
      }
    };
    const mountTeammate = (name: string, framing: string, teamId: string, createdAt?: number, externalId?: string): Result<{ name: string }> => {
      if (this.agentTeams.get(teamId) === undefined) {
        return fail('INVALID_ARG', `unknown teamId: ${teamId}; create a team with create_agent_team first`);
      }
      const incumbent = this.team.get(name);
      if (incumbent !== undefined && !incumbent.stopped) {
        return fail('INVALID_ARG', `teammate name already exists on team ${incumbent.teamId}`);
      }
      const tm = new Teammate({
        name,
        framing,
        teamId,
        ...(createdAt !== undefined && createdAt > 0 ? { createdAt } : {}),
        // 外部成员(spec §4.5 收窄形态):externalId 在场=收窄形态 Teammate——单任务执行缝换外部 runner
        ...(externalId !== undefined ? { externalId } : {}),
        deps: {
          safety: this.safety,
          model: this.model,
          registry: this.tools,
          root: base,
          store,
          board: this.taskboard,
          // 板任务台账：execute 内 submit(label=板 id 本名)——agent_team_task_wait/stop 可等可停；成员实体本身不进账本
          tasks: this.tasks,
          // 回合边界注入(T3 agent-message):worker 每轮 execute 前 drainInbox——与 send_agent_team_message
          // 两面共用同一 FileInbox 实例,leader↔teammate 消息闭环单点。外部成员零注入(收窄形态不收消息,
          // drainInbox 按缺席零操作——不是旗标;send_agent_team_message 收件闸另行点名拒)
          ...(externalId === undefined ? { inbox: this.inbox, inboxCursors: this.inboxCursors } : {}),
          // 外部执行缝(spec §4.5 收窄形态):externalId 在场才注入 runner(内置成员零此键)
          ...(externalId !== undefined ? { externalRunner } : {}),
          ...(opts.onEvent ? { onEvent: opts.onEvent } : {}),
          // 路由 ask(P2 Task 1,fork deriveChildRegistry 同语义):装配真实接缝在座才透传——headless 装配
          // (opts.ask 缺省=工具注册面落 headlessAskStub)不透传,成员面维持剔除旧制;归因(label=成员名,
          // taskId=板任务 id)由 teammate.execute 逐任务带上,经本闭包转交 deriveTeammateRegistry
          // (P2 Task 2 收敛:6 位置参 → opts 对象,行为逐字节等价)。外部成员保留注入但 execute 缝不触
          // (零派生面构建——外部进程无工具可给)
          registryFactory: (b: ToolRegistry, askedBy?: { label: string; taskId?: string }) => deriveTeammateRegistry(b, this.taskboard, {
            messageTool: makeSendMessageTool({
              inbox: this.inbox,
              ...(opts.onEvent ? { onEvent: opts.onEvent } : {}),
              from: () => name,
              ...teammateSendTargets(this.team, teamId, name),
              // 外部成员禁收消息闸(spec §4.5):收件人 teammate 实例经注册表解析,isExternal 点名拒
              recipientTeammate: (n) => this.team.get(n),
              // 发送方限流闸：teammate→teammate 平级互发受窗（leader 双向豁免）
              rateGuard: this.teamMsgRateGuard,
            }),
            tasks: this.tasks, // task_wait 换装 exec-only(自动转后台可等;板任务不可等)
            ask: opts.ask, // 路由 ask 接缝(缺席=undefined → 维持剔除旧制)
            askedBy,
          }),
          // kind 透传(P2 Task 1,spec §17.2):sunx 装配的成员逐任务 Reactor 稳定段与主链同面
          // (Sunx 身份行/编排章程行);缺席=standard 字节不变
          ...(opts.kind ? { kind: opts.kind } : {}),
          // 持久化域目录(sunx P3 Task 1):成员 own ContextManager 记忆引导随域(实际写入面
          // 经 derive 共享闭包本就落域)——缺席=既有推导
          ...(opts.dataDir !== undefined ? { dataDir: opts.dataDir } : {}),
          // 数据域事实行源:成员稳定段与主链同面(channels 域装配缝已裁缺席)
          ...(this.segmentDataDir !== undefined ? { segmentDataDir: this.segmentDataDir } : {}),
          // 命令 shell 事实源:成员稳定段与主链同面（首帧前缀连续）
          ...(this.segmentShell !== undefined ? { segmentShell: this.segmentShell } : {}),
        },
      });
      const registered = this.team.register(tm);
      if (!registered.ok) return registered;
      persistRoster({ name, teamId, framing, createdAt: tm.createdAt, ...(externalId !== undefined ? { externalId } : {}) });
      // teammate 定位:长驻执行体是「声明」不是任务——无生命周期、不进任务
      // 账本(账本只承载有生命周期的工作单元,假 running 态即语义污染,task_wait 等待面随之纯净);
      // 存活面=TeamRegistry(退出链 team.stopAll() 收口),打断走 agent_team_task_stop 按名寻址
      tm.kick(); // 建即起 claim 循环(「claims unassigned tasks」承诺即时生效;空板自然收兵零开销)
      return ok({ name });
    };
    this.restoreTeammate = (rec) => mountTeammate(rec.name, rec.framing, rec.teamId, rec.createdAt, rec.externalId);
    this.teamAdapter = {
      spawn: (input: SubagentSpawnInput, teamId: string): Result<{ name: string }> => {
        // 名称必传(裁定单点见 subagent LABEL_REQUIRED_MSG):team 通道同口径,不回退 agent_id/'worker'
        let name: string;
        try {
          name = requireSpawnLabel(input.label);
        } catch (e) {
          return fail('INVALID_ARG', e instanceof Error ? e.message : String(e));
        }
        // 外部成员(spec §4.5 收窄形态):external 在场=收窄形态——条目实时决议校验(配置变更下轮生效),
        // 框定留空(外部进程无角色行,简报=任务 title+spec),prompt/agent_id 均可省
        if (input.external !== undefined) {
          if (externalRunner.resolve(input.external) === undefined) {
            return fail('INVALID_ARG', unknownExternalAgentMessage(input.external, externalRunner.enabledIds()));
          }
          return mountTeammate(name, '', teamId, undefined, input.external);
        }
        let framing: string;
        if (input.agent_id !== undefined) {
          try {
            const def = agents.resolve(input.agent_id);
            // agent.md executor: external:<id> 语义与 spawn 分流一致：角色定义即外置成员（外部进程零框定）
            if (def.externalAgent !== undefined) {
              if (externalRunner.resolve(def.externalAgent) === undefined) {
                return fail('INVALID_ARG', unknownExternalAgentMessage(def.externalAgent, externalRunner.enabledIds()));
              }
              return mountTeammate(name, '', teamId, undefined, def.externalAgent);
            }
            framing = `Your role: ${def.name} (${def.id}); duties: ${def.framing}`;
          } catch (e) {
            return fail('INVALID_ARG', e instanceof Error ? e.message : String(e));
          }
        } else {
          framing = (input.prompt ?? '').slice(0, 300);
        }
        return mountTeammate(name, framing, teamId);
      },
    };
    // spawn 注册附带呈现元数据（D26/J1）：调用行动词迁自 tui/tool-verbs 旧 VERBS 表；display 为纯
    // 呈现数据（模型面 schema 只取 name/description/parameters，零影响）。工厂文件（subagent.ts 等）
    // 不在 J1 改动清单，故在注册点附加
    this.tools.register({ ...makeSpawnTool(this.runner, externalEnabled), display: { verb: 'SPAWN' } });
    // external_control（主链 only）：外部 ACP 会话控制面——仅外部条目非空注册（工厂自声 display verb/targetFields，
    // 直接注册整面）；fork 派生面（subagent/loop/graph/teammate 四点）按名剔除，不入 FORK_EXCLUDED_TOOLS 板面族契约
    if (externalEnabled.length > 0) {
      this.tools.register(makeExternalControlTool(externalRunner));
    }
    // TaskBoard:会话内单物理板;init 只恢复不 kick;leader 工具面;team 预算帽缺省不设
    this.agentTeams = new AgentTeamRegistry(new MemoryAgentTeamStore());
    this.taskboard = new TaskBoard({
      store: this.memoryBoardStore,
      registry: this.tasks,
      team: this.team,
      agentTeams: this.agentTeams,
      ...(teamTokenCapEnv() !== undefined ? { teamTokenCap: teamTokenCapEnv() } : {}),
      ...(opts.onEvent ? { onEvent: opts.onEvent } : {}),
    });
    this.taskboard.init();
    if (opts.teamsSessionId !== undefined && opts.teamsSessionId.length > 0) {
      this.adoptSessionTeams(opts.teamsSessionId);
    }
    // task_stop / task_wait / 团队 wait·stop 注册在 taskboard 装配之后（板供拒识或板域操作）。
    // task_stop：仅 exec/spawn 台账；板 id 拒识点名 agent_team_task_stop。
    this.tools.register({ ...makeTaskStopTool(this.tasks, this.taskboard), display: { verb: 'TASK_STOP' } });
    // task_wait：仅 exec/spawn 台账等待（板 id 拒识点名 agent_team_task_wait）；第三参 run 信号穿透阻塞期
    this.tools.register({ ...makeTaskWaitTool(this.tasks, this.taskboard, () => this.sandbox.currentRunSignal), display: { verb: 'TASK_WAIT' } });
    // sunx 工具面（sunx P1 Task 3；P2 Task 2 增板通道接缝）随会话形态档案表注册（D74）：
    // 构造期查 SESSION_FACE_PROFILES 调 register 钩——sunx=编排四件（分派/窥视/定时调度两件）；
    // standard=空档案零注册（不变量：非 sunx 装配注册表不含 dispatch_task/task_status）。
    // dispatch_task=分派即返回两段式（只分派一次性子智能体；团队工作走八件套——
    // 「删 target/team 通道」）。task_status=恒窥视台账查询（窥视即消费）。白名单派生消费面在
    // createKernelRuntime（SESSION_FACE_PROFILES 单点）
    SESSION_FACE_PROFILES[opts.kind ?? 'standard'].register?.(this);
    // 智能体团队八件套：agentTeams 关则不注入模型面（板协调器仍构造，盘数据不删）
    if (agentTeamsEnabled(base)) {
      this.tools.register({
        ...makeAgentTeamTaskWaitTool(this.tasks, this.taskboard, () => this.sandbox.currentRunSignal),
        display: { verb: 'AGENT_TEAM_TASK_WAIT' },
      });
      this.tools.register({
        ...makeAgentTeamTaskStopTool(this.tasks, this.team, this.taskboard),
        display: { verb: 'AGENT_TEAM_TASK_STOP' },
      });
      // create_agent_teammate：长驻执行体创建(与 spawn 分家的独立动词)——team 接缝的模型面出口,
      // 复杂多角色相互依赖工程专用;spawn 回归纯一次性 fork(两动词两契约,重量级通道不再作为隐藏参数)
      this.tools.register({
        name: 'create_agent_teammate',
        parameters: {
          type: 'object',
          additionalProperties: false,
          required: ['teamId', 'name', 'prompt', 'agent_id', 'external'],
          properties: {
            teamId: { type: 'string', description: 'teamId from create_agent_team; this teammate only claims that team\'s tasks.' },
            name: { type: 'string', description: 'Unique display name among living teammates on the team.' },
            prompt: {
              type: ['string', 'null'],
              description: 'Role framing (standing duties). Usual: non-empty text with agent_id JSON null.',
            },
            agent_id: {
              type: ['string', 'null'],
              description:
                'Registered agent/preset id for framing, or JSON null when using prompt. Do not invent ids or pass the string "null".',
            },
            external: {
              type: ['string', 'null'],
              description:
                'External CLI agent id from Settings → External agents: this teammate runs each claimed board task in that product (one process per task, brief = task title+spec); no inbox, does not participate in member messaging; null (default) = built-in Reactor teammate',
            },
          },
        },
        description:
          'Register a long-lived teammate on a team (teamId from create_agent_team). Call before create_agent_team_task: board tasks run when this teammate claims unassigned work or is assigned. Usual call: teamId + name + prompt, agent_id JSON null. Pass external=<configured external agent id> (with prompt/agent_id JSON null) to run each claimed task in that external CLI product instead. Teammates keep context across tasks and run one task at a time; interrupt the current task with agent_team_task_stop (member stays). One-shot subtasks outside the board: use spawn.',
        category: 'task',
        fullObservation: true,
        executor: async (input) => {
          const raw = input as { teamId?: unknown; name?: unknown; prompt?: unknown; agent_id?: unknown; external?: unknown };
          const teamId = typeof raw.teamId === 'string' ? raw.teamId.trim() : '';
          const name = typeof raw.name === 'string' ? raw.name.trim() : '';
          const prompt = typeof raw.prompt === 'string' && !jsonAbsent(raw.prompt, true) ? raw.prompt : undefined;
          const agentId = typeof raw.agent_id === 'string' && !jsonAbsent(raw.agent_id, true) ? raw.agent_id.trim() : undefined;
          const external = typeof raw.external === 'string' && !jsonAbsent(raw.external, true) ? raw.external.trim() : undefined;
          if (teamId === '') throw new CodedToolError('INVALID_ARG', 'teamId is required');
          if (name === '') throw new CodedToolError('INVALID_ARG', 'name is required');
          // 收窄形态(spec §4.5):external 在场即放行(prompt/agent_id 均可省——外部成员无角色行,简报=任务 title+spec)
          if (!prompt && !agentId && !external) {
            throw new CodedToolError(
              'INVALID_ARG',
              'prompt, agent_id or external is required: pass a non-empty prompt with agent_id JSON null (usual), a real registered agent_id, or an external agent id from Settings → External agents',
            );
          }
          const r = this.teamAdapter.spawn({ prompt, agent_id: agentId, external, label: name }, teamId);
          if (!r.ok) return { exitCode: 1, stdout: r.error.message, stderr: '', timedOut: false };
          // 成员名册直播(与 create_agent_team → team-created 同形):GUI 队卡「成员」栏不靠快照轮询
          const tm = this.team.get(r.value.name);
          opts.onEvent?.({
            type: 'teammate-created',
            payload: {
              name: r.value.name,
              teamId,
              createdAt: tm?.createdAt ?? Date.now(),
              busy: tm?.isBusy() ?? false,
              ...(external !== undefined ? { externalAgent: external } : {}),
            },
            ts: Date.now(),
          });
          return {
            exitCode: 0,
            stdout: `teammate "${r.value.name}" started — claims unassigned board tasks (teamId=${teamId}); give work with create_agent_team_task; interrupt via agent_team_task_stop`,
            stderr: '',
            timedOut: false,
          };
        },
        display: { verb: 'TEAM' },
      });
      // create_agent_team_task 回执唤醒提示接缝（bg-wake §4.2）：透传账本（宿主闸①+harness 账本；
      // 闸②恒满足——lead 分派运行在主链）
      for (const t of makeTaskBoardTools(this.taskboard, this.agentTeams, opts.onEvent, this.tasks)) this.tools.register(t);
      // send_agent_team_message 主链面注册（T2 双面之一,随 taskboard 工具后）:leader→teammate 定向;不入
      // TASKBOARD_TOOL_NAMES（裁定:teammate 派生面也要有,leader-only 剔除表不适用——两面各注册各的注入器）;
      // leader 投递轨 = 事件即时呈现 + FileInbox 落档（Ruling 3）
      this.tools.register(makeSendMessageTool({
        inbox: this.inbox,
        ...(opts.onEvent ? { onEvent: opts.onEvent } : {}),
        knownRecipients: () => this.team.aliveNames(),
        from: () => LEADER_RECIPIENT,
        recipientTeamId: (name) => this.team.teamIdOf(name),
        // 外部成员禁收消息闸(spec §4.5):收件人 teammate 实例经注册表解析,isExternal 点名拒
        recipientTeammate: (name) => this.team.get(name),
        // 限流闸透传：leader 面豁免在 message-tools 内判——主 agent 协调当前
        // 执行体恒不限流,闸单实例两面共享与 teammate 面同账本（键含队 id 不串账）
        rateGuard: this.teamMsgRateGuard,
      }));
    }
    // P7:稳定段观测面装配口径缓存(outputStyle 是 run 级常量)——harness.stableSegment 与 reactor
    // 构造行同源,不引入第二份 deps 面;kind 同口径缓存(sunx 提示词面)
    this.stableOutputStyle = opts.outputStyle;
    this.stableKind = opts.kind;
    // imageHistoryLimit（spec §3.2 settings 键接线）：装配期两级解析一次（0-50 整数，非法/缺省回 3），
    // 注入单发 Reactor 并经只读面暴露给 LoopDeps 装配点（loop 主链 Reactor 同源消费）；告警走 selfcheck 面
    const imageHistory = resolveImageHistoryLimit(base);
    this.imageHistoryLimit = imageHistory.value;
    this.imageHistoryWarningList = imageHistory.warnings;
    this.reactor = new Reactor({
      registry: this.tools,
      safety: this.safety,
      context: this.context,
      model: this.model,
      root: base,
      // 活动根接缝（路线一）：workDir 行静态化后仅喂轮边界
      // 环境事实巡检（翻转→链尾 env 行尾追,前缀缓存零重写）;与 exec cwd / glob 锚同源（safety 单点）
      activeRoot: () => this.safety.activeRoot,
      // 数据域事实行：workspace+data 双地址+内容清单进稳定段（channels 域缺席）
      ...(this.segmentDataDir !== undefined ? { dataDir: this.segmentDataDir } : {}),
      // 命令 shell 完整路径事实行（稳定段会话级冻结）
      ...(this.segmentShell !== undefined ? { shell: this.segmentShell } : {}),
      ledger,
      runner: this.runner,
      imageHistoryLimit: imageHistory.value,
      ...(opts.onEvent ? { onEvent: opts.onEvent } : {}),
      ...(opts.outputStyle ? { outputStyle: opts.outputStyle } : {}),
      // 会话形态分叉（sunx 提示词面）：单发 Reactor 稳定段带 kind；loop 内 Reactor 的
      // 同源透传在装配根（createKernelRuntime LoopDeps，后续 serve 生命周期任务接线）——本点只接 harness 面
      ...(opts.kind ? { kind: opts.kind } : {}),
      ...(opts.promote !== undefined ? { promote: opts.promote } : {}),
      // 运行中穿插（对标 CC queued messages）：步边界 drain 单点；未消费行由会话层收口兜底补跑
      steer: () => this.steerSource(),
      // 沉淀双钩子零等待入队（规格 §3.1/§3.5 D2）：收口同步路径不再 await 模型调用；开关判门在管线内逐项求值
      ...this.settleHooks,
    });
    this.ledger = ledger;
  }

  /** sunx 编排专属工具面注册钩（SESSION_FACE_PROFILES.sunx.register 消费,构造期末段调用）：
   *  dispatch_task（只分派一次性子智能体；「删掉 target 参数与 team 通道」——
   *  团队工作走 team 工具）+ task_status 恒窥视 + 定时调度两件（宿主 TimerController arm 缝注入，
   *  接缝缺省（测试直构）执行期 NOT_SUPPORTED 确定降级）。仅 sunx 档案消费——standard 装配零注册 */
  registerOrchestrationTools(): void {
    this.tools.register({
      ...makeDispatchTool(this.runner),
      display: { verb: 'DISPATCH' },
    });
    this.tools.register({
      ...makeTaskStatusTool(this.tasks, this.schedulesFor !== undefined ? () => this.schedulesFor!(this.harnessBase) : undefined),
      display: { verb: 'TASK_STATUS' },
    });
    const scheduleArm: ScheduleArmSeam | undefined = this.scheduleArmOpt !== undefined ? { arm: this.scheduleArmOpt.arm } : undefined;
    this.tools.register({ ...makeScheduleWakeupTool(scheduleArm), display: { verb: 'SCHEDULE' } });
    this.tools.register({ ...makeScheduleTaskTool(scheduleArm), display: { verb: 'SCHEDULE_TASK' } });
    // 跨 Sunx 对等消息两件：恒注册（白名单精确集合不变量）——接缝缺席
    // （TUI/CLI 直构）执行期 NOT_SUPPORTED 确定降级（schedule_* 先例）
    this.tools.register({ ...makeListSunxPeersTool(this.sunxPeersOpt), display: { verb: 'SUNX_PEERS' } });
    this.tools.register({ ...makeSendSunxMessagesTool(this.sunxPeersOpt), display: { verb: 'SUNX_SEND' } });
  }

  /**
   * 会话团队收养（与 tasks.adoptLedger 同拍）：journalId 稳定身份下把注册表/板/inbox/位点
   * 切到 `<dataDir>/teams/<journalId>/`。同键幂等。
   * 未绑定→首绑：内存已有队/板且盘空则回流落盘（铸造略晚于首笔 create_agent_team 的窄窗）。
   * 已绑会话切换：停清成员、不回流，按目标 journal 盘面装载（新会话空板）。
   * 不读旧工作区级 `teams/` 根——零兼容。
   */
  adoptSessionTeams(journalId: string): void {
    if (journalId.length === 0) return;
    if (this.teamsBoundJournalId === journalId) return;
    const wasUnbound = this.teamsBoundJournalId === undefined;
    if (!wasUnbound) this.team.clear();
    const root = sessionTeamsRoot(this.dataDir, journalId);
    const regStore = new AgentTeamRegistryStore(root);
    const priorTeams = this.agentTeams.list();
    if (wasUnbound && priorTeams.length > 0 && regStore.load().length === 0) regStore.save(priorTeams);
    this.agentTeams.adopt(regStore);

    const boardStore = new TeamStore(path.join(root, 'main'));
    const diskSnap = boardStore.load();
    const diskEmpty = Object.keys(diskSnap.tasks).length === 0 && diskSnap.seq === 0;
    if (wasUnbound && diskEmpty && this.memoryBoardStore !== undefined) {
      for (const ev of this.memoryBoardStore.drainEvents()) boardStore.append(ev);
    }
    this.taskboard.adoptStore(boardStore);
    this.memoryBoardStore = undefined;
    this.inbox.adopt(path.join(root, 'main', 'inbox'));
    this.inboxCursors.adopt(path.join(root, 'inbox-cursors.json'));

    // 成员名册：首绑回流内存；切换/新进程按盘复原 Teammate（子会话抽象跨重启）
    const roster = new TeammateRosterStore(root);
    if (wasUnbound && this.memoryRoster.length > 0 && roster.load().length === 0) {
      roster.save(this.memoryRoster);
    }
    this.memoryRoster = [];
    this.rosterStore = roster;
    if (this.team.aliveNames().length === 0 && this.restoreTeammate !== undefined) {
      for (const rec of roster.load()) {
        if (this.agentTeams.get(rec.teamId) === undefined) continue;
        this.restoreTeammate(rec);
      }
    }

    this.teamsBoundJournalId = journalId;
  }

  /** 稳定段观测面（P7:出执行器命名空间）——/context 构成观测消费,与 Reactor chatRound 装配同一
   *  stableSegmentOf 单点(零第二拼装);生产/测试观测统一走此薄委托,不再借道 harness.reactor;
   *  kind 装配口径随行（sunx=身份槽替换+编排章程行尾随） */
  stableSegment(): string {
    return stableSegmentOf({
      ...(this.stableOutputStyle ? { outputStyle: this.stableOutputStyle } : {}),
      ...(this.stableKind ? { kind: this.stableKind } : {}),
      ...(this.segmentDataDir !== undefined ? { dataDir: this.segmentDataDir } : {}),
      ...(this.segmentShell !== undefined ? { shell: this.segmentShell } : {}),
      containers: entityContainersLineAssembled(),
      contextRoot: this.context.root,
    });
  }

  private permissionWarningList: string[] = [];

  /** permissions 装载告警（spec 5.2 单级形状非法跳过）；selfcheck 上屏 */
  permissionWarnings(): string[] {
    return [...this.permissionWarningList];
  }

  /** 渲染期图片历史半径（spec §3.2 settings 键 imageHistoryLimit 装配期解析值）：LoopDeps 装配点透传 loop 主链 Reactor */
  readonly imageHistoryLimit: number = DEFAULT_IMAGE_HISTORY_LIMIT;

  private imageHistoryWarningList: string[] = [];

  /** imageHistoryLimit 装载告警（settings 键形状非法回缺省）；selfcheck 上屏 */
  imageHistoryWarnings(): string[] {
    return [...this.imageHistoryWarningList];
  }

  /** /add-dir 运行期通道（spec 5.3）：realpath 归一后并入信任目录集 */
  addAdditionalDir(dir: string): { ok: boolean; message: string } {
    try {
      const abs = path.resolve(dir);
      if (!fs.existsSync(abs)) return { ok: false, message: abs };
      this.safety.addAdditionalDir(abs);
      return { ok: true, message: abs };
    } catch (error) {
      return { ok: false, message: error instanceof Error ? error.message : String(error) };
    }
  }

  /** /add-host 运行期通道（隔离路线 3 授权口）：trim 后非空且不含空白与 `/`（基本主机名形态，轻校验
   *  对齐 addAdditionalDir 深度）即并入链面附加主机集——hosts 回调现场求值，授权即时生效无需重启代理 */
  addAdditionalHost(host: string): { ok: boolean; message: string } {
    const normalized = host.trim();
    if (normalized === '' || /\s|\//.test(normalized)) return { ok: false, message: normalized };
    this.safety.addAdditionalHost(normalized);
    return { ok: true, message: normalized };
  }

  /** 活动根只读视图（worktree 会话；null=主工作区缺省态） */
  get activeRoot(): string | null {
    return this.safety.activeRoot;
  }

  /** 本地过滤代理句柄（网络出口策略装配面）：policy off/远程会话/启动失败恒 null；dispose 收口 */
  private netProxy: NetProxyHandle | null = null;

  /** 终态旗（dispose×启动回填竞态）：dispose 置位后，装配期 startNetProxy 的迟到的回填不再落端口箱
   *  （回填前查旗，新句柄直接 close——见构造期 .then 回填处） */
  private disposed = false;

  /** 运行时收口：置终态旗、关全部外置智能体会话、摘链面端口并关本地过滤代理（幂等——off/远程/已收口恒 no-op）。
   *  消费面：SessionRuntime.disposeRuntime（reset/teardown/close 共用内脏收口单点） */
  async dispose(): Promise<void> {
    this.disposed = true;
    await this.externalRunner.dispose();
    const proxy = this.netProxy;
    this.netProxy = null;
    this.safety.setNetworkProxyPort(null);
    if (proxy !== null) await proxy.close();
  }
}

