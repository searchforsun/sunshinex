import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { MutableRefObject } from 'react';
import type { Connection, ConnectionState, SnapshotResponse } from './connection';
import type { GoalRun, TodoItem } from '../../src/types';
import type { SessionProjection } from './projection';
import { EMPTY_PROJECTION, useConnectionWiring } from './use-connection-wiring';
import type { ChatSink } from './pages/Chat';
import { registryProbe } from './tabs/registry';
import { newId } from '../../src/ids';
import { SESSION_DELETED_EVENT } from './session-events';
import { OPEN_GOAL_TAB_EVENT } from './goal-focus';
import { ensureSession, setCollapsed, emptyTabSession, adoptStaleSeats, WELCOME_TAB_SEAT } from './tabs/tab-state';
import { isGroupChatId } from './group-contract';
import type { TabStates } from './tabs/tab-state';
import { useBoardSeed } from './use-board-seed';
import { readPersistedProject } from './welcome/use-welcome-persisted';
import type { WelcomeGoal } from './welcome/WelcomeComposer';
import { CHAT_MAX_EVENT, chatMaxFor } from './thread-width';
import { useDeveloperMode } from './developer-mode';
import { t } from './i18n';
import { applyTheme, currentTheme } from './theme';
import type { SearchAction } from './search-actions';
import { useAppearanceSync } from './use-appearance-sync';
import { useOpError } from './use-op-error';
import { useShellLayout } from './use-shell-layout';
import { useTabPersistence } from './use-tab-persistence';
import { useAgentBuckets, useChatMemory, useShadowHydrationRefs, bindShadowHydration } from './use-agent-projections';
import { useNavHistory } from './use-nav-history';
import { installShortcutDispatcher, setShortcutsSuspended } from './shortcuts/dispatch';
import { setMainRevealHandler } from './main-reveal';
import { useRestoreLast } from './use-restore-last';
import { useWindowDrag } from './window-shell';
import { useAppLinks } from './use-app-links';
import { useAppServices } from './use-app-services';
import { AgentActivitiesContext } from './agent-activities-context';
import { useAppOverlays } from './use-app-overlays';
import { useAppTabs } from './use-app-tabs';
import { useAppMenu } from './use-app-menu';
import { useStableCallback } from './use-stable-callback';
import { useAppPins } from './use-app-pins';
import { AppShellPanes, type AppShellPanesProps } from './app-shell-panes';
import { useAppRewind } from './use-app-rewind';
import { useHeavyTabLru } from './use-heavy-tab-lru';
import { OPEN_SETTINGS_PANE_EVENT, joinWsPath, prefetchEditorIcons } from './ui-util';
import { isRemoteRoot } from './root-scheme';
import type { RecentArtifactRow } from './artifacts';
import { cacheClearResultText, clearCacheAll } from './cache-clear';
import { noteSubagentExternal, resetSubagentExternals } from './ext-agent-logos';
import { useCollapseTransition } from './use-collapse-transition';
import { clearAutoSeenSuppressed } from './sidebar/project-menu-util';
import { MobileExposeDialog } from './components/mobile-expose/MobileExposeDialog';
import { ChannelsPane } from './settings/ChannelsPane';
import { openCreateInChat, setCreateInChatHandler, setResolveInChatHandler } from './settings/create-in-chat-bus';
import { useAppExpose } from './use-app-expose';
import { ExposeConnectGate } from './components/mobile-expose/ExposeConnectGate';

/**
 * G8a 三栏壳(G3.5 路由壳重组,spec §1):左栏 ProjectMenu(Home 全页退役,职能内化——工作区
 * 分组/attach/组内新建/添加工作区;连接态点随左栏底栏,brand/topbar 退役)+ 中栏 Chat 恒挂
 * (page 'welcome'|'chat',无会话=欢迎空态;仍 key={sessionId} 会话隔离)+ 右栏会话标签页
 * (TabStrip + tabEntry 渲染;tabStates 每会话独立,openSession 经 ensureSession 缺省开
 * 「任务」单例页)。连接装配(会话维)原样:单连接生命周期,重装配即换新连接。
 * 连接装配(会话维):onEvent(sessionId, e, seq) 单 WS 收全会话帧,sessionRef 判据过滤他会话
 * (本会话帧经 chatSinkRef 转投 Chat——连接回调闭包装配时固定,Chat 装配期注册 sink);板/委派
 * 投影随事件维稳(重连=onReset 清零+daemon 全量补发帧重建,任务标签消费)。
 * Chat(T4δ)以 key={sessionId} 挂载:对话面本地态(reducer 投影/输入/播种门/竞态缓冲)随组件
 * 销毁——两会话先后打开各自投影独立,无跨会话串扰,不断连重连。onReset(首连与重连同路径)
 * → Chat.reset 本会话重播种(重连=重置投影+全量重放裁定)。G4 挂起面:onApproval/onAsk/
 * onResetSession 三回调同 pattern——sessionRef 过滤本会话后经 chatSinkRef 转投 Chat 卡片区。
 * G5 板投影(App 态,任务标签经 services 消费):board/delegations + team(经 Chat onSeeded
 * 回调自快照回填——事件流无 teammate 面,reseed 即更新;快照本就携带 board/delegations,一并
 * 回填:开 s2 即见 s2 快照板而非 s1 残留——会话切换串态根除;openSession/backHome 亦清板投影
 * 双保险,重开经快照重建权威态)。G6 板投影 seq 门(G5 交接 b 根修):Chat 播种窗内到达的 board/delegation 帧若直
 * 投投影,会被 onSeeded 的快照整替清掉(丢一帧增量——快照在途与事件流的窄竞态)。与 Chat
 * pendingRef 同构:seeding 期帧入 boardPendingRef;onSeeded 落定后整替快照板再按 seq 过滤重放
 * (≤ snap.lastSeq 丢——快照已含,再投即双应用;> 逐帧 apply)。窗起讫:openSession/
 * onReset/onResetSession 起(均致 Chat reseed),onSeeded 止;种子失败窗悬挂至下次重置
 * (帧持续缓冲不投,与 Chat「无基线不乱投」语义对齐)。
 * onResetSession(G3.5 交接 d 收口):会话维 reset 除 Chat 重播种外,board/delegations 投影
 * 亦清(此前仅连接级 onReset 清——会话 reset 后板投影悬挂旧任务)。
 * G8a 标签态:tabStates 每会话独立留存(backHome 不清——重开同会话标签还原,spec §1「每会话
 * 独立」);G8d 起 Chat write 工具 path 钮主通道 onOpenDiff → openTabInSession('diff',
 * {callId,path})(by callId 判重多实例);onOpenFile 保留为无 callId 面(种子条)的回退(file
 * 标签仍可从目录/新标签页开);右栏 collapsed 只余折叠钮,拖宽边条只钳最小 440(G14.2xx 用户裁定:
 * 三栏均不设最大宽,右栏在右,向左拖=变宽)。
 * token 门面(G3 平移):URL ?token= 优先(回写 localStorage 持久)→ localStorage。
 */

interface ImportMetaEnv {
  readonly VITE_SERVE_URL?: string;
}
declare global {
  interface ImportMeta {
    readonly env: ImportMetaEnv;
  }
}

/** 判重/单例探针(tab-state 真实现,TAB_REGISTRY 装配;模块级单例——零态闭包可安全共享) */
const PROBE = registryProbe();

/** 欢迎页全局草稿座:无会话(欢迎页)时侧栏标签落此键——临时会话思想:发出去(欢迎页建席)整座继承到新会话并重获空座;开既有会话零交集 */

export function App(): JSX.Element {
  return <AppShell />;
}


/** 应用壳:单连接装配 + 三栏路由(左 ProjectMenu|中 Chat 恒挂|右标签栏);welcome = 无会话空态 */
function AppShell(): JSX.Element {
  /** 欢迎页 goal 接力(G10):welcome 提交建会话后,Chat 播种完成即提交该目标 */
  /** 欢迎页选中工作区(「欢迎页终端实时用当前选的工作区目录」):WelcomeComposer
   *  picked 上提镜像——右栏终端草稿页签 cwd 数据源;缺省回 openRoot(进会话页签语义不变) */
  const [welcomePicked, setWelcomePicked] = useState<string>(() => readPersistedProject());

  const [welcomeGoal, setWelcomeGoal] = useState<WelcomeGoal | null>(null);
  const [page, setPage] = useState<'welcome' | 'chat'>('welcome');
  /** 群聊页（群组规格）：单层覆盖，groupId=null 关闭；打开新会话时自动关闭。
   *  打开动作恒定（再点不再 toggle 关闭，无主动退出钮）。
   *  「重启后定位到欢迎页了,群聊页面不在 gui 持久化状态内吗」：groupId 落
   *  localStorage,重启即回群聊页（effect 单点同步,任意关闭路径都清档）。 */
  const [groupChatId, setGroupChatId] = useState<string | null>(() => {
    try {
      return localStorage.getItem('sunshinex.group-chat');
    } catch {
      return null;
    }
  });
  useEffect(() => {
    try {
      if (groupChatId === null) localStorage.removeItem('sunshinex.group-chat');
      else localStorage.setItem('sunshinex.group-chat', groupChatId);
    } catch {
      // 本地持久化失败只影响重启回位
    }
  }, [groupChatId]);
  const openSunxGroupChat = useCallback((groupId: string): void => {
    setGroupChatId(groupId);
  }, []);
  const closeSunxGroupChat = useCallback((): void => { setGroupChatId(null); }, []);
  /** 欢迎页全局草稿:座判定按页面不按 openSessionId——进欢迎页(新对话)不清会话,残留侧栏即此根因 */
  const isWelcome = page === 'welcome';
  const dev = useDeveloperMode();
  /** 欢迎页预选工作区(G10-C16):New chat=空(自选);项目行「+」=该项目(快捷预选) */
  /** 欢迎页预选意图:root=项目行「+」带来的项目,null=新对话(回默认工作区);seq 每次入口递增——
   *  同值重复点击(欢迎页已挂载、用户在条上改选后再点新对话)也要重新生效 */
  const [composePreset, setComposePreset] = useState<{ root: string | null; seq: number; goal?: string }>({ root: null, seq: 0 });
  const presetCompose = useCallback((root: string | null, goal?: string): void => setComposePreset((p) => ({ root, seq: p.seq + 1, ...(goal !== undefined ? { goal } : {}) })), []);
  const [openSessionId, setOpenSessionId] = useState<string>('');
  /** 打开新会话即关群聊页（群聊页是覆盖层；侧栏/总览/成员跳转都会换会话） */
  useEffect(() => {
    if (openSessionId !== '') setGroupChatId(null);
  }, [openSessionId]);
  /** 打开期会话形态 hint:sunx 打开链同步下发,首屏即 Sunx 欢迎面 */
  const [openKind, setOpenKind] = useState<string | undefined>(undefined);
  /** G14.213 会话 journal 档案 id(滚动位存档等跨重挂持久面的稳定键):sessionId 是活动会话
   *  别名(每次重开 newSession+attach 重新发号),journal id 跨重挂/daemon 重启不变;缺省=sessionId */
  const [openJournalId, setOpenJournalId] = useState<string>('');
  /** 当前会话所属工作区 root(ProjectMenu activeRoot 组自动展开的判据;'' = 无) */
  const [openRoot, setOpenRoot] = useState<string>('');
  /** G14.16 标题统一流联动:rename 落盘后 bump → ProjectMenu 重拉 recentSessions(侧栏即时同名) */
  const [recentVersion, setRecentVersion] = useState(0);
  /** G14.52/G14.2xx 活动会话运行态(GUI 本地权威,按会话集合记):model-start 置位,done/error
   *  只熄自己——侧栏运行圆点消费;单值布尔会在跨会话切换/并行运行下误熄或常亮 */
  const [runningIds, setRunningIds] = useState<ReadonlySet<string>>(() => new Set());
  /** G8a 标签态总表:每会话独立(backHome 保留——重开同会话标签还原,spec §1)。
   *  G14.2xx 持久化:盘为真相源(<slug>/gui/sessions/<会话id>.json)——附接即拉档回填,
   *  变更防抖写透;内存仅缓存/加速(CLAUDE.md §13 持久化分层) */
  const [tabStates, setTabStates] = useState<TabStates>({});
  const [connState, setConnState] = useState<ConnectionState>('connecting');
  const [projection, setProjection] = useState<SessionProjection>(EMPTY_PROJECTION);
  /** Chat onTodos 适配(todo_write 批整替进投影;useCallback 恒稳,消费面 JSX 不变) */
  const setSessionTodos = useCallback((todos: TodoItem[]): void => {
    setProjection((p) => ({ ...p, sessionTodos: todos }));
  }, []);
  /** 会话级操作失败提示(use-op-error 单点,技术债 D53 批E 外提):sx-toast 3s 自隐;
   *  showOpMessage=同槽正向提示(缓存清理释放量等) */
  const { opError, opErrorTone, showOpError, showOpMessage } = useOpError();
  /** G8d/G14.2xx 子智能体活动聚合按会话分桶+LRU(use-agent-projections 单点;onEvent 归约与
   *  services.agentActivities 消费) */
  const { agentActivitiesBySession, bumpActs, dropPendingFolds, flushActsNow } = useAgentBuckets();
  /** 外置子智能体路由键查询（label → 条目 id）：useAppTabs 开 agent 页签时定格 params.extAgent。
   *  ref 直读免依赖——活动桶高频整替，查询身份进 useAppTabs useCallback 依赖会击穿 TabStripMemo */
  const agentExtRef = useRef<(label: string) => string | undefined>(() => undefined);
  agentExtRef.current = (label: string): string | undefined =>
    openSessionId !== '' ? agentActivitiesBySession[openSessionId]?.[label]?.externalAgent : undefined;
  /** G14.2xx b 转录内存缓存(use-agent-projections 单点):Chat 卸载写回/重挂缓存直渲 */
  const { chatMemGet, chatMemPut } = useChatMemory((key) => runningIds.has(key)); // TTL 豁免:运行中会话不剔(60min)
  /** Chat 消费面身份恒定:Chat 卸载写回 effect 以它为依赖,每渲染新对象=每帧 cleanup 写回一次 */
  const chatMem = useMemo(() => ({ get: chatMemGet, put: chatMemPut }), [chatMemGet, chatMemPut]);
  /** 侧栏联动 bump(rename/归档/已读等落库后上抛):身份恒定——下游 effect 若以它为依赖,
   *  变身份即「bump→重渲染→再触发」自激循环 */
  const bumpRecent = useCallback((): void => setRecentVersion((v) => v + 1), []);
  /** G14.174 待办批次/关联轮次输入(Chat 从转录重建上抛)——待办/任务板页签数据面 */
  const [todoBatches, setTodoBatches] = useState<import('./pages/Chat').TodoBatch[]>([]);
  /** 目标运行记录(/goal 目标模式)：Chat 种子/实时上抛，供目标页签渲染 */
  const [goals, setGoals] = useState<GoalRun[]>([]);
  /** 快照权威投影(「任务历史持久化可见」):daemon journal 全量派生,经 onSeeded
   *  播种;与转录派生值合并(同签名派生优先——live 批次 ts 更新),环窗/尾窗外的老批次由此可见 */
  const [seededTodoBatches, setSeededTodoBatches] = useState<import('./pages/Chat').TodoBatch[]>([]);
  /** 后台任务账本(bg-task 直播 + 开会话/手动 GET 播种;顶栏计数与后台任务页签同源) */
  const [bgTasks, setBgTasks] = useState<import('./projection').BgTaskRow[]>([]);
  /** 同步 spawn 子智能体清单(Chat 转录派生 hoist;异步腿=bgTasks kind 过滤) */
  const [subagentRows, setSubagentRows] = useState<import('./pages/chat/use-chat-derived').SubagentListRow[]>([]);
  /** 子智能体全量计数(「顶栏子智能体数量常驻显示」):同步腿(subagentRows)+
   *  后台账本 spawn 全量合并计数——顶栏钮有运行=转圈+运行数,无运行=Bot+已完成数 */
  const subagentCounts = useMemo(() => {
    let running = 0;
    let done = 0;
    for (const r of subagentRows) {
      if (r.status === 'running') running += 1;
      else done += 1;
    }
    for (const r of bgTasks) {
      if (r.kind !== 'subagent') continue;
      if (r.status === 'running') running += 1;
      else done += 1;
    }
    return { running, done };
  }, [subagentRows, bgTasks]);
  // 会话切换清 label 路由表（跨会话同名 label 可指向不同条目,不清端则旧映射误标产品图标）——
  // 声明序在下方三个回填 effect 之前,同提交内先清后填
  useEffect(() => {
    resetSubagentExternals();
  }, [openSessionId]);
  // 重载恢复面：同步子智能体行/后台账本/团队名册 -> label 路由表（实体芯片/消息气泡等只持名字的面）
  useEffect(() => {
    for (const r of subagentRows) if (r.externalAgent !== undefined) noteSubagentExternal(r.name, r.externalAgent);
  }, [subagentRows]);
  useEffect(() => {
    for (const r of bgTasks) {
      if (r.externalAgent === undefined) continue;
      noteSubagentExternal(r.label, r.externalAgent);
      if (r.title !== undefined && r.title !== '') noteSubagentExternal(r.title, r.externalAgent);
    }
  }, [bgTasks]);
  useEffect(() => {
    for (const m of projection.team) if (m.externalAgent !== undefined) noteSubagentExternal(m.name, m.externalAgent);
  }, [projection.team]);
  /** 记忆/学习技能清单变点(catalog-changed 递增 → 对应页签重拉) */
  const [catalogTick, setCatalogTick] = useState({ memory: 0, learned: 0 });
  /** G14.176 create_agent_team_task 行点开的定位信号(任务板滚动高亮对应卡) */
  const [taskFocus, setTaskFocus] = useState<{ ref: string; nonce: number; kind?: 'task' | 'team' | 'agent' } | null>(null);
  /** 待办行点击定位信号(Chat 待办字样→开待办页签+定位对应卡) */
  const [todoLocateSig, setTodoLocateSig] = useState<{ sig: string; nonce: number; title?: string } | null>(null);
  const connRef = useRef<Connection | null>(null);
  /** 事件分发判据:连接回调闭包在装配时固定,会话切换经 ref 免闭包陈旧 */
  const sessionRef = useRef<string>('');
  sessionRef.current = openSessionId;
  /** journalId 镜像(删除/归档事件双寻址比对:事件 detail 可能是运行时 id 或 journalId) */
  const openJournalIdRef = useRef<string>('');
  openJournalIdRef.current = openJournalId;
  /** 座位(运行时 id)→ journal 账:同档换号时据此收口旧座位(adoptStaleSeats) */
  const seatJournalRef = useRef(new Map<string, string>());
  useEffect(() => {
    if (openSessionId !== '' && openJournalId !== '' && openJournalId !== openSessionId) seatJournalRef.current.set(openSessionId, openJournalId);
  }, [openSessionId, openJournalId]);
  /** Chat 事件转投面:Chat 装配期注册(卸载注销)——onEvent/onReset 经此投递 */
  const chatSinkRef = useRef<ChatSink | null>(null);
  /** 热切换 keep-alive 驻留座(「热切换必须无感:内容与刻度条一次就位,都在
   *  内存里」):切走时把上一会话的 Chat 留在 DOM(display:none),切回=显示切换——转录 DOM/滚动位/
   *  刻度条原样,零重挂零分批。只驻留最近一个;再切走/回欢迎页即替换释放(内存有界)。
   *  行内语义=React 19.2 <Activity> 的 React 18 手写等价:隐藏实例不注册事件 sink、不播种
   *  (useSessionEvents active 门),切回时轻量重播种(seedSig 同判免整替=零重渲) */
  const [cachedSeats, setCachedSeats] = useState<Array<{ id: string; journalId: string; root: string; kind: string | undefined }>>([]);
  /** 在座座席表(journalId → 运行时座):本运行打开过的会话在 daemon 恒在座(无回收,
   *  仅删除/归档拆座)——侧栏再点该会话可直接复用运行时 id 打开,免 newSession+attach 两次往返
   *  (实测 attach 198ms=冷进入主延迟)。journal 未铸前以运行时 id 双键登记 */
  const liveSeatRef = useRef(new Map<string, { sessionId: string; root: string; kind?: string }>());
  /** 会话冷开过渡面（「切换会话要等 3-5s,航向卡了,能不能先切会话再加载」）：
   *  侧栏冷点会话（在座未命中）先关抽屉并在主区盖「正在打开会话...」平滑面，newSession+attach
   *  在后台走，落定后 openSession 接位——导航即时响应，不再让用户盯着旧会话干等往返。首次冷开
   *  仍有一次性 daemon 侧装载（kernel attach 不可免），复访命中在座表零网络直达。 */
  const [openingSession, setOpeningSession] = useState<null | { journalId: string; root: string }>(null);
  /** G14.29 辅助会话 sink 表(sideId → sink ref):连接帧按键路由到旁路 Chat(板/委派/子智能体不聚) */
  const sideSinksRef = useRef<Map<string, MutableRefObject<ChatSink | null>>>(new Map());
  /** side 父会话表(sideId → 主会话 id;「辅助投影挂到主对话下」):板/委派
   *  live 帧与子智能体桶按此并入主会话投影,待办批次同收 */
  const sideParentRef = useRef<Map<string, string>>(new Map());
  /** sink 取得/补注册(重启后恢复的辅助对话页签空壳——startSideChat 才注册
   *  sink,恢复路径缺表被 registry 判无 sink 落提示面;页签还原时惰性补位,帧路由即刻可用) */
  const sideSinkFor = (sideId: string, parent?: string): MutableRefObject<ChatSink | null> => {
    let sink = sideSinksRef.current.get(sideId);
    if (sink === undefined) {
      sink = { current: null };
      sideSinksRef.current.set(sideId, sink);
    }
    // 父会话登记(「辅助投影挂主对话下」):fork 与页签恢复两路都在此落表——
    // 板/委派 live 帧并入与 side 快照合并都按此表寻主
    if (parent !== undefined && parent !== '') sideParentRef.current.set(sideId, parent);
    return sink;
  };
  /** 板播种窗(use-board-seed 单点,技术债 D53 批F 外提):G6 seq 门缓冲/重开/
   *  快照回填一条域一条文件;refs 穿透 use-connection-wiring 帧路由 */
  /** 在飞执行体权威 = 快照 team.busy ∪ subagents(封悬空 agent run；与影子水合共用) */
  const busyTeamRef = useRef<ReadonlySet<string>>(new Set());
  const busyTeamReadyRef = useRef(false);
  /** 快照 status 权威(在飞会话不封悬空轮;「运行中显示已停止」守门) */
  const sessionLiveRef = useRef(false);
  const { boardPendingRef, boardSeedingRef, reopenBoardSeedWindow, seedFromSnapshot, boardRecentRef, refreshFromSnapshot } = useBoardSeed({
    sessionRef,
    setRunningIds,
    setProjection,
    bumpActs,
    busyTeamRef,
    busyTeamReadyRef,
    sessionLiveRef,
  });
  /** 拖宽在途清理句柄:mouseup 解绑外,卸载兜底解绑(会话切走/组件卸毁不泄漏 window 监听) */
  const resizeCleanupRef = useRef<(() => void) | null>(null);
  /** G8c-T8 设置态:settingsOpen=true 时三栏内容整体切换(SettingsShell 占左+主栏,右标签栏
   *  不渲染,Chat 卸载——返回重播种,与 backHome 同语义可接受);settingsRoot=设置面隐式项目
   *  上下文(开设置时快照 openRoot,无则 ''=仅全局;无顶部切换面——项目区分下沉到配置项徽标,
   *  项目级行以此为写回锚) */
  /** 设置/定时任务覆盖层状态簇收口 use-app-overlays(D62 专项 环解第一刀)——钩子调用点见 openSession 之后 */
  /** 三栏壳根(拖宽期挂 .sx-dragging:iframe 指针事件让位——web 标签内容会吞 window mousemove,
   *  光标进入 iframe 即拖拽冻结) */
  const shellRef = useRef<HTMLDivElement | null>(null);

  /** G14.2xx b 影子水合四 ref(use-agent-projections 工厂;refs 先声明解「水合需连接实例、
   *  装配需截流 refs」的环——onEvent 截流路由/onReset 重建/会话打开触发消费原样) */
  const { shadowHydrateRef, shadowHydratedRef, shadowHydratingRef, shadowBufRef, shadowCutRef } = useShadowHydrationRefs();
  /** 水合整替前 live folds 丢弃口(wiring 装配期赋值,水合绑定面消费——见 ConnectionWiringDeps 注) */
  const dropPendingActsRef = useRef<((sessionId: string) => void) | null>(null);

  /** 单连接装配(use-connection-wiring 单点):onEvent 路由/onReset 重建/挂起转投/生命周期迁
   *  钩子,依赖注入面见 ConnectionWiringDeps——装配一次([]),闭包取首渲染值,会话切换经
   *  sessionRef 与各 ref 免陈旧(原口径) */
  // journal 铸造即回填(主动推送;recents 对账为断线兜底 belt):openJournalId 暂=sessionId(升级链
  // 临时身份)时,本会话铸造帧即刻换真身份——已读压读/草稿键零窗口
  const onJournalMinted = useCallback((sessionId: string, journalId: string): void => {
    if (sessionId === openSessionId && journalId !== '' && openJournalId === sessionId) setOpenJournalId(journalId);
  }, [openSessionId, openJournalId]);
  /** —— 手机远程访问宿主簇（D117 批1 外提 use-app-expose 单点）——状态机/REST 三回调/门四步/
   *  exchange 序列/重试分派/异常折入全在钩内;呈现装配（横幅/门面/弹窗 JSX）留本壳。 */
  const {
    exposeState, exposeDialogState, exposeToken, exposeOpen, exposeHidden, exposeUrlChanged,
    exposeKicked, exposeGate, exposeAuthTick, openExpose, closeExpose,
    onExposeFrame, onExposeSuperseded, onExposeGateRetry, onExposeGateDismiss,
    onExposeEnable, onExposeDisable, exposeCustomHost, exposeCustomToken, exposeCustomEnabled,
    onExposeConfigure, onExposeCustomEnabled,
  } = useAppExpose({ connRef, connState });

  const connInstance = useConnectionWiring({
    sessionRef, chatSinkRef, sideSinksRef, sideParentRef, onJournalMinted, boardPendingRef, boardSeedingRef, boardRecentRef,
    shadowHydrateRef, shadowHydratedRef, shadowHydratingRef, shadowBufRef, shadowCutRef, dropPendingActsRef, connRef,
    reopenBoardSeedWindow, bumpActs, setRecentVersion, setRunningIds, setProjection,
    setTodoBatches, setConnState, setBgTasks, setCatalogTick, onExpose: onExposeFrame, onSuperseded: onExposeSuperseded,
  });
  /** 置顶档单源(pins/persistPins/服务端读档)收口 use-app-pins(D62 批H 二段一段);连接就位读档 effect 在钩子内 */
  const { pins, persistPins } = useAppPins(connRef, connInstance, exposeAuthTick);
  /** 手机远程弹窗通道列快建指令态（槽位翻转,autoOpen 随槽位归宿主）：seq 单调递增永不归零——
   *  消费清 null 后重击/换钮/弹窗重开致 pane 重挂,seq 都严格递增,pane 按 seq 去重必放行 */
  const [exposeAutoCreate, setExposeAutoCreate] = useState<{ kind: 'feishu-quick' | 'telegram-manual'; seq: number } | null>(null);
  const exposeAutoSeqRef = useRef(0);
  // 编辑器图标启动预取(「应用启动时就加载」):模块级缓存暖上,
  // 会话首帧顶栏主钮直显真图标,不再 1/4 字形→真图标跳变
  useEffect(() => {
    if (connInstance !== null) prefetchEditorIcons(connInstance);
  }, [connInstance]);
  // 开会话播种后台任务账本(GET 一次带 outputTail;之后靠 bg-task 直播,撤 5s 轮询)
  useEffect(() => {
    if (connInstance === null || openSessionId === '') {
      setBgTasks([]);
      return;
    }
    let alive = true;
    void connInstance.sessionTasks(openSessionId).then(
      (rows) => {
        if (alive) setBgTasks(rows);
      },
      () => {
        if (alive) setBgTasks([]);
      },
    );
    return () => {
      alive = false;
    };
  }, [connInstance, openSessionId]);
  /** 影子水合单点绑定:每渲染重赋 hydrate ref(闭包恒取最新连接实例) */
  bindShadowHydration(
    { shadowHydrateRef, shadowHydratingRef, shadowBufRef, shadowHydratedRef, shadowCutRef },
    bumpActs,
    connInstance,
    (sid) => dropPendingActsRef.current?.(sid),
    { ready: busyTeamReadyRef, names: busyTeamRef, live: sessionLiveRef },
    { dropPendingFolds, flushActsNow },
  );

  /** 外观偏好同步(use-appearance-sync 单点,技术债 D53 批E 外提):语言源随 daemon
   *  settings + 公共持久化偏好上收(/app/gui-state 覆盖本地,zoom/theme/fontPreset)两件一次性同步 */
  useAppearanceSync(connInstance, exposeAuthTick);

  useEffect(() => () => resizeCleanupRef.current?.(), []);

  /** 挂起确认解除刷侧栏(主菜单「?」图标):Chat 移卡(settle)派 sx-pending-settled,
   *  此处 bump recentVersion 重拉会话行——awaiting 标注解除跟手(到达侧 bump 在 wiring 三回调) */
  useEffect(() => {
    const onPendingSettled = (): void => setRecentVersion((v) => v + 1);
    window.addEventListener('sx-pending-settled', onPendingSettled);
    return () => window.removeEventListener('sx-pending-settled', onPendingSettled);
  }, []);

  /** 左栏选中会话(attach/新建完成):切路由(Chat 装配期自播种基线)+ ensureSession 建席
   *  (缺省「任务」页)+ 板投影/team 清零(会话切换串态防线——快照落定后经 onSeeded 重建
   *  权威态)+ 播种窗重开;tabStates 已有该会话则原样(重开同会话标签还原) */

  /** kindHint:打开链已知会话形态(sunx attach 应答/新建链)——首帧即定格欢迎面,免 title GET 竞态 */
  const openSession = (sessionId: string, root: string, journalId?: string, inheritWelcomeDraft = false, kindHint?: string): void => {
    setOpeningSession(null); // 冷开过渡面收口(attach 落定/在座直达都经此接位)
    setSchedulesMain(false); // 任何会话导航都关定时任务层(记录打开会话/侧栏点会话同路)
    // 会话导航落主区,主区被 [|] 覆盖时自动唤起(侧栏点会话/实体 chip/
    // 记录打开会话全漏斗此点;可见态=同值短路零重渲染)
    setMainHidden(false);
    // 同点关群聊页（「点击群组没有去掉会话的选中,再次点击该会话无法回到
    // 这个会话,还显示在群聊中」根修）：openSessionId 同值时关群 effect 不触发,必须在导航点关
    setGroupChatId(null);
    // 临时会话思想:欢迎页=临时会话,发出去(欢迎页输入建席)时临时座
    // 变真座——草稿整座继承到新会话,欢迎页重获新空临时座;开既有会话不继承(全隔离——
    // 此前的泄漏=迁移对开既有会话同样生效,本门即边界:仅 inheritWelcomeDraft 路径放行)
    if (inheritWelcomeDraft && isWelcome && sessionId !== '') {
      const draft = tabStates[WELCOME_TAB_SEAT];
      if (draft !== undefined && draft.tabs.length > 0) {
        const target = tabStates[sessionId];
        if (target === undefined || target.tabs.length === 0) {
          const { [WELCOME_TAB_SEAT]: _moved, ...rest } = tabStates;
          setTabStates({ ...rest, [sessionId]: { ...draft, collapsed: false } });
        }
      }
    }
    // 热切换 keep-alive:切走前把当前会话座登记为驻留座(状态即将被新会话覆写,须先取)。
    // page==='chat' 门:New chat 只切页不清会话态——从欢迎页开新会话时旧 Chat 已不在显示,
    // 不应凭空驻留(否则白建一棵隐藏树,且测试的「无 s1 条目串扰」契约被打破)。
    // 驻留最近 2 个(LRU)——三个会话轮转皆无感,内存仍封顶;
    // 目标座若在驻留表中则移出(它回前台,不是驻留)
    {
      const prev = page === 'chat' && sessionId !== openSessionId && openSessionId !== ''
        ? { id: openSessionId, journalId: openJournalId, root: openRoot, kind: openKind }
        : null;
      setCachedSeats((list) => {
        const next = list.filter((s) => s.id !== sessionId);
        return prev !== null ? [prev, ...next.filter((s) => s.id !== prev.id)].slice(0, 2) : next;
      });
    }
    sessionRef.current = sessionId;
    const jid = journalId !== undefined && journalId !== '' ? journalId : sessionId;
    // 显式标记未读压制旗清理:用户再次进入该会话=openSession,蓝点生命周期到此为止
    clearAutoSeenSuppressed(jid);
    setOpenSessionId(sessionId);
    setOpenJournalId(jid);
    setOpenRoot(root);
    setOpenKind(kindHint);
    // 同档旧座位并入当前座(运行时 id 换号后的孤儿座:页签/常驻 webview 不随重开累积)
    const staleSeats: string[] = [];
    if (jid !== sessionId) {
      for (const [seat, j] of seatJournalRef.current) if (j === jid && seat !== sessionId) staleSeats.push(seat);
      for (const seat of staleSeats) seatJournalRef.current.delete(seat);
      seatJournalRef.current.set(sessionId, jid);
    }
    setTabStates((s) => ensureSession(adoptStaleSeats(s, staleSeats, sessionId), sessionId, PROBE));
    reopenBoardSeedWindow();
    setProjection(EMPTY_PROJECTION()); // D34 串态收口:sessionTodos 漏清三处之二/三随收口补齐(纪律落实)
        setTodoBatches([]);
        setSeededTodoBatches([]);
        setGoals([]);
    // G14.2xx b 子智能体聚合不清零(按会话分桶,切回直接内存命中——零拉取零重建;刷新/重连才走影子水合)
    // 影子水合前置触发:sessionRef 已同步更新、hydrating 标记在此即刻落位——effect 渲染周期前的
    // 实时帧也会被截流缓冲,水合落定按 seq>cut 合并零丢帧(del 标记=每次进入重水合取最新)
    shadowHydratedRef.current.delete(sessionId);
    shadowHydrateRef.current?.(sessionId);
    setPage('chat');
    recordNav({ k: 'chat', sessionId, root, journalId: jid }); // 导航史记录(navLock 回放期自抑制)
    // G14.2xx 恢复现场指针:打开即记应用级档(lastRoot+journal;新会话无 journal 记空——
    // 重启后只回落工作区,不凭空造会话);刷新/重开浏览器据此重放打开链
    // 在座登记(直达快路径数据源):journal 键 + 运行时键双登记(journal 未铸时侧栏按运行时 id 寻址)
    liveSeatRef.current.set(jid, { sessionId, root, ...(kindHint !== undefined ? { kind: kindHint } : {}) });
    if (sessionId !== jid) liveSeatRef.current.set(sessionId, { sessionId, root, ...(kindHint !== undefined ? { kind: kindHint } : {}) });
    void connRef.current
      ?.saveAppGuiState({ v: 1, lastRoot: root, ...(journalId !== undefined && journalId !== '' ? { lastJournalId: journalId } : {}) })
      .catch(() => undefined);
  };

  /** 设置/定时任务覆盖层状态簇收口 use-app-overlays(D62 专项 环解第一刀):早位于
   *  useShellLayout/useNavHistory 之前供其消费 settingsOpen/schedulesMain——三角环(settings↔layout↔nav)
   *  自此解;菜单包装回调(openSettingsFromMenu 等)留宿主,closeMenuDrawer/recordNav 延迟闭包判例同形 */
  const { settingsOpen, settingsRoot, settingsPane, setSettingsPane, schedulesMain, setSchedulesMain, scheduleFocus, setScheduleFocus, agentTeamsOn, openSettings, closeSettings, openJournalSessionStable } = useAppOverlays({ connInstance, connRef, openRoot, openSession, showOpError, setTabStates });

  /** 群聊页⇄定时任务层互斥切换（「就是切换显示,不是盖在上面;群聊和普通
   *  会话没有区别」）：进群聊收定时任务层,进定时任务(菜单/搜索)关群聊页——与会话同层级互切 */
  useEffect(() => {
    if (groupChatId !== null) setSchedulesMain(false);
  }, [groupChatId, setSchedulesMain]);
  useEffect(() => {
    if (schedulesMain) setGroupChatId(null);
  }, [schedulesMain]);

  // 升级链 journalId 回填(「欢迎页升级首条完成仍亮未读/点行清草稿」根修):
  // 欢迎发送=临时 id 开席(openJournalId 暂=sessionId),journal 首个事件才建档,id 此后才有。
  // recents 行带 liveSessionId(journal↔活跃会话反查)——本会话收束/侧栏 bump 后对账一回填
  // openJournalId,Chat 的已读压读与草稿键切换随之落到稳定 journal 键。openJournalId≠sessionId
  // (=已回填/正常打开链)即跳过
  useEffect(() => {
    const conn = connRef.current;
    if (conn === null || openSessionId === '' || page !== 'chat') return;
    if (openJournalId !== openSessionId) return;
    if (typeof conn.recentSessions !== 'function') return;
    let alive = true;
    void conn.recentSessions().then(
      (rows) => {
        if (!alive) return;
        const hit = rows.find((r) => r.liveSessionId === openSessionId);
        if (hit !== undefined) setOpenJournalId(hit.id);
      },
      () => undefined,
    );
    return () => {
      alive = false;
    };
  }, [recentVersion, openSessionId, openJournalId, page, runningIds.size]);
  /** 恢复现场(use-restore-last 单点,技术债 D53 批F 外提):指针档重放打开链,
   *  单次闸防 StrictMode 双跑(与既有 effect 序一致——原位即在此回调域)。
   *  onSettled(开机就绪):恢复落空(无指针/链失败)=欢迎页即终态,放行开机画面;
   *  恢复成功不在此放行——等恢复会话首个快照播种落地(chatSeededStable)才交接 */
  useRestoreLast({
    connInstance,
    connState,
    openSession,
    onSettled: (restored) => {
      if (!restored) setBootReady(true);
    },
  });

  /** 开机画面收尾闸(「全部加载到位才显内容,否则显示 loading」):boot-ready
   *  三路放行——①恢复链落定且无会话可恢复(欢迎页终态,useRestoreLast onSettled);②恢复会话首个
   *  快照播种落地(chatSeededStable,转录/页签/投影一次就位);③连接失败面(reconnecting/closed,
   *  放行既有错误面)。就绪前 index.html #boot splash 恒盖(应用壳在下层照常装配拉数据,揭幕
   *  即整装);index.html 内置 8s 兜底,应用卡死不留死屏 */
  const [bootReady, setBootReady] = useState(false);
  useEffect(() => {
    if (!bootReady) return;
    window.__sxBootDone?.(); // 幂等(index.html done 闸);boot 已被兜底移除时静默无副作用
  }, [bootReady]);
  useEffect(() => {
    if (connState === 'reconnecting' || connState === 'closed') setBootReady(true); // 连接失败:放行错误面
  }, [connState]);

  /** 返回欢迎态的壳层清场(记录面分离:backHome 记史,导航回放经 applyNav 复用本函数) */
  const leaveToWelcome = useStableCallback((): void => {
    setOpeningSession(null); // 回欢迎页=放弃在途冷开过渡面
    setSchedulesMain(false);
    setGroupChatId(null); // 回欢迎页同步收群聊覆盖层
    // 回欢迎面落主区:主区被 [|] 覆盖时唤起(侧栏归档/删除当前会话触发
    // 本链时,欢迎页不能开在看不见的主区里)
    setMainHidden(false);
    setCachedSeats([]); // 回欢迎页释放驻留 DOM(内存有界;再开走 chatMem 快路径)
    sessionRef.current = '';
    setOpenSessionId('');
    setOpenJournalId('');
    setOpenRoot('');
    reopenBoardSeedWindow();
    setProjection(EMPTY_PROJECTION()); // D34 串态收口:sessionTodos 漏清三处之二/三随收口补齐(纪律落实)
        setTodoBatches([]);
        setSeededTodoBatches([]);
        setGoals([]);
    // G14.2xx b 子智能体聚合不清(按会话分桶=内存缓存,重开同会话直接命中)
    setPage('welcome');
  });

  /** 返回欢迎态:会话关窗(Chat 卸毁本地态;连接保持,再开经左栏重播种)+ 板投影/team 清零
   *  (无会话期无帧消费,残留即陈旧)+ 播种窗缓冲清(再开重开窗);tabStates 保留(每会话
   *  独立留存,spec §1——重开同会话标签还原) */
  const backHome = useStableCallback((): void => {
    leaveToWelcome();
    recordNav({ k: 'welcome' });
  });
  /** 归档/删除当前会话回欢迎页:事件监听挂一次,经 ref 取最新 backHome */
  const backHomeRef = useRef(backHome);
  backHomeRef.current = backHome;

  /** 通道删除会话清场（「删除通道后停在死对话回不到欢迎页」收口）:被 purge 的
   *  会话若正开着,deliberate 回欢迎页(「删除当前会话回欢迎页」同款;页签池卸载
   *  由 use-app-tabs 的 SESSION_DELETED_EVENT 监听承担)。**双寻址**:
   *  daemon sun-id 每次打开新铸,GUI 正开着的运行时 id 可能≠绑定座 id(或事件只列了 journalId)
   *  ——运行 id 与 journalId 任一命中即回欢迎页 */
  useEffect(() => {
    const onDeleted = (e: Event): void => {
      const id = (e as CustomEvent<string>).detail;
      if (id === undefined) return;
      if (id === sessionRef.current || (openJournalIdRef.current !== '' && id === openJournalIdRef.current)) {
        backHomeRef.current();
      }
    };
    window.addEventListener(SESSION_DELETED_EVENT, onDeleted);
    return () => window.removeEventListener(SESSION_DELETED_EVENT, onDeleted);
  }, []);

  /** 当前会话标签席(welcome 期空席占位——TabStrip 灰条;宽 32) */
  const tabState = tabStates[isWelcome ? WELCOME_TAB_SEAT : openSessionId] ?? emptyTabSession();
  /** tabs 大钩收口 use-app-tabs(D62 专项 二段四段 自 App.tsx 逐字平迁,行为零变化):右栏页签条回调簇/
   *  openTab*族/closeTab 关闭链/sidechat 簇/pty 记账/web 池派生一条域一个文件 */
  const {
    startSideChat, sideGoals, setSideGoals, upgradeSideChat, sideListing, sideReleased,
    tabSelectStable, tabReorderStable, tabCloseStable, tabOpenTypeStable, tabCycleStable, tabReopenClosedStable, tabCloseActiveStable,
    panelRefreshNonce, openTabInSession, openFromNewTab, openDiffTab, openTurndiffTab, openAgentTab, leaderFocus, openLeaderBubble, openWebTab,
    sunxPeerFocus, focusSunxPeer, clearSunxPeerFocus,
    openBoardTab, openTabType, openTabLit, openArtifactsTab, hiddenTabIds, closeTabInSession, closeDockTab,
    handlePtyAllocated, ptyIdFor, webPoolItems, curSeatRef,
  } = useAppTabs({ connInstance, connRef, sessionRef, openJournalIdRef, backHomeRef, page, isWelcome, openSessionId, openRoot, tabStates, tabState, setTabStates, agentTeamsOn, sideSinksRef, sideParentRef, agentExtRef, onOpError: showOpError, probe: PROBE });

  /** 空侧栏(无页签)展开即补开一枚「新标签页」页签:顶部页签条可见新标签页胶囊(而非无页签空态),
   *  用户再从页内选型原地替换;关光全部页签仍在同条件补回(空侧栏=新标签页入口)。 */
  useEffect(() => {
    if (page !== 'chat' && page !== 'welcome') return;
    if (tabState.collapsed || tabState.tabs.length > 0 || openingSession !== null) return;
    if (settingsOpen || schedulesMain || groupChatId !== null) return;
    tabOpenTypeStable('newtab');
  }, [page, tabState.collapsed, tabState.tabs.length, openingSession, settingsOpen, schedulesMain, groupChatId, tabOpenTypeStable]);

  useEffect(() => {
    const onOpenGoal = (): void => {
      openTabInSession('goal');
    };
    window.addEventListener(OPEN_GOAL_TAB_EVENT, onOpenGoal);
    return () => window.removeEventListener(OPEN_GOAL_TAB_EVENT, onOpenGoal);
  }, [openTabInSession]);

  /** 应用级导航历史(use-nav-history 单点,技术债 D53 批D 外提):记录/回放/控制面/
   *  Alt+←/→ 键面一条链一个文件(navLock 回放抑制/零过期闭包语义随码);落点动词注入
   *  (welcome=壳层清场,chat=openSession 直达——会话常驻 daemon 零重播链) */
  const { navControls, recordNav } = useNavHistory({ goWelcome: leaveToWelcome, openSession, settingsOpen: settingsOpen || schedulesMain });

  /** 快捷键集中分发器:window keydown 捕获态按 shortcuts 注册表匹配 →
   *  动作 bus(use-nav-history/TabStrip/ProjectMenu 各自订阅;键位用户改键即时生效)。
   *  设置/定时任务覆盖层全屏期间键面整体挂起(与旧 nav 键同口径),仅「快捷键帮助」白名单豁免——
   *  设置页内 Ctrl+/ 仍可唤起本页 */
  useEffect(() => installShortcutDispatcher(), []);
  const overlaysSuspended = settingsOpen || schedulesMain;
  useEffect(() => {
    setShortcutsSuspended(overlaysSuspended);
  }, [overlaysSuspended]);

  /** 恒稳回调簇(全部 useStableCallback——读面经当帧闭包,身份恒定):
   *  memo 化三子树的下发面。原内联箭头逐渲染换新,击穿 memo=App 壳任一 setState 全树重渲 */
  const chatSeededStable = useStableCallback((snap: SnapshotResponse): void => {
    seedFromSnapshot(snap);
    // todo 批次权威投影播种(daemon journal 全量派生;快照未带=旧 daemon,清空走纯派生面)
    setSeededTodoBatches(snap.todoBatches ?? []);
    setBootReady(true); // 开机就绪:恢复会话首个快照播种落地=内容整装,放行开机画面(幂等)
  });
  const runInTerminalStable = useStableCallback((command: string): void => {
    openTabInSession('terminal', { nonce: newId('term'), seedCmd: command });
  });
  const todoLocateStable = useStableCallback((todos: Array<{ text: string; status: string }>): void => {
    openTabType('tasks');
    setTodoLocateSig({ sig: todos.map((t2) => t2.text).join('\n'), nonce: Date.now() });
  });
  const openParentSessionStable = useStableCallback((sid: string): void => {
    // fork 横幅回父会话(attach 两步同侧栏 attachJournal):sid=父 journal id——daemon
    // 重启后 runtime 表按新壳 id 重挂,裸 journal id snapshot 404(实测);newSession 壳+
    // attach 收养,返回 id 为准(在座运行中收编/换挂),journalId 随行保滚动位稳定键
    const conn = connRef.current;
    if (conn === null) return;
    void conn
      .newSession(openRoot)
      .then(({ sessionId }) => conn.attach(sessionId, sid).then((r) => ({ sid: r.sessionId, root: r.root || openRoot })))
      .then(({ sid: canonical, root }) => openSession(canonical, root, sid))
      .catch(showOpError);
  });

  /** 缓存清理:daemon safe 档+壳浏览器 HTTP 缓存并行(cache-clear 共享单点,
   *  StoragePane 存储页同源);toast 回显释放量——搜索框 Actions 与托盘 clear-cache 同走此稳定
   *  回调,不另造旁路语义 */
  const clearCacheNow = useStableCallback((): void => {
    const conn = connRef.current;
    if (conn === null) return;
    clearCacheAll(conn)
      .then((r) => showOpMessage(cacheClearResultText(r)))
      .catch(showOpError);
  });

  /** 托盘菜单动作(壳 tray:action,三组菜单):主进程已唤窗,此处只导航——
   *  最近会话走 attach 两步(同侧栏:newSession 装壳 → attach 播种 → openSession)/新对话/设置/
   *  设置·快捷键面/清理缓存。监听挂一次,经 ref 取最新闭包 */
  const trayActionRef = useRef<(a: SxTrayAction) => void>(() => undefined);
  trayActionRef.current = (a) => {
    closeMenuDrawer();
    if (a.kind === 'clear-cache') {
      clearCacheNow();
      return;
    }
    if (a.kind === 'settings' || a.kind === 'shortcuts') {
      if (a.kind === 'shortcuts') setSettingsPane({ id: 'shortcuts' });
      if (!settingsOpen) openSettings();
      return;
    }
    if (settingsOpen) closeSettings();
    if (a.kind === 'new-chat') {
      setMainHidden(false); // 新对话落主区欢迎面,主区覆盖态先唤起(同 menu 链)
      setGroupChatId(null);
      presetCompose(null);
      setPage('welcome');
      recordNav({ k: 'welcome' });
      return;
    }
    if (connInstance === null) return;
    connInstance
      .newSession(a.root)
      .then(({ sessionId }) => connInstance.attach(sessionId, a.journalId))
      .then(
        (r) => openSession(r.sessionId, r.root || a.root, a.journalId, false, r.kind),
        (err: unknown) => console.error('[tray] open session failed:', err),
      );
  };
  useEffect(() => window.sunshinexWindow?.onTrayAction?.((a) => trayActionRef.current(a)), []);

  /** fork/回退换座簇(forkLatestRef/rewindLatestRef 跳板+零依赖恒稳回调)收口 use-app-rewind(D62 批H 二段一段) */
  const { onForkStable, onRewindStable } = useAppRewind({ connInstance, openSessionId, openRoot, setTabStates, openSession, showOpError, setWelcomeGoal, setRecentVersion });

  // G14.2xx b 影子水合触发:会话打开即拉 journal subagent 行重建子智能体投影(每会话一次;
  // 重连场景由 onReset 清标记重触发)。activities 内存尚在(切走再回)即跳过——不重复水合
  useEffect(() => {
    if (connInstance === null || connState !== 'open' || openSessionId === '') return;
    if (shadowHydratedRef.current.has(openSessionId)) return;
    shadowHydratedRef.current.add(openSessionId);
    shadowHydrateRef.current?.(openSessionId);
  }, [connInstance, connState, openSessionId]);

  /** 标签态持久化(use-tab-persistence 单点,技术债 D53 批C-3 外提):附接水合拉档
   *  + 变更写透防抖,盘↔内存同步效应在钩子内(水合闸/防抖句柄为钩子私域) */
  useTabPersistence({ connInstance, connState, openSessionId, tabStates, setTabStates });

  /** G14.2xx 限宽动态化容器 ref(--chat-max RO 双盯;sidebarRef 另供拖宽直写——声明须先于
   *  useShellLayout,后者拖拽回调闭包引用) */
  const mainRef = useRef<HTMLElement | null>(null);
  const sidebarRef = useRef<HTMLElement | null>(null);
  /** 活动标签滚动容器(自绘 vbar 数据源):仅活动 tabbody 绑定——keep-alive 隐藏面零监听零几何 */
  const tabBodyRef = useRef<HTMLDivElement | null>(null);

  /** 「侧栏左侧 [|] 按钮直接打开和关闭主对话区域」:主区覆盖态(持久化,
   *  浮窗抽屉/侧栏折叠态自动复位)。useShellLayout(mainHidden 进几何链)与 AppShellPanes
   *  (按钮渲染/<main> 隐藏)双消费 */
  const [mainHidden, setMainHidden] = useState<boolean>(() => {
    try {
      return localStorage.getItem('sunshinex.mainHidden') === '1';
    } catch {
      return false;
    }
  });
  useEffect(() => {
    try {
      localStorage.setItem('sunshinex.mainHidden', mainHidden ? '1' : '0');
    } catch { /* 隐私模式降级:内存态生效 */ }
  }, [mainHidden]);

  /** 「侧栏中文件/浏览器/终端添加到主对话时自动打开主对话」:主区覆盖态下
   *  插入/开新对话/开会话类动作经 main-reveal 单点唤起主区(否则静默落进看不见的输入框=
   *  点了没反应)。setMainHidden 恒稳,空依赖一次挂载;可见态调用=setState 同值短路零重渲染。
   *  本回调同时供 useShellLayout 分割线拖拽(隐藏态起拖首次移动唤起)复用 */
  const revealMainStable = useCallback((): void => setMainHidden(false), []);
  useEffect(() => {
    setMainRevealHandler(revealMainStable);
    return (): void => setMainRevealHandler(null);
  }, [revealMainStable]);

  /** 三栏几何簇(use-shell-layout 单点,技术债 D53 批C-1 外提):视口跟踪/浮窗阈值/
   *  抽屉态/菜单与右栏渲染期钳制/占宽/拖宽手柄,判定序与裁定注释随码在钩子内 */
  const {
    startMenuResize,
    sidebarFloating,
    menuFloating,
    menuClosed,
    menuSyncing,
    setMenuClosed,
    closeMenuDrawer,
    menuRenderW,
    narrowDrawer,
    drawerCoversControls,
    sidebarOccupied,
    sidebarRenderW,
    startResize,
  } = useShellLayout({
    shellRef,
    sidebarRef,
    resizeCleanupRef,
    page,
    settingsOpen,
    openSessionId,
    mainHidden,
    tabCollapsed: tabState.collapsed,
    tabWidth: tabState.width,
    opening: openingSession !== null,
    setTabStates,
  });
  /** 记忆/技能/目录/文件/任务定位/SUNX 实例开签簇收口 use-app-links(D62 批H;setMenuClosed
   *  来自 useShellLayout——本调用置于其后,前向引用仅限延迟闭包判例同 534/566 形) */
  const {
    memoryFocus, openMemoryTab, learnedFocus, openLearnedTab, menuDir,
    openProjectDirectory, openDirectoryPath, openFileTab, openFileFromTree, openSunxInstance,
    bgFocus, subagentFocus, consumePanelFocus, openTaskFocus, setMenuDir,
  } = useAppLinks({ connInstance, connRef, openRoot, openSessionId, openSession, openTabInSession, openBoardTab, setTaskFocus, setMenuClosed, showOpError });
  /** 跨 Sunx 归因行点击（「点击气泡上蓝色 sunx 名字定位到对应发送气泡的轮次中」）：
   *  打开发送方实例（attachSunx 直寻址重开）+ 下发该轮定位信号——Chat 播种后滚到对应 run 并闪光； 
   *  runSeq 缺席（旧档/发送方空闲无锚）= 只打开会话 */
  const openSunxPeerStable = useCallback((journalId: string, runSeq?: number): void => {
    if (isGroupChatId(journalId)) {
      openSunxGroupChat(journalId);
      return;
    }
    openSunxInstance({ journalId, root: '' });
    if (runSeq !== undefined && runSeq > 0) focusSunxPeer({ journalId, runSeq });
  }, [openSunxGroupChat, openSunxInstance, focusSunxPeer]);
  /** 发送方视角（「发送消息后面跟上目标 sunx 蓝色名字,点击可以跳转到指定气泡」）：
   *  打开发送目标会话并按正文定位刚投递的那条用户气泡；目标=群 id 则打开群聊页 */
  const openSunxPeerBubbleStable = useCallback((journalId: string, text: string): void => {
    if (isGroupChatId(journalId)) {
      openSunxGroupChat(journalId);
      return;
    }
    openSunxInstance({ journalId, root: '' });
    focusSunxPeer({ journalId, text });
  }, [openSunxInstance, focusSunxPeer]);
  /** 菜单包装回调簇收口 use-app-menu(D62 专项 二段五段 自 App.tsx 逐字平迁,行为零变化):菜单头导航/
   *  侧栏入口包装/定时任务层开合/在座直达/新建与合成入口/文件树点开。原「延迟闭包判例」留宿主;
   *  环解(use-app-overlays 早位)后诸输入全数就位,收口成钩——调用置于 useAppLinks 之后
   *  (openProjectDirectory/openFileFromTree/setMenuDir 供参),消费面(searchActions/panes)全在其后 */
  const {
    toggleMenuStable, menuNav, openSessionFromMenu, closeDirViewStable,
    openSettingsFromMenu, openSettingsPaneStable, openSchedulesFromMenu, openScheduleFromSearchStable,
    closeSchedulesStable, createScheduleInChatStable, createSettingsInChatStable, resolveInChatStable, openLiveSeatStable, newChatFromMenu,
    composeInFromMenu, collapseMenuStable, openProjectDirectoryStable, openFileFromTreeStable,
  } = useAppMenu({ page, isWelcome, openSessionId, tabState, sidebarFloating, menuClosed, setMenuClosed, closeMenuDrawer, navControls, recordNav, openSession, openTabInSession, presetCompose, setSchedulesMain, setScheduleFocus, settingsOpen, openSettings, closeSettings, setSettingsPane, setTabStates, liveSeatRef, setMenuDir, openProjectDirectory, openFileFromTree, setPage, closeGroupChat: closeSunxGroupChat });
  /** 全局搜索「产物」直达打开:url/command 在当前席直接开网页/终端;file 本地跨项目走绝对路径直开,
   *  远程跨根或欢迎页无会话时先切到产物所属会话再补开文件页签,不跳产物页签。 */
  const pendingArtifactFileRef = useRef<{ root: string; path: string } | null>(null);
  useEffect(() => {
    const pending = pendingArtifactFileRef.current;
    if (pending === null || openSessionId === '' || openRoot !== pending.root) return;
    pendingArtifactFileRef.current = null;
    openFileTab(pending.path);
  }, [openSessionId, openRoot, openFileTab]);
  const openArtifactStable = useStableCallback((item: RecentArtifactRow): void => {
    if (item.kind === 'url') {
      openWebTab(item.url);
      return;
    }
    if (item.kind === 'command') {
      runInTerminalStable(item.command);
      return;
    }
    const needsSession = openSessionId === '' || isWelcome || (isRemoteRoot(item.root) && openRoot !== item.root);
    if (item.root !== '' && needsSession) {
      const conn = connRef.current;
      if (conn === null) return;
      pendingArtifactFileRef.current = { root: item.root, path: item.path };
      void conn
        .newSession(item.root)
        .then(({ sessionId }) => conn.attach(sessionId, item.journalId))
        .then((r) => openSession(r.sessionId, r.root || item.root, item.journalId, false, r.kind))
        .catch((err: unknown) => {
          pendingArtifactFileRef.current = null;
          showOpError(err);
        });
      return;
    }
    openFileTab(item.root !== '' && !isRemoteRoot(item.root) ? joinWsPath(item.root, item.path) : item.path);
  });
  // 「在会话中创建」全局 bus(弹窗/设置页统一上抛):use-app-menu 恒稳回调注册为处理器,
  // 卸载清空(跨层组件经 openCreateInChat(target) 触发,免逐层 prop drilling)
  useEffect(() => {
    // 任意在会话中创建入口触发时先收 App 级远程访问弹层（内嵌通道面/通道弹窗等局部态随卸载清），再预填欢迎页
    const handler = (target: Parameters<typeof createSettingsInChatStable>[0]): void => {
      closeExpose();
      createSettingsInChatStable(target);
    };
    setCreateInChatHandler(handler);
    return () => setCreateInChatHandler(null);
  }, [closeExpose, createSettingsInChatStable]);
  // 「在会话中解决」全局 bus（主动报错弹窗动作）：同路径收 App 级远程访问弹层后退设置回欢迎页，
  // 预填 技能 token + 报错原文 + 排查说明
  useEffect(() => {
    const handler = (target: Parameters<typeof resolveInChatStable>[0], errorText: string): void => {
      closeExpose();
      resolveInChatStable(target, errorText);
    };
    setResolveInChatHandler(handler);
    return () => setResolveInChatHandler(null);
  }, [closeExpose, resolveInChatStable]);
  // 「远程主机配置」菜单跳转事件（ProjectSelect 行菜单:「远程项目三个点下
  // 加远程主机配置,点击跳转设置页」）：窗口事件解耦弹窗族层级（AUTH_RESTORED_EVENT 先例）——
  // openSettingsPaneStable 为 useStableCallback 恒定身份,监听依赖零抖动
  useEffect(() => {
    const onOpenSettingsPane = (e: Event): void => {
      const pane = (e as CustomEvent<string>).detail;
      if (typeof pane === 'string' && pane !== '') openSettingsPaneStable(pane);
    };
    window.addEventListener(OPEN_SETTINGS_PANE_EVENT, onOpenSettingsPane);
    return () => window.removeEventListener(OPEN_SETTINGS_PANE_EVENT, onOpenSettingsPane);
  }, [openSettingsPaneStable]);
  /** 会话冷开过渡面开始/失败（「切换会话 3-5s 导航卡住」）：侧栏冷点先收
   *  抽屉/退层并盖主区平滑面（begin 在 attach 前发），attach 失败清面+toast（抽屉已收，行内错误
   *  不可见故上抛）。成功经 openSession 单点收面。 */
  const beginOpeningSessionStable = useStableCallback((journalId: string, root: string): void => {
    closeMenuDrawer(); // 只收浮窗抽屉(宽屏分栏菜单不折叠——既有 openSessionFromMenu 同语义)
    setSchedulesMain(false);
    setGroupChatId(null);
    setOpeningSession({ journalId, root });
  });
  const failOpeningSessionStable = useStableCallback((err: unknown): void => {
    setOpeningSession(null);
    showOpError(err);
  });
  /** 实体 chip 点击打开任意会话（本地项目 / 远程 SSH / SUNX / 通道）：
   *  先走热快路径 openLiveSeatStable（零往返秒切），否则显过渡面并走 daemon /sessions/attach-by-id */
  const openSessionByIdStable = useStableCallback((journalId: string, kindHint?: string, root?: string): void => {
    if (journalId === '') return;
    if (openLiveSeatStable(journalId)) return;
    const conn = connRef.current;
    if (conn === null) return;
    beginOpeningSessionStable(journalId, root ?? '');
    // attach-by-id 全形态单链（项目/sunx/通道/远程 daemon 侧寻址收口,无需按 kind 分派）
    const p = conn.attachById(journalId);
    void p.then(
      (r) => openSession(r.sessionId, r.root || root || '', journalId, false, r.kind ?? kindHint),
      failOpeningSessionStable,
    );
  });
  /** 标签体服务面+页签元数据回写+板刷新+side 快照并入+派生值面收口 use-app-services(D62 批H);
   *  4A-5:mergedAgentActivities 自 services 解耦,经 AgentActivitiesContext 下发——子智能体桶
   *  高频整替只重渲染 'agent' 订阅页签,不再打穿全页签体 memo */
  const { onActivateTab, onTabMeta, services, mergedAgentActivities, bgCmdRunningCount, bgAgentRunningCount, projectNameOfOpenRoot } = useAppServices({ connRef, sessionRef, chatSinkRef, sideParentRef, sideListing, projection, setProjection, setTabStates, agentActivitiesBySession, openSessionId, openRoot, setBgTasks, bgTasks, todoBatches, seededTodoBatches, setTodoBatches, goals, taskFocus, openTaskFocus, consumePanelFocus, todoLocateSig, openLeaderBubble, refreshFromSnapshot });
  const activeTab = tabState.tabs.find((t) => t.uid === tabState.activeUid) ?? null;

  /** 右栏开合(从 WindowControls 内联抽单点):搜索「操作」分类与窗控钮共用同一语义 */
  const toggleRightSidebarStable = useStableCallback((): void => {
    const opening = tabState.collapsed;
    setTabStates((s) => setCollapsed(s, isWelcome ? WELCOME_TAB_SEAT : openSessionId, !opening));
    // 两侧抽屉互斥:浮窗态开右抽屉即收菜单抽屉
    if (opening && sidebarFloating) setMenuClosed(true);
  });

  /** 远程访问弹窗开合(远程暴露 Task 6;延迟闭包判例——closeMenuDrawer 来自 useShellLayout 本
   *  调用点之后,useStableCallback 身份恒定,调用期闭包已初始化,同 openSettingsFromMenu 形):
   *  状态机面在 use-app-expose(openExpose=先 GET status 刷基线再开弹窗),本壳只补菜单抽屉互斥 */
  const openExposeStable = useStableCallback((): void => {
    closeMenuDrawer(); // 浮窗抽屉态开弹窗先收菜单(同 openSettingsFromMenu 口径)
    openExpose();
  });
  const closeExposeStable = closeExpose;

  /** 全局搜索「操作」分类:菜单/页面动作从搜索框直达——全部走既有回调,
   *  不另造旁路;键位提示只登记界面真实存在的键(无键位不显示) */
  const searchActions = useMemo<readonly SearchAction[]>(
    () => [
      { id: 'new-chat', en: 'New chat', zh: '新对话', run: newChatFromMenu },
      { id: 'schedules', en: 'Scheduled tasks', zh: '定时任务', run: openSchedulesFromMenu },
      { id: 'settings', en: 'Settings', zh: '设置', run: openSettingsFromMenu },
      { id: 'shortcuts', en: 'Keyboard shortcuts', zh: '快捷键说明', run: () => openSettingsPaneStable('shortcuts') },
      { id: 'settings-skills', en: 'Open skills settings', zh: '打开技能设置', run: () => openSettingsPaneStable('skills') },
      { id: 'settings-providers', en: 'Open models & providers', zh: '打开模型与提供方', run: () => openSettingsPaneStable('providers') },
      { id: 'toggle-sidebar', en: 'Toggle side panel', zh: '切换侧栏', run: toggleRightSidebarStable },
      { id: 'clear-cache', en: 'Clear cache', zh: '清理缓存', run: clearCacheNow },
      {
        id: 'toggle-theme',
        en: 'Toggle light / dark theme',
        zh: '切换亮色 / 暗色主题',
        run: () => applyTheme(currentTheme() === 'light' ? 'dark' : 'light'),
      },
      { id: 'tab-terminal', en: 'Add terminal tab', zh: '添加终端标签', run: () => openTabType('terminal') },
      { id: 'tab-web', en: 'Add browser tab', zh: '添加浏览器标签', run: () => openTabType('web') },
      { id: 'tab-memory', en: 'Open memory', zh: '打开记忆', run: () => openMemoryTab() },
      { id: 'tab-learned', en: 'Open learned skills', zh: '打开学习技能', run: () => openLearnedTab() },
      { id: 'tab-artifacts', en: 'Open artifacts', zh: '打开产物', run: openArtifactsTab },
      { id: 'tab-board', en: 'Open task board', zh: '打开任务板', run: openBoardTab },
    ],
    [newChatFromMenu, openSchedulesFromMenu, openSettingsFromMenu, openSettingsPaneStable, toggleRightSidebarStable, clearCacheNow, openTabType, openMemoryTab, openLearnedTab, openArtifactsTab, openBoardTab],
  );

  /** 面板开合平滑(「应用的侧栏、菜单栏,下栏,展开和关闭要平滑效果」):
   *  左菜单/右栏均条件渲染,收起时先保留挂载 200ms 让根节点关闭类跑完宽度过渡再卸载;
   *  打开立即挂载,根节点自带 sx-panel-in 入场 keyframe */
  const menuAnim = useCollapseTransition(!menuClosed);
  // 冷开 loading 期右栏临时收起（只影响本帧视觉/布局，不改 tabState.collapsed 持久态）
  const sidebarAnim = useCollapseTransition((page === 'chat' || page === 'welcome') && !tabState.collapsed && openingSession === null);

  useWindowDrag();

  /** keep-alive LRU(use-heavy-tab-lru 单点,技术债 D53 批F 外提):重标签上限 4 */
  useHeavyTabLru({
    tabs: tabState.tabs,
    activeUid: activeTab?.uid ?? null,
    activeType: activeTab?.type,
    closeTabInSession,
  });



  /** G14.2xx 限宽动态化:--chat-max 不再钉 880px——ResizeObserver 分盯 .sx-main 与 .sx-sidebar,
   *  各按自身实时内容宽经 chatMaxFor 阶梯落内联值(同一策略覆盖主对话、欢迎页、辅助对话、
   *  子智能体转录页;流列/输入卡随三栏拖拽、右栏折叠、视口缩放即时跟宽)。首次 observe 即回调,
   *  首帧就位零闪;jsdom 桩回调宽 0,chatMaxFor 托底不落负。deps:两容器随设置态/页面/折叠/
   *  切会话换挂,重挂后需重挂观察器;定时任务层开合也令右栏卸载/重挂 */
  useEffect(() => {
    const els = [mainRef.current, sidebarRef.current].filter((el): el is HTMLElement => el !== null);
    if (els.length === 0) return;
    const ro = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const t = entry.target as HTMLElement;
        t.style.setProperty('--chat-max', `${Math.round(chatMaxFor(entry.contentRect.width))}px`);
        // 写入方直发(I4 根修):一手通知替代消费方全树 MutationObserver 观测写入后果
        t.dispatchEvent(new Event(CHAT_MAX_EVENT, { bubbles: true }));
      }
    });
    els.forEach((el) => ro.observe(el));
    return () => ro.disconnect();
  }, [settingsOpen, page, tabState.collapsed, openSessionId, schedulesMain]);

  // 目录打开上下文:正文目录芯片 → openDirectoryPath(在册项目左侧树定位展开;区外按
  //  左上角配置的打开方式外开)——Chat/tabs 全子树可达
  const shellPanes: AppShellPanesProps = {
    openDirectoryPath,
    openingSession,
    onOpenPending: beginOpeningSessionStable,
    onOpenFailed: failOpeningSessionStable,
    sidebarFloating,
    mainHidden,
    setMainHidden,
    tabState,
    menuFloating,
    menuClosed,
    menuSyncing,
    shellRef,
    menuRenderW,
    narrowDrawer,
    drawerCoversControls,
    sidebarOccupied,
    settingsOpen,
    page,
    connInstance,
    settingsRoot,
    closeSettings,
    settingsPane,
    menuAnim,
    connState,
    openSessionId,
    openRoot,
    recentVersion,
    pins,
    persistPins,
    runningIds,
    menuNav,
    openSessionFromMenu,
    openLiveSeatStable,
    openProjectDirectoryStable,
    menuDir,
    closeDirViewStable,
    openFileFromTreeStable,
    openSettingsFromMenu,
    openSettingsPaneStable,
    onOpenExpose: openExposeStable,
    exposeHidden,
    exposeConnected: exposeState.connected === true,
    searchActions,
    openArtifactStable,
    openSchedulesFromMenu,
    openScheduleFromSearchStable,
    newChatFromMenu,
    composeInFromMenu,
    collapseMenuStable,
    startMenuResize,
    mainRef,
    schedulesMain,
    cachedSeats,
    navControls,
    toggleMenuStable,
    openKind,
    openJournalId,
    ptyIdFor,
    handlePtyAllocated,
    closeDockTab,
    chatMem,
    backHome,
    chatSinkRef,
    chatSeededStable,
    openFileTab,
    openDiffTab,
    openTurndiffTab,
    openAgentTab,
    openWebTab,
    runInTerminalStable,
    openTaskFocus,
    openTabType,
    openTabLit,
    openArtifactsTab,
    agentTeamsOn,
    bgCmdRunningCount,
    bgAgentRunningCount,
    subagentCounts,
    projection,
    setTodoBatches,
    setGoals,
    leaderFocus,
    startSideChat,
    todoLocateStable,
    welcomeGoal,
    setWelcomeGoal,
    setSessionTodos,
    bumpRecent,
    onForkStable,
    openParentSessionStable,
    showOpError,
    showOpMessage,
    onRewindStable,
    setMenuClosed,
    composePreset,
    setWelcomePicked,
    openSession,
    scheduleFocus,
    createScheduleInChatStable,
    createSettingsInChatStable,
    openJournalSessionStable,
    closeSchedulesStable,
    sidebarAnim,
    sidebarRef,
    sidebarRenderW,
    projectNameOfOpenRoot,
    tabSelectStable,
    tabReorderStable,
    tabCloseStable,
    tabOpenTypeStable,
    tabCycleStable,
    tabReopenClosedStable,
    hiddenTabIds,
    tabCloseActiveStable,
    tabBodyRef,
    welcomePicked,
    startResize,
    isWelcome,
    services,
    openTabInSession,
    openFromNewTab,
    closeTabInSession,
    openMemoryTab,
    openLearnedTab,
    upgradeSideChat,
    sideGoals,
    setSideGoals,
    sideSinkFor,
    sideReleased,
    openSunxInstance,
    openSessionByIdStable,
    groupChatId,
    onOpenSunxGroupChat: openSunxGroupChat,
    onCloseSunxGroupChat: closeSunxGroupChat,
    sunxPeerFocus,
    clearSunxPeerFocus,
    openSunxPeerStable,
    openSunxPeerBubbleStable,
    memoryFocus,
    learnedFocus,
    bgFocus,
    subagentFocus,
    subagentRows,
    setSubagentRows,
    panelRefreshNonce,
    catalogTick,
    dev,
    opError,
    opErrorTone,
    webPoolItems,
    curSeatRef,
    onTabMeta,
    onActivateTab,
    setTabStates,
    toggleRightSidebarStable,
  };
  return (
    <>
      {/* 全局底层背景图（主题·外观）：固定底层，半透明面透出；设置页可换预置/上传/调透明度 */}
      <div className="sx-app-backdrop" aria-hidden="true" />
      {/* 4A-5 子智能体活动下发面:mergedAgentActivities 经 Context 供 'agent' 页签订阅(AppShellPanes
          树内),Provider 随 AppShellPanes 同域——无 Provider 的旧装配/测试桩落空桶缺省 */}
      <AgentActivitiesContext.Provider value={mergedAgentActivities}>
        <AppShellPanes {...shellPanes} />
      </AgentActivitiesContext.Provider>
      {/* 手机档状态横幅（反馈轮「进入过程/异常态」）：kicked（被新设备接管，终态）> 链接已变更
          （隧道换发需重扫）> 连接面（connecting/reconnecting）。仅隧道进入档在座；本机直连零渲染。
          连接过程门在座期整体抑制（门面即更完整的连接/异常呈现，双层同显反而噪声）。
          role=alert（kicked）与 status（提示性）分语义 */}
      {exposeHidden && exposeGate === null && (() => {
        const kickedMsg = t('This link was opened on another device — this session is offline.', '链接已在其他设备打开，本机已下线。');
        const changedMsg = t('Link changed — scan the new QR code.', '链接已变更，请重新扫码。');
        const connMsg = connState === 'connecting'
          ? t('Connecting to server...', '正在连接服务器...')
          : connState === 'reconnecting' || connState === 'closed'
            ? t('Connection lost — reconnecting...', '连接断开，正在重连...')
            : '';
        const msg = exposeKicked ? kickedMsg : exposeUrlChanged ? changedMsg : connMsg;
        if (msg === '') return null;
        return (
          <div className="sx-expose-banner" role={exposeKicked ? 'alert' : 'status'}>
            {msg}
          </div>
        );
      })()}
      {/* 手机档连接过程门：?tk= 进入序列/掉线重连共用的全屏四步
          进度面——步态/异常/重试全由 exposeGate 状态机驱动（呈现件零逻辑）。failed 不自动收门
          （用户读完错误文案/点重试），ready 短停留自动收 */}
      {exposeGate !== null && (
        <ExposeConnectGate
          step={exposeGate.step}
          status={exposeGate.status}
          hint={exposeGate.hint}
          fail={exposeGate.fail}
          onRetry={onExposeGateRetry}
          onDismiss={onExposeGateDismiss}
        />
      )}
      {/* 远程访问弹窗(远程暴露 Task 5 呈现件 + 本宿主状态机装配):App 级覆盖层,ModalShell
          固定定位遮罩就地渲染免 portal——开合/六态/二维码全由 expose 簇状态驱动 */}
      <MobileExposeDialog
        open={exposeOpen}
        state={exposeDialogState}
        token={exposeToken}
        channelsSlot={
          connInstance !== null ? (
            <ChannelsPane
              conn={connInstance}
              autoOpen={exposeAutoCreate}
              onAutoOpenConsumed={() => setExposeAutoCreate(null)} /* 消费即清零——弹窗重开不再自动弹创建页 */
              variant="embedded"
              onCreateInChat={() => {
                closeExposeStable(); // 远程访问弹窗承载 embedded 通道面：先收本弹窗再预填欢迎页
                openCreateInChat('channel');
              }}
            />
          ) : undefined
        }
        onQuickCreate={(kind) => setExposeAutoCreate({ kind, seq: (exposeAutoSeqRef.current += 1) })}
        onCreateInChatCustomDomain={() => openCreateInChat('custom-domain')}
        customHost={exposeCustomHost}
        customToken={exposeCustomToken}
        customEnabled={exposeCustomEnabled}
        onSaveCustomHost={onExposeConfigure}
        onToggleCustomEnabled={onExposeCustomEnabled}
        onRefreshLink={onExposeEnable}
        onClose={closeExposeStable}
        onEnable={onExposeEnable}
        onDisable={onExposeDisable}
      />
    </>
  );
}