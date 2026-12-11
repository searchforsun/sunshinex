// 警告过滤必须首个 import（node:sqlite 实验横幅在 import 链内即发射）
import '../warning-filter';
import * as http from 'node:http';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { monitorEventLoopDelay } from 'node:perf_hooks';
import type { IntervalHistogram } from 'node:perf_hooks';
import { randomUuid } from '../ids';
import { ModelAdapter, parseEffort } from '../model/adapter';
import { handleTranscribeRequest } from './transcribe';
import type { Result } from '../result';
import type { SessionRuntime } from './session';
import type { ApprovalDecision, AskUserAnswer } from '../types';
import { listSessions, purgeSession, purgeSideJournals, sideJournalsOf, readSessionMeta, sessionsDir, writeSessionMeta } from "../session/journal";
import { listCommands } from './commands';
import { COMMAND_SUPPORT } from './session-commands';
import { listSunxPeers, deliverSunxPeerMessage } from './sunx-peers';
import { RateGuard } from '../rate-guard';
import { fanoutGroupSend, type GroupsFanoutIo } from './groups-fanout';
import {
  createGroup, deleteGroup, groupById, listGroupMembers,
  listGroupSummaries, prepareGroupSend, readRoom, renameGroup, searchRoom,
  groupDetailFingerprint, GroupDetailRevTracker,
} from './sunx-groups';
import { listChanges, changeContent, commitChanges, pushChanges, restoreChange, gitStatusMap, gitBranches, branchDiffStat, createBranch, checkoutBranch, commitAndCheckout, stageChanges, unstageChanges, discardUnstaged, workspaceFiles, fetchRemoteBranches } from './session-changes';
import { restoreTurnFile, turnDiffContent } from './turn-changes';
import { removeWorktreeForSession } from '../harness/worktree';
import { ModelSwitcher } from '../model/catalog';
import { loadProviders } from '../config/providers';
import { daemonStateRoot, projectsRoot, resolveDataDir, sunxContainerDir, sunxDomainDir } from '../config/data-dir';
import {
  applySettings,
  getSelfFilledSlots,
  loadGlobalSettings,
  loadProjectSettings,
  resetSelfFilledSlots,
} from '../config/settings';
import { PtyManager } from './pty';
import { saveReplay } from './pty-replay-store';
import { ConfigWatcher } from '../catalog/watch';
import { setOnCatalogWrite } from '../catalog/io';
import { userConfigDir } from '../config/env';
import { fetchWebMeta } from './web-meta';
import * as configHandlers from './config-handlers';
import type { ConfigHandlerIo } from './config-handlers';
import { findJournalOwner, findSunxJournalOwner, findChannelsJournalOwner, validSessionId } from './session-handlers';
import * as sessionHandlers from './session-handlers';
import * as editorsHandlers from './editors-handlers';
import type { SessionHandlerIo } from './session-handlers';
import * as fileHandlers from './file-handlers';
import * as workspaceHandlers from './workspace-handlers';
import type { WorkspaceHandlerIo } from './workspace-handlers';
import * as ptyHandlers from './pty-handlers';
import type { PtyHandlerIo } from './pty-handlers';
import type { FileHandlerIo } from './file-handlers';
import * as lifecycle from './session-lifecycle';
import type { CreateSessionOpts, SessionLifecycleIo } from './session-lifecycle';
import { ScheduleStore, schedulesFile } from './schedules/store';
import { ScheduleEngine } from './schedules/engine';
import { ScheduleExecutor } from './schedules/executor';
import { validateDraft } from './schedules/model';
import type { ScheduleCreateSeam } from '../harness/tools/schedule-create-tool';
import * as scheduleHandlers from './schedules/handlers';
import type { SchedulesHandlerIo } from './schedules/handlers';
import { readRetentionState, resolveRetentionDays, RetentionSweeper } from './retention';
import { cacheStatus, clearCacheCategories } from './cache-inventory';
import { handleCacheClear, handleCacheStatus } from './cache-handlers';
import type { CacheHandlerIo } from './cache-handlers';
import { WsHub } from './daemon-ws';
import { startBuiltinFacade } from './cdp-facade';
import { purgeBrowserState, reapBuiltinBrowsers as reapBuiltinBrowsersHost, sweepOrphanBrowserState } from './builtin-browser';
import { ChannelsEngine } from './channels/engine';
import { ChannelsBindingsStore, channelsBindingsFile } from './channels/store';
import * as channelsHandlers from './channels/handlers';
import type { ChannelsHandlerIo } from './channels/handlers';
import type { ChannelConfig } from './channels/model';
import { loadChannels } from '../config/channels';
import {
  GUI_ASSETS_HINT,
  MAX_PREVIEW_BYTES,
  readStaticAsset,
} from './daemon-static';
import {
  urlOf,
  LOOPBACK_HOST,
  type DaemonFrame,
} from './daemon-wire';
import { ExposeManager, isTunnelRequest, loadExposeState, verifyExposeToken } from './expose';
import type { SpawnFn } from './expose';
import { authorizeTunnelRequest, exposeRoutes, phoneConnected, type ExposeHandlerIo } from './expose-handlers';
import { HostStore, remoteHostsFile } from './remote/host-store';
import { ConnectionPool } from './remote/connection-pool';
import { createLauncher } from './remote/launcher';
import type { RemoteBackendPool } from './remote/backend-factory';
import * as remoteHandlers from './remote/handlers';
import type { RemoteHostsHandlerIo } from './remote/handlers';
import { isRemoteRoot, parseRemoteRoot } from '../config/root-scheme';
import { setRemoteChannelEnsureResolver, setRemoteChannelResolver } from './remote-route';

export { LOOPBACK_HOST } from './daemon-wire';
// 壳装配序依赖(2026-10-23):桌面壳在 buildModel 前须跑 settings 链(全局 env 块=API key、
// projectsDir、language)——CLI serve 同序先例 cli/index.ts;不导出则壳侧模型适配器构造期读空 env
export { loadSettingsChain } from '../config/settings';
export type { ApprovalFrame, AskFrame, ResetFrame, ConfigChangedFrame, ExposeFrame, DaemonFrame } from './daemon-wire';

/** GUI daemon 构造面（G3 会话中心）：不再绑 root——daemon 持会话注册表，会话经 createSession(root)
 *  按需装配（--root CLI 参数降级为「启动即预选」，缺省空注册表启动）。model 与 CLI buildModel/TUI
 *  同源注入（三面同一 ModelAdapter 契约，daemon 级单例供各会话共享）；staticRoot 为 GUI 静态产物目录
 *  （G3 静态挂载），缺省 cwd 相对 dist-gui——serve 命令从仓库根跑即对，测试注入 tmp 路径保持 hermetic */
interface GuiDaemonOpts {
  model: ModelAdapter;
  staticRoot?: string;
  /** providers 装载根（与 assembleGuiModel 装配期同一根；配置热重载按它重读清单）——缺省 process.cwd() */
  providerRoot?: string;
  /** 定时任务档路径（终审 finding 7）：缺省 schedulesFile()（SUNSHINEX_DATA_DIR / ~/.sunshinex）。
   *  测试可注入临时文件，避免裸跑时读/补跑真实用户的 schedules.json */
  schedulesFile?: string;
  /** 通道 bindings 档路径（channels Task 8）：缺省 channelsBindingsFile()（SUNSHINEX_DATA_DIR /
   *  ~/.sunshinex）。测试注入临时文件——构造器处裸跑警示注释同 schedulesFile */
  channelsBindingsFile?: string;
  /** 通道配置注入（channels Task 8 测试面）：在场则引擎调和用此快照（configs 单一事实源），
   *  缺省 start() 调和时读全局档 channels 键（loadChannels） */
  channelsConfigs?: ChannelConfig[];
  /** expose spawn 注入（Task 4 测试面）：透传 ExposeManager deps.spawn——测试注入 fake 不真拉
   *  cloudflared；缺省 undefined=nodeSpawn 真实拉起（vendor 内嵌唯一路径，未命中 PATH 字面兜底） */
  exposeSpawn?: SpawnFn;
  /** 远程主机档案档路径（Task 6）：缺省 remoteHostsFile()（~/.sunshinex/remote-hosts.json）。
   *  测试注入临时档——schedulesFile 同款裸跑警示（HostStore 构造期读档） */
  remoteHostsFile?: string;
  /** 远程主机档案实例注入（Task 7,WorkspaceRow hostName 查档/注册面 enabled 门消费）:测试注假池
   *  时不建档案(T6「假池不读档案」语义保留),需 hostName 断言的测试经本缝注入临时档 HostStore */
  remoteHostStore?: HostStore;
  /** 远程连接池注入（Task 6 测试面）：测试注入假池（RemoteBackendPool 结构面+close）短路真池
   *  （不建 HostStore 不真连 ssh2）；缺省=真池（HostStore + launcher 装配:部署→拉起→协议握手） */
  remotePool?: RemoteBackendPool & { close(): void };
  /** 远程 server bundle 目录（Task 6,launcher 消费）：缺省 <cwd>/dist-remote（staticRoot 同款
   *  cwd 相对先例）；测试指向临时目录 */
  remoteBundleDir?: string;
}

/** start 入参：port 缺省 0（临时端口，返回实际监听值）；token 缺省随机 24 字节 hex（规格 §4.3） */
interface GuiDaemonStartOpts {
  port?: number;
  token?: string;
}

/** start 回执：port 为实际监听端口；close 与 GuiDaemon.close 同一幂等收口 */
interface GuiDaemonHandle {
  port: number;
  /** undefined = 免鉴权档(G10:本地 serve 缺省);显式 --token 启用时为该值 */
  token: string | undefined;
  close(): Promise<void>;
}

/** 旁车 fork/ask 一次性调用墙钟上限：旁车与主链长任务预算解耦，到点 abort 收口（fork 问询面唯一消费） */
/** GET /workspaces 行（T2 工作区注册表）：slug=projectsRoot 下工作区目录名；root 经 createSession
 *  落档的 `<dataDir>/workspace.json` 反解——历史工作区（TUI 时代档）无此档 → root undefined（前端
 *  不可 attach，仅统计展示）；mtime=dataDir mtime；sessionCount=sessions 目录 jsonl 数（缺目录=0） */
export interface WorkspaceRow {
  root?: string;
  slug: string;
  mtime: number;
  sessionCount: number;
  /** 注册目录创建时刻(birthtimeMs;2026-10-31 项目排序「创建时间」维度;旧档/平台不支持=可缺省) */
  createdAt?: number;
  /** 工作区形态(Task 7,spec §3):root 谓词推导——`ssh://` 形态=remote;本地=local;无档历史行
   *  (root 缺省,不可 attach)本字段缺省不参与形态分组。可选字段=响应形状向后兼容(旧 GUI 忽略) */
  kind?: 'local' | 'remote';
  /** remote 行:主机 id(root URI 拆解)与显示名(HostStore 档案查;缺档/已删主机=空串,行仍出列
   *  ——降级可见,GUI 侧按 hostName 空串自行渲染「主机已删」占位) */
  hostId?: string;
  hostName?: string;
  /** 项目显示名别名(2026-12-06 项目选择器 rename 面,纯显示层):workspace.json name 键透出——
   *  缺省=无别名(GUI 回退 basename 显示);slug/root/路径/数据档全不动 */
  name?: string;
  /** 移除(隐藏)标记(2026-12-08 用户裁定「移除项目不影响项目选择下拉框」):行在隐藏档→true;
   *  侧栏项目组渲染层滤除,下拉/选择器照常可见(服务端不再滤除) */
  hidden?: boolean;
}


/** JSON body 上限（1MB）：防无界 body 撑爆 daemon 内存；超限即断连收口 */
const MAX_BODY_BYTES = 1024 * 1024;

/** expose 档目录（Task 3 隧道强制鉴权）：daemon 级数据目录单点——与 schedulesFile()/channelsBindingsFile()
 *  同源（SUNSHINEX_DATA_DIR 直指 / ~/.sunshinex），expose-state.json 落位处（loadExposeState/saveExposeState
 *  同参消费；Task 4 ExposeManager 构造同此目录） */
function exposeStateDir(): string {
  return daemonStateRoot();
}


/** 路由表条目：path 支持 `:name` 段参数（会话维端点 /session/:id/*）；auth 恒验除 healthz */
interface Route {
  method: string;
  path: string;
  auth: boolean;
  run: (req: http.IncomingMessage, res: http.ServerResponse, params: Record<string, string>) => Promise<void>;
}

/** 多源多模型装配单点（2026-10-23 桌面「默认模型/无法选模型」根因修复）：settings providers 键
 *  展开为 ModelSwitcher——CLI serve 与桌面壳共用本工厂。同束结构性排除跨束 instanceof 坑：
 *  壳形态 GuiDaemon 在 daemon.cjs、buildModel 在 runtime.cjs,两束各有一份 ModelSwitcher 类,
 *  壳侧 `new (外部目录 ModelSwitcher)` 过不了 daemon 束的 `instanceof ModelSwitcher` 注入闸
 *  （modelSwitcher 恒 null → /model 恒 {choices:[]}）;工厂与本文件同类 → instanceof 恒真。
 *  2026-10-28 spec §15 散键退役裁定：explicitDefault 档退役——providers 列表唯一事实源,
 *  choices 非空恒切首个源模型 choices[0]（默认模型 = 第一个 provider 的第一个 model）,
 *  SUNSHINEX_MODEL env 只喂 default 内芯（无 providers 的单模型形态,buildModel env 读取保留）;
 *  effort 缺省随装配注入各源内芯;providers warnings 原样透出（调用方 i18n 打印）。 */
export function assembleGuiModel(
  model: ModelAdapter,
  providerRoot: string,
  flags?: Record<string, string | boolean | string[]>,
): { model: ModelSwitcher; warnings: string[] } {
  const providers = loadProviders(providerRoot);
  const effortDef = parseEffort(typeof flags?.effort === 'string' ? flags.effort : undefined) ?? parseEffort(process.env.SUNSHINEX_REASONING_EFFORT);
  const sw = new ModelSwitcher({
    choices: providers.choices,
    default: model,
    ...(effortDef ? { reasoningEffort: effortDef } : {}),
  });
  if (providers.choices.length > 0) sw.switchTo(providers.choices[0]!.id);
  return { model: sw, warnings: providers.warnings };
}

/**
 * GUI daemon 核心（spec §3/§7 会话中心）：HTTP 控制面 + WS 事件面 + 会话注册表。每会话一个
 * SessionRuntime（按 root 独立装配 createRuntime——独立泵/影子投影/转录/run 票据），daemon 持
 * 全局面：seq 计数（T1 裁定：全局单调而非每会话——跨会话帧不重号，客户端按 sessionId 过滤后仍是
 * 严格递增流）、WS 连接面、激活会话指针。HTTP 面：healthz 免鉴权 + 会话维端点（/session/:id/*）
 * 与裸端点（/submit 等四件 = 激活会话别名，G2 gui 面渐进迁移不破，v1.x 移除）经 Bearer token 鉴权
 * （§4.3：仅回环 + token；远程暴露由 ExposeManager 承载——bind 回环仍是鉴权面的第一道，隧道侧另走
 * 长期 token+单消费槽 cookie）。WS 事件面：onEvent 单点泵入 → 帧挂 sessionId
 * 广播全部连接 + 各会话 512 环形缓冲，连接建立即补发全部会话缓冲（会话序 s1..sN，各内缓冲序——
 * T1 裁定：全部会话，客户端按 sessionId 过滤）；升级同走 Bearer 头鉴权。
 */
/** 挂起 pid 进程盐（2026-11-28 十一轮「双发 ask 只出一张卡」；2026-12-08 统一随机单点 randomUuid）：
 *  pid 跨重启不撞号——GUI 挂起帧按 pid 幂等去重,裸序号重启从头编会被旧代次残留误判为重发丢弃 */
const pidSalt = randomUuid();

export class GuiDaemon {
  private readonly model: ModelAdapter;
  private readonly sessions = new Map<string, SessionRuntime>();
  /** seq 泵计数（G3 seq 协议 + T1 全局裁定）：计数在先帧在后（首帧 seq=1），跨会话全局单调不重置——
   *  各会话 snapshot.lastSeq 同一计数器分配故各自单调 */
  private seqCounter = 0;
  /** 激活会话（spec §7 Ruling 1）：最近 create/attach 的会话；裸端点挂它。UI 切换 =
   *  纯前端状态，不改 daemon active（协议兼容层概念，不是 UI 状态） */
  private active?: string;
  private server?: http.Server;
  /** 幂等收口：首调落链，后续调用复用同一 Promise（close 链只走一遍） */
  private closePromise?: Promise<void>;
  /** GUI 静态产物根（G3）：opts 注入，缺省 cwd 相对 dist-gui */
  private readonly staticRoot: string;
  /** 静态面探测结果（start 时一次缓存）：index.html 在场才挂静态，缺场保持 API-only（404 hint 原样） */
  private staticReady = false;
  /** 挂起 id 铸造计数（P6 §4：表下沉会话后 daemon 只留 pid 单调铸造——跨会话全局唯一的回执寻址键;
   *  guard 的 ap-N 是会话内序会撞,全局唯一由本单点保证） */
  private pendingSeq = 0;
  /** pty 面（G8b T3）：daemon 持 manager（serve 分层——session.ts 不引 pty，会话回收由 daemon
   *  在 delete/teardown 两处 killAllFor 插杀）；ptyId 铸造 `pty-<启动段>-<n>` 永不复用（防同 id 新会话
   *  撞旧缓冲/双连的竞态——T2 缓议裁定）。启动段=每次 daemon 启动随机:GUI 盘档持有旧 ptyId 跨重启,
   *  纯进程内序号重启归零即撞上新进程的活 pty(连错壳)、落盘回放档也被同号覆盖 */
  private readonly ptyManager = new PtyManager();
  private ptySeq = 0;
  private readonly ptyBoot = randomUuid(); // 统一随机单点(2026-12-08):旧 3 字节 hex 退役,pty-<boot>-<n> 模板不变
  /** 回放周期落盘(5s,只写有变化的条目):落盘原只在 teardown 尾段——壳关闭有界等待 5s 常截断,
   *  强杀/崩溃则全丢,重启后终端回不到原屏。lastSaved 记每条上次落盘文本,未变不写 */
  private ptyPersistTimer: ReturnType<typeof setInterval> | undefined;
  private readonly ptyLastSaved = new Map<string, string>();
  /** WS 传输域 hub（daemon-ws 单点，2026-10-27 技术债轮 D31 骨架域续批外提）：连接生命周期/
   *  batch 合帧窗/保活心跳/pty 专用连接/泵广播面,传输状态归 hub 私有;teardown 步 1 经 hub.close */
  private readonly wsHub = new WsHub({
    sessions: this.sessions,
    ptyManager: this.ptyManager,
    isClosing: () => this.closePromise !== undefined,
    // 隧道 WS 升级 cookie 校验（Task 4）：闭包读内存 token（鉴权热路径零文件 IO）——语义与
    // authorizeHttp 隧道分支同源（cookieTokenOf 单点解析 + verifyExposeToken 恒时验证）
    exposeVerify: (ck) => this.exposeToken !== undefined && ck !== undefined && verifyExposeToken(ck, this.exposeToken),
    // 单消费槽校验（反馈轮 2026-11-29）：闭包读内存槽位——consumer 在场且与槽位相等；槽位 undefined
    // （尚无 exchange/已被 expire 清）= 一切隧道升级拒（与 authorizeHttp 隧道分支同源）
    exposeConsumerOk: (consumer) => consumer !== undefined && this.exposeConsumer !== undefined && consumer === this.exposeConsumer,
    // 消费端 WS 接入/退场真值广播（D119 批3）：phoneConnected 字段语义=「有消费端身份且 WS 存活」
    // ——连接两态迁移时点各出一帧照实广播（此前 exchange 时点写死 true 与语义不符；桌面/手机弹窗
    // 由此在握手窗口内回绿/翻灰，不再靠字面值占位）
    onConsumerConnected: () => this.wsHub.broadcastFrame({ kind: 'expose', snapshot: this.expose.snapshot(), phoneConnected: phoneConnected(this.exposeHandlerIo) }),
    onConsumerDisconnected: () => this.wsHub.broadcastFrame({ kind: 'expose', snapshot: this.expose.snapshot(), phoneConnected: phoneConnected(this.exposeHandlerIo) }),
  });
  /** 配置变更监听（任务14：双向实时同步的「外部编辑感知」半边）——daemon 持单例；start 时挂全局
   *  目录 + onChange→config-changed 帧广播，会话打开/关闭随 lifecycleIo 挂/拆项目监听；写回环抑制
   *  与内部写直发经 onCatalogWrite 钩子装配（suppress 丢 watcher 回声、broadcast 承担帧下行，两路
   *  合一：外部编辑走 watcher、内部写走直发，同键不双发；project 写通知另担补监听——见 start 注）。
   *  句柄面：start 开、teardown 收 */
  private readonly watcher = new ConfigWatcher();
  /** M2 内置浏览器融合面(壳内 CDP facade,只暴露侧栏 webview):electron 在场才启,纯 node 降级 */
  private builtinFacade: { facade: import('./cdp-facade').BuiltinFacade; ws: string } | undefined;
  private builtinMetaTimer: ReturnType<typeof setInterval> | undefined;
  private readonly providerRoot: string;
  /** 定时任务（2026-11-20）：store/engine/executor 单例；引擎 start/stop 随 daemon 生命周期 */
  private readonly scheduleStore: ScheduleStore;
  private readonly scheduleExecutor: ScheduleExecutor;
  private readonly scheduleEngine: ScheduleEngine;
  /** 对等消息发送限流闸（2026-12-07 用户裁定）：daemon 单实例（键=发送方 journalId 滑动窗） */
  private readonly peerRateGuard: RateGuard;
  /** 通道引擎（2026-11-21 channels Task 8）：router/projector/适配器装配单点，start/stop 随 daemon
   *  生命周期；public readonly 供测试（mockAdapter 注入面）与后续 handlers（GET /channels/* 端点）消费 */
  readonly channelsEngine: ChannelsEngine;
  /** 通道 bindings 运行时档（channels Task 8）：engine 持引用读写（router 绑定三态/projector 反解），
   *  daemon 只管档路径注入与生命周期 */
  private readonly channelsBindings: ChannelsBindingsStore;
  /** 归档保留期清扫器（2026-11-21）：start 布防/teardown 摘除；undefined=未布防（直构 daemon 未 start 的测试面可缺） */
  private retentionSweeper: RetentionSweeper | undefined;
  /** expose token 内存持有（Task 3 隧道强制鉴权）：ctor 从 expose-state.json 读入一次——鉴权热路径
   *  零文件 IO；undefined=未启用过（本机免鉴权语义不变，但隧道流量仍 401——判别钉）。写入面同步
   *  （ExposeManager 挂接 enable/refresh 回写本字段）为 Task 4 面，本任务以 reloadExposeState 热载 */
  private exposeToken: string | undefined;
  /** 隧道单消费槽（反馈轮 2026-11-29）：当前消费端 id（/auth/exchange 成功即接管槽位）。内存单槽
   *  不持久——enable 重生/disable/token 轮换一律经 expireExposeConsumers 清槽踢线，所有消费端须持
   *  新链接重新 exchange（「打开的地方要唯一，一个链接同时只允许一个消费端」）；daemon 重启自然清零
   *  （内存字段） */
  private exposeConsumer: string | undefined;
  /** 远程暴露管理器（Task 4 挂接）：ctor 构造（spawn 可注入），start() listen 后 setPort 回填实际
   *  端口 + restore()（持久态 enabled 自动拉起隧道）。鉴权面 token 同步单点=expose 变更型路由
   *  handler（enable/refresh 各在变更后 reloadExposeState）——refreshToken 换 token 不经状态迁移、
   *  onChange 不触发，故不选 onChange 作同步单点；onChange 只承担 ExposeFrame 广播（ctor 内接线） */
  private readonly expose: ExposeManager;
  /** 远程连接池（Task 6,spec §4):每 hostId 单 ssh2 Client+RemoteChannel(exec 三方法走协议帧)——
   *  会话创建链经 lifecycleIo.remotePool → backendForRoot 解析 SshBackend 注入 Harness;引用计数
   *  接线(ensure/release 挂会话生死)归 serve 路由任务,当前连接随 daemon 生命周期存活 */
  private readonly remotePool: RemoteBackendPool & { close(): void };
  /** 远程主机档案单例(Task 7):注册面 enabled 门与 WorkspaceRow hostName 查档共用;真池路径与池
   *  共享同一实例(池按 id 寻档连接),测试注假池且未注 remoteHostStore 时缺省 undefined(T6「假池
   *  不读档案」语义保留)——hostName 查档降级空串,行仍出列 */
  private readonly remoteHosts: HostStore | undefined;

  constructor(opts: GuiDaemonOpts) {
    // 4C-3 探针收编：SUNSHINEX_PERF_PROBE=1 时启动事件循环延迟采样（字段初始化面建对象，
    // 此处仅 enable——未开环境变量无对象可启，零开销）
    this.perfDelay?.enable();
    // expose token 读档（Task 3）：档缺失/损坏=undefined 不击穿启动（坏档语义等同未启用）；鉴权面见 authorizeHttp
    this.exposeToken = this.readExposeToken();
    // expose 管理器（Task 4）：spawn 注入面（测试 fake 不真连）+ 数据目录与鉴权面同源 exposeStateDir()
    // （expose-state.json 单一事实源）；端口 ctor 时点未定（start 临时端口）占位 0，start() listen 后回填
    this.expose = new ExposeManager({
      dataDir: exposeStateDir(),
      port: 0,
      spawn: opts.exposeSpawn,
      log: (m) => console.log(`[expose] ${m}`),
    });
    // 状态迁移→ExposeFrame 广播（Task 4）：WS 全连接直发（无 seq 状态通知，不进环形缓冲——断线窗口
    // 由重连后 GET /expose/status 即读自愈，同 config-changed 帧语义）；不经 frameSubscribers
    // （进程内订阅 seam 面向会话/通道帧，隧道状态通知无进程内消费面）
    this.expose.onChange((snapshot) =>
      this.wsHub.broadcastFrame({ kind: 'expose', snapshot, phoneConnected: phoneConnected(this.exposeHandlerIo) }));
    // 远程连接池（Task 6,spec §4/§7 daemon 网关共存):真池=HostStore(档案注入缝,裸跑警示同
    // schedulesFile)+launcher(部署器 ensureDeployed→bash -lc 拉起 server.cjs→协议握手——launcher.ts);
    // 测试注假池短路真池装配(不读档案不真连;Task 7 起可另注 remoteHostStore 供 hostName 查档)。
    // 池生命周期=daemon(start 后在场,teardown close 收口)
    const hosts = opts.remoteHostStore ?? (opts.remotePool !== undefined ? undefined : new HostStore(opts.remoteHostsFile ?? remoteHostsFile()));
    this.remoteHosts = hosts;
    this.remotePool = opts.remotePool ?? new ConnectionPool(
      hosts!, // 真池分支(缺 opts.remotePool)此刻档案必已建——上行的 undefined 分支只在假池时触达
      // bundleDir 透传(2026-12-07 安装包实测「安装根 dist-remote 缺失」三修根因):缺省**不落
      // CWD 兜底**——显式值会整体旁路 launcher 候选链(模块锚/resources 平铺/resourcesPath/
      // CWD 四候选),打包应用 CWD 恒=安装目录 → 恒指安装根(重装即清)→ 恒报缺失;undefined 时
      // 由 launcher.ts 候选链自决(链尾自带 CWD 兜底),opts.remoteBundleDir 仅测试/显式覆盖用。
      // onHostEvent=远程 node 自动安装初始化进度帧(remote-hosts 直发,GUI 状态点 hover 可见)
      {
        launcher: createLauncher({ bundleDir: opts.remoteBundleDir }),
        onHostEvent: () => this.broadcastFrame({ kind: 'config-changed', resource: 'remote-hosts', scope: 'global', root: null }),
      },
    );
    // 启动自动重连(2026-12-07 用户裁定「重启时自动触发重连,不要等报错」):daemon 起池即对全部
    // enabled 主机 fire-and-forget ensure——状态点随连接落定自翻(ready 绿/error 红带最近错误),
    // 会话/工具链首用即热通道;失败不阻塞启动(dot 呈 ⨯,hover 见原因)。仅自建真池生效(测试注入
    // 假池不触发,refs 记账面零扰动);无 ensure 静默跳过
    if (opts.remotePool === undefined && hosts !== undefined && typeof this.remotePool.ensure === 'function') {
      for (const h of hosts.list().filter((x) => x.enabled)) {
        void this.remotePool.ensure(h.id).catch(() => { /* 状态点如实呈 error,不阻塞 daemon 启动 */ });
      }
    }
    // Task 9 路由判定单点注入:serve 文件/git 全族(remote-route.remoteChannelOf)经本闭包取池
    // ready 通道(channelIfReady 同步取值,沿 T7 io 访问器先例——handlers 不 import pool 单例);
    // 畸形 URI 解析失败回 undefined → 调用面走本地降级(会话装配期已校验,生产不应触达)
    setRemoteChannelResolver((root) => {
      try {
        return this.remotePool.channelIfReady(parseRemoteRoot(root).hostId);
      } catch {
        return undefined;
      }
    });
    // 读面按需建连（2026-12-10 用户实测「一重启远程文件都不可达，切换会话才显示」根修）：文件
    // 页签恢复先于 SSH 自动重连落成——旧行为 sync 取不到 ready 通道就按本地路径处理 ssh:// root，
    // 首读必 404 且无重试。读面（file/tree）改为等 ensure 落成：启动自动重连在飞时直接并流，
    // 未起则按需重连，连接生效即首帧返回内容。ensure 的一次性引用即刻归还（生产 idleCloseMs=0
    // 常连，零副作用；保证测试小闲置窗语义不被读面污染）
    setRemoteChannelEnsureResolver(async (root) => {
      try {
        const { hostId } = parseRemoteRoot(root);
        const ready = this.remotePool.channelIfReady(hostId);
        if (ready !== undefined) return ready;
        if (this.remotePool.ensure === undefined) return undefined;
        const ch = await this.remotePool.ensure(hostId);
        this.remotePool.release?.(hostId);
        return ch;
      } catch {
        return undefined;
      }
    });
    // Task 10 pty 远程分支注入:cwd=ssh:// 形态的终端经池 ready 通道 openPty(未连接 throw 中文错
    // →allocPty 400;路径取 URI path 段,§3 裁定 daemon 不对远程路径跑本地 path API)。App 级终端
    // v1 仅本地(pty-handlers 400 拒),本工厂只服务会话维终端页签
    this.ptyManager.setRemotePtyFactory(async (cwd, dims) => {
      const { hostId, path: remotePath } = parseRemoteRoot(cwd);
      // 惰性重连(2026-12-07 用户裁定「断连不拦,远程面提示」):ready 通道优先,未连走 ensure
      // 按需重连(启动自动重连漏掉/中途断开的场景);真不可达=归一化连接错误透出
      const ch = this.remotePool.channelIfReady(hostId) ?? (this.remotePool.ensure !== undefined
        ? await this.remotePool.ensure(hostId)
        : undefined);
      if (ch === undefined) {
        throw new Error(`远程终端通道不可用(${hostId}):远程已断开且当前连接池不支持按需重连`);
      }
      return ch.openPty({ cwd: remotePath, cols: dims.cols, rows: dims.rows });
    });
    this.staticRoot = opts.staticRoot ?? path.resolve('dist-gui');
    this.model = opts.model;
    this.providerRoot = opts.providerRoot ?? process.cwd();
    // 定时任务档：缺省落 daemon 数据目录（schedulesFile 读 SUNSHINEX_DATA_DIR，未设回落 ~/.sunshinex）。
    // **裸跑测试警示**：直接 `node --test dist/serve/...` 而未预载 scripts/test-env.cjs 时，
    // 这里会读真实用户档，且 start() 对逾期任务补跑（真模型、真会话）——裸跑必须
    // `--require scripts/test-env.cjs`（批量走测试 runner 已自动注入），或用 opts.schedulesFile 注入临时档。
    this.scheduleStore = new ScheduleStore(opts.schedulesFile ?? schedulesFile());
    // 对等消息发送限流闸（2026-12-07 用户裁定「成员互发要加上限流和循环检测」+「限流后,可以发送
    // 给用户或者群主」）：daemon 单实例跨会话聚合（键=发送方 journalId），缺省 60s/5 条；仅拦实例间
    // 互发——群主房间通道（grp_）与用户会话回复是止损汇报面，恒不限流
    this.peerRateGuard = new RateGuard();
    this.scheduleExecutor = new ScheduleExecutor({
      // 通道绑定会话复用（2026-11-25 用户裁定②「定时/唤醒落最新会话,sunx 只有一个活的」）：
      // 同根+通道绑定+在座的会话即触发目标（闲=新轮,忙=排队）——不另建席
      reuseChannelSession: (root) => {
        for (const [, sess] of this.sessions.entries()) {
          if (sess.channelMeta === undefined || sess.root !== root) continue;
          const bound = [...this.channelsBindings.all()].some((b) => b.sessionId === sess.id);
          if (bound) return sess;
        }
        return undefined;
      },
      // SUNX 目标（2026-11-21 用户裁定「指令落点三种」）：在座即返；离座按 journal 复活
      // （activate:false——定时执行不抢用户当前页）
      sunxTargetSession: (journalId) => {
        const live = this.runtimeByJournal(journalId);
        if (live !== undefined) return live;
        try {
          const r = this.attachSunxRuntime(journalId, { activate: false });
          if (!r.ok) return undefined;
          return this.sessions.get(r.value.sessionId);
        } catch {
          return undefined;
        }
      },
      // 通道目标：按 binding key 取该聊天会话；在座直接用，离座按绑定 journal 复活（不新建聊天）
      channelTargetSession: (channelId, chatId) => {
        const binding = this.channelsBindings.get(`${channelId}:${chatId}`);
        if (binding === undefined) return undefined;
        const live = this.sessions.get(binding.sessionId);
        if (live !== undefined) return live;
        const jid = binding.journalId;
        if (jid === undefined) return undefined;
        // 离座 journal 寻址：缺省形态（cfg.root='auto'）落通道容器,容器扫描即中；固定 root 通道
        // （cfg.root≠'auto'）或绑定工作区切换（rootOverride）的会话档在配置 root 的 data 下——
        // 容器扫描不覆盖,此处兜底直查（2026-11-28 定时派发复活链补齐,与归档三扫同纪律）
        let dataDir = findChannelsJournalOwner(jid);
        if (dataDir === undefined) {
          const dd = binding.rootOverride !== undefined && binding.rootOverride !== ''
            ? resolveDataDir(binding.rootOverride)
            : undefined;
          const cfgRoot = this.channelsEngine.configOf(channelId)?.root;
          const dd2 = dd ?? (cfgRoot !== undefined && cfgRoot !== 'auto' && cfgRoot !== '' ? resolveDataDir(cfgRoot) : undefined);
          if (dd2 !== undefined && fs.existsSync(path.join(dd2, 'sessions', `${jid}.jsonl`))) dataDir = dd2;
        }
        if (dataDir === undefined) return undefined;
        try {
          // 壳显式领养聊天域 dataDir（2026-12-08 通道域落档缝同拍）：不再依赖 root 归约
          // （resolveDataDir(域目录) 在测试环境被 SUNSHINEX_DATA_DIR 覆盖短路,生产虽两态同归,
          // 显式缝与 router 落档缝同纪律零歧义）。壳根=域目录,attach 读 meta.root 后自动回挂
          // 项目真根（rehomeRoot 既有链,档案在盘即重挂）——定时执行 cwd 与出生通道一致
          const created = this.createSession(path.dirname(dataDir), { activate: false, dataDir });
          if (!created.ok) return undefined;
          // activate:false——定时执行不抢用户当前页（createSessionIn/attachSessionIn 同选项）
          const attached = this.attach(created.value.sessionId, jid, { activate: false });
          if (!attached.ok) {
            this.releaseSession(created.value.sessionId);
            return undefined;
          }
          // 绑定迁座（2026-11-28 用户裁定「定时任务派发的会话任务不要被过滤,要正常显示到通道中」
          // 根修）：离座复活=新运行时 id,绑定档仍指已死旧座——通道投影器 boundTargets 按
          // binding.sessionId 反查投递目标,不迁座则定时轮全部帧（正文/终态/审批/提问投影）找不到
          // 目标被静默丢弃,飞书零输出。IM 入站路径早有同款迁座（router upsertBinding）,定时复活
          // 路径补齐同一纪律；key 不变,journalId/chatKind/chatTitle/lockedUserId 原样带过
          this.channelsBindings.upsert({ ...binding, sessionId: created.value.sessionId, updatedAt: Date.now() });
          return this.sessions.get(created.value.sessionId);
        } catch {
          return undefined;
        }
      },
      // 项目指定会话目标（2026-12-07 用户裁定「项目会话添加指定会话的定时任务」）：在座直接用；
      // 离座按 root 建席+attach 复活（attachSessionIn 会设 GUI active——存旧值还原，不抢当前页）
      projectTargetSession: (root, journalId) => {
        const live = this.runtimeByJournal(journalId);
        if (live !== undefined) return live;
        const prevActive = this.active;
        try {
          const created = this.createSession(root, { activate: false });
          if (!created.ok) return undefined;
          const attached = this.attach(created.value.sessionId, journalId);
          if (!attached.ok) {
            this.releaseSession(created.value.sessionId);
            return undefined;
          }
          return this.sessions.get(created.value.sessionId);
        } catch {
          return undefined;
        } finally {
          this.active = prevActive;
        }
      },
      createSession: (root, opts) => this.createSession(root, opts),
      getSession: (id) => this.sessions.get(id),
      releaseSession: (id) => this.releaseSession(id),
      activeSessionId: () => this.activeId(),
    }, this.scheduleStore);
    this.scheduleEngine = new ScheduleEngine({
      store: this.scheduleStore,
      execute: (job, trigger, plannedAt) => this.scheduleExecutor.run(job, trigger, plannedAt),
    });
    // 通道 bindings 档：缺省 channelsBindingsFile()（SUNSHINEX_DATA_DIR / ~/.sunshinex）。
    // **裸跑测试警示**（同上 schedulesFile 形态）：直接 `node --test dist/serve/...` 而未预载
    // scripts/test-env.cjs 时，这里读真实用户档，且 start() 会按真实全局 channels 配置调和起座
    // （真实平台适配器外连）——裸跑必须 `--require scripts/test-env.cjs`（批量走测试 runner 已自动
    // 注入），或用 opts.channelsBindingsFile / opts.channelsConfigs 注入临时档与测试配置。
    this.channelsBindings = new ChannelsBindingsStore(opts.channelsBindingsFile ?? channelsBindingsFile());
    const channelsConfigs = opts.channelsConfigs;
    this.channelsEngine = new ChannelsEngine({
      // 会话 IO 八面注入（channels Task 8 + 终审修复波 F1 第 8 面）：前五面对齐 lifecycleIo 既有单点
      // （attach 双参同款写法）；onFrame=进程内订阅 seam（broadcastFrame 旁挂）；resolveApproval=审批
      // 回执单点翻译——daemon 既有回执是 ApprovalDecision（'allow'|'always'|'deny'）三态（POST
      // /approval/:pid 路由经 sessionHandlers 最终落 resolveApproval），IM 面只产 y/n 语义：
      // approved=true→allow、false→deny，ALWAYS 不由 IM 面产生；feedback 无载体（ApprovalDecision
      // 为字面量类型）不透传；resolveAsk=ask 回执单点直通（daemon.resolveAsk 同参——AskUserAnswer
      // 三态铸形在投影器，POST /ask/:pid/reply 内部方法同源）
      createSession: (root, o) => this.createSession(root, o),
      getSession: (id) => this.sessions.get(id),
      // ⑨ 铸壳前 journal 反查（2026-12-10 用户实测「幻影通道组」根修）：GUI attach-by-id 已收编
      // 旧 journal 时直用，不再铸 sunx 壳（壳出生即铸档，弃壳留残档）
      getSessionByJournal: (journalId) => this.runtimeByJournal(journalId),
      attach: (id, journalId) => this.attach(id, journalId),
      releaseSession: (id) => this.releaseSession(id),
      activeSessionId: () => this.activeId(),
      onFrame: (cb) => this.onFrame(cb),
      resolveApproval: (pid, d) => this.resolveApproval(pid, d.approved ? 'allow' : 'deny'),
      resolveAsk: (pid, answer) => this.resolveAsk(pid, answer),
      // 旧座让位（2026-11-25 结构性修「只有一个活的」）：绑定切换时同聊天其他在座通道会话暂停
      // （在飞 run 中断、在飞后台任务真取消落终态,旧座留档可回看；记录复制面见下方「只复制
      // 任务记录」单点——任务板/智能体团队本体按 journal 隔离,从不跨会话复制）
      retireOtherChatSessions: (chatId, keepSessionId) => {
        const keep = this.sessions.get(keepSessionId);
        for (const [, sess] of this.sessions.entries()) {
          if (sess.id === keepSessionId || sess.channelMeta?.chatId !== chatId) continue;
          // 主链正常暂停（2026-11-25 用户裁定「老的会话正常暂停」+「非sunx模式也要活会话隔离」）：
          // 在飞 run 与 /stop 同链中断（abort 主链）——此后 token/done/终态注记由投影器活会话
          // 门禁静默（无绑定即丢弃），GUI 面照常收尾可回看
          try {
            sess.interrupt();
          } catch {
            /* 尽力而为：空跑会话报 no run in progress */
          }
          // 在飞任务真正取消（2026-11-25 用户裁定「老的会话正常暂停」根修——此前只标账本不
          // 真终止,子智能体仍在跑）：stop 闭包=真终止（subagent 中断线 abort/exec 进程 kill）
          // + 终态行 reason manual=「用户主动取消」落旧座账本
          try {
            for (const t of sess.runtime.harness.tasks.list()) {
              if (t.status === 'running') {
                t.stop?.();
                sess.runtime.harness.tasks.finish(t.id, 'stopped', { marker: '[cancelled: user]', reason: 'manual' });
              }
            }
          } catch {
            /* 取消尽力而为：级联收口兜底 */
          }
          // **不 release**（2026-11-25 用户裁定①「原来的会话报错直接 404」根修）：旧座留在
          // 注册表——GUI 开着旧会话的 snapshot/pty/后台任务页照常寻址不 404,转录/记录可回看,
          // GUI 在旧会话派发新任务照常（与 /new「就放着」裁定同款语义）
          // 任务记录并入新座（2026-11-25 用户裁定「复制任务记录,不复制后台任务板」）:旧座在飞已
          // 全部收口,并入的全是终态行——task_status 等记录面照常可见旧记录;逐行打 inherited 标,
          // GUI 后台任务页签查询面按标过滤（面板只列本会话自己的任务,不整屏继承旧任务）;
          // **boardDispatch 行过滤不复制**（任务板派发登记,任务板/智能体团队本体 teams/<journal>
          // 按 journal 隔离,从不跨会话复制）
          try {
            const oldLedger = path.join(sess.dataDir, 'tasks', `ledger-${sess.attachedJournalId ?? ''}.jsonl`);
            // 仅 sunx 模式新座复制记录(2026-11-25 用户裁定「只有 sunx 模式会复制,普通会话只是
            // 取消老的任务」);standard 新座=纯取消,记录留旧座
            if (fs.existsSync(oldLedger) && keep !== undefined && keep.sessionKind === 'sunx') {
              const rows: string[] = [];
              for (const line of fs.readFileSync(oldLedger, 'utf8').split('\n')) {
                if (line.trim() === '' || line.includes('"boardDispatch":true')) continue;
                try {
                  const row = JSON.parse(line) as { op?: string; task?: Record<string, unknown> };
                  if (row.op === 'submit' && row.task !== undefined) row.task['inherited'] = true; // 记录可查、面板不列
                  rows.push(JSON.stringify(row));
                } catch {
                  rows.push(line); // 坏行原样带过（adoptLedger 重放自会跳过）
                }
              }
              if (rows.length > 0) {
                const newLedger = path.join(keep.dataDir, 'tasks', `ledger-${keep.attachedJournalId ?? ''}.jsonl`);
                fs.mkdirSync(path.dirname(newLedger), { recursive: true });
                fs.appendFileSync(newLedger, `${rows.join('\n')}\n`, 'utf8');
                keep.runtime.harness.tasks.adoptLedger(newLedger);
              }
            }
          } catch {
            /* 并入尽力而为：失败=记录留在旧座账本（留档不丢） */
          }
        }
      },
    }, this.channelsBindings, {
      // 配置档：测试注入（opts.channelsConfigs）优先——engine.start() 调和时取值；缺省读全局档
      // channels 键（loadChannels 单点，config/channels.ts 全局豁免裁定）
      configs: channelsConfigs !== undefined ? () => channelsConfigs : () => loadChannels().value,
      // 模型/强度变更广播（2026-11-25 用户裁定「飞书侧更改实时同步 GUI 输入框」）：config-changed
      // settings 帧直发——GUI 模型 pill/强度 chip 随帧重拉实时同步
      notifyConfigChanged: () => this.broadcastFrame({ kind: 'config-changed', resource: 'settings', scope: 'global', root: null }),
    });
  }

  /**
   * 创建会话（spec §7）：root 存在性/目录校验（INVALID_ARG）→ 按 root 装配 SessionRuntime（同 root
   * 多会话允许——各自独立主链，Ruling 2）→ 入注册表（s<n> 进程内单调）→ 置激活。同时向
   * `resolveDataDir(root)/workspace.json` 落档 `{root}`（T2 工作区注册表：slug 单向哈希反解不了
   * root——落档供 GET /workspaces 读回真 root；历史工作区无此档降级 slug-only）。落档尽力而为：
   * 数据面不可写（只读 projects 根）不挡会话创建，/workspaces 对该工作区降级 slug-only 行。Result
   * 面：daemon 级 API（serve --root 预选/后续工作区注册表消费），HTTP 面映射 400/200。
   * G4：opts.mode='acceptEdits' 时向会话注入审批/问询两闭包——resolve 挂在 daemon 挂起表条目上 + 广播
   *  挂起帧（WS 消费面回执 POST /approval/:pid / /ask/:pid/reply）；缺省 full-access 零行为变化（沿原 dontAsk 地位正名,spec §3.2）。
   * T2：出生即挂新 SessionJournal（`new SessionJournal(dataDir)` 惰性建档——首 run 首条 chain append
   *  才落盘建新档，档 id 同源 newSessionId()；空会话零文件，TUI 惰性先例同构）——首 run 起链持久，
   *  后续 /sessions 列档与 attach 重开（chain 派生转录）可消费。
   */
  /** 会话生命周期域(session-lifecycle 单点,2026-10-27 技术债轮 D31 骨架域续批外提):
   *  create/attach 双入口+id 铸造+default 锚定,类状态触点=io 六面 */
  private get lifecycleIo(): SessionLifecycleIo {
    return {
      sessions: this.sessions,
      model: this.model,
      nextSeq: () => {
        this.seqCounter += 1;
        return this.seqCounter;
      },
      // pid 带进程随机盐（2026-11-28 十一轮）：跨 daemon 重启不撞号——GUI 端挂起帧按 pid 幂等去重，
      // 裸序号（p1..）重启后从头编号会被旧代次残留误判为重发而丢弃
      mintPid: () => {
        this.pendingSeq += 1;
        return `p${pidSalt}${this.pendingSeq}`;
      },
      broadcast: (frame) => this.broadcastFrame(frame),
      setActive: (id) => {
        this.active = id;
      },
      watchProject: (root) => this.watchProjectRoot(root),
      unwatchProject: (root) => this.unwatchProjectRoot(root),
      scheduleCreate: this.scheduleCreateSeam,
      // 落点解析（2026-11-21 用户裁定「SUNX/通道能够自己创建定时任务」）：sunx 实例=发本实例；
      // 通道绑定会话=发本绑定聊天（含平台快照供 GUI 图标）；普通会话=undefined 即 project
      scheduleTargetFor: (sessionId) => {
        // 身份形态（2026-12-07 用户确认设计）：只回「我是谁」，落点由工具 target 参数决定——
        // sunx/通道恒发自己；project 缺省每次新建，显式 target:'self' 才发当前会话
        const sess = this.sessions.get(sessionId);
        if (sess === undefined) return undefined;
        if (sess.sessionKind === 'sunx') {
          const jid = sess.attachedJournalId;
          if (jid === undefined) return undefined;
          const gid = sess.opts.groupId;
          return {
            kind: 'sunx',
            journalId: jid,
            ...(gid !== undefined && gid !== '' ? { groupId: gid } : {}),
            ...(sess.sessionName !== undefined && sess.sessionName !== '' ? { label: sess.sessionName } : {}),
          };
        }
        const binding = [...this.channelsBindings.all()].find((b) => b.sessionId === sessionId);
        if (binding !== undefined) {
          const i = binding.key.indexOf(':');
          const channelId = i >= 0 ? binding.key.slice(0, i) : binding.key;
          const chatId = i >= 0 ? binding.key.slice(i + 1) : '';
          const platform = this.channelsEngine.configOf(channelId)?.platform;
          const chatTitle =
            binding.chatTitle ?? (sess.opts.channelMeta !== undefined ? sess.opts.channelMeta.chatId : '') ?? '';
          return {
            kind: 'channel',
            channelId,
            chatId,
            ...(platform !== undefined ? { platform } : {}),
            ...(chatTitle !== '' ? { label: chatTitle } : {}),
          };
        }
        const jid = sess.attachedJournalId;
        if (jid === undefined) return { kind: 'project' }; // 未铸档：'self' 会报 INVALID_ARG
        let title = sess.sessionName ?? '';
        if (title === '') title = readSessionMeta(sess.dataDir, jid).title ?? '';
        return { kind: 'project', journalId: jid, ...(title !== '' ? { label: title } : {}) };
      },
      // send_channel_message 接缝(spec §6;2026-11-23 用户裁定「补上 send_channel_message」):
      // 按 sessionId 产出通道推送出口——引擎绑定反查投递(未绑定=false,工具报 not_bound)
      channelSendFor: (sessionId) => ({
        send: async (text: string) => this.channelsEngine.sendToSessionChat(sessionId, text),
      }),
      // 跨 Sunx 对等消息接缝（2026-11-26 用户裁定「两个工具实现 sunx 之间的聊天」；「只投活实例」）:
      // 按 sessionId 产出枚举/投递出口——daemon 会话表（活实例判据）+ sunx 域容器（名称/品行/活动）
      sunxPeersFor: (sessionId) => ({
        list: async () => listSunxPeers(this.sessions, sessionId),
        send: async (to, text, sendOpts) =>
          deliverSunxPeerMessage(this.sessions, sessionId, to, text, {
            // 未在座实例投递=先 attach 开座（与点侧栏 SUNX 行同一重开链）
            ensureLive: (jid) => this.attachSunxRuntime(jid, { activate: false }).ok,
            // 发送方滑动窗限流（2026-12-07 用户裁定）——超窗错误模型面可读
            rateGuard: this.peerRateGuard,
            // realtime=true 透传（2026-12-07 用户裁定）：目标忙/有排队强制阻断，回执带排队元数据
            ...(sendOpts?.realtime !== undefined ? { realtime: sendOpts.realtime } : {}),
          }),
      }),
      // 定时分派清单接缝（2026-11-25 用户裁定④「定时任务也要在任务状态中显示,显示何时执行」）:
      // ScheduleEngine root 过滤——启用中/未结束的分派随 task_status 回执附段
      schedulesFor: (root) =>
        this.scheduleEngine
          .list()
          .filter((j) => j.enabled && j.ended !== true && j.root === root && j.nextRunAt !== null)
          .map((j) => ({ name: j.name, nextRunAt: j.nextRunAt })),
      // 远程连接池（Task 6,spec §7）：ssh:// root 建会话时经 backendForRoot 解析 SshBackend——
      // 未连接中文报错转 400,不静默回退本地执行
      remotePool: this.remotePool,

    };
  }

  /** create_scheduled_task 工具出口（2026-11-20）：与 HTTP /schedules 面同一 validateDraft + 同一
   *  ScheduleEngine.create——自然语言创建与表单创建共用一套校验/落档/布防规则，不另造第二套。
   *  root 缺省已由工具填当前会话根；这里只兜绝对路径/目录存在（executor 每轮按 root 建会话）。 */
  private get scheduleCreateSeam(): ScheduleCreateSeam {
    return {
      create: (draft) => {
        const v = validateDraft(draft, Date.now());
        if (!v.ok) return { ok: false, code: 'INVALID_ARG', message: v.error };
        const root = v.value.root;
        if (root !== 'default') {
          if (!path.isAbsolute(root)) {
            return { ok: false, code: 'INVALID_ARG', message: `root must be an absolute workspace path: ${root}` };
          }
          try {
            if (!fs.statSync(root).isDirectory()) return { ok: false, code: 'INVALID_ARG', message: `root is not a directory: ${root}` };
          } catch {
            return { ok: false, code: 'INVALID_ARG', message: `root does not exist: ${root}` };
          }
        }
        const job = this.scheduleEngine.create(v.value);
        return { ok: true, value: { id: job.id, name: job.name, nextRunAt: job.nextRunAt, enabled: job.enabled } };
      },
    };
  }

  /** 项目配置监听挂载（任务14，watchProject 守护面）：`.sunshinex` 缺失跳过不监听不产告警——
   *  watcher 对缺失目录本就逐目录 warn 降级，会话打开于无项目配置的普通目录（含 default 草稿根）
   *  是常态，静默跳过即「GET 即读」降级口径；目录补建后下次会话打开重试即真实生效（watchProject
   *  幂等，同 root 已监听则跳过）。返回是否真实挂载（create 面据此决定是否广播 skills 帧——
   *  无 `.sunshinex` 的纯新目录不产假帧） */
  private watchProjectRoot(root: string): boolean {
    if (isRemoteRoot(root)) return false; // 远程形态不挂(spec §7 治理清单:无热重载,登记演进——显式短路)
    if (!fs.existsSync(path.join(root, '.sunshinex'))) return false;
    this.watcher.watchProject(root);
    return true;
  }

  /** 项目配置监听拆除（任务14，unwatchProject 守护面）：同 root 多会话允许（Ruling 2）——注册表
   *  内仍有该 root 的会话在场则保留监听（会话粒度挂/拆的 root 粒度折算）；无人在场才整组拆 */
  private unwatchProjectRoot(root: string): void {
    for (const s of this.sessions.values()) {
      if (s.root === root) return;
    }
    this.watcher.unwatchProject(root);
  }

  createSession(root: string, opts?: CreateSessionOpts): Result<{ sessionId: string }> {
    return lifecycle.createSessionIn(this.lifecycleIo, root, opts);
  }

  attach(id: string, journalId: string, opts?: { activate?: boolean }): Result<{ sessionId: string; root: string }> {
    return lifecycle.attachSessionIn(this.lifecycleIo, id, journalId, opts);
  }

  /** 会话外窥（测试/后续 T2+ 端点消费）：未知 id 回 undefined */
  get(id: string): SessionRuntime | undefined {
    return this.sessions.get(id);
  }

  /** 激活会话 id（无会话时 undefined——裸端点 409 的判据） */
  activeId(): string | undefined {
    return this.active;
  }

  /** 定时任务/超限回收：teardown+出注册表+拆项目监听+杀 pty；journal 留盘，点记录可重建。
   *  永不抛（回收触点异常不得击穿 executor 的 run 契约）；teardown 异步收口后统一摘除 */
  private releaseSession(id: string): void {
    const session = this.sessions.get(id);
    if (session === undefined) return;
    // 挂起回填（终审 finding 6：与 session-delete 路径同纪律）：teardown 前先 deny 未决审批/问询，
    // 不让回收把挂起 promise 悬空（审批流收到 deny 后自行收束）
    this.denyPendingFor(id);
    void session.teardown().then(
      () => {
        try {
          this.sessions.delete(id);
          this.unwatchProjectRoot(session.root);
          this.sealAndKillPtyFor(id, session.attachedJournalId);
          if (this.active === id) this.active = undefined;
        } catch {
          /* 尽力释放：摘除面异常不改变已 teardown 事实，journal 不受影响 */
        }
      },
      () => undefined,
    );
  }

  /** 定时任务 handlers 触点面（send/readJson 复用 daemon 单点；defaultModel 给 GUI 模型 pill） */
  private get scheduleHandlerIo(): SchedulesHandlerIo {
    return {
      send: (res, status, body) => this.send(res, status, body),
      readJson: (req) => this.readJson(req),
      engine: this.scheduleEngine,
      defaultModel: () => {
        const m = this.model;
        return m.label ?? m.provider;
      },
      activeSessionId: () => this.activeId(),
      releaseSession: (id) => this.releaseSession(id),
    };
  }

  /** 缓存面 handlers 触点面（2026-11-21 缓存清理 spec §5；send/readJson 复用 daemon 单点，
   *  status/clear/retentionInfo 供真实现——cache-inventory 单点 + retention state） */
  private get cacheIo(): CacheHandlerIo {
    return {
      send: (res, status, body) => this.send(res, status, body),
      readJson: (req) => this.readJson(req),
      status: () => cacheStatus(),
      clear: (ids) => clearCacheCategories(ids),
      retentionInfo: () => {
        const st = readRetentionState();
        return {
          days: resolveRetentionDays(process.env.SUNSHINEX_ARCHIVE_RETENTION_DAYS),
          lastRunAt: typeof st.lastRunAt === 'number' ? st.lastRunAt : null,
          lastPurged: typeof st.lastPurgedCount === 'number' ? st.lastPurgedCount : 0,
          lastFailed: typeof st.lastFailed === 'number' ? st.lastFailed : 0,
        };
      },
    };
  }

  /** 通道 handlers 触点面（channels Task 9，scheduleHandlerIo 同模式）：send/readJson 复用 daemon
   *  单点，engine/bindings 注入单例，sessions/activeSessionId/releaseSession 供 /channels/sessions
   *  活跃标注与 DELETE binding 回收判据（schedules/handlers.ts:56-70 同款） */
  private get channelsHandlerIo(): ChannelsHandlerIo {
    return {
      send: (res, status, body) => this.send(res, status, body),
      readJson: (req) => this.readJson(req),
      engine: this.channelsEngine,
      bindings: this.channelsBindings,
      sessions: this.sessions,
      activeSessionId: () => this.activeId(),
      releaseSession: (id) => this.releaseSession(id),
    };
  }

  /** /remote 运维面触点面（Task 10，scheduleHandlerIo/channelsHandlerIo 同模式 getter）：send/
   *  readJson 复用 daemon 单点；hosts=HostStore 单例注入（T7 硬约束——禁另建实例；假池且未注
   *  remoteHostStore 时 undefined→handlers 400「面未装配」，T6「假池不读档案」语义保留）；pool
   *  走 RemoteBackendPool 结构面（stateOf/discard 为可选扩面，真池 ConnectionPool 恒有）；broadcast=
   *  变更后 config-changed remote-hosts 帧直发（GUI 重拉主机清单，schedules/channels 先例） */
  private get remoteHandlerIo(): RemoteHostsHandlerIo {
    return {
      send: (res, status, body) => this.send(res, status, body),
      readJson: (req, cap) => this.readJson(req, cap),
      hosts: this.remoteHosts,
      pool: this.remotePool,
      broadcast: () => this.broadcastFrame({ kind: 'config-changed', resource: 'remote-hosts', scope: 'global', root: null }),
    };
  }

  /** 会话维挂起回填（G4 裁定 3：interrupt/reset=deny 回填）：P6 §4 表在会话——薄委托 denyPending
   *  （approval→deny、ask→dismissed 清表,不发 notice）;未知会话静默（与旧全表过滤等价） */
  private denyPendingFor(sessionId: string): void {
    this.sessions.get(sessionId)?.denyPending();
  }

  /** 全表回填（close 序步骤 0，同构裁定 3——分会话 denyPending 的全表形态） */
  private denyAllPending(): void {
    for (const session of this.sessions.values()) session.denyPending();
  }

  /** 挂起回执路由（P6 §4）：pid 无会话前缀（`p<n>` 全局票据）——迭代各会话表寻址;命中 false 即
   *  404（未知 pid / kind 错配 / 已回执删除） */
  private resolveApproval(pid: string, decision: ApprovalDecision): boolean {
    for (const session of this.sessions.values()) {
      if (session.resolvePendingApproval(pid, decision)) return true;
    }
    return false;
  }

  private resolveAsk(pid: string, answer: AskUserAnswer): boolean {
    for (const session of this.sessions.values()) {
      if (session.resolvePendingAsk(pid, answer)) return true;
    }
    return false;
  }

  /** plan 审批回执路由（阶段三 spec §5.1,同构 approval/ask——pid 全局票据迭代寻址,命中 false 即 404） */
  private resolvePlanApproval(pid: string, decision: { approved: boolean; feedback?: string }): boolean {
    for (const session of this.sessions.values()) {
      if (session.resolvePendingPlanApproval(pid, decision)) return true;
    }
    return false;
  }

  /** 泵广播面（broadcast 四法+WS 五法已外提 daemon-ws WsHub——传输状态归 hub 私有）：WS 下行 +
   *  进程内订阅 seam 双路（channels Task 8）——两张 io 面(lifecycle/session)经本名保持零迁移 */
  /** 进程内帧订阅 seam（channels Task 8）：broadcastFrame 旁挂本地订阅者——WsHub 零改动，进程内
   *  消费面（通道投影 engine Task 7 / 测试探针）与 WS 传输面同源同拍；逐个 try/catch 吞错（订阅者
   *  异常绝不击穿广播与 WS 下行） */
  private readonly frameSubscribers: Array<(frame: DaemonFrame) => void> = [];

  /** 订阅 daemon 全量下行帧（进程内直调，不经 WS/合帧窗）：返回退订函数（重复退订幂等——indexOf
   *  未命中即跳过）；通道投影与测试探针消费面 */
  onFrame(cb: (frame: DaemonFrame) => void): () => void {
    this.frameSubscribers.push(cb);
    return () => {
      const i = this.frameSubscribers.indexOf(cb);
      if (i >= 0) this.frameSubscribers.splice(i, 1);
    };
  }

  private broadcastFrame(frame: DaemonFrame): void {
    this.wsHub.broadcastFrame(frame);
    for (const cb of this.frameSubscribers) {
      try {
        cb(frame);
      } catch {
        /* 订阅者异常吞错：广播面绝不因旁路订阅者击穿 */
      }
    }
  }

  /**
   * 启动 HTTP 控制面：恒绑 127.0.0.1（§4.3 裁定——bind 面=鉴权面的第一道；远程暴露由 ExposeManager
   * 承载，隧道侧另走长期 token+单消费槽 cookie）；port 0 = 系统分配临时端口，回执返回实际监听值（测试并行不撞口）。
   */
  async start(opts?: GuiDaemonStartOpts): Promise<GuiDaemonHandle> {
    // token 语义(G10 后裁定):undefined = 免鉴权档(服务恒绑 127.0.0.1,本地工具不设密);显式传入才启用鉴权
    const token = opts?.token;
    // 出生档启动清扫(2026-10-31「点击运行中会话每次多一个新对话」存量收口):boot 序零在座
    // 会话,birth-only 档(零实质行)删除无引用可破——历次点击遗留的孤儿「新会话」行就此清零
    try {
      const swept = lifecycle.sweepBirthOnlyJournals();
      if (swept > 0) console.log(`[daemon] swept ${swept} birth-only journal(s)`);
      sweepOrphanBrowserState(); // 删档后的浏览器状态/输出/侧栏分区随之清扫(此刻尚无 webview 占用分区)
    } catch {
      /* 清扫失败不阻塞启动(下次 boot 再扫) */
    }
/** keep-alive 加长窗（2026-11-07 用户实测「置顶 Failed to fetch/卡」根修）：Node 缺省 5s 关空闲连接，
 *  浏览器连接池旧 socket 上 PUT 不重试直接炸（GET 会自动重试故鲜感）；65s>浏览器池复用窗 */
const KEEP_ALIVE_TIMEOUT_MS = 65_000;
/** keep-alive +1s：防 requestTimeout 误杀 65s 内长连接（headersTimeout 须 ≥ keepAliveTimeout） */
const HEADERS_TIMEOUT_MS = 66_000;
/** 终端回放周期落盘间隔（与 pty.ts CPR 兜底 5000 同值不同义——上新删旧勿连改） */
const PTY_PERSIST_INTERVAL_MS = 5_000;
    const server = http.createServer((req, res) => this.dispatch(req, res, token));
    server.keepAliveTimeout = KEEP_ALIVE_TIMEOUT_MS;
    server.headersTimeout = HEADERS_TIMEOUT_MS;
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject);
      server.listen(opts?.port ?? 0, LOOPBACK_HOST, () => resolve());
    });
    this.server = server;
    this.wsHub.attach(server, token);
    this.ptyPersistTimer = setInterval(() => this.persistPtyReplays(), PTY_PERSIST_INTERVAL_MS);
    this.ptyPersistTimer.unref();
    // M2 融合面过滤闸需要 daemon 自身 origin(GUI 渲染层 target 按 http://127.0.0.1:<port> 过滤)
    process.env.SUNSHINEX_DAEMON_PORT = String((server.address() as { port: number }).port);
    // 任务14 配置监听装配：全局目录（userConfigDir——HOME/部署重定向口，测试钉 tmp HOME 即 hermetic）
    // + 写回环抑制/直发钩子 + 变更→config-changed 帧广播（无 seq，broadcastFrame 全连接直发）
    this.watcher.watchGlobal(userConfigDir());
    setOnCatalogWrite((resource, scope, root) => {
      // 补监听（终审修复波 2026-10-28）：project-scope 写通知到达时该 root 尚未监听（会话打开时
      // `.sunshinex` 还不存在——watchProjectRoot 当时静默跳过）则就地补挂，使 `.sunshinex` 后建的
      // 项目也能获得实时帧（首次写本身已产直发帧；补挂保证后续外部编辑走 watcher 同样有帧）。
      // watchProjectRoot 幂等 + 内建 `.sunshinex` 存在性守卫，global 通知 root 恒 null 不入此支。
      if (scope === 'project' && root !== null && !this.watcher.isProjectWatched(root)) {
        this.watchProjectRoot(root);
      }
      this.watcher.suppress(resource, scope, root); // 抑制 watcher 事件源（防自触回声双发）
      this.broadcastFrame({ kind: 'config-changed', resource, scope, root }); // 帧下行由直发承担
    });
    this.watcher.onChange((c) => {
      // 外部编辑（编辑器直改 settings.json）：先重装 env 链+刷新模型层，再下行帧——前端据帧重拉时读到的已是新态。
      // 全局面变更（root=null）由 reloadSettingsChain 锚 providerRoot 重装两层，全局变更即时生效不丢项目槽
      if (c.resource === 'settings') this.reloadSettingsChain(c.root);
      this.broadcastFrame({ kind: 'config-changed', ...c });
    });
    // M2 融合面启动(尽力而为:electron 缺场/端口失败静默降级——插件 builtin 档回落旧桥路径);
    // 在场即向注册工作区落融合 meta 并周期重写(新工作区/重启端口漂移自愈)
    const startFacadeOnce = (): void => {
      if (this.builtinFacade !== undefined) return;
      void startBuiltinFacade((m) => console.log(`[cdp-facade] ${m}`)).then((h) => {
        this.builtinFacade = h;
        if (h === undefined) return; // 未就绪(DevToolsActivePort 未落盘等):下个周期重试
        // 浏览器宿主(同进程 harness 装配)按会话连 facade 端点 <base>/session/<key>
        process.env.SUNSHINEX_BUILTIN_CDP = h.ws.replace(/\/devtools\/browser$/, '');
      });
    };
    startFacadeOnce();
    this.builtinMetaTimer = setInterval(startFacadeOnce, 5_000);
    // 静态面探测（启动一次，缓存布尔）：index.html 在场才挂静态——缺场 GET 保持 G1 的 404+hint 原样
    this.staticReady = fs.existsSync(path.join(this.staticRoot, 'index.html'));
    const addr = server.address();
    if (addr === null || typeof addr === 'string') throw new Error('GuiDaemon: listen address unavailable');
    // expose 挂接（Task 4）：实际监听端口回填（ctor 占位 0——临时端口 listen 后才知，隧道 --url 目标）
    // + restore 持久态 enabled 自动拉起隧道（档缺失=未启用过 no-op；enable 下载/spawn 失败自吞错置
    // failed 不击穿启动）
    this.expose.setPort(addr.port);
    this.expose.restore();
    // 退出兜底收割(2026-11-01「应用停止也要停内置 mcp 服务」belt):teardown 首刀之外,任何优雅
    // 退出路径(未走 close 的 process.exit/未捕获异常等)也收割——exit 钩子只跑同步码,spawnSync
    // 合法;强杀(TerminateProcess)不触发属物理极限。幂等:二次收割杀已死 pid 无害
    process.once('exit', () => {
      this.reapBuiltinBrowsers();
      this.expose.shutdown(); // cloudflared 同刀收割（Task 4 批 B）：kill 同步，exit 钩子只跑同步码合法；teardown 已收过则幂等 no-op
    });
    // 定时任务布防：监听已就绪后再补跑/布防，catch-up 建的会话走完整 HTTP/会话栈
    this.backfillScheduledSessionMarks();
    this.scheduleEngine.start();
    // 通道引擎布防（channels Task 8）：帧订阅先挂 → 配置调和起座（engine.start 内序）——mock/平台
    // 适配器入站自此可达完整会话栈（createSession/submit/steer 同 lifecycleIo 单点）
    this.channelsEngine.start();
    // sunx 舰队启动即活跃（2026-12-03 用户裁定「应用重启时，所有的sunx都是处于活跃状态」）：
    // 容器全域后台开座（activate:false 不抢 GUI 当前页）——中断恢复轮/会话内自声明定时唤醒/
    // 群 @ 与对等投递自此免点击自动执行
    this.activateSunxFleet();
    // 归档保留期清扫器布防（2026-11-21 spec §4）：schedule 引擎之后——错过窗口（≥24h 未扫）即刻
    // 补扫，否则 5 分钟首扫，此后每 24h；在座会话跳过（runtime 表按 attachedJournalId 反查）
    this.retentionSweeper = new RetentionSweeper({
      isKnownSession: (jid) => [...this.sessions.values()].some((s) => s.attachedJournalId === jid),
    });
    this.retentionSweeper.start();
    return { port: addr.port, token, close: () => this.close() };
  }

  /** 存量定时执行会话补标(2026-11-21 用户裁定「定时任务的会话时间左侧显示定时任务图标」)：
   *  新执行由 executor 建会话时直接落 scheduled=true；本次升级前已产生的会话从 schedules.json
   *  执行记录（journalId+root）反查 dataDir 补写——否则侧栏旧会话永远没有钟面标。只写已存在的
   *  meta（不凭空造档），单档/整库失败静默（下次 boot 再试，不阻塞启动）。 */
  private backfillScheduledSessionMarks(): void {
    try {
      for (const job of this.scheduleStore.list()) {
        for (const run of job.runs) {
          if (run.journalId === undefined) continue;
          try {
            const dataDir = resolveDataDir(run.root);
            if (!fs.existsSync(path.join(dataDir, 'sessions', run.journalId + '.meta.json'))) continue;
            writeSessionMeta(dataDir, run.journalId, { scheduled: true });
          } catch {
            /* 单档补写失败：跳过，下次启动再试 */
          }
        }
      }
    } catch {
      /* 任务库不可读：不挡启动 */
    }
  }

  /** 幂等 teardown：单次化落链（closePromise 守卫），升级拒绝面同判 */
  close(): Promise<void> {
    if (!this.closePromise) this.closePromise = this.teardown();
    return this.closePromise;
  }

  /** daemon 收口序（平移扩展为全会话形态）：0) 全会话在跑 run 即刻中止 + 有界等待 settle（并发）→
   *  1) WS 面收 → 2) HTTP server 收 → 3) 全会话运行时内脏收口（stopAll→drain→mcpClose，并发）。
   *  网络面先行关闭——不再接受新请求/新连接、在跑 run 中止后再动运行时内脏（逐会话收口序在会话维
   *  保序，daemon 维网络面插在两相之间）；细节裁定见各步骤行内注释 */
  private async teardown(): Promise<void> {
    this.scheduleEngine.stop();
    // 通道引擎收口（channels Task 8，与 schedule 引擎同位、先停外连）：适配器全量 stop + 投影摘帧
    // 订阅——外连面在 WS/HTTP/会话收口前断（挂起审批表 engine 内保留，重启不丢回执面）
    this.channelsEngine.stop();
    // 归档保留期清扫器摘除（与 schedule 引擎同生命周期）
    this.retentionSweeper?.stop();
    this.retentionSweeper = undefined;
    // -2) M2 融合面收口:meta 周期写停 + facade ws 停(先于收割——收割删壳 kind 指针档防死端口误导)
    if (this.builtinMetaTimer !== undefined) clearInterval(this.builtinMetaTimer);
    this.builtinFacade?.facade.stop();
    delete process.env.SUNSHINEX_BUILTIN_CDP;
    // -1) 内置浏览器收割**最先**执行(2026-11-01 实测踩坑:壳侧 close 有界等待仅 5s,teardown 前段
    //     步骤(全会话 abort/WS/HTTP 收口/mcpClose)任一拖住即超时放行退出——排末尾的收割刀没跑到,
    //     孤儿 Chrome 锁死数据目录(用户面「应用关了文件夹删不掉」);收割独立于其它收口步骤且为
    //     同步 spawnSync,置顶后即使后续被有界等待截断也已杀净)
    this.reapBuiltinBrowsers();
    // -1a) expose 隧道收割（Task 4 批 B 评审阻断项）：cloudflared 子进程随 daemon 收口 kill——否则
    //      每次 daemon 关闭泄漏一个孤儿隧道进程+edge 出站连接，restore() 使持久态 enabled 者每次
    //      启动都复现。shutdown 只 kill 不落盘（档内 enabled 期望态原样，下次启动 restore() 按档
    //      重拉；disable() 的 persist enabled:false 语义不适用收口面）。同步 kill 与浏览器收割
    //      同理置顶：后段收口被有界等待截断也已杀净
    this.expose.shutdown();
    // -1b) 终端回放全量落盘(同步、与收割同理置顶):后段收口被有界等待截断也不丢屏
    if (this.ptyPersistTimer !== undefined) clearInterval(this.ptyPersistTimer);
    this.ptyPersistTimer = undefined;
    this.persistPtyReplays();
    // 0-) 配置监听面先收（任务14）：摘写通知钩子（还原缺省 no-op——收口途中 catalog 写不再产帧）+
    //     watcher.close 全组拆句柄清回调（防收口途中残留 fs 事件再产广播）；project 组随 close 全拆，
    //     无需逐会话 unwatch
    setOnCatalogWrite(null);
    this.watcher.close();
    // 0) 挂起全表回填（G4 裁定 3）：悬挂的 asker promise 先落 deny/dismissed——被中止 run 才能在
    //    有界窗口内真正 settle
    this.denyAllPending();
    // 0b) 全会话在跑 run 即刻中止（并发）：与单会话序同理——悬挂 run 的 promise 会拖住事件循环/测试
    //    收口；每会话有界等待 2s（Promise.all 并发不叠加）
    await Promise.all([...this.sessions.values()].map((s) => s.abortAndSettle()));
    // 0b+) 缓冲 journal 收口（4A-4）：先 await 在飞异步 appendFile 链（严格保序落地），再同步兜底
    //    排空残余块——abort settle 途中的收尾行（done/error 轮尾即批+settle 沉淀）不因批量窗丢失
    await Promise.all([...this.sessions.values()].map((s) => s.flushJournal()));
    for (const rt of this.sessions.values()) rt.flushJournalSync();
    // 0c) pty 全量插杀（G8b T3，teardown 插杀处之二）：逐会话 killAllFor 覆盖全部条目（owner 恒为
    //     会话 id——daemon 持 manager、session.ts 不引 pty 的 serve 分层面）。kill 同步注销，exit 帧
    //     异步送达在线 pty WS（尽力投递，网络面下一拍收口）；防孤儿 conpty 拖住 daemon close。
    //     Task 10 收口序裁定:**先于 remotePool.close()**——池拆线会令远程 pty 通道（ssh2 channel）
    //     异步 exit 注销,注销条目不进 allReplays/replaysFor 收存面;先 seal（replay 落盘+回种源）后
    //     拆池,远程终端的尾屏才不丢（本地 pty 先杀与池无交互,序不变）
    for (const [id, rt] of [...this.sessions.entries()]) {
      this.sealAndKillPtyFor(id, rt.attachedJournalId);
    }
    // 远程连接池收口（Task 6,Task 10 收口序后移至此）:拆协议会话(exec 通道 end→远程 server stdin
    // EOF 自杀)+断 ssh2 Client——在跑 run 的在途 execWait 由协议会话断链路径 reject(EXEC_FAILED)
    // （0b 步已先中止,此处是残余兜底）;远程 pty 通道随 Client end 异步收口（replay 已 seal）
    this.remotePool.close();
    // 1) WS 面先收（daemon-ws hub.close：停 ping 计时器，逐连接 1001 Going Away 后 wss.close，
    //    pty 专用 WS 同拍退场）——先于 HTTP server close，升级连接与请求连接同序退场，server close
    //    时无存活的升级套接字拖尾
    await this.wsHub.close();
    // 2) HTTP server 先收：close 停接新连接，closeAllConnections 掐掉存活的 keep-alive 空闲连接——
    //    否则 undici 连接池的滞留套接字会让 close 回调悬到超时，teardown 时序不可控
    const srv = this.server;
    if (srv) {
      await new Promise<void>((resolve) => {
        srv.close(() => resolve());
        srv.closeAllConnections();
      });
    }
    // 3) 全会话运行时内脏收口（并发）：stopAll → drain → mcpClose（序同 CLI teardownCliRun 现场）
    await Promise.all([...this.sessions.values()].map((s) => s.dispose()));
  }

  /** 终端回放落盘(周期/teardown 共用):有变化才写;已注销条目出账(其终态由关页签/删除路径落盘) */
  private persistPtyReplays(): void {
    const live = new Set<string>();
    for (const r of this.ptyManager.allReplays()) {
      live.add(r.id);
      if (this.ptyLastSaved.get(r.id) === r.text) continue;
      saveReplay(r.id, r.text);
      this.ptyLastSaved.set(r.id, r.text);
    }
    for (const id of [...this.ptyLastSaved.keys()]) if (!live.has(id)) this.ptyLastSaved.delete(id);
  }

  /** 内置浏览器收割（宿主侧单点 serve/builtin-browser，D61 外提）：本座工作区 roots 注入 */
  private reapBuiltinBrowsers(): void {
    reapBuiltinBrowsersHost([...this.sessions.values()].map((rt) => rt.root));
  }

  /** pty 双锚清杀单点（2026-11-07 收敛——此前 teardown/单会话 delete/side 连带三面四处展开）：
   *  每锚先落回放最后一笔（seal 先于 kill，防复活后丢尾段）再 killAllFor（幂等）；owners 传
   *  runtime id 与 attachedJournalId 双锚（2026-11-01 漏杀根修：建档前 owner=runtime id 不回填，
   *  只锚 journalId 会漏），同值去重杀一遍 */
  private sealAndKillPtyFor(...owners: Array<string | undefined>): void {
    for (const owner of new Set(owners.filter((o): o is string => o !== undefined))) {
      for (const r of this.ptyManager.replaysFor(owner)) saveReplay(r.id, r.text);
      this.ptyManager.killAllFor(owner);
    }
  }


  /** 4C-3 探针收编（spec §5.3）：SUNSHINEX_PERF_PROBE=1 才建事件循环延迟直方图（resolution 20ms，
   *  ctor 首 enable——按需采样经 GET /debug/perf 暴露 p50/p95/p99/max）；未开环境变量=零对象创建、
   *  零定时器、路由也不注册（404 原样）。字段声明先于 routes（字段初始化按声明序，条件路由读本值）。
   *  直方图为进程生命周期累计（不分会话/时间窗）——M2 实测取干净窗口前先重启 daemon。
   *  两条触发式升级门（spec §5.3 原文——第五期是否开启严格按实测数据决定，避免过度设计）：
   *  - M1（子智能体 .jsonl 落盘内容合并）：Phase 4A–4C 全部上线后，重度多子智能体会话仍出现
   *    单 .jsonl 文件体积 > 50MB，或切会话/重连 shadowEvents 水合耗时 P95 > 500ms ⇒ 升级方向：
   *    参照主链 seg 落盘机制，将子智能体高频 token/reasoning 在 journal 侧合并为段级/周期增量行。
   *  - M2（daemon 迁出 Electron 主进程至 utilityProcess）：Phase 4A–4C 全部上线后，开启
   *    SUNSHINEX_PERF_PROBE=1 在大仓 + 多后台子智能体并发场景下实测 Electron 主进程事件循环
   *    延迟 P99 仍 > 100ms（本探针即其采样源），或仍出现肉眼可感知的窗口拖拽/托盘/IPC 卡顿
   *    ⇒ 升级方向：daemon 宿主迁 Electron utilityProcess，主进程仅保留窗口、托盘与轻量 IPC 转发。 */
  private readonly perfDelay: IntervalHistogram | undefined = process.env.SUNSHINEX_PERF_PROBE === '1'
    ? monitorEventLoopDelay({ resolution: 20 })
    : undefined;

  /** 内部路由表（T1 会话中心：会话维端点 + 裸端点激活别名；G2 /snapshot、G3 /steer 平移）；
   *  静态资源走 dispatch 的 GET 兜底分支，不占路由表 */
  private readonly routes: ReadonlyArray<Route> = [
    { method: 'GET', path: '/healthz', auth: false, run: async (_req, res) => this.send(res, 200, { ok: true }) },
    { method: 'POST', path: '/session/new', auth: true, run: (req, res) => this.handleSessionNew(req, res) },
    { method: 'POST', path: '/session/:id/submit', auth: true, run: (req, res, p) => this.handleSubmit(req, res, p.id) },
    { method: 'POST', path: '/session/:id/steer', auth: true, run: (req, res, p) => this.handleSteer(req, res, p.id) },
    { method: 'POST', path: '/session/:id/interrupt', auth: true, run: async (_req, res, p) => this.handleInterrupt(res, p.id) },
    // 队列暂停/恢复（2026-11-23 用户裁定「中断同时暂停队列」）：暂停态轮收束不自动发出,横幅继续钮解除
    { method: 'POST', path: '/session/:id/queue/pause', auth: true, run: async (_req, res, p) => sessionHandlers.handleQueuePause(this.sessionIo, res, p.id) },
    { method: 'POST', path: '/session/:id/queue/resume', auth: true, run: async (_req, res, p) => sessionHandlers.handleQueueResume(this.sessionIo, res, p.id) },
    { method: 'POST', path: '/session/:id/reset', auth: true, run: async (_req, res, p) => this.handleReset(res, p.id) },
    { method: 'GET', path: '/session/:id/snapshot', auth: true, run: async (req, res, p) => this.handleSnapshot(req, res, p.id) },
    { method: 'POST', path: '/session/:id/board/stop', auth: true, run: (req, res, p) => sessionHandlers.handleBoardStop(this.sessionIo, req, res, p.id) },
    // 2026-10-26 三期 §4.5:按需全量观测(快照分页剥 full 后,工具行展开按 seq 单条拉)
    { method: 'GET', path: '/session/:id/entry/:seq/observation', auth: true, run: async (_req, res, p) => {
        const session = this.sessionFor(res, p.id);
        if (session === undefined) return;
        const seq = Number(p.seq);
        if (!Number.isInteger(seq) || seq <= 0) return this.send(res, 400, { error: 'invalid seq' });
        const obs = session.entryObservation(seq);
        if (obs === undefined) return this.send(res, 404, { error: 'no such entry' });
        this.send(res, 200, obs);
      } },
    { method: 'GET', path: '/session/:id/model', auth: true, run: async (_req, res, p) => this.handleSessionModelGet(res, p.id) },
    { method: 'POST', path: '/session/:id/model', auth: true, run: (req, res, p) => this.handleSessionModel(req, res, p.id) },
    { method: 'POST', path: '/session/:id/tier', auth: true, run: async (req, res, p) => this.handleSessionTierEffort(req, res, p.id, 'tier') },
    { method: 'POST', path: '/session/:id/effort', auth: true, run: async (req, res, p) => this.handleSessionTierEffort(req, res, p.id, 'effort') },
    { method: 'POST', path: '/session/:id/mode', auth: true, run: (req, res, p) => this.handleSessionMode(req, res, p.id) },
    // sunx 品性编辑（2026-11-15 sunx P1 Task 4）：尾追替代行进链+meta.charterRev 递增；非 sunx 409
    { method: 'POST', path: '/session/:id/charter', auth: true, run: (req, res, p) => this.handleSessionCharter(req, res, p.id) },
    // sunx 品性读面（2026-11-15 sunx P2 Task 7）：GET 当前全文+rev（GUI CharterDialog 预填;只读零建档）
    { method: 'GET', path: '/session/:id/charter', auth: true, run: async (_req, res, p) => sessionHandlers.handleSessionCharterGet(this.sessionIo, res, p.id) },
    // G14.2xx GUI 面私有态存取(标签页等;CLAUDE.md §13 持久化分层——<slug>/gui/sessions/<id>.json)
    { method: 'GET', path: '/session/:id/gui-state', auth: true, run: async (_req, res, p) => sessionHandlers.handleGuiStateGet(this.sessionIo, res, p.id) },
    { method: 'PUT', path: '/session/:id/gui-state', auth: true, run: async (req, res, p) => sessionHandlers.handleGuiStatePut(this.sessionIo, req, res, p.id) },
    // G14.2xx 应用级指针档(恢复现场入口:刷新后据此重放 lastRoot/lastJournalId 打开链)
    // 全局模型清单(2026-11-23 用户裁定「可以选择默认的模型和强度」):通道弹窗缺省档数据源——
    // daemon 装配 ModelSwitcher 时出 choices(单模型装配=空列,GUI 回落「跟随全局默认」单选)
    { method: 'GET', path: '/models', auth: true, run: async (_req, res) => this.handleModels(res) },
    { method: 'GET', path: '/app/gui-state', auth: true, run: async (_req, res) => sessionHandlers.handleAppGuiStateGet(this.sessionIo, res) },
    { method: 'PUT', path: '/app/gui-state', auth: true, run: async (req, res) => sessionHandlers.handleAppGuiStatePut(this.sessionIo, req, res) },
    // 置顶档(2026-10-21 GUI 专属):userConfigDir/gui/pins.json,机器级跨工作区视图偏好
    { method: 'GET', path: '/app/pins', auth: true, run: async (_req, res) => sessionHandlers.handleAppPinsGet(this.sessionIo, res) },
    { method: 'PUT', path: '/app/pins', auth: true, run: async (req, res) => sessionHandlers.handleAppPinsPut(this.sessionIo, req, res) },
    // 已读档(2026-10-23):userConfigDir/gui/seen.json,机器级 id→最近已读 updatedAt(已读/未读态落底层)
    { method: 'GET', path: '/app/seen', auth: true, run: async (_req, res) => sessionHandlers.handleAppSeenGet(this.sessionIo, res) },
    { method: 'PUT', path: '/app/seen', auth: true, run: async (req, res) => sessionHandlers.handleAppSeenPut(this.sessionIo, req, res) },
    // 定时任务面（2026-11-20，spec §12）：CRUD/预览/启停/手动触发/记录；handler 薄层经 scheduleHandlerIo 取 engine
    { method: 'GET', path: '/schedules', auth: true, run: async (_req, res) => scheduleHandlers.handleSchedulesList(this.scheduleHandlerIo, res) },
    { method: 'POST', path: '/schedules', auth: true, run: async (req, res) => scheduleHandlers.handleSchedulesCreate(this.scheduleHandlerIo, req, res) },
    { method: 'POST', path: '/schedules/preview', auth: true, run: async (req, res) => scheduleHandlers.handleSchedulesPreview(this.scheduleHandlerIo, req, res) },
    { method: 'PUT', path: '/schedules/:id', auth: true, run: async (req, res, p) => scheduleHandlers.handleSchedulesUpdate(this.scheduleHandlerIo, req, res, p.id) },
    { method: 'DELETE', path: '/schedules/:id', auth: true, run: async (_req, res, p) => scheduleHandlers.handleSchedulesDelete(this.scheduleHandlerIo, res, p.id) },
    { method: 'POST', path: '/schedules/:id/run', auth: true, run: async (_req, res, p) => scheduleHandlers.handleSchedulesRun(this.scheduleHandlerIo, res, p.id) },
    { method: 'POST', path: '/schedules/:id/enabled', auth: true, run: async (req, res, p) => scheduleHandlers.handleSchedulesEnabled(this.scheduleHandlerIo, req, res, p.id) },
    { method: 'GET', path: '/schedules/:id/runs', auth: true, run: async (req, res, p) => scheduleHandlers.handleSchedulesRuns(this.scheduleHandlerIo, req, res, p.id) },
    // 外部打开应用族(2026-10-27 顶栏「打开」分体钮):预设应用安装态探测 + 以指定应用打开路径
    { method: 'GET', path: '/app/editors', auth: true, run: async (_req, res) => editorsHandlers.handleEditorsGet(this.sessionIo, res) },
    { method: 'POST', path: '/app/open', auth: true, run: async (req, res) => editorsHandlers.handleEditorsOpen(this.sessionIo, req, res) },
    { method: 'GET', path: '/app/editors/icon/:id', auth: true, run: async (_req, res, p) => editorsHandlers.handleEditorsIcon(this.sessionIo, res, decodeURIComponent(p.id)) },
    // G10-C7 标题总结面：模型一次性概括首条用户消息(≤20 字,无状态不落盘)——落盘走 rename(G14.16)
    { method: 'POST', path: '/session/:id/title', auth: true, run: (req, res, p) => this.handleSessionTitle(req, res, p.id) },
    // G14.16 标题统一流：rename 落旁车 <id>.meta.json(侧栏/TUI 列表同源)；GET 回读(重开回显)
    { method: 'POST', path: '/session/:id/rename', auth: true, run: (req, res, p) => this.handleSessionRename(req, res, p.id) },
    // 群组换群（2026-11-26 群组规格）：写 meta.groupId，房间历史不迁移
    { method: 'PATCH', path: '/session/:id/group', auth: true, run: async (req, res, p) => sessionHandlers.handleSessionGroup(this.sessionIo, req, res, p.id) },
    { method: 'GET', path: '/session/:id/title/get', auth: true, run: async (_req, res, p) => this.handleSessionTitleGet(res, p.id) },
    // G10-C11 建项目面：原生文件选择器选完自动建项目——name=浏览器态(projectsRoot 下建目录+初始化)、
    // path=桌面壳态(系统对话框回全路径,直接注册外部根);同名幂等返回既有行
    { method: 'POST', path: '/workspace/create', auth: true, run: (req, res) => this.handleWorkspaceCreate(req, res) },
    // 移除工作区(2026-10-23):slug 入隐藏档,仅摘出侧栏;数据保留,重新 create 即原地加回
    { method: 'POST', path: '/workspace/hide', auth: true, run: (req, res) => this.handleWorkspaceHide(req, res) },
    // 项目注销(2026-12-08 用户裁定「项目删除=删除下拉选项;承载[会话/通道]先清否则 409」)
    { method: 'POST', path: '/workspace/delete', auth: true, run: (req, res) => this.handleWorkspaceDelete(req, res) },
    // 项目引用面(2026-12-08 用户裁定「删除项目弹窗提示相关的 sunx 和通道名称,否则阻断」):
    // sessions=count+标题,channels=配置指向该 root 的通道名
    { method: 'GET', path: '/workspace/refs', auth: true, run: async (req, res) => workspaceHandlers.handleWorkspaceRefs(this.workspaceIo, req, res) },
    // 项目显示名别名(2026-12-06 项目选择器 rename 面):workspace.json name 键置/摘——纯显示层,
    // slug/root/路径/数据档不动;成功即 config-changed('workspaces')全局帧广播(侧栏重拉)
    { method: 'POST', path: '/workspaces/rename', auth: true, run: (req, res) => this.handleWorkspaceRename(req, res) },
    // G14.69 原生选择定位:浏览器态 showDirectoryPicker 拿不到绝对路径——GUI 在所选目录落标记
    // 文件,daemon 全盘 BFS 找标记即得绝对路径(限时/噪声目录跳过/roots 可覆写供测试)
    { method: 'POST', path: '/workspace/locate', auth: true, run: (req, res) => this.handleWorkspaceLocate(req, res) },
    { method: 'POST', path: '/session/:id/steer/cancel', auth: true, run: async (req, res, p) => this.handleSteerCancel(req, res, p.id) },
    { method: 'POST', path: '/session/:id/steer/move', auth: true, run: async (req, res, p) => this.handleSteerMove(req, res, p.id) },
    { method: 'POST', path: '/session/:id/steer/front', auth: true, run: async (req, res, p) => this.handleSteerFront(req, res, p.id) },
    { method: 'POST', path: '/session/:id/steer/edit', auth: true, run: async (req, res, p) => this.handleSteerEdit(req, res, p.id) },
    { method: 'GET', path: '/session/:id/anchors', auth: true, run: async (_req, res, p) => this.handleAnchors(res, p.id) },
    { method: 'GET', path: '/session/:id/restore-plan', auth: true, run: async (req, res, p) => this.handleRestorePlan(req, res, p.id) },
    { method: 'POST', path: '/session/:id/rewind', auth: true, run: async (req, res, p) => this.handleBranch(req, res, p.id, 'rewind') },
    { method: 'POST', path: '/session/:id/fork', auth: true, run: async (req, res, p) => this.handleBranch(req, res, p.id, 'fork') },
    // G14.29 辅助问答：fork 整档旁路 + 隔离一轮，主会话零污染（TUI /btw 同机制）
    { method: 'POST', path: '/session/:id/btw', auth: true, run: (req, res, p) => this.handleSessionBtw(req, res, p.id) },
    // 辅助对话列表(2026-10-31 用户裁定「辅助对话持久化+编号页签」):主会话的 side 档清单
    // (GUI 重进主会话恢复 辅助对话 N 页签;sideOf=主 journal 的档按 mtime 正序)
    { method: 'GET', path: '/session/:id/sides', auth: true, run: async (_req, res, p) => this.handleSessionSides(res, p.id) },
    { method: 'POST', path: '/memory/rm', auth: true, run: (req, res) => this.handleMemoryRm(req, res) },
    { method: 'GET', path: '/memory', auth: true, run: async (req, res) => this.handleMemoryList(req, res) },
    { method: 'GET', path: '/session/:id/tasks', auth: true, run: async (_req, res, p) => this.handleSessionTasks(res, p.id) },
    // 后台任务停止面（2026-11-02 用户裁定「暂停=复用 task_stop,撤恢复」）：body {id: taskId}——
    // task_stop 同语义（abortLedger：exec 杀进程树/subagent 打断线），终态 stopped 即 task_wait 可见
    { method: 'POST', path: '/session/:id/tasks/stop', auth: true, run: async (req, res, p) => {
        const parsed = await this.readJson(req);
        if (!parsed.ok) return this.send(res, parsed.status, { error: parsed.error });
        sessionHandlers.handleTaskStop(this.sessionIo, res, p.id, String((parsed.body as { id?: unknown }).id ?? ''));
      } },

    // 内置浏览器会话键(2026-11-03):GUI 侧栏 webview 持久分区 persist:sx-<key> 与插件连接同键
    { method: 'GET', path: '/session/:id/browser-key', auth: true, run: async (_req, res, p) => {
        const s = this.sessionFor(res, p.id);
        if (s !== undefined) this.send(res, 200, { key: s.ensureBrowserKey() });
      } },
    { method: 'GET', path: '/session/:id/context', auth: true, run: async (_req, res, p) => this.handleSessionContext(res, p.id) },
    // G14.2xx b 影子投影水合面:journal shadow 行全量(board/delegation/subagent)+ cut 水位——
    // GUI 刷新/重连后会话打开时拉取清零重放(WS 环窗对长会话子智能体流必溢出,恢复唯一可靠入口)
    { method: 'GET', path: '/session/:id/shadow-events', auth: true, run: async (_req, res, p) => this.handleShadowEvents(res, p.id) },
    // G6 文件预览面：会话 root 内只读文本预览（Files 页消费；判界/二进制/512KB 截断语义见 handleFile）
    { method: 'GET', path: '/session/:id/file', auth: true, run: async (req, res, p) => this.handleFile(req, res, p.id) },
    // G7 diff 面：write 调用 pre-image ↔ 磁盘现文件双内容（Chat write 展开消费；查询面见 handleDiff）
    { method: 'GET', path: '/session/:id/diff', auth: true, run: async (req, res, p) => this.handleDiff(req, res, p.id) },
    // G8b T4 tree 面：会话 root 内单层目录列举（Files 页树消费；忽略集/500 上限/判界语义见 handleTree）
    { method: 'GET', path: '/session/:id/tree', auth: true, run: async (req, res, p) => this.handleTree(req, res, p.id) },
    // 2026-11-04 计划页签数据面：数据目录计划书清单（名/绝对路径/末次生成时刻，mtime 降序——PlansTab 消费）
    { method: 'GET', path: '/session/:id/plans', auth: true, run: async (req, res, p) => fileHandlers.handlePlans(this.sessionIo, req, res, p.id) },
    { method: 'POST', path: '/session/:id/attach', auth: true, run: (req, res, p) => this.handleAttach(req, res, p.id) },
    // sunx 重开链（2026-11-15 sunx P3 Task 2）：POST /sunx/attach {journalId}——容器按 journalId 定位域
    // 目录,壳出生即 sunx 形态+attachSessionIn 全链复用（reCast/播种/重布防/恢复轮）。INVALID_ARG→400
    // （未知域/坏 id/根缺场）/INVALID_STATE→409（在座运行中竞争）；200 {ok,sessionId,root}（并置激活）。
    // GUI 侧 Task 3 切数据源——本端点为 connection.attachSunx 封装的就绪面
    { method: 'POST', path: '/sunx/attach', auth: true, run: (req, res) => this.handleSunxAttach(req, res) },
    // 会话 chip 直达重开链（2026-12-09）：POST /sessions/attach-by-id {journalId}——在座热命中直接激活，
    // 否则三容器（sunx/projects/channels）+ SUNSHINEX_DATA_DIR 自动寻址建壳并 attach，跨项目/远程/SUNX/通道统一入口
    { method: 'POST', path: '/sessions/attach-by-id', auth: true, run: (req, res) => this.handleAttachById(req, res) },
    // GET /sunx/sessions（2026-11-15 sunx P3 Task 3 数据源改向）：sunx 域容器全域枚举——GUI SUNX
    // 组/总览页数据源单点（宿主 /sessions 聚合不再过路 sunx）
    { method: 'GET', path: '/sunx/sessions', auth: true, run: async (_req, res) => this.handleSunxSessions(res) },
    // 群组面（2026-11-26 群组规格 §4.1）：群 CRUD / 详情 / 房间读取 / 查询 / 群主发送
    { method: 'GET', path: '/sunx/groups', auth: true, run: async (_req, res) => this.handleSunxGroupsList(res) },
    { method: 'POST', path: '/sunx/groups', auth: true, run: (req, res) => this.handleSunxGroupCreate(req, res) },
    { method: 'GET', path: '/sunx/groups/:id', auth: true, run: async (_req, res, p) => this.handleSunxGroupDetail(res, p.id) },
    { method: 'PATCH', path: '/sunx/groups/:id', auth: true, run: (req, res, p) => this.handleSunxGroupRename(req, res, p.id) },
    { method: 'DELETE', path: '/sunx/groups/:id', auth: true, run: async (_req, res, p) => this.handleSunxGroupDelete(res, p.id) },
    { method: 'GET', path: '/sunx/groups/:id/messages', auth: true, run: async (req, res, p) => this.handleSunxGroupMessages(req, res, p.id) },
    { method: 'GET', path: '/sunx/groups/:id/search', auth: true, run: async (req, res, p) => this.handleSunxGroupSearch(req, res, p.id) },
    { method: 'POST', path: '/sunx/groups/:id/send', auth: true, run: async (req, res, p) => this.handleSunxGroupSend(req, res, p.id) },
    // 2026-10-21 归档面:双寻址(daemon 会话 id 或 journalId)+ 跨工作区归档列表(归档页消费)
    { method: 'POST', path: '/session/:id/archive', auth: true, run: async (req, res, p) => {
        const parsed = await this.readJson(req);
        if (!parsed.ok) return this.send(res, parsed.status, { error: parsed.error });
        sessionHandlers.handleSessionArchive(this.sessionIo, res, p.id, parsed.body as { archived?: unknown });
      } },
    { method: 'GET', path: '/sessions/archived', auth: true, run: async (_req, res) => sessionHandlers.handleSessionsArchived(this.sessionIo, res) },
    // 缓存面（2026-11-21 spec §5）：登记表三档口径——GET 报体积/保留期信息，POST 受控清理
    // （ids 缺省=safe 全档；http-cache 归壳 IPC，不经本端点）
    { method: 'GET', path: '/cache', auth: true, run: async (_req, res) => handleCacheStatus(this.cacheIo, res) },
    { method: 'POST', path: '/cache/clear', auth: true, run: async (req, res) => handleCacheClear(this.cacheIo, req, res) },
    // 受控删除(2026-10-21 门禁升级):双寻址同 archive;未归档 409;归档态 purgeSession 真清全家
    { method: 'POST', path: '/session/:id/delete', auth: true, run: async (_req, res, p) => this.handleDelete(res, p.id) },
    // G8b T3 pty 面：分配（shell 探测 daemon 内定，cols/rows 缺省 80/24）+ kill（幂等）
    { method: 'POST', path: '/session/:id/pty', auth: true, run: (req, res, p) => this.handlePtyAlloc(req, res, p.id) },
    { method: 'DELETE', path: '/session/:id/pty/:ptyId', auth: true, run: async (_req, res, p) => this.handlePtyKill(res, p.id, p.ptyId) },
    // 2026-10-27 欢迎页全局草稿:App 级 pty（终端页签不绑会话;root 直供 cwd,owner '@app'）
    { method: 'POST', path: '/app/pty', auth: true, run: (req, res) => ptyHandlers.handleAppPtyAlloc(this.ptyIo, req, res) },
    { method: 'DELETE', path: '/app/pty/:ptyId', auth: true, run: async (_req, res, p) => ptyHandlers.handleAppPtyKill(this.ptyIo, res, p.ptyId) },
    // 2026-10-27 欢迎页全局草稿:App 级文件读（注册工作区根信任域,不绑会话;handler 同步,async 包一层
    // 适配 Route.run 的 Promise<void> 契约——f08cbd6 带伤入库,HEAD tsc 不通,技术债轮补直）
    { method: 'GET', path: '/app/file', auth: true, run: async (req, res) => fileHandlers.handleAppFile(this.fileIo, req, res) },
    // 侧栏「此电脑」浏览树（2026-12-09 用户裁定「侧栏本地和远程的目录都能打开」）：root 寻址不绑
    // 会话——本地形态缺省 homedir、ssh:// root 走通道远端面（handleTreeRemote 复用）；行携带 abs
    // 绝对路径（GUI 开签免二次拼接，见 handleAppTree）
    { method: 'GET', path: '/app/tree', auth: true, run: async (req, res) => fileHandlers.handleAppTree(this.fileIo, req, res) },
    // G4 挂起回执面：pid 为 daemon 级挂起票据（会话无关路由——pid 本身寻址，无会话维前缀）
    { method: 'POST', path: '/approval/:pid', auth: true, run: (req, res, p) => this.handleApprovalReply(req, res, p.pid) },
    { method: 'POST', path: '/ask/:pid/reply', auth: true, run: (req, res, p) => this.handleAskReply(req, res, p.pid) },
    // plan 审批回执（阶段三 plan-arm,spec §5.1）：planFlow 裁决卡回执——{approved,feedback?}
    { method: 'POST', path: '/plan-approval/:pid', auth: true, run: (req, res, p) => this.handlePlanApprovalReply(req, res, p.pid) },
    // T2 工作区注册表 + 恢复面：workspaces 扫描 / sessions 列档 / dirpicker 目录选择
    { method: 'GET', path: '/workspaces', auth: true, run: async (_req, res) => this.handleWorkspaces(res) },
    { method: 'GET', path: '/sessions', auth: true, run: async (req, res) => this.handleSessions(req, res) },
    { method: 'GET', path: '/sessions/recent', auth: true, run: async (_req, res) => this.handleSessionsRecent(res) },
    { method: 'GET', path: '/commands', auth: true, run: async (_req, res) => this.send(res, 200, { ...listCommands(), supported: COMMAND_SUPPORT }) },
    // G14.113 分支清单/切换(欢迎页分支选择弹窗;root 必传 query/body)。
    // root 入参统一经 rootArg(Task 9):远程形态保 ssh:// URI 原样(session-changes 路由单点按
    // URI 判定+拆远端路径;path.resolve 会把 URI 揉成本地杂交串),本地维持 resolve 归一(既有语义)
    { method: 'GET', path: '/git/branches', auth: true, run: async (req, res) => {
        const root = urlOf(req).searchParams.get('root') ?? '';
        if (root === '') return this.send(res, 400, { error: 'root query param required' });
        this.send(res, 200, await gitBranches(this.rootArg(root)));
      } },
    // 新建分支不切换(2026-11-10 用户裁定「欢迎页创建分支只创建」)
    { method: 'POST', path: '/git/branch-create', auth: true, run: async (req, res) => {
        const parsed = await this.readJson(req);
        if (!parsed.ok) return this.send(res, parsed.status, { error: parsed.error });
        const b = parsed.body as { root?: unknown; branch?: unknown };
        if (typeof b.root !== 'string' || typeof b.branch !== 'string') return this.send(res, 400, { error: 'root and branch required' });
        const r = await createBranch(this.rootArg(b.root), b.branch);
        if (!r.ok) return this.send(res, r.error.code === 'BRANCH_NAME' ? 400 : 409, { error: r.error.message, code: r.error.code });
        this.send(res, 200, { ok: true });
      } },
    // 拉取远程分支到本地(2026-11-13 用户裁定「分支弹窗支持 fetch 按钮」):fetch --all --prune
    // + 仅远程分支逐个建本地跟踪分支;fetched=本次新建清单
    { method: 'POST', path: '/git/fetch', auth: true, run: async (req, res) => {
        const parsed = await this.readJson(req);
        if (!parsed.ok) return this.send(res, parsed.status, { error: parsed.error });
        const b = parsed.body as { root?: unknown };
        if (typeof b.root !== 'string' || b.root === '') return this.send(res, 400, { error: 'root required' });
        const r = await fetchRemoteBranches(this.rootArg(b.root));
        // 非 git 根 400 语义错;其余(引用枚举失败)409 可读错——远程不可达只降级 warning 不整单失败
        if (!r.ok) return this.send(res, r.error.code === 'NOT_GIT' ? 400 : 409, { error: r.error.message, code: r.error.code });
        this.send(res, 200, { ok: true, fetched: r.value.fetched, ...(r.value.warning !== undefined ? { warning: r.value.warning } : {}) });
      } },
    // 切换代价面(2026-11-10 用户裁定「切换分支弹确认」):numstat 汇总+未提交改动数,确认框展示
    { method: 'GET', path: '/git/branch-diff', auth: true, run: async (req, res) => {
        const q = urlOf(req).searchParams;
        const root = q.get('root') ?? '';
        const branch = q.get('branch') ?? '';
        if (root === '' || branch === '') return this.send(res, 400, { error: 'root and branch query params required' });
        const r = await branchDiffStat(this.rootArg(root), branch);
        if (!r.ok) return this.send(res, r.error.code === 'NOT_GIT' ? 404 : 400, { error: r.error.message, code: r.error.code });
        this.send(res, 200, r.value);
      } },
    // G14.121 工作区文件索引(@ 文件面板;root 必传,文件按 mtime 倒序=最近改动优先;dirs=尾斜杠目录清单,@面板滤目录用)
    { method: 'GET', path: '/workspace/files', auth: true, run: async (req, res) => {
        const root = urlOf(req).searchParams.get('root') ?? '';
        if (root === '') return this.send(res, 400, { error: 'root query param required' });
        const idx = await workspaceFiles(this.rootArg(root));
        this.send(res, 200, { files: idx.files, dirs: idx.dirs });
      } },
    // Web 标签页名/站标(2026-10-25 用户报障「页签只显 host+地球图标」):iframe 跨域拒访,页名/
    // 图标服务端代取——尽力而为面,解析失败回空字段(GUI 退 host/地球,不报错)
    { method: 'GET', path: '/web/meta', auth: true, run: async (req, res) => {
        const target = urlOf(req).searchParams.get('url') ?? '';
        if (target === '') return this.send(res, 400, { error: 'url query param required' });
        this.send(res, 200, (await fetchWebMeta(target)) ?? { title: '', icon: '' });
      } },
    { method: 'POST', path: '/git/checkout', auth: true, run: async (req, res) => {
        const parsed = await this.readJson(req);
        if (!parsed.ok) return this.send(res, parsed.status, { error: parsed.error });
        const root = (parsed.body as { root?: unknown }).root;
        const branch = (parsed.body as { branch?: unknown }).branch;
        const create = (parsed.body as { create?: unknown }).create === true;
        if (typeof root !== 'string' || typeof branch !== 'string') return this.send(res, 400, { error: 'root and branch required' });
        const r = await checkoutBranch(this.rootArg(root), branch, create);
        // DIRTY_TREE=未提交改动阻断切换:409 带 code,前端弹「提交并切换」确认(2026-11-09 用户裁定)
        if (!r.ok) return this.send(res, r.error.code === 'DIRTY_TREE' ? 409 : 400, { error: r.error.message, code: r.error.code });
        this.send(res, 200, { ok: true });
      } },
    { method: 'POST', path: '/git/commit-checkout', auth: true, run: async (req, res) => {
        const parsed = await this.readJson(req);
        if (!parsed.ok) return this.send(res, parsed.status, { error: parsed.error });
        const b = parsed.body as { root?: unknown; branch?: unknown; create?: unknown; message?: unknown };
        if (typeof b.root !== 'string' || typeof b.branch !== 'string') return this.send(res, 400, { error: 'root and branch required' });
        const message = typeof b.message === 'string' && b.message.trim() !== '' ? b.message : `chore: commit pending changes before switching to ${b.branch}`;
        const r = await commitAndCheckout(this.rootArg(b.root), b.branch, b.create === true, message);
        if (!r.ok) return this.send(res, 400, { error: r.error.message, code: r.error.code });
        this.send(res, 200, { ok: true });
      } },
    { method: 'GET', path: '/session/:id/git-status', auth: true, run: async (_req, res, p) => {
        const session = this.sessionFor(res, p.id);
        if (session === undefined) return;
        const res2 = await gitStatusMap(session.root);
        if (!res2.ok) return this.send(res, 500, { error: res2.error });
        this.send(res, 200, res2.value);
      } },
    // G14.99 工作区未提交变动面（Diff 标签数据源）：git 只读清单/单文件内容/提交/推送
    { method: 'GET', path: '/session/:id/changes', auth: true, run: async (_req, res, p) => {
        const session = this.sessionFor(res, p.id);
        if (session === undefined) return;
        const r = await listChanges(session.root);
        if (!r.ok) return this.send(res, 500, { error: r.error });
        this.send(res, 200, r.value);
      } },
    // 产物库聚合端点(2026-11-12 spec §6.2):内存当轮面 + journal 落档面合并,跨 run 去重保最新含子 run
    { method: 'GET', path: '/session/:id/artifacts', auth: true, run: async (_req, res, p) => {
        const session = this.sessionFor(res, p.id);
        if (session === undefined) return;
        this.send(res, 200, session.artifactsAggregated());
      } },
    { method: 'GET', path: '/session/:id/changes/content', auth: true, run: async (req, res, p) => {
        const session = this.sessionFor(res, p.id);
        if (session === undefined) return;
        const q = urlOf(req).searchParams;
        const rel = q.get('path') ?? '';
        const areaQ = q.get('area');
        const r = await changeContent(session.root, rel, areaQ === 'staged' || areaQ === 'unstaged' ? areaQ : undefined);
        if (!r.ok) return this.send(res, 400, { error: r.error });
        this.send(res, 200, r.value);
      } },
    { method: 'POST', path: '/session/:id/changes/commit', auth: true, run: async (req, res, p) => {
        const session = this.sessionFor(res, p.id);
        if (session === undefined) return;
        const parsed = await this.readJson(req);
        if (!parsed.ok) return this.send(res, parsed.status, { error: parsed.error });
        const message = (parsed.body as { message?: unknown }).message;
        if (typeof message !== 'string') return this.send(res, 400, { error: 'message required' });
        const r = await commitChanges(session.root, message, (parsed.body as { staged?: unknown }).staged === true);
        if (!r.ok) return this.send(res, 400, { error: r.error });
        this.send(res, 200, { ok: true, out: r.value.out });
      } },
    // 2026-11-09 审查页两区:暂存/取消暂存(撤销已暂存,改动退回工作区)/丢弃未暂存;paths 缺省=该区全部
    ...(['stage', 'unstage', 'discard'] as const).map((op) => ({
      method: 'POST' as const,
      path: `/session/:id/changes/${op}`,
      auth: true,
      run: async (req: http.IncomingMessage, res: http.ServerResponse, p: Record<string, string>) => {
        const session = this.sessionFor(res, p.id);
        if (session === undefined) return;
        const parsed = await this.readJson(req);
        if (!parsed.ok) return this.send(res, parsed.status, { error: parsed.error });
        const raw = (parsed.body as { paths?: unknown }).paths;
        const paths = Array.isArray(raw) && raw.every((x) => typeof x === 'string') ? (raw as string[]) : undefined;
        const fn = op === 'stage' ? stageChanges : op === 'unstage' ? unstageChanges : discardUnstaged;
        const r = await fn(session.root, paths);
        if (!r.ok) return this.send(res, 400, { error: r.error.message, code: r.error.code });
        this.send(res, 200, { ok: true });
      },
    })),
    { method: 'POST', path: '/session/:id/changes/push', auth: true, run: async (_req, res, p) => {
        const session = this.sessionFor(res, p.id);
        if (session === undefined) return;
        const r = await pushChanges(session.root);
        if (!r.ok) return this.send(res, 400, { error: r.error });
        this.send(res, 200, { ok: true, out: r.value.out });
      } },
    { method: 'POST', path: '/session/:id/changes/restore', auth: true, run: async (req, res, p) => {
        const session = this.sessionFor(res, p.id);
        if (session === undefined) return;
        const parsed = await this.readJson(req);
        if (!parsed.ok) return this.send(res, parsed.status, { error: parsed.error });
        const pathArg = (parsed.body as { path?: unknown }).path;
        if (typeof pathArg !== 'string') return this.send(res, 400, { error: 'path required' });
        const r = await restoreChange(session.root, pathArg);
        if (!r.ok) return this.send(res, 400, { error: r.error });
        this.send(res, 200, { ok: true });
      } },
    // 轮次 checkpoint 面(2026-11-10 用户裁定「每轮精确看到自己的改动、能撤销」):run+path 寻址
    // journal/内存 runmeta.turn——冻结前像/后像 blob,不走 git 现值(轮 diff 永不漂移)
    { method: 'GET', path: '/session/:id/turn-diff', auth: true, run: async (req, res, p) => {
        const session = this.sessionFor(res, p.id);
        if (session === undefined) return;
        const q = urlOf(req).searchParams;
        const run = Number(q.get('run'));
        const rel = q.get('path') ?? '';
        if (!Number.isInteger(run) || run < 0 || rel === '') return this.send(res, 400, { error: 'run and path query params required' });
        const turn = session.turnChangeFor(run, rel);
        if (turn === undefined) return this.send(res, 404, { error: 'no checkpoint' });
        const sink = session.runtime.harness.writeSnapshot;
        this.send(res, 200, { path: turn.path, ...turnDiffContent(turn, (h) => sink.readBlob(h), MAX_PREVIEW_BYTES) });
      } },
    { method: 'POST', path: '/session/:id/turn-restore', auth: true, run: async (req, res, p) => {
        const session = this.sessionFor(res, p.id);
        if (session === undefined) return;
        const parsed = await this.readJson(req);
        if (!parsed.ok) return this.send(res, parsed.status, { error: parsed.error });
        const run = (parsed.body as { run?: unknown }).run;
        const raw = (parsed.body as { paths?: unknown }).paths;
        if (typeof run !== 'number' || !Number.isInteger(run) || !Array.isArray(raw) || raw.some((x) => typeof x !== 'string')) {
          return this.send(res, 400, { error: 'run and paths required' });
        }
        const sink = session.runtime.harness.writeSnapshot;
        const results = (raw as string[]).map((rel) => {
          const turn = session.turnChangeFor(run, rel);
          if (turn === undefined) return { path: rel, ok: false, noCheckpoint: true };
          return restoreTurnFile(session.root, turn, (h) => sink.readBlob(h));
        });
        this.send(res, 200, { results });
      } },
    { method: 'POST', path: '/session/:id/command', auth: true, run: (req, res, p) => this.handleSessionCommand(req, res, p.id) },
    { method: 'GET', path: '/dirpicker', auth: true, run: async (req, res) => this.handleDirpicker(req, res) },
    // G8c T2 settings 面：effective 视图（来源分层 env>project>global>default）+ 项目级结构化改写
    // （含注释 409 引流 raw 编辑面；成功后清自填槽重载链，新会话即刻生效）
    { method: 'GET', path: '/settings', auth: true, run: async (req, res) => this.handleSettingsGet(req, res) },
    { method: 'PUT', path: '/settings', auth: true, run: (req, res) => this.handleSettingsPut(req, res) },
    // G8c T3 raw 双文件面：settings.json/mcp.json 原文编辑（JSONC 注释保真）——GET 原文复读 + PUT
    // 服务端验证拒存（验证口径=装载口径）+ 原子写；T2 结构化改写 409（含注释/畸形）的引流目标端点
    { method: 'GET', path: '/settings/raw', auth: true, run: async (req, res) => this.handleSettingsRawGet(req, res) },
    { method: 'PUT', path: '/settings/raw', auth: true, run: (req, res) => this.handleSettingsRawPut(req, res) },
    // G8c T4 mcp 面：两级遮蔽视图 + 单台真探测 + 项目级结构化写（mcp 装配期语义——写盘不触发
    // settings reload，新会话/下次装配生效）；Task 15 单条目操作端点（add/remove/enable/disable/
    // approve/deny——handler 薄封装 catalog 写面，config-changed 帧由写内 notify 直发）
    { method: 'GET', path: '/settings/mcp', auth: true, run: async (req, res) => this.handleMcpGet(req, res) },
    { method: 'POST', path: '/settings/mcp/probe', auth: true, run: (req, res) => this.handleMcpProbe(req, res) },
    { method: 'PUT', path: '/settings/mcp', auth: true, run: (req, res) => this.handleMcpPut(req, res) },
    { method: 'PUT', path: '/settings/mcp/op', auth: true, run: (req, res) => this.handleMcpOp(req, res) },
    // G8c T5 agents 面：两级宽容清单 + builtins 四角色 / 表单增删改（Task 15 起写面收口 catalog——
    // upsert 落新家、op 扩 enable|disable|migrate；写盘不触发 settings reload，装配期语义）
    { method: 'GET', path: '/settings/agents', auth: true, run: async (req, res) => this.handleAgentsGet(req, res) },
    { method: 'PUT', path: '/settings/agents', auth: true, run: (req, res) => this.handleAgentsPut(req, res) },
    // G8d T3 agents 全文面：agent.md frontmatter 后正文全文（AgentsPane 编辑播种升级——清单面
    // bodyPreview 200 帽的引流端点；id/scope 守卫与定位裁定同 PUT 面）
    { method: 'GET', path: '/settings/agents/body', auth: true, run: async (req, res) => this.handleAgentsBodyGet(req, res) },
    // agents-teams P1 teams 面：两级宽容清单 + 表单增删改 + team.md 章程全文（镜像 agents 三端点全套
    // 裁定——handler 薄封装 catalog/teams 写面，config-changed 帧由写内 notify 直发；id 词法严格 kebab
    // isValidTeamId 单点；写盘不触发 settings reload，装配期语义）
    { method: 'GET', path: '/settings/teams', auth: true, run: async (req, res) => this.handleTeamsGet(req, res) },
    { method: 'PUT', path: '/settings/teams', auth: true, run: (req, res) => this.handleTeamsPut(req, res) },
    { method: 'GET', path: '/settings/teams/body', auth: true, run: async (req, res) => this.handleTeamsBodyGet(req, res) },
    // sunx P2 Task 6 品性模板面：两级宽容清单只读端点（创建弹窗模板挑选数据源；无写端点——
    // 模板由用户手编文件落盘；全程宽容口径 catalog/sunx 单点，坏档 warnings 跳过不抛死）
    { method: 'GET', path: '/settings/sunx-templates', auth: true, run: async (req, res) => this.handleSunxTemplatesGet(req, res) },
    // 全局规范面(2026-11-05 设置页「全局规范」):全局 SUNSHINE.md 原文读写——PUT 写在 daemon 进程
    // 内,回声抑制+直发帧经 notify 注入(handleSunshinePut 薄面,watcher 'sunshine' 键同 suppress 口径)
    { method: 'GET', path: '/settings/sunshine', auth: true, run: async (_req, res) => configHandlers.handleSunshineGet(this.configIo, res) },
    { method: 'PUT', path: '/settings/sunshine', auth: true, run: async (req, res) => configHandlers.handleSunshinePut(this.configIo, req, res, () => this.notifySunshineWrite()) },
    // G8c T6 skills/memory-stats 面：三源分组清单（project 五根合并一组/user 全局/learned 工作区锚定；
    // 组内沿装载序去重、跨组不去重——展示面重复 id 保留）+ 主域记忆概览（条数+最近写入，只读零副作用）
    { method: 'GET', path: '/settings/skills', auth: true, run: async (req, res) => this.handleSkillsGet(req, res) },
    // 学习技能删除面(2026-10-31 GUI 学习技能页签/TUI /skills-rm 共用)
    { method: 'GET', path: '/settings/skills/body', auth: true, run: async (req, res) => configHandlers.handleSkillsBodyGet(this.configIo, req, res) },
    // 技能 chip 点击定位(2026-12-10):与装配面 loadSkills 同一优先级链,返回当前真正生效的文件
    { method: 'GET', path: '/settings/skills/resolve', auth: true, run: async (req, res) => configHandlers.handleSkillResolveGet(this.configIo, req, res) },
    { method: 'POST', path: '/settings/skills/rm', auth: true, run: async (req, res) => configHandlers.handleSkillsRemove(this.configIo, req, res) },
    { method: 'GET', path: '/settings/memory-stats', auth: true, run: async (req, res) => this.handleMemoryStatsGet(req, res) },
    // 2026-10-26 插件面：两级装载清单视图（loadEffectivePlugins 可视化，manifest/启用态/平台/装配
    // 摘要/语义键 config 逐行列示）+ settings 语义键 plugins.<id> 结构化写（含注释/畸形 409 引流
    // raw、原子写；root 在场成功后链重载——plugins 键随 settings 链生效语义）
    { method: 'GET', path: '/settings/plugins', auth: true, run: async (req, res) => this.handlePluginsGet(req, res) },
    { method: 'PUT', path: '/settings/plugins', auth: true, run: (req, res) => this.handlePluginsPut(req, res) },
    // Task 16 providers/permissions 结构化编辑收口：单条目操作端点（handler 薄封装 catalog 写面，
    // CatalogWriteError→409+hint 沿 mcp/op 同映射；providers 写后链重载——env/模型清单随 settings 链
    // 生效；permissions 装配期语义不 reload；config-changed 帧由写内 notify 直发）
    { method: 'PUT', path: '/settings/providers/op', auth: true, run: (req, res) => this.handleProvidersOp(req, res) },
    // 提供方连通探测(2026-11-17 用户裁定「模型列表加测试链接图标」):GET {baseUrl}/models,零 token
    { method: 'POST', path: '/settings/providers/probe', auth: true, run: async (req, res) => configHandlers.handleProvidersProbe(this.configIo, req, res) },
    // 单模型配置实测(2026-12-11 用户裁定):模型名/上下文/JSON 参数/图片多模态,首个异常回执进 toast
    { method: 'POST', path: '/settings/providers/model-test', auth: true, run: async (req, res) => configHandlers.handleProvidersModelTest(this.configIo, req, res) },
    // 桌面语音输入(2026-12-05):录音 base64 → 厂商 /audio/transcriptions 代理(transcribe.ts 单点;
    // 密钥恒 daemon 侧出站零回显;配置=语义键 transcribeProvider/transcribeModel)
    { method: 'POST', path: '/transcribe', auth: true, run: async (req, res) => this.handleTranscribe(req, res) },
    { method: 'PUT', path: '/settings/permissions/op', auth: true, run: (req, res) => this.handlePermissionsOp(req, res) },
    // 通道面（channels Task 9，spec §2/§8.3）：/settings/channels 结构化键写面（全局豁免单档——
    // 带 root 400/warnings 非空 400；写后 applyConfigs 热生效 + config-changed 直发，configIo 薄委托）
    // + /channels 运维面（健康快照/dry-run 测试/绑定读写/聊天域会话枚举——channelsHandlerIo 薄委托）
    { method: 'GET', path: '/settings/channels', auth: true, run: async (_req, res) => this.handleChannelsGet(res) },
    { method: 'PUT', path: '/settings/channels', auth: true, run: (req, res) => this.handleChannelsPut(req, res) },
    { method: 'GET', path: '/channels', auth: true, run: async (_req, res) => channelsHandlers.handleChannelsList(this.channelsHandlerIo, res) },
    // 快速创建（2026-11-29 用户裁定「扫码创建应用,预置好权限,通过后直接使用,默认快速创建」）:
    // 飞书应用注册 Device Flow 无状态中继（协议见 channels/quickcreate.ts;注册在 :id 前缀路由前
    // 防 quick-create 被当 :id 误配——同 bindings DELETE 先行惯例）
    { method: 'POST', path: '/channels/quick-create/begin', auth: true, run: async (_req, res) => channelsHandlers.handleChannelsQuickCreateBegin(this.channelsHandlerIo, res) },
    { method: 'POST', path: '/channels/quick-create/poll', auth: true, run: async (req, res) => channelsHandlers.handleChannelsQuickCreatePoll(this.channelsHandlerIo, req, res) },
    { method: 'POST', path: '/channels/:id/test', auth: true, run: async (_req, res, p) => channelsHandlers.handleChannelsTest(this.channelsHandlerIo, res, p.id) },
    // 通道权限自检（2026-11-25 用户裁定「创建通道时主动检测缺少哪些权限,给弹窗说明」）:
    // dry-run 独立实例探测,返 {ok, rows:[{scope,label,required,granted,fallback}]}
    { method: 'GET', path: '/channels/:id/permissions', auth: true, run: async (_req, res, p) => {
        const r = await this.channelsEngine.permissions(p.id);
        this.send(res, 200, r);
      } },
    // 通道密钥写面(2026-11-22 终形态修复波,spec §8.2):PUT {secret} → 全局 settings.json env 块
    // 密钥写面(2026-11-22 内联裁定:写 channels 条目 secret 字段,读面回显)。
    // 写后链重载(env 槽落 process.env——紧随的 testChannel/适配器下次启动取新值);响应零回显 secret
    { method: 'PUT', path: '/channels/:id/secret', auth: true, run: async (req, res, p) => channelsHandlers.handleChannelsSecretPut(this.channelsHandlerIo, req, res, p.id, () => this.reloadSettingsChain(null)) },
    { method: 'GET', path: '/channels/bindings', auth: true, run: async (_req, res) => channelsHandlers.handleChannelsBindingsGet(this.channelsHandlerIo, res) },
    { method: 'PUT', path: '/channels/bindings/:key', auth: true, run: async (req, res, p) => channelsHandlers.handleChannelsBindingPut(this.channelsHandlerIo, req, res, p.key) },
    { method: 'DELETE', path: '/channels/bindings/:key', auth: true, run: async (_req, res, p) => channelsHandlers.handleChannelsBindingDelete(this.channelsHandlerIo, res, p.key) },
    { method: 'GET', path: '/channels/sessions', auth: true, run: async (_req, res) => channelsHandlers.handleChannelsSessions(this.channelsHandlerIo, res) },
    // 通道真删除(2026-11-23 用户裁定「弹窗确认,真正的删除各种配置和目录」):条目移除+解绑+
    // 聊天域目录真删;afterWrite=applyConfigs 热生效+config-changed(handleChannelsPut 同款);
    // 注册在 bindings DELETE 之后防 /channels/bindings/:key 被 /channels/:id 前缀误配
    { method: 'DELETE', path: '/channels/:id', auth: true, run: async (_req, res, p) => channelsHandlers.handleChannelsDelete(this.channelsHandlerIo, res, p.id, (channels: ChannelConfig[]) => {
      this.channelsEngine.applyConfigs(channels);
      this.watcher.suppress('settings', 'global', null);
      this.broadcastFrame({ kind: 'config-changed', resource: 'settings', scope: 'global', root: null });
    }) },
    // 远程主机运维面（Task 10，spec 2026-11-24 远程工作区 SSH §4/§8）：主机 CRUD + 连接测试 +
    // 远程目录浏览——GUI Task 11-13 数据源。handler 薄层经 remoteHandlerIo 取 HostStore 单例
    // （T7 硬约束）与池结构面；写面成功 broadcast config-changed remote-hosts 帧（GUI 重拉）
    { method: 'GET', path: '/remote/hosts', auth: true, run: async (_req, res) => remoteHandlers.handleHostsList(this.remoteHandlerIo, res) },
    { method: 'POST', path: '/remote/hosts', auth: true, run: async (req, res) => remoteHandlers.handleHostsCreate(this.remoteHandlerIo, req, res) },
    { method: 'PATCH', path: '/remote/hosts/:id', auth: true, run: async (req, res, p) => remoteHandlers.handleHostsUpdate(this.remoteHandlerIo, req, res, p.id) },
    { method: 'DELETE', path: '/remote/hosts/:id', auth: true, run: async (_req, res, p) => remoteHandlers.handleHostsDelete(this.remoteHandlerIo, res, p.id) },
    { method: 'POST', path: '/remote/hosts/:id/test', auth: true, run: async (_req, res, p) => remoteHandlers.handleHostsTest(this.remoteHandlerIo, res, p.id) },
    { method: 'GET', path: '/remote/dirpicker', auth: true, run: async (req, res) => remoteHandlers.handleRemoteDirpicker(this.remoteHandlerIo, req, res) },
    // 裸端点 = 激活会话别名（G3 兼容裁定：G2 gui 面不破，v1.x 移除）；无 active 409
    { method: 'POST', path: '/submit', auth: true, run: (req, res) => this.handleSubmit(req, res, undefined) },
    { method: 'POST', path: '/steer', auth: true, run: (req, res) => this.handleSteer(req, res, undefined) },
    { method: 'POST', path: '/interrupt', auth: true, run: async (_req, res) => this.handleInterrupt(res, undefined) },
    { method: 'GET', path: '/snapshot', auth: true, run: async (req, res) => this.handleSnapshot(req, res, undefined) },
    // 远程暴露五端点（D119 批3 外提 serve/expose-handlers 单点）：exchange 单消费槽接管+status/enable/
    // disable/token-refresh 四薄委托——io getter 每请求取当帧触点面（槽位/token 随路由变更即时生效）
    ...exposeRoutes(() => this.exposeHandlerIo),
    // 4C-3 探针收编（spec §5.3）：仅 SUNSHINEX_PERF_PROBE=1 时注册的内部调试口（鉴权同会话维
    // 端点 auth:true——既有约定恒验除 healthz）；未开环境变量不注册（404 原样，零对象/零定时器）。
    // journal.bufferedSessions=常量 0（评审裁定口径）：暂无廉价导出的缓冲席统计（buffered journal
    // 批写面均为档实例私有态，外提全局计数非「trivially available」），按 brief 允许的 0 占位——
    // 将来落地计数源时此处单点换真值。M1/M2 升级门阈值逐字注记见 perfDelay 字段注
    ...(this.perfDelay !== undefined ? [{
      method: 'GET',
      path: '/debug/perf',
      auth: true,
      run: async (_req: http.IncomingMessage, res: http.ServerResponse): Promise<void> =>
        this.send(res, 200, { eventLoop: this.eventLoopPerfMs(), journal: { bufferedSessions: 0 } }),
    }] : []),
  ];

  /** /debug/perf 采样面（4C-3）：直方图按需读数——p50/p95/p99/max 换算 ns→ms（3 位小数），
   *  mean/stddev 附加可选；路由仅在探针开启时注册，此处 undefined 分支不可达（防御性全零）。
   *  mean/stddev 在零样本直方图上为 NaN——Number.isFinite 护栏归零，保证响应数值面 total */
  private eventLoopPerfMs(): { p50Ms: number; p95Ms: number; p99Ms: number; maxMs: number; meanMs: number; stddevMs: number } {
    const nsToMs = (ns: number): number => Math.round((ns / 1e6) * 1000) / 1000;
    const h = this.perfDelay;
    if (h === undefined) return { p50Ms: 0, p95Ms: 0, p99Ms: 0, maxMs: 0, meanMs: 0, stddevMs: 0 };
    return {
      p50Ms: nsToMs(h.percentile(50)),
      p95Ms: nsToMs(h.percentile(95)),
      p99Ms: nsToMs(h.percentile(99)),
      maxMs: nsToMs(h.max),
      meanMs: Number.isFinite(h.mean) ? nsToMs(h.mean) : 0,
      stddevMs: Number.isFinite(h.stddev) ? nsToMs(h.stddev) : 0,
    };
  }

  /** 路由匹配（段参数 :name）：段数与字面段全等才命中；参数段解码（失败按字面处理，不命中） */
  private matchRoute(method: string, pathname: string): { route: Route; params: Record<string, string> } | undefined {
    const segs = pathname.split('/').filter((s) => s.length > 0);
    for (const route of this.routes) {
      const rSegs = route.path.split('/').filter((s) => s.length > 0);
      if (route.method !== method || rSegs.length !== segs.length) continue;
      const params: Record<string, string> = {};
      let hit = true;
      for (let i = 0; i < rSegs.length; i++) {
        if (rSegs[i].startsWith(':')) {
          try {
            params[rSegs[i].slice(1)] = decodeURIComponent(segs[i]);
          } catch {
            params[rSegs[i].slice(1)] = segs[i];
          }
        } else if (rSegs[i] !== segs[i]) {
          hit = false;
          break;
        }
      }
      if (hit) return { route, params };
    }
    return undefined;
  }

  private dispatch(req: http.IncomingMessage, res: http.ServerResponse, token: string | undefined): void {
    const url = urlOf(req);
    const matched = this.matchRoute(req.method ?? 'GET', url.pathname);
    if (matched) {
      // 鉴权（§4.3/G10 收敛 + Task 3 隧道强制鉴权）：语义单点收编 authorizeHttp——本机直连 token 在场
      // 才验 Bearer（undefined=免鉴权档，恒绑回环兜底）；隧道流量（cf-ray 在场）对 auth:true 端点强制
      // expose cookie。401 先于会话解析（不泄露会话语义）
      if (matched.route.auth && !this.authorizeHttp(req, token)) {
        this.send(res, 401, { error: 'unauthorized' });
        return;
      }
      matched.route.run(req, res, matched.params).catch((err) => {
        console.error('[serve] handler error:', err);
        if (!res.headersSent) this.send(res, 500, { error: 'internal error' });
        else res.end();
      });
      return;
    }
    // API 未命中的 GET 且静态产物在场（G3 静态挂载）：安全拼接 + mime + gzip + SPA 兜底；仅 GET（HEAD/POST 不挂）
    if (req.method === 'GET' && this.staticReady) {
      this.handleStatic(url.pathname, req.headers['accept-encoding'], res).catch((err) => {
        console.error('[serve] static error:', err);
        if (!res.headersSent) this.send(res, 500, { error: 'internal error' });
        else res.end();
      });
      return;
    }
    // 静态缺失提示（G1 裁定：恒定 hint；GET/POST 未知路径统一带 hint）
    this.send(res, 404, { error: 'not found', hint: GUI_ASSETS_HINT });
  }

  /** expose token 读档单点（ctor + reloadExposeState 共用）：档缺失/JSON 损坏/token 缺键=undefined
   *  （不击穿 daemon 启动——暴露档属可选旁车，坏档语义等同未启用；loadExposeState 全吞异常恒不抛，
   *  此处无需再兜 try） */
  private readExposeToken(): string | undefined {
    const t = loadExposeState(exposeStateDir())?.token;
    return typeof t === 'string' && t !== '' ? t : undefined;
  }

  /** expose 状态热载（Task 3 测试面；Task 4 restore/refreshToken 同步入口）：重读 expose-state.json
   *  刷新内存持有——鉴权热路径保持零文件 IO */
  reloadExposeState(): void {
    this.exposeToken = this.readExposeToken();
  }

  /** HTTP 鉴权单点（Task 3 隧道强制鉴权）：隧道流量（cf-ray 在场——cloudflared 转发恒带）对 auth:true
   *  端点强制 sx_expose cookie+单消费槽位双判（token cookie 恒时验证/槽位比对细节在
   *  expose-handlers.authorizeTunnelRequest 域件——D119 批3 外提,判别钉语义原样）；本机直连维持
   *  既有语义一字不改（token undefined=免鉴权档放行 / 显式 token 验 Bearer——恒时比较不做：
   *  token 非密钥材料，回环面时序侧信道无实义，原 dispatch 注释语义原样收编） */
  private authorizeHttp(req: http.IncomingMessage, token: string | undefined): boolean {
    if (isTunnelRequest(req.headers)) {
      return authorizeTunnelRequest(this.exposeHandlerIo, req.headers);
    }
    return token === undefined || req.headers.authorization === `Bearer ${token}`;
  }

  /** expose 触点面（D119 批3 域件 io,scheduleHandlerIo/channelsHandlerIo 同模式 getter——每请求
   *  取当帧:槽位/token 内存权威留本类,路由域经注入读写零旁路） */
  private get exposeHandlerIo(): ExposeHandlerIo {
    return {
      send: (res, status, body) => this.send(res, status, body),
      readJson: (req) => this.readJson(req),
      expose: this.expose,
      wsHub: this.wsHub,
      exposeToken: () => this.exposeToken,
      reloadExposeState: () => this.reloadExposeState(),
      consumer: () => this.exposeConsumer,
      setConsumer: (consumer) => {
        this.exposeConsumer = consumer;
      },
    };
  }

  /** 静态文件面（G3）：pathname → 解码（%2E%2E 类编码穿越在 URL 解析后才现形）→ join+normalize →
   *  必须仍在 staticRoot 内（前缀判定含分隔符，root 本体即 / 兜底 index.html）→ 未命中（缺失/目录）
   *  落 SPA 兜底 index.html，兜底亦缺才 404+hint。穿越越界直接 404——不落 SPA 兜底（防以 200 html
   *  掩盖探测）。免鉴权：GUI 壳非密钥材料，token 只保 API 面 */
  private async handleStatic(pathname: string, acceptEncoding: string | string[] | undefined, res: http.ServerResponse): Promise<void> {
    let rel: string;
    try {
      rel = decodeURIComponent(pathname);
    } catch {
      this.send(res, 404, { error: 'not found', hint: GUI_ASSETS_HINT });
      return;
    }
    const target = path.normalize(path.join(this.staticRoot, rel));
    if (target !== this.staticRoot && !target.startsWith(this.staticRoot + path.sep)) {
      this.send(res, 404, { error: 'not found', hint: GUI_ASSETS_HINT });
      return;
    }
    const enc = Array.isArray(acceptEncoding) ? acceptEncoding.join(',') : (acceptEncoding ?? '');
    const acceptGzip = /\bgzip\b/i.test(enc);
    const asset = await readStaticAsset(target, acceptGzip);
    if (asset !== null) {
      const headers: Record<string, string> = {
        'content-type': asset.mime,
        'content-length': String(asset.body.length),
      };
      // Vite /assets/* 文件名带内容哈希，允许浏览器长缓存（刷新/重连零重复下载 5.5MB JS）
      if (pathname.startsWith('/assets/')) {
        headers['cache-control'] = 'public, max-age=31536000, immutable';
      }
      if (asset.gzipped) {
        headers['content-encoding'] = 'gzip';
        headers['vary'] = 'Accept-Encoding';
      }
      res.writeHead(200, headers);
      res.end(asset.body);
      return;
    }
    const index = await readStaticAsset(path.join(this.staticRoot, 'index.html'), acceptGzip);
    if (index !== null) {
      // G14.95 no-cache:index.html 恒回源(assets 文件名带内容 hash 可长缓存)——开发迭代不再踩旧壳缓存
      const headers: Record<string, string> = {
        'content-type': 'text/html; charset=utf-8',
        'cache-control': 'no-cache',
        'content-length': String(index.body.length),
      };
      if (index.gzipped) {
        headers['content-encoding'] = 'gzip';
        headers['vary'] = 'Accept-Encoding';
      }
      res.writeHead(200, headers);
      res.end(index.body);
      return;
    }
    this.send(res, 404, { error: 'not found', hint: GUI_ASSETS_HINT });
  }

  /** body 读取 + JSON 解析：解析失败/超限统一以 {status, error} 回执，不抛出（dispatch 已兜 500，此处提前收口带准确码） */
  private async readJson(req: http.IncomingMessage, cap: number = MAX_BODY_BYTES): Promise<{ ok: true; body: unknown } | { ok: false; status: number; error: string }> {
    const chunks: Buffer[] = [];
    let size = 0;
    for await (const chunk of req) {
      size += (chunk as Buffer).length;
      if (size > cap) return { ok: false, status: 413, error: 'payload too large' };
      chunks.push(chunk as Buffer);
    }
    try {
      return { ok: true, body: JSON.parse(Buffer.concat(chunks).toString('utf8')) };
    } catch {
      return { ok: false, status: 400, error: 'invalid json body' };
    }
  }

  /** 会话解析单点：id=undefined 走激活别名（无 active 409 {no active session}——G3 裸端点兼容裁定）；
   *  显式 id 未知 404 {unknown session}。响应已发即回 undefined（调用方直返） */
  private sessionFor(res: http.ServerResponse, id: string | undefined): SessionRuntime | undefined {
    if (id === undefined) {
      const active = this.active !== undefined ? this.sessions.get(this.active) : undefined;
      if (active === undefined) {
        this.send(res, 409, { error: 'no active session' });
        return undefined;
      }
      return active;
    }
    const session = this.sessions.get(id);
    if (session === undefined) {
      this.send(res, 404, { error: 'unknown session' });
      return undefined;
    }
    return session;
  }

  /** POST /session/new {root, mode?}（spec §4.1）：root 必填（无 root 400+迁移提示——旧裸软重置语义让位
   *  /session/:id/reset）；可选 mode:'acceptEdits' 透传 createSession（G4 补面：HTTP 建 acceptEdits 会话——CLI
   *  --manual 只作用预选会话,无此面 e2e/客户端无法经 HTTP 装配 acceptEdits;其余值含缺省 = full-access 零变化）；
   *  createSession 单点（存在性/目录校验 INVALID_ARG → 400）→ 200 {ok,sessionId} */

  /** submit 处理（会话维 + 裸别名共用）：goal 非空 string 校验 → 会话 run 锁（409 拒二次提交）→
   *  202 即回（受理面；run 异步收束细节见 SessionRuntime.submit） */

  /** interrupt 处理：无在跑 run 409；中止信号发出即 200（run 以 stopReason=interrupted 收束后清锁）。
   *  G4 裁定 3：中止后该会话全部未决挂起以 deny/dismissed 回填并清表——asker promise 不回填则被中止
   *  run 永不收束（僵尸 run） */

  /** steer 处理（G3）：text 非空 string 校验（空白串与 enqueue 的 trim-忽略口径一致前置拒——静默
   *  no-op 的 200 比显式 400 更糟）→ 入该会话 steering → 恒 200 {ok:true}，无 409 分径（裁定：
   *  steering 非独占面，排队语义即承诺） */

  /** reset 处理（旧 /session/new 软重置语义迁入）：中止在跑 run + 换新运行时 + 清投影/转录/缓冲，
   *  200 {ok:true}（语义面见 SessionRuntime.reset）。G4：中止前该会话挂起回填（deny/dismissed——
   *  同 interrupt 裁定 3，防僵尸 asker promise 拖住被中止 run）；收尾广播 `{kind:'reset', sessionId}`
   *  通知帧（裁定 7：GUI 清本地投影重播种；无 seq，不入单调序列） */

  /** POST /approval/:pid {decision}（G4）：挂起表命中且 kind 对 → resolve + notice 事件帧（经该会话
   *  pump，转录可见）+ 200 {ok:true}；未知 pid / 已决（重复回执）/ kind 不符（ask 挂起错打 approval
   *  端点）统一 404；decision 非法字面 400（ApprovalDecision = 'allow'|'always'|'deny'） */

  /** POST /ask/:pid/reply {answer}（G4）：同构 approval 回执——AskUserAnswer 三态载荷校验（400）→
   *  命中且 kind 对 resolve + notice（`ask <pid> answered`）+ 200；未知/已决/kind 不符 404 */

  /** snapshot 处理：会话快照单点（载荷形态见 SessionRuntime.snapshotResponse）。G5 增挂起段——
   *  daemon 侧合并（snapshotResponse 保持 session 内聚不持挂起表）：本会话过滤（entry.sessionId）
   *  → [{pid, kind, req}]（G7 增 req=挂起表 entry.req 直序列化——连接层 pid 去重拦了重连重发帧，
   *  snapshot.pending 是 GUI 刷新/reseed 后卡内容的唯一来源），跨会话卡恢复（GUI 刷新/重连后重放
   *  挂起面）的基座 */
  /** POST /session/:id/title {text}(G10-C7):模型一次性总结会话标题(≤20 字,只回标题本身);
   *  无状态不落盘——标题缓存与编辑态由客户端 localStorage 承载;模型未接线/调用失败 503 降级 */

  /** 会话 id 形验（旁车文件名面）：newSessionId 产物字符集（时间戳+随机尾/attach journal id 同源），
   *  拒路径序列——旁车按 id 拼 sessionsDir 路径，越界 id 不得穿透 */
  /** POST /session/:id/btw {question}(G14.29 辅助问答,对标 Codex /side /btw):fork 整档旁路
   *  (side 标记,列表滤除)+ 一次性隔离 runtime 跑一轮问答,reply 直接回执——主会话上下文零污染。
   *  超时 180s 兜底;runtime 用完即弃(mcpClose 收口) */

  /** POST /session/:id/rename {title}(G14.16 标题统一流)：旁车 <journalId>.meta.json 落盘——
   *  键用 attachedJournalId(列表 listSessions 以 journal 档为行,rename 必须同键才可见)；
   *  无档会话 409(空会话零落盘不变式不破——GUI 乐观上屏静默降级,首轮建档后再改即持久)。
   *  title trim 非空、帽 80 字 */

  /** GET /session/:id/title/get(G14.16)：旁车标题回读(重开回显;无档/无旁车 = 无自定义名,
   *  title 缺省回空对象——客户端回落摘要,不当作错误) */

  /** POST /workspace/create {name}|{path}(G10-C11):原生文件选择器确认后自动建项目。
   *  name=浏览器态(showDirectoryPicker 只回名字):projectsRoot 下建 <name>/ 并初始化
   *  data/sessions + data/workspace.json{root:<name> 目录};path=桌面壳态:注册该既有目录为
   *  项目根(workspace.json 落 projectsRoot/<basename>/data)。同名/同根幂等返回既有行 */
  /** POST /workspace/locate {token, roots?}(G14.69 原生选择定位):浏览器 File System Access
   *  只回目录名不回路径——GUI 在用户所选目录写一枚标记文件,daemon 从各盘根 BFS 找同名标记文件,
   *  所在目录即所选文件夹绝对路径。roots 覆写供测试/加速;超时/未找到回 path:null(GUI 回退自建浏览) */

  /** POST /session/:id/rewind|fork {turn}(G10-C1d):1-based 轮锚点;不可变分档(branchFrom,源档零改动)。
   *  rewind=本会话切到新档(attach 重播种,原时间线保留可 /resume);fork=新会话分叉,源会话不动 */

  /** POST /session/:id/tier {tier} / …/effort {effort}(G10-C2b):per-run 覆盖,下一轮生效;
   *  'default'/缺省字段=清除覆盖回缺省;非法值 400 */

  /** POST /session/:id/model {model?: string}(G10-C1b):运行中模型切换,daemon 级共享切换器;
   *  无切换器 409 not switchable / 未知 id 400 unknown model(不动现状) */

  /** GET /session/:id/file?path=（G6 预览面，Files 页消费）：query path 必填（400）→ 会话解析
   *  （未知 :id 404）→ path.resolve(session.root, path) 归一（相对/绝对均可）→ 判界（本会话
   *  harness.safety 的路径判定面——insideTrustedRoots 单点，/diff 同口径）→ 越界 403 {path
   *  outside trusted roots} → readFileBounded（G7 抽取共用：missing 404 / binary 415 / >512KB
   *  截断 truncated:true）→ 200 {path, content, truncated?}。仅 GET（路由表 method 精确匹配） */

  /** GET /session/:id/diff?callId=（G7 收口交接，Chat write/edit 展开/Files 消费）：快照族（write/edit）
   *  调用的冻结前像 ↔ 冻结后像双内容（2026-11-11 用户裁定「不兼容旧会话，就是读快照」——写族落盘时
   *  capture 已捕 pre-image、captureAfter 已把新内容落库挂 afterHash，查询面只读 blob 不读现盘：
   *  同文件多刀写各自 before→after 互不漂移；无 afterHash 条目=无快照 404 不回退）。查询面现场核
   *  结论——daemon 会话的影子快照 drain 仅在 dispose/reset（清单随 seal 落 journal），会话存续期内
   *  sink 内存清单常驻：**run 中与 run 后均查内存实时可得**（blob 落盘 <dataDir>/sessions/_blobs/
   *  <sha256> 即时可见）。callId → 调用对位：帧缓冲（512 环）内按序扫 tool-call 帧——首枚命中
   *  callId 的帧即目标（text=注册名须在快照族 write/edit，payload.input.path 解析绝对路径）；
   *  同路径此前快照族调用的位次=该次 pre-image 在 sink 清单的序（nthFor 按调用序对位，同路径
   *  多次写各自取写前态）。响应 200 {path, oldContent?, newContent, truncated?}：oldContent=sink
   *  pre-image blob（512KB 截断；新建写无 blob 缺场）；newContent=afterHash 后像 blob（utf8 截断
   *  同水位）；truncated=任一侧截断。404 面：未知会话 / callId 无帧（含缓冲环已裁）/ 非快照族 /
   *  无快照（root 外写不入清单 / 无 afterHash）/ 后像 blob 缺场 → {error:'no snapshot'}；400：
   *  缺 callId。帧环裁剪的退化：目标帧若已被
   *  环裁（>512 事件）即 404——GUI 退单列现内容（write 回执 input.content / edit 回执 old→new 串），
   *  记档报告 */

  /** GET /session/:id/tree?path=<rel>（G8b T4 目录树面，Files 页消费）：path 缺省 ''=会话 root →
   *  判界样板同 /file（realPathOf 归一 ?? 字面兜底 → insideTrustedRoots，越界 403 恒定文案）→
   *  statSync 跟随后实态（不存在 404 / 非目录 400）→ readdirSync withFileTypes 单层列举：IGNORED
   *  名不枚举；symlink/junction 条目按跟随实态分型（dirent 对链接按链接本体分类——指向目录的
   *  链接 isDirectory()=false，win32 junction 同理，须 statSync 校正；断链/竞态消失的条目跳过）；
   *  排序=目录段先于文件段、同段 name 码点序；超 TREE_MAX_ENTRIES 截断+truncated:true →
   *  200 {entries:[{name,kind:'dir'|'file'}],truncated?} */

  /** POST /session/:id/attach {journalId}（T2）：journalId 非空 string 校验 → 未知 :id 404 →
   *  attach 单点（INVALID_ARG→400 / INVALID_STATE→409）→ 200 {ok,sessionId}（并置激活） */

  /** POST /session/:id/delete（2026-10-21 受控删除，归档页/侧栏/命令消费）：双寻址同 archive——:id 命中
   *  注册表走运行时路径（缺 journal 404），否则视作 journalId，先做 attached-journal 兜底认领（终审
   *  F1：同 journal 在座的 daemon 会话——含 idle，顶栏归档后从归档页删即此形，归档页按 journalId
   *  寻址——一律升格走运行时回收，防其仍开着的 runtime 下次 append 复活已清档；registry 命中优先，
   *  兜底不中再 findJournalOwner 跨工作区磁盘定位，未知 404）。running 一律 409（会话路径天然承继；
   *  兜底已覆盖「在座在跑」形态，旧 liveSessionByJournal 查在座在跑者随之冗余退役）。归档门禁：未归档
   *  409 'archive the session before deleting'——「下架但留档」职责已由归档态接管，删除即真清。放行后
   *  运行时路径做有界回收（deny/dismissed 挂起回填（同 interrupt 裁定 3，防僵尸 asker）+ teardown +
   *  注册表移出 + pty 连带清杀 + active 指向清 undefined；兜底命中时按 runtime id 键回收——注册表键
   *  ≠ 寻址 id），纯磁盘路径只服务真未挂载 journal；两路径同收 purgeSession 真清会话档全家（sessions
   *  目录 <jid>. 前缀伴生档 + gui/tui 面私有档） */
  private async handleDelete(res: http.ServerResponse, id: string): Promise<void> {
    const session =
      this.sessions.get(id) ??
      [...this.sessions.values()].find((s) => s.attachedJournalId === id); // F1 兜底:按 journalId 认领在座会话
    let dataDir: string;
    let jid: string;
    if (session !== undefined) {
      if (session.status() === 'running') {
        this.send(res, 409, { error: 'cannot delete while a run is in progress' });
        return;
      }
      const attached = session.attachedJournalId;
      if (attached === undefined) {
        this.send(res, 404, { error: 'session has no journal' });
        return;
      }
      jid = attached;
      dataDir = session.dataDir; // 域绑定寻址（P3 Task 2）：sunx 随域,standard=resolveDataDir 既有推导字节不变
    } else {
      if (!validSessionId(id)) {
        this.send(res, 400, { error: 'invalid session id' });
        return;
      }
      const owner = findJournalOwner(projectsRoot(), id);
      // journalId 兜底三扫（终审 Fix 4 + 2026-11-22 通道归档可达性）：projects 区缺席再扫 sunx、
      // channels 两容器（归档 sunx/通道会话重启后删除入口按 journalId 寻址必须可达=死态根修；
      // 与 handleSessionArchive 兜底同款）
      const sunxDataDir = owner === undefined ? findSunxJournalOwner(id) : undefined;
      const chanDataDir = owner === undefined && sunxDataDir === undefined ? findChannelsJournalOwner(id) : undefined;
      if (owner === undefined && sunxDataDir === undefined && chanDataDir === undefined) {
        this.send(res, 404, { error: 'unknown session' });
        return;
      }
      jid = id;
      dataDir = owner !== undefined ? owner.dataDir : sunxDataDir !== undefined ? sunxDataDir : chanDataDir!;
    }
    // 归档门禁(2026-10-21):未归档拒删——「下架但留档」职责已由归档态接管,删除即真清
    if (readSessionMeta(dataDir, jid).archived !== true) {
      this.send(res, 409, { error: 'archive the session before deleting' });
      return;
    }
    if (session !== undefined) {
      const key = session.id; // 注册表键恒为 runtime id（兜底命中时 ≠ 寻址 id）
      this.denyPendingFor(key);
      await session.teardown();
      this.sessions.delete(key);
      // 任务14：会话关闭拆其项目监听（守护面——同 root 仍被其他会话持有则保留）
      this.unwatchProjectRoot(session.root);
      // G8b T3 插杀（单会话回收处）：会话回收连带清杀其全部 pty（daemon 持 manager——serve 分层，
      // session.ts 不引 pty）；kill 同步注销 → 该会话 pty 的后续 WS 连入收 error 'pty not found'。
      // 双锚清杀(2026-11-01 漏杀根修)：journal 惰性建档前分配的 pty owner=runtime id(44a4b0a 起
      // owner 取 attachedJournalId ?? session.id 的当场值),建档后不回填——只按 journalId 锚杀会漏掉
      // 这批条目(delete 后终端进程永活),runtime id 与 journalId 两锚都杀(幂等,重复无害)
      this.sealAndKillPtyFor(key, session.attachedJournalId);
      if (this.active === key) this.active = undefined;
    }
    // 辅助会话连带删除(2026-11-06 用户裁定「删除主会话才连 side 一起清」):side 档清前先拆在座
    // side 运行时(顺序即正确性——teardown seal 落最后一笔后才 purge,否则 seal 复活已清档),pty 按
    // side journal 锚杀;浏览器状态键=journalId,side 逐个连清
    const sideIds = sideJournalsOf(dataDir, jid);
    for (const sid of sideIds) {
      const rt = [...this.sessions.values()].find((r2) => r2.attachedJournalId === sid);
      if (rt !== undefined) {
        const rk = rt.id;
        this.denyPendingFor(rk);
        await rt.teardown();
        this.sessions.delete(rk);
        this.unwatchProjectRoot(rt.root);
        this.sealAndKillPtyFor(rk);
      }
      this.sealAndKillPtyFor(sid);
    }
    // worktree 隔离会话连带清树(2026-11-10 用户裁定):registry 按 path 反查,脏树 kept-dirty 保护照旧;
    // 普通会话/未登记=not-worktree 静默跳过。**顺序铁律(P3 修复轮)**:必须在下方项目夹 purge 之前——
    // registry(<dataDir>/worktrees/registry.json)在项目夹内,purge 先行会先销登记,
    // removeWorktreeForSession 读不到 entry=not-worktree,树永不清(⑧b 回归根修)
    if (session !== undefined) {
      const wt = removeWorktreeForSession(session.root);
      if (wt.kind === 'kept-dirty') console.log('[serve] worktree kept (dirty):', session.root);
      else if (wt.kind === 'error') console.error('[serve] worktree remove failed:', wt.message);
    }
    purgeSession(dataDir, jid);
    purgeSideJournals(dataDir, jid); // 辅助会话档连带删除(2026-11-06 用户裁定:主删则 side 全家清)
    purgeBrowserState(dataDir, jid); // 浏览器键=journalId:状态文件/输出目录/侧栏分区随会话删除
    for (const sid of sideIds) purgeBrowserState(dataDir, sid);
    // 持久化文件夹连带清理（2026-11-15 用户裁定「归档点击删除时同时删除项目持久化文件夹」
    // +「不用兼容,sunx 就是独占」；2026-11-15 P3 修复轮两会话裁定归一，以此为准）：
    // sunx=独占域,整删其域目录（dirname(dataDir)=~/.sunshinex/sunx/<jid>/——记忆/任务账本/
    // 输出归档随域清；域容器物理独立于 projects/,standard 会话档天然零殃及；容器内守卫 paranoia）
    // ；standard=项目夹持久化随工作区存续（data/workspace.json 注册在=项目仍在,删会话不摘项目夹
    // ——delete 门禁/F1 既有契约:删档不删项目；仅当删后无其他 .jsonl 会话**且**工作区
    // 已失登记（workspace.json 缺席=悬挂数据,登记面不再认领）才整删项目夹）。
    // 域属收紧（2026-11-15 终审 Fix 1）：整删守卫按 journalId 推域属——仅当本档**独占**域
    // （dataDir===sunxDomainDir(jid),自己是域的唯一会话）才整删 dirname；fork/rewind 换座壳经
    // CreateSessionOpts.dataDir 领养父域（同域多 journal:父+子档共存,dataDir=父域 ≠
    // sunxDomainDir(子jid)）时只走上方 per-session 清理（purgeSession/purgeSideJournals/
    // purgeBrowserState）,域目录保留——否则删子档即灭父档/记忆/台账/兄弟档。
    // projectsRoot 直删守卫 paranoia;尽力而为,失败不阻断删除回执
    const isSunxSession = (session !== undefined ? session.sessionKind : readSessionMeta(dataDir, jid).kind) === 'sunx';
    const slugDir = path.dirname(dataDir);
    const purgeSlugDir = (): void => {
      if (slugDir === projectsRoot()) return; // paranoia:绝不直删 projects 根
      try {
        fs.rmSync(slugDir, { force: true, recursive: true });
      } catch {
        /* 尽力而为 */
      }
    };
    if (isSunxSession) {
      // 独占域判定单点（sunxDomainDir 同源推导直等）+容器内守卫（盘面 legacy sunx-in-projects 不整删,沿 per-session 清理）
      if (dataDir === sunxDomainDir(jid) && slugDir.startsWith(sunxContainerDir() + path.sep)) purgeSlugDir();
    } else {
      let remainingSessions = 0;
      try {
        for (const f of fs.readdirSync(sessionsDir(dataDir))) if (f.endsWith('.jsonl')) remainingSessions += 1;
      } catch {
        remainingSessions = 0; // 目录已空/不存在:无剩余会话
      }
      const workspaceRegistered = fs.existsSync(path.join(dataDir, 'workspace.json'));
      if (remainingSessions === 0 && !workspaceRegistered) purgeSlugDir(); // 无剩余会话+登记缺席=悬挂数据才连带
    }

    this.send(res, 200, { ok: true });
  }

  /** POST /session/:id/pty {cols?,rows?}（G8b T3 分配面）：cols/rows 缺省 80/24，在场须正整数
   *  （400）→ 会话解析（未知 :id 404，sessionFor 单点）→ shell 探测 daemon 内定（win32
   *  powershell.exe / 其余 process.env.SHELL ?? /bin/bash）→ PtyManager.spawn（cwd=session.root、
   *  owner=:id、env 继承 process.env）→ 200 {ptyId}（`pty-<启动段>-<n>` 单调永不复用）。T5/T6 拿 ptyId 连
   *  `/session/:id/pty/:ptyId` 专用 WS 升级路径（本文件 attachWs 分支） */

  /** DELETE /session/:id/pty/:ptyId（G8b T3 kill 面）：PtyManager.kill 幂等（无此 id 静默）——重复
   *  DELETE / 自然退出后再删均 200 {ok:true}；kill 同步注销（has→false 立即），exit 帧异步送达在线
   *  pty WS。会话解析先行（未知 :id 404，sessionFor 单点——路由面会话维语义一致性）。
   *  G8e-T4 归属校验：条目在但 owner ≠ :id → 404 'pty not found for session'（跨会话删他人终端
   *  拒绝且不误杀）；条目不在 → 200 幂等面维持（kill 幂等语义不因校验收紧而回退） */

  /** GET /workspaces（T2）：扫 projectsRoot() 下各 `<slug>/data` 存在者——root 经 workspace.json
   *  反解（历史工作区无档 → slug-only 行不可 attach）；mtime=dataDir mtime；sessionCount=sessions
   *  子目录 jsonl 计数（缺目录=0）。行序 mtime 降序（最近工作区在前，首页呈现序）；单目录/单档的
   *  扫描竞态（readdir 与 stat 之间被删）跳过该条目，不击穿整个列表 */

  /** GET /sessions/recent(G10-C2):跨工作区扁平最近会话(侧栏 Recents 区数据源)——遍历注册表
   *  逐 dataDir listSessions 归并,updatedAt 降序取前 20;每条附 root/slug(attach 两步寻址用) */

  /** GET /sessions?root=（T2）：root 必填（缺省 400——无 root 无法定位 dataDir）→ listSessions
   *  dirs=readdirSync withFileTypes 只目录 + 排序；parent=resolve('..')（盘根时=自身） */


  // ---------- D31 分域拆分：配置面处理器迁 config-handlers.ts（io 注入 send/readJson/
  //  reloadSettingsChain 三面——配置块对类状态的全部触点）；本类保留路由表与薄委托，行为零变化
  //  （daemon.test 全量为锚）。wire/static/config-helpers 助手域随批迁叶子模块 ----------
  private get configIo(): ConfigHandlerIo {
    return {
      send: (res, status, body) => this.send(res, status, body),
      readJson: (req, cap) => this.readJson(req, cap),
      reloadSettingsChain: (root) => this.reloadSettingsChain(root),
    };
  }

  /** PUT /settings 成功后的链重载（G8c T2）：清全部自填槽（env 槽 + 登记集，清集在删槽后、重装前）
   *  → 按项目→全局序重装（applySettings 只填缺省：真导出环境变量恒最优先，重载天然不触碰）。
   *  逐级 try/catch：PUT 已写盘成功是既成事实——重装时任一级文件畸形（如全局 settings 坏）不能让
   *  PUT 回 500（写成功却报失败误导；且坏文件会结构性死锁一切后续结构化改写）。该级跳过、错误经
   *  stderr 透出（与 warnings 同通道）；畸形文件的 fail-fast 属装载链入口（CLI）职责，不在此处。
   *  窄缝：进程内链可能来自其他 root 的项目文件——本重载以 PUT 目标 root 为准重装，跨 root 场景
   *  以最近编辑为准。root 缺省（scope=global 写）**不再只装全局面**（2026-11-09 用户裁定「全局更改
   *  时后台重载新的全局和项目配置」）：锚本 daemon 的装载根（providerRoot=serve 预选根/壳 cwd，与
   *  启动期 loadSettingsChain 的项目层同组成）重装两层——既保全局变更即时生效，又不丢启动装入的
   *  项目槽（只装全局=清掉项目槽的半截链，曾因此不敢在 raw 全局写路径触发 reload）。 */
  private reloadSettingsChain(root: string | null | undefined): void {
    const anchor = root ?? this.providerRoot;
    for (const slot of getSelfFilledSlots()) delete process.env[slot];
    resetSelfFilledSlots();
    for (const filePath of [loadProjectSettings(anchor), loadGlobalSettings()]) {
      try {
        for (const w of applySettings(filePath).warnings) console.error(`[serve] ${w}`);
      } catch (err) {
        console.error(`[serve] settings reload failed (${filePath}):`, err instanceof Error ? err.message : String(err));
      }
    }
    this.refreshModelLayer(anchor);
  }

  /** 模型层随配置热重载：切换器在启动时按当时 settings 冻结 choices 与各源密钥——env 重装后须原地重建内芯，
   *  否则欢迎页（实时读盘）看得到的 providers，会话发送时却回落缺省内芯报「API key 未配置」。
   *  非切换器装配（单模型形态）无清单可刷，跳过；providers 解析失败旁路不击穿写回执 */
  private refreshModelLayer(root: string | undefined): void {
    if (!(this.model instanceof ModelSwitcher)) return;
    try {
      const providers = loadProviders(root ?? this.providerRoot);
      for (const w of providers.warnings) console.error(`[serve] ${w}`);
      this.model.reload(providers.choices);
    } catch (err) {
      console.error('[serve] model reload failed:', err instanceof Error ? err.message : String(err));
    }
  }

  private handleSettingsGet(req: http.IncomingMessage, res: http.ServerResponse): void {
    configHandlers.handleSettingsGet(this.configIo, req, res);
  }

  /** POST /transcribe（2026-12-05 桌面语音输入）：录音 base64 → 厂商 /audio/transcriptions 代理。
   *  音频体量大（wav 16kHz≈32KB/s，上限 120s≈3.8MB → base64 ≈5MB），读体上限 16MB（图片随行
   *  32MB 同款放宽先例）；核心解析/出站在 serve/transcribe 单点（deps 注入可单测） */
  private async handleTranscribe(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
    const parsed = await this.readJson(req, 16 * 1024 * 1024);
    if (!parsed.ok) {
      this.send(res, parsed.status, { error: parsed.error });
      return;
    }
    await handleTranscribeRequest((r, status, body) => this.send(r, status, body), res, parsed.body);
  }

  private async handleSettingsPut(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
    await configHandlers.handleSettingsPut(this.configIo, req, res);
  }

  private handleSettingsRawGet(req: http.IncomingMessage, res: http.ServerResponse): void {
    configHandlers.handleSettingsRawGet(this.configIo, req, res);
  }

  private async handleSettingsRawPut(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
    await configHandlers.handleSettingsRawPut(this.configIo, req, res);
  }

  private handleMcpGet(req: http.IncomingMessage, res: http.ServerResponse): void {
    configHandlers.handleMcpGet(this.configIo, req, res);
  }

  private async handleMcpProbe(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
    await configHandlers.handleMcpProbe(this.configIo, req, res);
  }

  private async handleMcpPut(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
    await configHandlers.handleMcpPut(this.configIo, req, res);
  }

  private async handleMcpOp(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
    await configHandlers.handleMcpOp(this.configIo, req, res);
  }

  private async handleProvidersOp(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
    await configHandlers.handleProvidersOp(this.configIo, req, res);
  }

  private async handlePermissionsOp(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
    await configHandlers.handlePermissionsOp(this.configIo, req, res);
  }

  private handlePluginsGet(req: http.IncomingMessage, res: http.ServerResponse): void {
    configHandlers.handlePluginsGet(this.configIo, req, res);
  }

  private async handlePluginsPut(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
    await configHandlers.handlePluginsPut(this.configIo, req, res);
  }

  private handleChannelsGet(res: http.ServerResponse): void {
    configHandlers.handleChannelsGet(this.configIo, res);
  }

  /** PUT /settings/channels 收尾注入（channels Task 9）：写盘成功后 channelsEngine.applyConfigs 热生效
   *  （引擎调和幂等，键=cfg.id）+ 写回环抑制 + config-changed 直发——onCatalogWrite 钩子同套两路合一
   *  （suppress 丢 watcher 回声、broadcast 承担帧下行，同键不双发；notifySunshineWrite 同款就地形） */
  private async handleChannelsPut(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
    await configHandlers.handleChannelsPut(this.configIo, req, res, (channels: ChannelConfig[]) => {
      this.channelsEngine.applyConfigs(channels);
      // 模型/强度实时同步到绑定活会话（2026-11-25 用户裁定「通道设置更改模型和强度要实时同步
      // 到活的会话输入框下」）：cfg 有值=应用(setModel/setEffort 即改即落 meta),缺省=回全局
      // 默认(setModel(undefined)/clearEffort);GUI 模型 pill 随紧随的 config-changed 帧重拉
      for (const cfg of channels) {
        for (const b of this.channelsBindings.all()) {
          if (!b.key.startsWith(cfg.id + ':')) continue;
          const sess = this.sessions.get(b.sessionId);
          if (sess === undefined) continue;
          if (cfg.model !== undefined || cfg.effort !== undefined) {
            if (cfg.model !== undefined) sess.setModel(cfg.model);
            else sess.setModel(undefined);
            if (cfg.effort !== undefined) sess.setEffort(cfg.effort);
            else sess.clearEffort();
          }
        }
      }
      this.watcher.suppress('settings', 'global', null);
      this.broadcastFrame({ kind: 'config-changed', resource: 'settings', scope: 'global', root: null });
    });
  }

  private handleAgentsGet(req: http.IncomingMessage, res: http.ServerResponse): void {
    configHandlers.handleAgentsGet(this.configIo, req, res);
  }

  private async handleAgentsPut(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
    await configHandlers.handleAgentsPut(this.configIo, req, res);
  }

  private handleAgentsBodyGet(req: http.IncomingMessage, res: http.ServerResponse): void {
    configHandlers.handleAgentsBodyGet(this.configIo, req, res);
  }

  private handleTeamsGet(req: http.IncomingMessage, res: http.ServerResponse): void {
    configHandlers.handleTeamsGet(this.configIo, req, res);
  }

  private async handleTeamsPut(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
    await configHandlers.handleTeamsPut(this.configIo, req, res);
  }

  private handleTeamsBodyGet(req: http.IncomingMessage, res: http.ServerResponse): void {
    configHandlers.handleTeamsBodyGet(this.configIo, req, res);
  }

  private handleSunxTemplatesGet(req: http.IncomingMessage, res: http.ServerResponse): void {
    configHandlers.handleSunxTemplatesGet(this.configIo, req, res);
  }

  private handleSkillsGet(req: http.IncomingMessage, res: http.ServerResponse): void {
    configHandlers.handleSkillsGet(this.configIo, req, res);
  }

  private handleMemoryStatsGet(req: http.IncomingMessage, res: http.ServerResponse): void {
    // sunx 域接线（2026-11-15 sunx P3 Task 3，Task 2 移交清偿）：root 命中在座 sunx 会话 →
    // 统计随域（memoryStats(root, dataDir) 域缝——sunx 记忆在 ~/.sunshinex/sunx/<jid>/data/memory）；
    // 未命中/无 sunx 在座=undefined → 既有单参推导（standard 字节不变）。反查单点= sunxDataDirOfRoot
    // （终审 Fix 3 提取——memory list/rm 同法接线）
    const url = new URL(req.url ?? '/', 'http://localhost');
    const rootParam = url.searchParams.get('root');
    const sunxDataDir = rootParam !== null && rootParam.length > 0 ? this.sunxDataDirOfRoot(rootParam) : undefined;
    configHandlers.handleMemoryStatsGet(this.configIo, req, res, sunxDataDir);
  }

  /** 全局规范写后通知(2026-11-05):watcher 抑制(写发生在本进程,防自触回声)+config-changed 直发——
   *  与 onCatalogWrite 钩子同套两路合一,唯 sunshine 无 catalog 面,由 PUT 包装层就地注入 */
  private notifySunshineWrite(): void {
    this.watcher.suppress('sunshine', 'global', null);
    this.broadcastFrame({ kind: 'config-changed', resource: 'sunshine', scope: 'global', root: null });
  }

  // ---------- D31 批2 分域：会话控制面迁 session-handlers.ts（io 九面：send/readJson/sessionFor/
  //  sessions/denyPendingFor/broadcastFrame/pending/model/attach），文件面迁 file-handlers.ts
  //  （io 两面）；本类保留路由表与薄委托，行为零变化（daemon.test 为锚） ----------
  private get sessionIo(): SessionHandlerIo {
    return {
      send: (res, status, body) => this.send(res, status, body),
      readJson: (req, cap) => this.readJson(req, cap),
      sessionFor: (res, id) => this.sessionFor(res, id),
      sessions: this.sessions,
      denyPendingFor: (sessionId) => this.denyPendingFor(sessionId),
      broadcastFrame: (frame) => this.broadcastFrame(frame),
      model: this.model,
      attach: (id, journalId) => this.attach(id, journalId),
      createSession: (root, opts) => this.createSession(root, opts),
      defaultScratchRoot: () => lifecycle.defaultScratchRoot(),
      resolveApproval: (pid, decision) => this.resolveApproval(pid, decision),
      resolveAsk: (pid, answer) => this.resolveAsk(pid, answer),
      resolvePlanApproval: (pid, decision) => this.resolvePlanApproval(pid, decision),
    };
  }

  private get fileIo(): FileHandlerIo {
    return {
      send: (res, status, body) => this.send(res, status, body),
      sessionFor: (res, id) => this.sessionFor(res, id),
    };
  }

  /** git/workspaces 裸端点 root 入参(Task 9 路由单点配套):远程形态保 ssh:// URI 原样——
   *  session-changes/file-handlers 的路由判定单点按 URI 判「远端/本地」并拆远端 path 段,本地
   *  path.resolve 会把 URI 揉成 `<cwd>\ssh:\...` 杂交串(git 全家桶静默空的根因之一);本地维持
   *  resolve 归一(既有语义字节不变)。 */
  private rootArg(root: string): string {
    return isRemoteRoot(root) ? root : path.resolve(root);
  }

  // ---------- D31 批3 分域：工作区面迁 workspace-handlers.ts（io 两面）、pty 面迁 pty-handlers.ts
  //  （io 五面，ptyId 铸造经 nextPtyId 回调持守类内单调 seq）、memory 两处理器并入 config-handlers ——
  //  本类保留路由表与薄委托，行为零变化（daemon.test 为锚） ----------
  private get workspaceIo(): WorkspaceHandlerIo {
    return {
      send: (res, status, body) => this.send(res, status, body),
      readJson: (req, cap) => this.readJson(req, cap),
      // 创建/登记成功后静默补全（2026-10-30 用户裁定「创建项目后该加载都要静默加载」）：既有目录
      // 登记（选完即建）时 `.sunshinex` 可能已就位——就地挂 watcher（会话未开也有帧）+ 广播 skills
      // 帧（在座 GUI 面静默重拉该 root 的 skills 视图）；纯新目录（无 `.sunshinex`）不挂不广播，
      // 会话打开时「GET 即读」+ watchProject 补挂兜底
      afterCreate: (root) => {
        if (this.watchProjectRoot(root)) this.broadcastFrame({ kind: 'config-changed', resource: 'skills', scope: 'project', root });
      },
      // 改名成功广播(2026-12-06 项目显示名别名面):config-changed 'workspaces' 全局帧(侧栏重拉
      // 清单)——remote-hosts 直发同形态(scope global/root null;清单是全局面,非单项目 skills 帧)
      afterRename: () => {
        this.broadcastFrame({ kind: 'config-changed', resource: 'workspaces', scope: 'global', root: null });
      },
      // Task 7 远程注册面两访问器(最小面裁定见 workspace-handlers.ts 头注):remoteHost=档案查
      // (注册 enabled 门+清单 hostName 共用);remoteStat=一次性通道 stat(ensure/release 配对在
      // remoteStatFor 收口,handler 侧不碰连接管理)
      remoteHost: (hostId) => {
        const h = this.remoteHosts?.get(hostId);
        return h === undefined ? undefined : { name: h.name, enabled: h.enabled };
      },
      remoteStat: (hostId, p) => this.remoteStatFor(hostId, p),
      // 通道配置投影(2026-12-08 项目引用面 /workspace/refs 数据源):loadChannels 全局档单点,
      // root==='auto'(聊天专属域)=不指向任何项目,折 undefined 过滤
      channelRoots: () => loadChannels().value.map((c) => ({ id: c.id, name: c.name ?? '', platform: c.platform, root: c.root === 'auto' ? undefined : c.root })),
    };
  }

  /** 注册面一次性 stat(Task 7):真池 ensure/release 配对(引用计数短暂 +1,stat 后即还——挂会话
   *  生死的全生命周期引用归 serve 路由任务,不经此面);假池无 ensure(RemoteBackendPool 结构面,
   *  T6 测试假件)回 channelIfReady 同步取值兜底(refs 恒 0,无 idle-close 副作用——T6 偏差 2 同
   *  语义)。失败一律 {ok:false, error:中文}:档案不存在/已禁用(ensure 前置门)与连接失败
   *  (normalizeSSHConnectError 归一化)都由 HTTP 400 透传;sftpStat 本身不抛(缺档回 null)。 */
  private async remoteStatFor(hostId: string, p: string): Promise<{ ok: true; isDirectory: boolean } | { ok: false; error: string }> {
    if (this.remotePool.ensure === undefined) {
      const ch = this.remotePool.channelIfReady(hostId);
      if (ch === undefined) return { ok: false, error: `远程主机未连接(${hostId}):请先连接该远程主机后再注册远程工作区` };
      return { ok: true, isDirectory: (await ch.sftpStat(p))?.isDirectory === true };
    }
    try {
      const ch = await this.remotePool.ensure(hostId);
      try {
        return { ok: true, isDirectory: (await ch.sftpStat(p))?.isDirectory === true };
      } finally {
        this.remotePool.release?.(hostId); // ensure/release 结构上成对;缺 release 的畸形假件不崩(引用记账让位于稳态)
      }
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e) };
    }
  }

  private get ptyIo(): PtyHandlerIo {
    return {
      send: (res, status, body) => this.send(res, status, body),
      readJson: (req, cap) => this.readJson(req, cap),
      sessionFor: (res, id) => this.sessionFor(res, id),
      ptyManager: this.ptyManager,
      nextPtyId: () => `pty-${this.ptyBoot}-${(this.ptySeq += 1)}`,
    };
  }
  private async handleWorkspaceLocate(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
    await workspaceHandlers.handleWorkspaceLocate(this.workspaceIo, req, res);
  }

  private async handleWorkspaceCreate(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
    await workspaceHandlers.handleWorkspaceCreate(this.workspaceIo, req, res);
  }

  private async handleWorkspaceHide(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
    await workspaceHandlers.handleWorkspaceHide(this.workspaceIo, req, res);
  }

  private async handleWorkspaceDelete(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
    await workspaceHandlers.handleWorkspaceDelete(this.workspaceIo, req, res);
  }

  private async handleWorkspaceRename(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
    await workspaceHandlers.handleWorkspaceRename(this.workspaceIo, req, res);
  }

  private handleWorkspaces(res: http.ServerResponse): void {
    workspaceHandlers.handleWorkspaces(this.workspaceIo, res);
  }

  private handleDirpicker(req: http.IncomingMessage, res: http.ServerResponse): void {
    workspaceHandlers.handleDirpicker(this.workspaceIo, req, res);
  }

  /** root 反查在座 sunx 会话域目录（终审 Fix 3 域缝单点，memory-stats 同款）：命中=其域目录
   *  （memory list/rm 随域）；未命中/无 sunx 在座=undefined → 既有单参推导（standard 字节不变） */
  private sunxDataDirOfRoot(rootParam: string): string | undefined {
    return [...this.sessions.values()].find((s) => s.sessionKind === 'sunx' && path.resolve(s.root) === path.resolve(rootParam))?.dataDir;
  }

  private async handleMemoryRm(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
    await configHandlers.handleMemoryRm(this.configIo, req, res, (root) => this.sunxDataDirOfRoot(root));
  }

  private handleMemoryList(req: http.IncomingMessage, res: http.ServerResponse): void {
    configHandlers.handleMemoryList(this.configIo, req, res, (root) => this.sunxDataDirOfRoot(root));
  }

  private async handlePtyAlloc(req: http.IncomingMessage, res: http.ServerResponse, id: string): Promise<void> {
    await ptyHandlers.handlePtyAlloc(this.ptyIo, req, res, id);
  }

  private handlePtyKill(res: http.ServerResponse, id: string, ptyId: string): void {
    ptyHandlers.handlePtyKill(this.ptyIo, res, id, ptyId);
  }
  private async handleSessionNew(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
    await sessionHandlers.handleSessionNew(this.sessionIo, req, res);
  }

  /** POST /session/:id/charter {text}（2026-11-15 sunx P1 Task 4）：品性编辑——薄委托 sessionHandlers */
  private async handleSessionCharter(req: http.IncomingMessage, res: http.ServerResponse, id: string): Promise<void> {
    await sessionHandlers.handleSessionCharter(this.sessionIo, req, res, id);
  }

  private async handleApprovalReply(req: http.IncomingMessage, res: http.ServerResponse, pid: string): Promise<void> {
    await sessionHandlers.handleApprovalReply(this.sessionIo, req, res, pid);
  }

  private async handleAskReply(req: http.IncomingMessage, res: http.ServerResponse, pid: string): Promise<void> {
    await sessionHandlers.handleAskReply(this.sessionIo, req, res, pid);
  }

  private async handlePlanApprovalReply(req: http.IncomingMessage, res: http.ServerResponse, pid: string): Promise<void> {
    await sessionHandlers.handlePlanApprovalReply(this.sessionIo, req, res, pid);
  }

  private async handleSessionBtw(req: http.IncomingMessage, res: http.ServerResponse, id: string): Promise<void> {
    await sessionHandlers.handleSessionBtw(this.sessionIo, req, res, id);
  }

  /** 辅助对话清单：主会话 journal 的 side 档（sideOf 回指）按 mtime 正序——GUI 重进主会话恢复页签。
   *  双寻址(2026-11-06 竞态根修):在座按 attachedJournalId 认领;不在座(重启后 GUI 收养完成前,
   *  GUI 手握 journal id 查询)退磁盘定位 findJournalOwner——清单本就纯盘面推导,不依赖在座;
   *  此前不在座恒 200 [] 假空,GUI 对账按「无 side」放闸 stale 页签=重启后辅助页签空转录 */
  private handleSessionSides(res: http.ServerResponse, id: string): void {
    const session =
      this.sessions.get(id) ??
      [...this.sessions.values()].find((s) => s.attachedJournalId === id);
    let srcId: string | undefined = session?.attachedJournalId;
    let dataDir: string | undefined = session !== undefined ? session.dataDir : undefined; // 域绑定寻址（P3 Task 3）：sunx 随域,standard=resolveDataDir 既有推导字节不变
    if (session === undefined) {
      if (!validSessionId(id)) return this.send(res, 200, []);
      const owner = findJournalOwner(projectsRoot(), id);
      if (owner === undefined) return this.send(res, 200, []);
      srcId = id;
      dataDir = owner.dataDir;
    }
    if (srcId === undefined || dataDir === undefined) return this.send(res, 200, []);
    const dir = sessionsDir(dataDir);
    let names: string[] = [];
    try {
      names = fs.readdirSync(dir);
    } catch {
      return this.send(res, 200, []);
    }
    const out: Array<{ journalId: string; sessionId?: string; title: string; updatedAt: number }> = [];
    for (const name of names) {
      if (!name.endsWith('.meta.json')) continue;
      try {
        const meta = JSON.parse(fs.readFileSync(path.join(dir, name), 'utf8')) as { side?: unknown; sideOf?: unknown; title?: unknown };
        if (meta.side !== true || meta.sideOf !== srcId) continue;
        const jid = name.slice(0, -'.meta.json'.length);
        const live = [...this.sessions.values()].find((rt) => rt.attachedJournalId === jid);
        out.push({
          journalId: jid,
          ...(live !== undefined ? { sessionId: live.id } : {}),
          title: typeof meta.title === 'string' ? meta.title : '辅助对话',
          updatedAt: fs.statSync(path.join(dir, name)).mtimeMs,
        });
      } catch {
        /* 坏 meta 行跳过 */
      }
    }
    out.sort((a, b) => a.updatedAt - b.updatedAt);
    this.send(res, 200, out);
  }

  private async handleBranch(req: http.IncomingMessage, res: http.ServerResponse, id: string, kind: 'rewind' | 'fork'): Promise<void> {
    await sessionHandlers.handleBranch(this.sessionIo, req, res, id, kind);
  }

  private async handleSessionsRecent(res: http.ServerResponse): Promise<void> {
    await sessionHandlers.handleSessionsRecent(this.sessionIo, res);
  }

  private async handleSessions(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
    await sessionHandlers.handleSessions(this.sessionIo, req, res);
  }
  private handleSunxSessions(res: http.ServerResponse): void {
    sessionHandlers.handleSunxSessions(this.sessionIo, res);
  }

  // ─── 群组面（2026-11-26 群组规格 §4.1）────────────────────────────────────────────────────────

  private handleSunxGroupsList(res: http.ServerResponse): void {
    this.send(res, 200, { groups: listGroupSummaries() });
  }

  private async handleSunxGroupCreate(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
    const parsed = await this.readJson(req);
    if (!parsed.ok) return this.send(res, parsed.status, { error: parsed.error });
    const name = (parsed.body as { name?: unknown }).name;
    if (typeof name !== 'string') return this.send(res, 400, { error: 'group name required' });
    const r = createGroup(name);
    if (!r.ok) return this.send(res, r.error === 'group name already exists' ? 409 : 400, { error: r.error });
    this.send(res, 200, { ok: true, group: r.group });
  }

  private async handleSunxGroupRename(req: http.IncomingMessage, res: http.ServerResponse, id: string): Promise<void> {
    const parsed = await this.readJson(req);
    if (!parsed.ok) return this.send(res, parsed.status, { error: parsed.error });
    const name = (parsed.body as { name?: unknown }).name;
    if (typeof name !== 'string') return this.send(res, 400, { error: 'group name required' });
    const r = renameGroup(id, name);
    if (!r.ok) return this.send(res, r.error === 'group not found' ? 404 : r.error === 'group name already exists' ? 409 : 400, { error: r.error });
    this.send(res, 200, { ok: true, group: r.group });
  }

  private handleSunxGroupDelete(res: http.ServerResponse, id: string): void {
    const r = deleteGroup(id, listGroupMembers(id, this.sessions, true).length);
    if (!r.ok) return this.send(res, r.error === 'group not found' ? 404 : 409, { error: r.error });
    this.send(res, 200, { ok: true });
  }

  /** 群详情 rev 记账器（4B-3）：详情响应带单调整数 rev——GUI 轮询先比 rev 相等即 O(1) 短路
   *  （不 setState 不全量 stringify）。指纹=rebuild 详情的同一批输入（群记录+成员行全部可见字段）,
   *  任何 detail 可见变更（改名/成员进出/归档/运行态起落/ask 挂起增减/runs·steps 推进）指纹必变
   *  ⇒ rev 自增;静止轮询 rev 原值。 */
  private readonly groupDetailRevs = new GroupDetailRevTracker();

  private handleSunxGroupDetail(res: http.ServerResponse, id: string): void {
    const group = groupById(id);
    if (group === undefined) return this.send(res, 404, { error: 'group not found' });
    const members = listGroupMembers(id, this.sessions);
    const rev = this.groupDetailRevs.revOf(id, groupDetailFingerprint(group, members));
    this.send(res, 200, {
      group,
      members,
      owner: { id, name: '群主', kind: 'group' },
      rev,
    });
  }

  private handleSunxGroupMessages(req: http.IncomingMessage, res: http.ServerResponse, id: string): void {
    const group = groupById(id);
    if (group === undefined) return this.send(res, 404, { error: 'group not found' });
    const sp = urlOf(req).searchParams;
    const num = (key: string): number | undefined | null => {
      const raw = sp.get(key);
      if (raw === null) return undefined;
      const n = Number(raw);
      return Number.isFinite(n) && n >= 0 ? Math.floor(n) : null;
    };
    const after = num('after');
    const before = num('before');
    const limit = num('limit');
    if (after === null || before === null || limit === null) return this.send(res, 400, { error: 'invalid cursor' });
    const r = readRoom(id, {
      ...(after !== undefined ? { after } : {}),
      ...(before !== undefined ? { before } : {}),
      ...(limit !== undefined ? { limit } : {}),
    });
    this.send(res, 200, { group, ...r });
  }

  private handleSunxGroupSearch(req: http.IncomingMessage, res: http.ServerResponse, id: string): void {
    if (groupById(id) === undefined) return this.send(res, 404, { error: 'group not found' });
    const sp = urlOf(req).searchParams;
    const q = sp.get('q') ?? '';
    const rawLimit = sp.get('limit');
    const limit = rawLimit === null ? 50 : Number(rawLimit);
    if (!Number.isFinite(limit) || limit <= 0) return this.send(res, 400, { error: 'invalid limit' });
    this.send(res, 200, { results: searchRoom(id, q, Math.floor(limit)) });
  }

  private async handleSunxGroupSend(req: http.IncomingMessage, res: http.ServerResponse, id: string): Promise<void> {
    const parsed = await this.readJson(req, 32 * 1024 * 1024); // 图片随行（≤8 张，通道 submit 同口径）
    if (!parsed.ok) return this.send(res, parsed.status, { error: parsed.error });
    const body = (parsed.body ?? {}) as {
      text?: unknown; images?: unknown; mentions?: unknown; mentionAll?: unknown;
      replyTo?: unknown; clientMsgId?: unknown; model?: unknown; effort?: unknown; mode?: unknown;
    };
    if (typeof body.text !== 'string') return this.send(res, 400, { error: 'text required' });
    if (body.images !== undefined && (!Array.isArray(body.images) || body.images.some((x) => typeof x !== 'string'))) {
      return this.send(res, 400, { error: 'images must be an array of data URLs' });
    }
    if (body.mentions !== undefined && (!Array.isArray(body.mentions) || body.mentions.some((x) => typeof x !== 'string'))) {
      return this.send(res, 400, { error: 'mentions must be an array of ids' });
    }
    if (body.mentionAll !== undefined && typeof body.mentionAll !== 'boolean') {
      return this.send(res, 400, { error: 'mentionAll must be a boolean' });
    }
    if (body.replyTo !== undefined && typeof body.replyTo !== 'string') return this.send(res, 400, { error: 'replyTo must be a string' });
    if (body.clientMsgId !== undefined && typeof body.clientMsgId !== 'string') return this.send(res, 400, { error: 'clientMsgId must be a string' });
    if (body.model !== undefined && typeof body.model !== 'string') return this.send(res, 400, { error: 'model must be a string' });
    if (body.effort !== undefined && typeof body.effort !== 'string') return this.send(res, 400, { error: 'effort must be a string' });
    if (body.mode !== undefined && typeof body.mode !== 'string') return this.send(res, 400, { error: 'mode must be a string' });
    const members = listGroupMembers(id, this.sessions, true);
    const prep = prepareGroupSend(id, {
      text: body.text,
      ...(body.images !== undefined ? { images: body.images as string[] } : {}),
      ...(body.mentions !== undefined ? { mentions: body.mentions as string[] } : {}),
      ...(body.mentionAll !== undefined ? { mentionAll: body.mentionAll as boolean } : {}),
      ...(body.replyTo !== undefined ? { replyTo: body.replyTo as string } : {}),
      ...(body.clientMsgId !== undefined ? { clientMsgId: body.clientMsgId as string } : {}),
      ...(body.model !== undefined ? { model: body.model as string } : {}),
      ...(body.effort !== undefined ? { effort: body.effort as string } : {}),
      ...(body.mode !== undefined ? { mode: body.mode as 'read-only' | 'acceptEdits' | 'full-access' } : {}),
    }, members);
    if (!prep.ok) return this.send(res, prep.status, { error: prep.error });
    this.send(res, 200, { ok: true, messageId: prep.prepared.messageId, seq: prep.prepared.seq, targets: prep.prepared.targets });
    // fan-out 域件（D115 批1:群域逻辑外提 groups-fanout,daemon 留 HTTP handler 薄委托）
    void fanoutGroupSend(this.groupsFanoutIo, prep.prepared).catch((err) => {
      console.error('[serve] group fanout error:', err);
    });
  }

  /** fan-out 域件 io 面（D115 批1;getter 即时组装——sessions/attachSunxRuntime 皆实例态） */
  private get groupsFanoutIo(): GroupsFanoutIo {
    return {
      sessions: this.sessions,
      runtimeByJournal: (jid) => this.runtimeByJournal(jid),
      attachSunxRuntime: (jid, opts) => this.attachSunxRuntime(jid, opts),
    };
  }

  private runtimeByJournal(journalId: string): SessionRuntime | undefined {
    for (const s of this.sessions.values()) {
      if (s.attachedJournalId === journalId) return s;
    }
    return undefined;
  }

  private async handleSubmit(req: http.IncomingMessage, res: http.ServerResponse, id: string | undefined): Promise<void> {
    // GUI 发起轮打标(2026-11-23 用户裁定「sunshinex 的输入回答不应该让飞书收到」):通道绑定
    // 会话的 HTTP 提交进引擎抑制集,该轮出站不投影进 IM(engine done 帧清位)。
    // **仅空闲提交打标**(用户复裁定「共享轮正常显示给飞书用户回答」):busy=IM 轮进行中,GUI
    // 穿插进共享轮——回答照常给飞书;空闲提交才是 GUI 发起的新轮,才静默
    if (id !== undefined) {
      const rt = this.sessions.get(id);
      if (rt === undefined || rt.status() === 'idle') this.channelsEngine.markGuiRun(id);
    }
    await sessionHandlers.handleSubmit(this.sessionIo, req, res, id);
  }

  private handleInterrupt(res: http.ServerResponse, id: string | undefined): void {
    sessionHandlers.handleInterrupt(this.sessionIo, res, id);
  }

  private async handleSteer(req: http.IncomingMessage, res: http.ServerResponse, id: string | undefined): Promise<void> {
    // 穿插不打标(用户复裁定:穿插=进共享轮,回答照常给飞书)
    await sessionHandlers.handleSteer(this.sessionIo, req, res, id);
  }

  private async handleReset(res: http.ServerResponse, id: string | undefined): Promise<void> {
    await sessionHandlers.handleReset(this.sessionIo, res, id);
  }

  private async handleSessionCommand(req: http.IncomingMessage, res: http.ServerResponse, id: string): Promise<void> {
    await sessionHandlers.handleSessionCommand(this.sessionIo, req, res, id);
  }

  private handleSessionTasks(res: http.ServerResponse, id: string): void {
    sessionHandlers.handleSessionTasks(this.sessionIo, res, id);
  }

  private handleSessionContext(res: http.ServerResponse, id: string): void {
    sessionHandlers.handleSessionContext(this.sessionIo, res, id);
  }

  private handleShadowEvents(res: http.ServerResponse, id: string): void {
    sessionHandlers.handleShadowEvents(this.sessionIo, res, id);
  }

  private handleAnchors(res: http.ServerResponse, id: string): void {
    sessionHandlers.handleAnchors(this.sessionIo, res, id);
  }

  private handleRestorePlan(req: http.IncomingMessage, res: http.ServerResponse, id: string): void {
    const q = urlOf(req).searchParams;
    const turn = Number(q.get('turn') ?? NaN);
    const userFromEnd = Number(q.get('userFromEnd') ?? NaN);
    if (Number.isInteger(userFromEnd) && userFromEnd >= 0) return sessionHandlers.handleRestorePlan(this.sessionIo, res, id, { userFromEnd });
    if (Number.isInteger(turn) && turn >= 1) return sessionHandlers.handleRestorePlan(this.sessionIo, res, id, { turn });
    this.send(res, 400, { error: 'turn or userFromEnd query param required' });
  }

  private handleSnapshot(req: http.IncomingMessage, res: http.ServerResponse, id: string | undefined): void {
    // 2026-10-26 三期分页:tail(缺省 200)/before+limit(补全页)。校验失败 400;tail 与 before 互斥
    const q = urlOf(req).searchParams;
    const numOf = (k: string): number | undefined => {
      const v = q.get(k);
      if (v === null || v === '') return undefined;
      const n = Number(v);
      return Number.isInteger(n) && n > 0 ? n : NaN;
    };
    const tail = numOf('tail');
    const before = numOf('before');
    const limit = numOf('limit');
    if (Number.isNaN(tail) || Number.isNaN(before) || Number.isNaN(limit) || (tail !== undefined && before !== undefined)) {
      this.send(res, 400, { error: 'invalid snapshot paging params' });
      return;
    }
    sessionHandlers.handleSnapshot(this.sessionIo, res, id, tail !== undefined || before !== undefined ? { ...(tail !== undefined ? { tail } : {}), ...(before !== undefined ? { before, ...(limit !== undefined ? { limit } : {}) } : {}) } : undefined);
  }

  private async handleSteerMove(req: http.IncomingMessage, res: http.ServerResponse, id: string): Promise<void> {
    await sessionHandlers.handleSteerMove(this.sessionIo, req, res, id);
  }

  private async handleSteerFront(req: http.IncomingMessage, res: http.ServerResponse, id: string): Promise<void> {
    await sessionHandlers.handleSteerFront(this.sessionIo, req, res, id);
  }

  private async handleSteerCancel(req: http.IncomingMessage, res: http.ServerResponse, id: string): Promise<void> {
    await sessionHandlers.handleSteerCancel(this.sessionIo, req, res, id);
  }

  private async handleSteerEdit(req: http.IncomingMessage, res: http.ServerResponse, id: string): Promise<void> {
    await sessionHandlers.handleSteerEdit(this.sessionIo, req, res, id);
  }

  private async handleSessionTierEffort(req: http.IncomingMessage, res: http.ServerResponse, id: string, kind: 'tier' | 'effort'): Promise<void> {
    await sessionHandlers.handleSessionTierEffort(this.sessionIo, req, res, id, kind);
  }

  /** GET /models:全局模型清单(ModelSwitcher choices;单模型装配=空列) */
  private handleModels(res: http.ServerResponse): void {
    const sw = this.model instanceof ModelSwitcher ? this.model : undefined;
    this.send(res, 200, { choices: (sw?.choices() ?? []).map((c) => ({ id: c.id, model: c.model })) });
  }

  private handleSessionModelGet(res: http.ServerResponse, id: string): void {
    sessionHandlers.handleSessionModelGet(this.sessionIo, res, id);
  }

  private async handleSessionModel(req: http.IncomingMessage, res: http.ServerResponse, id: string): Promise<void> {
    await sessionHandlers.handleSessionModel(this.sessionIo, req, res, id);
  }

  private async handleSessionMode(req: http.IncomingMessage, res: http.ServerResponse, id: string): Promise<void> {
    await sessionHandlers.handleSessionMode(this.sessionIo, req, res, id);
  }

  private async handleSessionRename(req: http.IncomingMessage, res: http.ServerResponse, id: string): Promise<void> {
    await sessionHandlers.handleSessionRename(this.sessionIo, req, res, id);
  }

  private handleSessionTitleGet(res: http.ServerResponse, id: string): void {
    sessionHandlers.handleSessionTitleGet(this.sessionIo, res, id);
  }

  private async handleSessionTitle(req: http.IncomingMessage, res: http.ServerResponse, id: string): Promise<void> {
    await sessionHandlers.handleSessionTitle(this.sessionIo, req, res, id);
  }

  private async handleAttach(req: http.IncomingMessage, res: http.ServerResponse, id: string): Promise<void> {
    await sessionHandlers.handleAttach(this.sessionIo, req, res, id);
  }

  /** sunx 重开链单点（HTTP /sunx/attach 与跨 Sunx 对等投递共用）：薄委托 lifecycle.attachSunxIn
   *  （域定位/壳铸造/attach 全链都在单点）。对等投递面用它把「存在但未打开」的目标实例开座后投递
   *  ——与用户点侧栏 SUNX 行同一链（2026-11-26 用户问询「gui侧肯定都是活的」：存在即活，在座只是状态）；
   *  后台路径（对等投递/群 fan-out/群命令）传 {activate:false} 不抢用户当前页 */
  private attachSunxRuntime(journalId: string, opts?: { activate?: boolean }): Result<{ sessionId: string; root: string }> {
    return lifecycle.attachSunxIn(this.lifecycleIo, journalId, opts);
  }

  /**
   * sunx 舰队启动活跃扫（2026-12-03 用户裁定「应用重启时，所有的sunx都是处于活跃状态」）：
   * boot 序（通道引擎起座后）扫 sunx 域容器逐域 listSessions，非归档档逐个后台开座
   * （attachSunxIn {activate:false}——与群 fan-out/对等投递同链）。attach 全链自带中断恢复轮
   * （板自愈/台账孤儿/未决挂起素材→R9 重估起跑）、定时调度重布防（过期项补发一次）、群 @ 与
   * 对等投递接缝——重启后免点击自动执行。归档档跳过：归档=用户收起，且 retention 清扫按
   * archived 判据清档，活跃扫不得隔挡其保留期清除。尽力而为纪律：单实例失败（根已删/版本
   * 拒载/档损坏）计数继续不击穿启动；全空容器静默（零 sunx 常态）。
   */
  private activateSunxFleet(): void {
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(sunxContainerDir(), { withFileTypes: true });
    } catch {
      return; // 容器缺席=零 sunx，合法空态
    }
    let attached = 0;
    let archived = 0;
    let failed = 0;
    for (const ent of entries) {
      if (!ent.isDirectory()) continue;
      let rows;
      try {
        rows = listSessions(path.join(sunxContainerDir(), ent.name, 'data'));
      } catch {
        failed += 1;
        continue;
      }
      for (const r of rows) {
        if (r.archived === true) {
          archived += 1;
          continue;
        }
        if (this.runtimeByJournal(r.id) !== undefined) continue; // 已在座（attachSunxIn 收编早退同判）
        try {
          const res = this.attachSunxRuntime(r.id, { activate: false });
          if (res.ok) attached += 1;
          else failed += 1;
        } catch {
          failed += 1;
        }
      }
    }
    if (attached > 0 || archived > 0 || failed > 0) {
      console.log(`[daemon] sunx fleet active: attached ${attached}, archived skipped ${archived}, failed ${failed}`);
    }
  }

  /** POST /sunx/attach {journalId}（2026-11-15 sunx P3 Task 2）：sunx 重开链——薄委托
   *  lifecycle.attachSunxIn（域定位/壳铸造/attach 全链都在单点）；body 形判 400 面与 handleAttach 同口径 */
  private async handleSunxAttach(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
    const parsed = await this.readJson(req);
    if (!parsed.ok) {
      this.send(res, parsed.status, { error: parsed.error });
      return;
    }
    const journalId = (parsed.body as { journalId?: unknown } | null)?.journalId;
    if (typeof journalId !== 'string' || journalId.length === 0) {
      this.send(res, 400, { error: 'journalId must be a non-empty string' });
      return;
    }
    const r = this.attachSunxRuntime(journalId);
    if (!r.ok) {
      this.send(res, r.error.code === 'INVALID_STATE' ? 409 : 400, { error: r.error.message });
      return;
    }
    // sunx 域重开恒 sunx(2026-11-17 同拍:GUI 首帧即知形态)
    this.send(res, 200, { ok: true, sessionId: r.value.sessionId, root: r.value.root, kind: 'sunx' });
  }

  /** POST /sessions/attach-by-id {journalId}（2026-12-09 会话 chip 点击直达单点）：
   *  仅凭 journalId 统一打开任意域会话——在座热命中直接激活返回，否则按三容器
   *  （sunx → projects → channels，及 SUNSHINEX_DATA_DIR 显式重定向兜底）寻址建壳并 attach。 */
  private async handleAttachById(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
    const parsed = await this.readJson(req);
    if (!parsed.ok) {
      this.send(res, parsed.status, { error: parsed.error });
      return;
    }
    const journalId = (parsed.body as { journalId?: unknown } | null)?.journalId;
    if (typeof journalId !== 'string' || !validSessionId(journalId)) {
      this.send(res, 400, { error: 'journalId must be a valid session id' });
      return;
    }
    const live = this.runtimeByJournal(journalId);
    if (live !== undefined) {
      this.active = live.id;
      this.send(res, 200, {
        ok: true,
        sessionId: live.id,
        root: live.root,
        ...(live.sessionKind !== undefined ? { kind: live.sessionKind } : {}),
      });
      return;
    }
    if (findSunxJournalOwner(journalId) !== undefined) {
      const r = this.attachSunxRuntime(journalId);
      if (!r.ok) {
        this.send(res, r.error.code === 'INVALID_STATE' ? 409 : 400, { error: r.error.message });
        return;
      }
      this.send(res, 200, { ok: true, sessionId: r.value.sessionId, root: r.value.root, kind: 'sunx' });
      return;
    }
    let targetRoot: string | undefined;
    const owner = findJournalOwner(projectsRoot(), journalId);
    if (owner !== undefined) {
      try {
        const ws = JSON.parse(fs.readFileSync(path.join(owner.dataDir, 'workspace.json'), 'utf8')) as { root?: unknown };
        if (typeof ws?.root === 'string' && ws.root.length > 0) targetRoot = ws.root;
      } catch {
        // 历史工作区无 workspace.json 时由下方默认锚点兜底
      }
      if (targetRoot === undefined && lifecycle.isDefaultWorkspaceSlug(owner.slug)) {
        targetRoot = lifecycle.defaultScratchRootPath();
      }
    }
    if (targetRoot === undefined) {
      const chanDataDir = findChannelsJournalOwner(journalId);
      if (chanDataDir !== undefined) targetRoot = path.dirname(chanDataDir);
    }
    if (targetRoot === undefined && process.env.SUNSHINEX_DATA_DIR !== undefined && process.env.SUNSHINEX_DATA_DIR.length > 0) {
      const envDataDir = path.resolve(process.env.SUNSHINEX_DATA_DIR);
      if (fs.existsSync(path.join(sessionsDir(envDataDir), `${journalId}.jsonl`))) {
        try {
          const ws = JSON.parse(fs.readFileSync(path.join(envDataDir, 'workspace.json'), 'utf8')) as { root?: unknown };
          if (typeof ws?.root === 'string' && ws.root.length > 0) targetRoot = ws.root;
        } catch {
          // 显式数据目录无 workspace.json 时回退默认锚点
        }
        targetRoot = targetRoot ?? lifecycle.defaultScratchRootPath();
      }
    }
    if (targetRoot === undefined) {
      this.send(res, 404, { error: 'unknown session' });
      return;
    }
    const created = this.createSession(targetRoot);
    if (!created.ok) {
      this.send(res, 400, { error: created.error.message });
      return;
    }
    const attached = this.attach(created.value.sessionId, journalId);
    if (!attached.ok) {
      this.releaseSession(created.value.sessionId);
      this.send(res, attached.error.code === 'INVALID_STATE' ? 409 : 400, { error: attached.error.message });
      return;
    }
    const finalSess = this.sessions.get(attached.value.sessionId);
    this.send(res, 200, {
      ok: true,
      sessionId: attached.value.sessionId,
      root: attached.value.root,
      ...(finalSess?.sessionKind !== undefined ? { kind: finalSess.sessionKind } : {}),
    });
  }

  private async handleFile(req: http.IncomingMessage, res: http.ServerResponse, id: string): Promise<void> {
    await fileHandlers.handleFile(this.fileIo, req, res, id);
  }

  private handleDiff(req: http.IncomingMessage, res: http.ServerResponse, id: string): void {
    fileHandlers.handleDiff(this.fileIo, req, res, id);
  }

  private handleTree(req: http.IncomingMessage, res: http.ServerResponse, id: string): Promise<void> {
    return fileHandlers.handleTree(this.fileIo, req, res, id);
  }


  private send(res: http.ServerResponse, status: number, body: object): void {
    res.writeHead(status, { 'content-type': 'application/json' });
    res.end(JSON.stringify(body));
  }
}
