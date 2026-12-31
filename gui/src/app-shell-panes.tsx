import { RunSpinner } from './components/run-spinner';
import { memo, useCallback, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import type { CSSProperties, Dispatch, MutableRefObject, SetStateAction } from 'react';
import { PanelLeft } from 'lucide-react';
import { t, t as tLabel } from './i18n';
import { CHAT_MAX_EVENT, chatMaxFor } from './thread-width';
import type { Connection, ConnectionState, SnapshotResponse } from './connection';
import type { TodoItem } from '../../src/types';
import type { SessionProjection } from './projection';
import type { PinEntry } from './sidebar/pin-store';
import { Chat } from './pages/Chat';
import type { ChatSink } from './pages/Chat';
import { DirOpenerContext } from './pages/chat/md-render';
import { ChatScrollbar } from './pages/chat/ChatScrollbar';
import type { RewindRequest } from './pages/chat/chat-types';
import { ProjectMenu } from './sidebar/ProjectMenu';
import { SettingsShell } from './settings/SettingsShell';
import type { CreatorTarget } from './settings/create-in-chat';
import { SchedulePage } from './schedules/SchedulePage';
import { GroupChatPage } from './pages/group/GroupChatPage';
import { refKindOf, setRefOpenHandler } from './pages/chat/mention';
import {
  EntityOpenerContext,
  setEntityOpenHandler,
  type EntityRef,
} from './components/entity-ref';
import { TabStrip } from './tabs/TabStrip';
import { NewTabPage } from './tabs/NewTabPage';
import type { Artifact, RecentArtifactRow } from './artifacts';
import { newId } from '../../src/ids';
import { WebTabPool, poolKey, type WebPoolItem } from './tabs/WebTabPool';
import { IS_SHELL, WindowControls } from './window-shell';
import { tabEntry } from './tabs/registry';
import type { TabRenderProps } from './tabs/registry';
import { TabSkeleton } from './tabs/TabSkeleton';
import { closeTab, patchTabMeta, WELCOME_TAB_SEAT, emptyTabSession } from './tabs/tab-state';
import type { TabInstance, TabStates, TabTypeId, TabParams } from './tabs/tab-state';
import { WelcomeComposer } from './welcome/WelcomeComposer';
import type { WelcomeGoal } from './welcome/WelcomeComposer';
import { NavButtons } from './NavButtons';
import { useNavHistory } from './use-nav-history';
import { useShellLayout } from './use-shell-layout';
import { useSideChats } from './use-side-chats';
import { useAppLinks } from './use-app-links';
import { useAppServices } from './use-app-services';
import { usePtyRegistry } from './use-pty-registry';
import { useCollapseTransition } from './use-collapse-transition';
import { useChatMemory } from './use-agent-projections';
import { EMPTY_PROJECTION } from './use-connection-wiring';
import type { SearchAction } from './search-actions';

/** 最近产物 → 页签目标(新标签页内原地转换 / 空侧栏常规开签共用;file/url/command 各自直达) */
function artifactTargetOf(a: Artifact): { type: TabTypeId; params: TabParams } {
  if (a.kind === 'url') return { type: 'web', params: { url: a.url } };
  if (a.kind === 'command') return { type: 'terminal', params: { nonce: newId('term'), seedCmd: a.command } };
  return { type: 'file', params: { path: a.path } };
}

/** memo 包装(模块级——组件类型身份恒定,宿主每渲染不换型):三大子树对宿主高频态
 *  (tabStates 草稿直写/projection 板帧/runningIds/bgTasks/recentVersion...)blast radius 收口 */
const ProjectMenuMemo = memo(ProjectMenu);
const TabStripMemo = memo(TabStrip);
const ChatMemo = memo(Chat);
/** 驻留座最小道具(热切换 keep-alive):隐藏实例只保 DOM/滚动位——回调全缺省(不注册
 *  sink/不播种),board/teams 用模块级空常量(每次新建对象会击穿 ChatMemo 比较=隐藏树白渲) */
const EMPTY_SEAT_BOARD = EMPTY_PROJECTION().board;
const EMPTY_SEAT_TEAMS = EMPTY_PROJECTION().teams;
const noopSeat = (): void => undefined;

type LayoutReturn = ReturnType<typeof useShellLayout>;
type AppLinksReturn = ReturnType<typeof useAppLinks>;
type AppServicesReturn = ReturnType<typeof useAppServices>;
type SideChatsReturn = ReturnType<typeof useSideChats>;
type PtyRegistryReturn = ReturnType<typeof usePtyRegistry>;
type NavReturn = ReturnType<typeof useNavHistory>;
type CollapseReturn = ReturnType<typeof useCollapseTransition>;
type ChatMemT = ReturnType<typeof useChatMemory>;

export interface AppShellPanesProps {
  openDirectoryPath: AppLinksReturn['openDirectoryPath'];
  sidebarFloating: LayoutReturn['sidebarFloating'];
  /** 浮窗抽屉覆盖窗控簇判定(菜单可调宽后按实际覆盖;壳级 sx-drawer-wide 消费) */
  drawerCoversControls: LayoutReturn['drawerCoversControls'];
  /** 主区覆盖态([|] 开关;持久化在 App):true=主对话区隐藏,右栏占满余宽 */
  mainHidden: boolean;
  setMainHidden: Dispatch<SetStateAction<boolean>>;
  tabState: ReturnType<typeof emptyTabSession>;
  menuFloating: LayoutReturn['menuFloating'];
  /** 真窄屏(≤480)左菜单近全宽:窗控簇由 .sx-drawer-wide 隐簇(右栏浮窗不隐,窗控正常显示) */
  narrowDrawer: LayoutReturn['narrowDrawer'];
  menuClosed: boolean;
  /** 菜单开合同步窗(开关后 240ms 内真)：定时任务层让位挂同速过渡防闪动 */
  menuSyncing: LayoutReturn['menuSyncing'];
  shellRef: MutableRefObject<HTMLDivElement | null>;
  menuRenderW: LayoutReturn['menuRenderW'];
  sidebarOccupied: LayoutReturn['sidebarOccupied'];
  settingsOpen: boolean;
  page: 'welcome' | 'chat';
  connInstance: Connection | null;
  settingsRoot: string;
  closeSettings: () => void;
  settingsPane: { readonly id: string; readonly row?: string } | undefined;
  menuAnim: CollapseReturn;
  connState: ConnectionState;
  openSessionId: string;
  openRoot: string;
  recentVersion: number;
  pins: PinEntry[];
  persistPins: (next: PinEntry[]) => void;
  runningIds: ReadonlySet<string>;
  menuNav: { canBack: boolean; canForward: boolean; back: () => void; forward: () => void };
  openSessionFromMenu: (sessionId: string, root: string, journalId?: string, kind?: string) => void;
  openLiveSeatStable: (journalId: string) => boolean;
  /** 会话冷开过渡面：侧栏冷点会话时主区盖「正在打开会话...」平滑面，attach 落定
   *  由 openSession 收面；失败经 onOpenFailed 清面+toast。null=无在途冷开 */
  openingSession: null | { journalId: string; root: string };
  onOpenPending: (journalId: string, root: string) => void;
  onOpenFailed: (err: unknown) => void;
  openProjectDirectoryStable: (root: string) => void;
  menuDir: AppLinksReturn['menuDir'];
  closeDirViewStable: () => void;
  openFileFromTreeStable: (filePath: string, root: string) => void;
  openSettingsFromMenu: () => void;
  openSettingsPaneStable: (pane: string, row?: string) => void;
  /** 远程访问弹窗入口(远程暴露 Task 6):App 宿主开 MobileExposeDialog 前 GET /expose/status 刷一次 */
  onOpenExpose: () => void;
  /** 本会话即隧道进入(反馈轮④,App 读 sessionStorage sx-expose 标记):真则 ProjectMenu 手机图标钮不渲染 */
  exposeHidden: boolean;
  /** 手机远程控制当前是否已连接（真则侧栏底栏手机图标呈现绿色线条） */
  exposeConnected: boolean;
  searchActions: readonly SearchAction[];
  /** 全局最近产物直达打开 */
  openArtifactStable: (item: RecentArtifactRow) => void;
  openSchedulesFromMenu: () => void;
  openScheduleFromSearchStable: (id: string) => void;
  newChatFromMenu: () => void;
  composeInFromMenu: (root: string) => void;
  collapseMenuStable: () => void;
  startMenuResize: LayoutReturn['startMenuResize'];
  mainRef: MutableRefObject<HTMLElement | null>;
  schedulesMain: boolean;
  cachedSeats: Array<{ id: string; journalId: string; root: string; kind: string | undefined }>;
  navControls: NavReturn['navControls'];
  toggleMenuStable: () => void;
  openKind: string | undefined;
  openJournalId: string;
  ptyIdFor: PtyRegistryReturn['ptyIdFor'];
  handlePtyAllocated: PtyRegistryReturn['handlePtyAllocated'];
  closeDockTab: (uid: string) => void;
  chatMem: { get: ChatMemT['chatMemGet']; put: ChatMemT['chatMemPut'] };
  backHome: () => void;
  chatSinkRef: MutableRefObject<ChatSink | null>;
  chatSeededStable: (snap: SnapshotResponse) => void;
  openFileTab: AppLinksReturn['openFileTab'];
  openDiffTab: (callId: string, path: string) => void;
  openTurndiffTab: (run: number, path: string) => void;
  openAgentTab: (label: string, agentTitle?: string, task?: string, focusTaskId?: string, activityKey?: string) => void;
  openWebTab: (url: string) => void;
  runInTerminalStable: (command: string) => void;
  openTaskFocus: AppLinksReturn['openTaskFocus'];
  openTabType: (type: TabTypeId) => void;
  /** 顶栏计数钮开签+面板首行点亮(「顶栏触发点也要高亮」) */
  openTabLit: (type: TabTypeId) => void;
  openArtifactsTab: () => void;
  agentTeamsOn: boolean;
  bgCmdRunningCount: number;
  bgAgentRunningCount: number;
  /** 子智能体全量计数(常驻语义:running=同步+后台在跑,done=已完成) */
  subagentCounts: { running: number; done: number };
  projection: SessionProjection;
  setTodoBatches: Dispatch<SetStateAction<import('./pages/Chat').TodoBatch[]>>;
  setGoals: Dispatch<SetStateAction<import('../../src/types').GoalRun[]>>;
  leaderFocus: { member: string; text: string; dir: 'toLeader' | 'fromLeader'; nonce: number } | null;
  startSideChat: (insert?: string, insertContent?: string) => void;
  todoLocateStable: (todos: Array<{ text: string; status: string }>) => void;
  welcomeGoal: WelcomeGoal | null;
  setWelcomeGoal: Dispatch<SetStateAction<WelcomeGoal | null>>;
  setSessionTodos: (todos: TodoItem[]) => void;
  bumpRecent: () => void;
  onForkStable: (turn: number) => void;
  openParentSessionStable: (sid: string) => void;
  showOpError: (err: unknown) => void;
  showOpMessage: (msg: string) => void;
  onRewindStable: (req: RewindRequest) => Promise<void>;
  setMenuClosed: LayoutReturn['setMenuClosed'];
  composePreset: { root: string | null; seq: number; goal?: string };
  setWelcomePicked: Dispatch<SetStateAction<string>>;
  openSession: (sessionId: string, root: string, journalId?: string, inheritWelcomeDraft?: boolean, kindHint?: string) => void;
  scheduleFocus: string | null;
  createScheduleInChatStable: () => void;
  /** 「在会话中创建」:设置页面板钮上抛链(目标见 CreatorTarget) */
  createSettingsInChatStable: (target: CreatorTarget) => void;
  openJournalSessionStable: (journalId: string, root: string) => void;
  closeSchedulesStable: () => void;
  sidebarAnim: CollapseReturn;
  sidebarRef: MutableRefObject<HTMLElement | null>;
  sidebarRenderW: LayoutReturn['sidebarRenderW'];
  projectNameOfOpenRoot: AppServicesReturn['projectNameOfOpenRoot'];
  tabSelectStable: (uid: string) => void;
  tabReorderStable: (fromUid: string, toUid: string) => void;
  tabCloseStable: (uid: string) => void;
  tabOpenTypeStable: (t: TabTypeId) => void;
  tabCycleStable: (d: 1 | -1) => void;
  tabReopenClosedStable: (i: number) => void;
  hiddenTabIds: ReadonlySet<string> | undefined;
  tabCloseActiveStable: () => void;
  tabBodyRef: MutableRefObject<HTMLDivElement | null>;
  welcomePicked: string;
  startResize: LayoutReturn['startResize'];
  isWelcome: boolean;
  services: AppServicesReturn['services'];
  openTabInSession: (type: TabTypeId, params?: TabParams) => void;
  /** 新标签页页签内选型原地转换(New Tab → 目标页签) */
  openFromNewTab: (newTabUid: string, type: TabTypeId, params?: TabParams) => void;
  closeTabInSession: (uid: string) => void;
  openMemoryTab: AppLinksReturn['openMemoryTab'];
  openLearnedTab: AppLinksReturn['openLearnedTab'];
  upgradeSideChat: SideChatsReturn['upgradeSideChat'];
  sideGoals: SideChatsReturn['sideGoals'];
  setSideGoals: SideChatsReturn['setSideGoals'];
  sideSinkFor: (sideId: string, parent?: string) => MutableRefObject<ChatSink | null>;
  sideReleased: SideChatsReturn['sideReleased'];
  openSunxInstance: AppLinksReturn['openSunxInstance'];
  openSessionByIdStable: (journalId: string, kindHint?: string, root?: string) => void;
  /** 群聊页（群组规格 §7）：主区覆盖层 + 无右侧页签栏；群行/群主归因入口 */
  groupChatId: string | null;
  onOpenSunxGroupChat: (groupId: string) => void;
  onCloseSunxGroupChat: () => void;
  /** 跨 Sunx 归因行定位信号与开签回调（「点击气泡上蓝色 sunx 名字定位到对应
   *  发送气泡的轮次中」）：openSunxPeer=打开发送方实例+下发轮次锚；Chat 消费后 clear 清信号 */
  sunxPeerFocus: { journalId: string; nonce: number; runSeq?: number; text?: string } | null;
  clearSunxPeerFocus: () => void;
  openSunxPeerStable: (journalId: string, runSeq?: number) => void;
  /** 发送方视角目标气泡定位 */
  openSunxPeerBubbleStable: (journalId: string, text: string) => void;
  memoryFocus: AppLinksReturn['memoryFocus'];
  learnedFocus: AppLinksReturn['learnedFocus'];
  bgFocus: AppLinksReturn['bgFocus'];
  subagentFocus: AppLinksReturn['subagentFocus'];
  /** 同步 spawn 子智能体清单(Chat 派生 hoist;子智能体页签数据源之一) */
  subagentRows: import('./pages/chat/use-chat-derived').SubagentListRow[];
  setSubagentRows: (rows: import('./pages/chat/use-chat-derived').SubagentListRow[]) => void;
  panelRefreshNonce: number | undefined;
  catalogTick: { memory: number; learned: number };
  dev: boolean;
  opError: string;
  opErrorTone: import('./use-op-error').OpToastTone;
  webPoolItems: WebPoolItem[];
  curSeatRef: MutableRefObject<string>;
  onTabMeta: AppServicesReturn['onTabMeta'];
  onActivateTab: AppServicesReturn['onActivateTab'];
  setTabStates: Dispatch<SetStateAction<TabStates>>;
  toggleRightSidebarStable: () => void;
}

/** 4A-5 页签体槽 props:sideGate=辅助对话挂载闸**判定值**(AppShellPanes 渲染期自 sideReleased
 *  现算,见下方 comparator 注) */
export interface TabPaneSlotProps {
  tab: TabInstance;
  renderProps: TabRenderProps;
  sideGate?: boolean;
}

/**
 * 4A-5 页签体 memo 比较器(导出供结构回归测试直测):比较面只认会真正改变页签体输出的字段——
 * tab 实例(params/uid/type 随体)、conn/sessionId/root(会话切换)、services(投影/账本整替)、
 * sideGoal 与三组 focus 定位信号、panelRefreshNonce(打开刷新)、catalogTick(记忆/技能清单变点)、
 * sideGate(辅助对话挂载闸判定值)。
 * sideGate 必须是**渲染期现算的值**而不能比 sideReady 函数身份:sideReadyStable 是零依赖恒稳
 * 闭包(读 sideReleasedRef),身份永不变化,身份比较判不出 sideReleased 放闸——恢复态辅助对话
 * 页签会滞留「正在恢复辅助对话...」;宿主以 sideReleased.has(sideId) 落值,放闸翻转即换值重渲染。
 * 回调身份(openTab/closeTab/upgradeSideChat 等随宿主渲染换新)不参与比较:其语义输入
 * (openSessionId/openRoot/isWelcome)全被 sessionId/root/tab 覆盖,陈旧闭包调用即失真时
 * 上述字段必已变化触发重渲染——见各回调依赖注释(use-app-tabs G14.211 同判例)。
 */
export function tabPaneSlotsEqual(a: TabPaneSlotProps, b: TabPaneSlotProps): boolean {
  return (
    a.tab === b.tab &&
    a.renderProps.conn === b.renderProps.conn &&
    a.renderProps.sessionId === b.renderProps.sessionId &&
    a.renderProps.root === b.renderProps.root &&
    a.renderProps.services === b.renderProps.services &&
    a.renderProps.sideGoal === b.renderProps.sideGoal &&
    a.renderProps.memoryFocus === b.renderProps.memoryFocus &&
    a.renderProps.learnedFocus === b.renderProps.learnedFocus &&
    a.renderProps.bgFocus === b.renderProps.bgFocus &&
    a.renderProps.subagentFocus === b.renderProps.subagentFocus &&
    a.renderProps.subagentRows === b.renderProps.subagentRows &&
    a.renderProps.panelRefreshNonce === b.renderProps.panelRefreshNonce &&
    a.renderProps.catalogTick === b.renderProps.catalogTick &&
    a.sideGate === b.sideGate
  );
}

/** 4A-5 页签体 memo 槽(导出供结构回归测试直测):比较面相等即跳过页签体 render 执行 */
export const TabPaneSlot = memo(function TabPaneSlot(props: TabPaneSlotProps): JSX.Element {
  return <>{tabEntry(props.tab.type).render(props.renderProps)}</>;
}, tabPaneSlotsEqual);

/** 三栏壳渲染面(D62 专项 自 App.tsx 脚本切割,JSX 体逐字节零改写):消费值全部经 props 解构同名
 *  承接,回调身份由宿主原样透传(memo 边界不变);activeTab 由 tabState 现算(原推导同式)。
 *  宿主保留:全部状态/回调装配与非 JSX effects。 */
export function AppShellPanes(props: AppShellPanesProps): JSX.Element {
  const {
    openDirectoryPath, openingSession, onOpenPending, onOpenFailed, sidebarFloating, mainHidden, setMainHidden, tabState, menuFloating, menuClosed, menuSyncing, drawerCoversControls, shellRef, menuRenderW, sidebarOccupied, settingsOpen, page, connInstance, settingsRoot, closeSettings, settingsPane, menuAnim, connState, openSessionId, openRoot, recentVersion, pins, persistPins, runningIds, menuNav, openSessionFromMenu, openLiveSeatStable, openProjectDirectoryStable, menuDir, closeDirViewStable, openFileFromTreeStable, openSettingsFromMenu, openSettingsPaneStable, onOpenExpose, exposeHidden, exposeConnected, searchActions, openArtifactStable, openSchedulesFromMenu, openScheduleFromSearchStable, newChatFromMenu, composeInFromMenu, collapseMenuStable, startMenuResize, mainRef, schedulesMain, cachedSeats, navControls, toggleMenuStable, openKind, openJournalId, ptyIdFor, handlePtyAllocated, closeDockTab, chatMem, backHome, chatSinkRef, chatSeededStable, openFileTab, openDiffTab, openTurndiffTab, openAgentTab, openWebTab, runInTerminalStable, openTaskFocus, openTabLit, openArtifactsTab, agentTeamsOn, bgCmdRunningCount, bgAgentRunningCount, subagentCounts, projection, setTodoBatches, setGoals, leaderFocus, startSideChat, todoLocateStable, welcomeGoal, setWelcomeGoal, setSessionTodos, bumpRecent, onForkStable, openParentSessionStable, showOpError, showOpMessage, onRewindStable, setMenuClosed, composePreset, setWelcomePicked, openSession, scheduleFocus, createScheduleInChatStable, createSettingsInChatStable, openJournalSessionStable, closeSchedulesStable, sidebarAnim, sidebarRef, sidebarRenderW, projectNameOfOpenRoot, tabSelectStable, tabReorderStable, tabCloseStable, tabOpenTypeStable, tabCycleStable, tabReopenClosedStable, hiddenTabIds, tabCloseActiveStable, openFromNewTab, tabBodyRef, welcomePicked, startResize, isWelcome, services, openTabInSession, closeTabInSession, openMemoryTab, openLearnedTab, upgradeSideChat, sideGoals, setSideGoals, sideSinkFor, sideReleased, openSunxInstance, openSessionByIdStable, groupChatId, onOpenSunxGroupChat, onCloseSunxGroupChat, sunxPeerFocus, clearSunxPeerFocus, openSunxPeerStable, openSunxPeerBubbleStable, memoryFocus, learnedFocus, bgFocus, subagentFocus, subagentRows, setSubagentRows, panelRefreshNonce, catalogTick, dev, opError, opErrorTone, webPoolItems, curSeatRef, onTabMeta, onActivateTab, setTabStates, toggleRightSidebarStable,
  } = props;

  /** $/# 点击跳转注册（「普通会话 $/# 仍点不开侧栏」根修）：注册上移 App 壳层,
   *  与 Chat 座位生命周期解耦——热切换缓存座/后台座不再可能把共享句柄覆盖成无回调实例。
   *  # = 智能体团队页签定位团队卡（'task' 型走任务行）;$ = 打开转录页签 + 定位团队成员行。 */
  useEffect(() => {
    return setRefOpenHandler((sym, id) => {
      if (sym === '#') {
        openTaskFocus(refKindOf('#' + id) === 'task' ? id : `team:${id}`);
        return;
      }
      openAgentTab(id, id);
      openTaskFocus(`member:${id}`);
    });
  }, [openTaskFocus, openAgentTab]);

  /** 主区覆盖态（「侧栏左侧 [|] 按钮直接打开和关闭主对话区域」）：
   *  生效面=chat/welcome 停靠右栏展开且无覆盖层（设置/定时/群聊页主区本就接管）；右栏折叠或
   *  转浮窗抽屉时自动复位（防「主区隐藏+侧栏折叠=全屏空白」死态）。 */
  const mainHiddenEffective =
    mainHidden && !sidebarFloating && !tabState.collapsed && !settingsOpen && !schedulesMain && groupChatId === null;
  useEffect(() => {
    if (mainHidden && (sidebarFloating || tabState.collapsed)) setMainHidden(false);
  }, [mainHidden, sidebarFloating, tabState.collapsed, setMainHidden]);
  const toggleMainStable = useCallback((): void => setMainHidden((v) => !v), [setMainHidden]);
  const mainToggleSlot = useMemo(
    () => ({ hidden: mainHiddenEffective, onToggle: toggleMainStable }),
    [mainHiddenEffective, toggleMainStable],
  );

  /** 右栏限宽 RO(「辅助对话/子智能体侧栏一级最大宽度,要和主对话一样的
   *  三级动态宽度」):aside 随折叠动画(sidebarAnim.mounted)/群聊覆盖(groupChatId)/定时任务页
   *  (schedulesMain)三态卸载重挂,App 侧 RO effect deps 不含这三态——重挂后的新 aside 元素
   *  无人观察,--chat-max 滞留 CSS 缺省 750px(=一级宽度)。本 effect 盯本组件渲染的 aside,
   *  挂载即观察(RO 首帧回调即落值),三态翻面重挂观察器;chatMaxFor 阶梯与主列同一策略单源 */
  useEffect(() => {
    if (schedulesMain || groupChatId !== null || !sidebarAnim.mounted) return;
    const el = sidebarRef.current;
    if (el === null) return;
    const ro = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const t = entry.target as HTMLElement;
        t.style.setProperty('--chat-max', `${Math.round(chatMaxFor(entry.contentRect.width))}px`);
        t.dispatchEvent(new Event(CHAT_MAX_EVENT, { bubbles: true }));
      }
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [schedulesMain, groupChatId, sidebarAnim.mounted, sidebarRef]);

  /** 实体 chip 统一跳转（会话 / 群聊 / 子智能体 / 智能体团队成员与团队 / 后台命令）：
   *  同步挂 App 壳层上下文（正文 Markdown 消费）与模块单点（输入框高亮/用户气泡/队列消费） */
  const bgTasksRef = useRef(services.bgTasks);
  bgTasksRef.current = services.bgTasks;
  const subagentRowsRef = useRef(subagentRows);
  subagentRowsRef.current = subagentRows;
  const teamMembersRef = useRef(projection.team);
  teamMembersRef.current = projection.team;

  const openEntityRef = useCallback((ref: EntityRef): void => {
    switch (ref.kind) {
      case 'group':
        onOpenSunxGroupChat(ref.id);
        return;
      case 'session':
      case 'remote':
      case 'sunx':
      case 'channel':
        openSessionByIdStable(
          ref.id,
          ref.kind === 'sunx' ? 'sunx' : ref.kind === 'channel' ? 'channel' : undefined,
          ref.root,
        );
        return;
      case 'bg':
        openTaskFocus(`bg:${ref.id}`);
        return;
      case 'team':
        openTaskFocus(`team:${ref.id}`);
        return;
      case 'board':
        openTaskFocus(ref.id);
        return;
      case 'member':
        openTaskFocus(`member:${ref.id}`);
        return;
      case 'subagent': {
        const inSubagents =
          subagentRowsRef.current.some((r) => r.key === ref.id || r.name === ref.id) ||
          (bgTasksRef.current ?? []).some(
            (r) => r.kind === 'subagent' && (r.id === ref.id || r.title === ref.id || r.label === ref.id),
          );
        if (!inSubagents && teamMembersRef.current.some((m) => m.name === ref.id)) {
          openTaskFocus(`member:${ref.id}`);
          return;
        }
        openTaskFocus(`bgsub:${ref.id}`);
        return;
      }
      case 'skill': {
        // 点击定位「当前真正生效」的 skill 文件——服务端按装配同源优先级链
        // 解析（重名 id 遮蔽/停用口径一致），effective 才开侧栏文件；停用/缺失给出明确提示，
        // 不静默打开被遮蔽的低优先级同名文件。
        const conn = connInstance;
        if (conn === null) return;
        const skillRoot = ref.root !== undefined && ref.root !== '' ? ref.root : openRoot;
        if (skillRoot === '') {
          showOpMessage(t('No project root to resolve this skill', '当前没有项目根，无法定位技能文件'));
          return;
        }
        void conn.resolveSkill(ref.id, skillRoot).then(
          (r) => {
            if (r.state === 'effective') {
              openFileTab(r.file);
              return;
            }
            showOpMessage(
              r.state === 'disabled'
                ? t(`Skill "${ref.id}" is disabled (shadowed by a higher-priority entry)`, `技能「${ref.id}」已停用（被更高优先级同名条目遮蔽）`)
                : t(`Skill "${ref.id}" is not installed in this project`, `本项目未安装技能「${ref.id}」`),
            );
          },
          showOpError,
        );
        return;
      }
      case 'cmd':
        // 命令是可执行动作，无文件载体：正文里的命令引用仅作展示（执行走整条消息锚定拦截）。
        return;
    }
  }, [connInstance, onOpenSunxGroupChat, openFileTab, openRoot, openSessionByIdStable, openTaskFocus, showOpError, showOpMessage]);

  useEffect(() => {
    return setEntityOpenHandler(openEntityRef);
  }, [openEntityRef]);
  const activeTab = tabState.tabs.find((t2) => t2.uid === tabState.activeUid) ?? null;
  /** 4A-5 页签体恒稳回调簇:原内联箭头逐渲染换新(击穿 TabPaneSlot memo=宿主任一 setState 全
   *  页签体重渲)。座席/side 放闸经 ref 转发(渲染期同步赋值,回调闭包恒取当帧值),dispatch
   *  身份本就恒稳——四个回调全零依赖恒等 */
  const sideSeatRef = useRef(isWelcome ? WELCOME_TAB_SEAT : openSessionId);
  sideSeatRef.current = isWelcome ? WELCOME_TAB_SEAT : openSessionId;
  const sideReleasedRef = useRef(sideReleased);
  sideReleasedRef.current = sideReleased;
  const onSideGoalDoneStable = useCallback((uid2: string) => {
    setSideGoals((m) => { const n = new Map(m); n.delete(uid2); return n; });
  }, [setSideGoals]);
  const onDraftTextStable = useCallback((uid2: string, v: string) => {
    setTabStates((s) => patchTabMeta(s, sideSeatRef.current, uid2, { draftText: v }));
  }, [setTabStates]);
  const onDraftRefContentsStable = useCallback((uid2: string, json: string) => {
    setTabStates((s) => patchTabMeta(s, sideSeatRef.current, uid2, { draftRefContents: json }));
  }, [setTabStates]);
  const sideReadyStable = useCallback((id: string) => sideReleasedRef.current.has(id), []);
  /** ChatMemo 回调恒稳：内联箭头随 AppShell 重渲换新会击穿 memo（menuDir 等任一 App 态变更 =
   *  全对话树重渲染，正文文件 chip 闪帧/抖动） */
  const onPendingGoalDoneStable = useCallback((): void => setWelcomeGoal(null), [setWelcomeGoal]);
  const [groupSearchOpen, setGroupSearchOpen] = useState(false);
  useEffect(() => {
    setGroupSearchOpen(false);
  }, [groupChatId]);
  // 群聊页⇄定时任务层互斥（「就是切换显示,不是盖在上面」）：App 侧
  // 双向 effect 已收口,此处 !schedulesMain 兜显示层语义(任意路径进定时任务都切走群页)
  const groupChatVisible = groupChatId !== null && !settingsOpen && !schedulesMain;
  return (
    <EntityOpenerContext.Provider value={openEntityRef}>
    <DirOpenerContext.Provider value={openDirectoryPath}>
    <div
      className={[
        IS_SHELL ? 'sx-shell sx-desktop' : 'sx-shell',
        // 浮窗抽屉面:窄视口右栏悬浮不占布局宽,主栏吃满
        // (模式 pill 塌缩已改底栏实测溢出驱动 pills-tight,壳级不再派生 sx-main-narrow)
        sidebarFloating ? 'sx-sidebar-float' : '',
        // 侧栏停靠折叠态(标题让位根修配套):32px 骨架兜不住窗控簇(~150px),主列顶栏照旧预留
        !sidebarFloating && tabState.collapsed ? 'sx-sidebar-collapsed' : '',
        // 左菜单抽屉面:<856 菜单自动关闭;手动重开=悬浮抽屉(fixed 左满高)。
        // 浮窗类须与**菜单挂载**同生同灭(ms 级闪动修):menuAnim.mounted 是
        // 同步真值(挂载门本身),关闭动画期恒 true、卸载同帧 false
        menuFloating && menuAnim.mounted ? 'sx-menu-float' : '',
        // 左菜单真窄屏近全宽(≤480):右缘仅 24px 点外关闭带,与 fixed 窗控簇交叠——由 CSS 隐簇,
        // 避免「半截 −□×」残影;右栏浮窗不在此列(右侧侧栏浮窗正常显示
        // [|] −□×,不存在覆盖关系——窗控簇 z90 恒在右抽屉之上)
        // 菜单抽屉宽度可调后,窗控簇隐簇改按**实际覆盖**判(use-shell-layout 单点):
        // 抽屉宽到盖住窗控簇才隐簇,窄抽屉窗控正常可见可点(替代旧「窄屏恒近全宽才隐」口径)
        drawerCoversControls ? 'sx-drawer-wide' : '',
        // 主区覆盖态([|] 开关):主对话区平滑收合(CSS flex-grow/width 过渡),右栏占满余宽
        mainHiddenEffective ? 'sx-main-hidden' : '',
        // 群聊页在座（「进入群聊后去掉会话的 hover」）：会话行悬浮卡
        // fixed 高层会浮到群页之上,整壳抑制(行 hover 底色不受影响)
        groupChatId !== null ? 'sx-group-open' : '',
        // 会话冷开 loading 期：右栏临时视觉收起（不改 tabState.collapsed 持久态）
        openingSession !== null ? 'sx-session-opening' : '',
      ].filter(Boolean).join(' ')}
      ref={shellRef}
      style={{
        '--menu-w': `${menuRenderW}px`,
        // 占位宽:抽屉(<856 浮窗)与关闭态=0——抽屉不入流,消费方(侧栏 max-width/tabsearch
        // 视口钳)不得再被菜单宽挤压(「菜单抽屉开着,右侧侧栏窄于最小宽」)
        '--menu-occ': `${menuClosed || menuFloating ? 0 : menuRenderW}px`,
        '--sidebar-w': `${sidebarOccupied}px`,
      } as CSSProperties}
    >
      {IS_SHELL && !settingsOpen && page !== 'chat' && (
        /* 拖拽重构:欢迎/连接页顶部拖窗把手。几何隔离 drag 轨:left+104 避让菜单
           关闭态呼出钮簇、right=148+侧栏实占宽(--sidebar-w)避让窗控簇与草稿座页签条——rail
           常开仍与一切按钮几何互斥,zoom 错位平移咬不到钮;抽屉态左缘
           移至抽屉浮层右缘之外见 CSS sx-menu-float 分支;侧栏抽屉浮层 z80 盖 rail z1,其条上
           空白不可拖为窄视口可接受) */
        <div className="sx-dragrail" data-drag-band aria-hidden="true" />
      )}
      {settingsOpen && connInstance !== null && (
        /* G8c-T8 设置态改覆盖层(「改个主题也要重新懒加载
           渲染」根修):设置壳整幅覆盖(fixed z85,抽屉/弹层 z80 之下、窗控簇 z90 之上),三栏
           保挂不卸——主题/外观即改即见(CSS data-theme 切换面+Mermaid 配色缓存重渲),Chat 不
           卸载=返回零重播种零重渲染。覆盖层吞指针事件,底层不可交互;Esc/返回钮同路径关层 */
        <div className="sx-settings-overlay">
          <SettingsShell conn={connInstance} root={settingsRoot} onBack={closeSettings} requestedPane={settingsPane} onCreateInChat={createSettingsInChatStable} />
        </div>
      )}
      {/* 三栏恒挂:设置覆盖层仅浮于其上——Chat/侧栏不卸载,主题改动
          即改即见,关设置零重播种(见覆盖层块注) */}
      <>
          {/* 左栏:项目分组(Home 职能内化;装配中占位)。关闭态不渲染(顶栏 logo 呼出);
              浮窗抽屉态选中会话/设置/新会话/目录即自动收(各回调前挂 closeMenuDrawer) */
          }
          {menuAnim.mounted && (connInstance !== null ? (
            <ProjectMenuMemo
              closing={menuAnim.closing}
              floating={menuFloating}
              conn={connInstance}
              connState={connState}
              activeSessionId={openSessionId}
              openingJournalId={openingSession?.journalId ?? ''}
              activeRoot={openRoot}
              recentVersion={recentVersion}
              pins={pins}
              persistPins={persistPins}
              runningIds={runningIds}
              nav={menuNav}
              onOpenSession={openSessionFromMenu}
              onOpenLiveSeat={openLiveSeatStable}
              onOpenPending={onOpenPending}
              onOpenFailed={onOpenFailed}
              onActionError={showOpError}
              onOpenDirectory={openProjectDirectoryStable}
              dirView={menuDir}
              onCloseDirView={closeDirViewStable}
              onOpenFileFromTree={openFileFromTreeStable}
              onOpenSettings={openSettingsFromMenu}
              onOpenSettingsItem={openSettingsPaneStable}
              onOpenExpose={onOpenExpose}
              exposeHidden={exposeHidden}
              exposeConnected={exposeConnected}
              searchActions={searchActions}
              onOpenArtifact={openArtifactStable}
              onOpenSchedules={openSchedulesFromMenu}
              onOpenSchedule={openScheduleFromSearchStable}
              onNewChat={newChatFromMenu}
              onComposeIn={composeInFromMenu}
              onCollapse={collapseMenuStable}
              activeSunxGroupId={groupChatId ?? undefined}
              onOpenSunxGroupChat={onOpenSunxGroupChat}
            />
          ) : (
            <nav className="sx-menu" aria-label="projects">
              <p className="home-loading">{t('Connecting...', '连接装配中...')}</p>
            </nav>
          ))}
          {/* G12 左栏拖宽手柄:overlay 在 nav 右缘(负 margin 零布局占位),拖动改 --menu-w */}
          <div
            className="sx-menu-resizer"
            role="separator"
            aria-orientation="vertical"
            aria-label={t('Resize sidebar', '调整侧栏宽度')}
            data-tip={t('Drag to resize', '拖动调整宽度')}
            onMouseDown={startMenuResize}
          />
          {/* 中栏:Chat 恒挂(无会话=欢迎空态);归档视图已内驻左栏 ArchiveSection。
              定时任务层在场时整栏 inert+aria-hidden(终审 finding 8):Chat 保持挂载不重播种,
              但焦点/读屏不得逃进层后的隐藏会话面 */}
          <main className={`sx-main${openingSession !== null ? ' sx-session-opening' : ''}`} ref={mainRef} {...(mainHiddenEffective || schedulesMain ? { inert: '' as unknown as boolean, 'aria-hidden': 'true' } : {})}>
            {page === 'chat' && connInstance !== null ? (
              <>
              {/* 热切换 keep-alive 座位(单数组渲染):前台座+驻留座必须在**同一个 keyed
                  数组**里——曾分「单元素 + map 数组」两处渲染,切走瞬间 key 跨集合移动不生效=React
                  卸载重挂(且重挂初始化先于旧实例 chatMem 写回=驻留座空树,隐藏态又不播种),
                  实测驻留座恒 0 条目。同数组渲染后按 key 复用实例:转录 DOM/滚动位/刻度条原样。
                  前台座 display:contents 保持 .sx-main 直子(flex)布局;驻留座 display:none 零布局 */}
              {[
                { key: `seat:${openSessionId}`, active: true, seat: null as null | { id: string; journalId: string; root: string; kind: string | undefined } },
                ...cachedSeats.filter((cs) => cs.id !== openSessionId).map((cs) => ({ key: `seat:${cs.id}`, active: false, seat: cs })),
              ].map((slot) => (
                <div className={slot.active ? 'sx-chat-seat' : 'sx-chat-seat sx-chat-cache'} key={slot.key} aria-hidden={slot.active ? undefined : 'true'}>
                  {slot.active ? (
                    <ChatMemo
                      key={openSessionId}
                      nav={navControls}
                      menuClosed={menuClosed}
                      /* 冷打开(attach→快照)期间输入框保持禁用 */
                      opening={openingSession !== null}
                      onToggleMenu={toggleMenuStable}
                      conn={connInstance}
                      sessionId={openSessionId}
                      kindHint={openKind}
                      journalId={openJournalId}
                      ptyIdFor={ptyIdFor}
                      onPtyAllocated={handlePtyAllocated}
                      onCloseDockTab={closeDockTab}
                      chatMem={chatMem}
                      connState={connState}
                      onBack={backHome}
                      sinkRef={chatSinkRef}
                      onSeeded={chatSeededStable}
                      onOpenFile={openFileTab}
                      onOpenDiff={openDiffTab}
                      onOpenTurnDiff={openTurndiffTab}
                      onOpenAgent={openAgentTab}
                      onOpenWeb={openWebTab}
                      onRunInTerminal={runInTerminalStable}
                      onOpenTask={openTaskFocus}
                      onOpenTab={openTabLit}
                      onOpenArtifacts={openArtifactsTab}
                      agentTeamsOn={agentTeamsOn}
                      bgCmdRunning={bgCmdRunningCount}
                      bgAgentRunning={bgAgentRunningCount}
                      bgTasks={services.bgTasks}
                      subagentCounts={subagentCounts}
                      board={projection.board}
                      teams={projection.teams}
                      members={projection.team}
                      onTodoBatches={setTodoBatches}
                      onGoals={setGoals}
                      onSubagents={setSubagentRows}
                      leaderFocus={leaderFocus}
                      onSideAsk={startSideChat}
                      onTodoLocate={todoLocateStable}
                      pendingGoal={welcomeGoal ?? undefined}
                      onPendingGoalDone={onPendingGoalDoneStable}
                      root={openRoot}
                      onTodos={setSessionTodos}
                      onRenamed={bumpRecent}
                      onSessionsMutated={bumpRecent}
                      pins={pins}
                      persistPins={persistPins}
                      onSideChat={startSideChat}
                      onOpenMemory={openMemoryTab}
                      onOpenLearned={openLearnedTab}
                      onFork={onForkStable}
                      onOpenSession={openParentSessionStable}
                      // 跨 Sunx 来源行点击(「可点击跳转指定 sunx」+「点击气泡上蓝色
                      // sunx 名字定位到对应发送气泡的轮次中」):attachSunx 打开实例 + runSeq 轮次锚定位
                      onOpenSunx={openSunxPeerStable}
                      onOpenSunxBubble={openSunxPeerBubbleStable}
                      onOpenGroupChat={onOpenSunxGroupChat}
                      sunxPeerFocus={sunxPeerFocus}
                      onSunxPeerFocusDone={clearSunxPeerFocus}
                      onOpError={showOpError}
                      onRewind={onRewindStable}
                    />
                  ) : (
                    <ChatMemo
                      key={slot.seat!.id}
                      active={false}
                      conn={connInstance}
                      sessionId={slot.seat!.id}
                      connState={connState}
                      onBack={noopSeat}
                      sinkRef={chatSinkRef}
                      chatMem={chatMem}
                      journalId={slot.seat!.journalId}
                      root={slot.seat!.root}
                      kindHint={slot.seat!.kind}
                      board={EMPTY_SEAT_BOARD}
                      teams={EMPTY_SEAT_TEAMS}
                    />
                  )}
                </div>
              ))}
              </>
            ) : connInstance !== null ? (
              <>
              {page === 'welcome' && menuClosed && (
                /* 欢迎页无顶栏,菜单关闭态左上角浮出呼出钮(否则无入口)。
                   前进/后退:同簇左聚(导航史跨 welcome/会话可达——New chat 落此页
                   正是「后退回上一会话」的主场景);定位由簇容器承载(z50 盖 dragrail) */
                <div className="sx-welcome-nav">
                  <NavButtons nav={navControls} />
                  <button
                    type="button"
                    className="sx-winbtn sx-menu-reopen"
                    aria-label="toggle menu"
                    data-tip={t('Open menu', '打开菜单')}
                    onClick={() => setMenuClosed(false)}
                  >
                    <PanelLeft size={14} strokeWidth={1.75} />
                  </button>
                </div>
              )}
              <WelcomeComposer
                conn={connInstance}
                /* 同上:冷打开在途欢迎页输入框一并禁用 */
                opening={openingSession !== null}
                presetRoot={composePreset.root ?? undefined}
                presetSeq={composePreset.seq}
                presetGoal={composePreset.goal !== undefined ? { text: composePreset.goal, seq: composePreset.seq } : undefined}
                onPickedChange={setWelcomePicked}
                onOpened={(sessionId, root, goal, images) => {
                  setWelcomeGoal({ root, goal, ...(images !== undefined && images.length > 0 ? { images } : {}) });
                  // 发出去=临时会话转正:唯一放行草稿继承的入口(第 4 参,见 openSession 迁移门)
                  openSession(sessionId, root, undefined, true);
                }}
              />
              </>
            ) : (
              <div className="sx-welcome-brand">Sunshinex</div>
            )}
            {/* 会话冷开过渡面（「切换会话 3-5s,航向卡了,能不能先切会话再加载」）：
                盖在主区之上，attach 后台落定即收——先切会话面再等数据，不再盯旧会话干等 */}
            {openingSession !== null && (
              <div className="sx-chat-opening" role="status" aria-live="polite">
                <RunSpinner preset="ring" />
                <span>{t('Loading session', '加载会话中')}</span>
              </div>
            )}
          </main>
          {/* 定时任务主区层:固定层覆盖主区,left=菜单实占宽保持左侧菜单可见;
              右栏同时隐藏(下方 guard)。层内列表/配置/记录三态由 SchedulePage 自管 */}
          {schedulesMain && connInstance !== null && (
            <div className={`sx-schedules-layer${menuSyncing ? ' sx-menu-syncing' : ''}`}>
              <SchedulePage
                conn={connInstance}
                onOpenSession={openJournalSessionStable}
                onExit={closeSchedulesStable}
                focusJobId={scheduleFocus ?? undefined}
                /* 菜单开着时页内不再放菜单钮（设置页同构：标题行只有标题）；收进抽屉后留一个重开入口 */
                onToggleMenu={menuClosed ? toggleMenuStable : undefined}
                onCreateInChat={createScheduleInChatStable}
              />
            </div>
          )}
          {/* 群聊页（群组规格 §7）：主区覆盖层，无右侧页签栏；左侧菜单保留 */}
          {groupChatVisible && connInstance !== null && groupChatId !== null && (
            <GroupChatPage
              conn={connInstance}
              groupId={groupChatId}
              root={openRoot}
              onClose={onCloseSunxGroupChat}
              /* 菜单关闭态呼出簇（「群组[页开]左侧菜单关闭没有《》【|】」）:
                 群页盖住会话顶栏的导航/菜单钮,页内自备同簇 */
              menuClosed={menuClosed}
              onToggleMenu={toggleMenuStable}
              nav={navControls}
              onOpenMember={(journalId, runSeq, text) => {
                onCloseSunxGroupChat();
                // 定位跳转（「点击 sunx 含用户气泡,跳转后定位到发/收消息位置」）：
                // 正文在场=按正文命中目标会话里那条用户气泡（主人 @成员/成员发送给目标）;
                // 否则 runSeq 在场=定位该轮（成员回复的接收轮）;皆缺=只打开会话
                if (text !== undefined && text.trim() !== '') openSunxPeerBubbleStable(journalId, text);
                else openSunxPeerStable(journalId, runSeq);
              }}
              onOpenSession={(sessionId, root) => {
                onCloseSunxGroupChat();
                openSession(sessionId, root);
              }}
              onError={showOpError}
              searchOpen={groupSearchOpen}
              onSearchClose={() => setGroupSearchOpen(false)}
              onToggleSearch={() => setGroupSearchOpen((v) => !v)}
            />
          )}
          {/* 右栏:会话标签页(G10:welcome 态整体不渲染;G14.28:折叠态也不渲染——展开钮入 Chat 顶栏)。
              主区覆盖态:--sb-w 改取布局链占满余宽值(sidebarRenderW 已按 mainHidden
              免主栏预留钳制)——持久偏好宽 tabState.width 仅在还原态生效 */}
          {!schedulesMain && groupChatId === null && sidebarAnim.mounted && (
          <aside className={`sx-sidebar${sidebarAnim.closing ? ' sx-closing' : ''}`} ref={sidebarRef} style={{ '--sb-w': `${mainHiddenEffective ? sidebarRenderW : tabState.width}px`, '--drawer-w': `${sidebarRenderW}px` } as CSSProperties}>
            <TabStripMemo
              tabs={tabState.tabs}
              activeUid={tabState.activeUid}
              disabled={page !== 'chat' && page !== 'welcome'}
              projectName={projectNameOfOpenRoot}
              onSelect={tabSelectStable}
              onReorder={tabReorderStable}
              onClose={tabCloseStable}
              onOpenType={tabOpenTypeStable}
              onCycle={tabCycleStable}
              recentClosed={tabState.recentClosed}
              onReopenClosed={tabReopenClosedStable}
              onCloseActive={tabCloseActiveStable}
              // 主区覆盖开关:停靠右栏在场才渲染(浮窗抽屉态不传=按钮消失)
              mainToggle={sidebarFloating ? undefined : mainToggleSlot}
            />
            {(page === 'chat' || page === 'welcome') && !tabState.collapsed && connInstance !== null && tabState.tabs.length > 0 && (
              // 二期 keep-alive:全部 open 标签常挂,非活动叠层 visibility/opacity 隐藏+inert——
              // DOM/状态/滚动位/终端屏完整保留,互切零重建;重标签 LRU-4 超限自动关(下方 effect)。
              // 不用 display:none 切换:Chromium 对刚显出的滚动层会先画出一帧空白(顶部搜索块/
              // 审查头闪一下),同几何叠层切 visibility/opacity 无该帧
              <div className="sx-tabpanes">
              {tabState.tabs.map((t) => {
                const hidden = activeTab === null || t.uid !== activeTab.uid;
                return (
                  <div
                    key={t.uid}
                    className={`sx-tabbody${hidden ? ' sx-tabbody-hidden' : ''}`}
                    ref={hidden ? undefined : tabBodyRef}
                    {...(hidden ? { inert: '' as unknown as boolean } : {})}
                  >
                    {/* 二期分包:标签体 lazy——Suspense 骨架承接首开 chunk 加载 */}
                    <Suspense fallback={<TabSkeleton />}>
                    {isWelcome && !['file', 'web', 'terminal', 'sunxboard', 'newtab'].includes(t.type) ? (
                      /* 欢迎页全局草稿:会话绑定型页签(待办/审查/智能体/上下文等)在无会话
                          草稿座不渲染内容——首个输入建席迁移后自动可用。修正:
                          判定按页面(isWelcome)不按 openSessionId 空——进欢迎页不清
                          openSessionId,开过会话再回欢迎页此条件恒假,浏览器/终端卡与「+」新标签页全灭。
                          'sunxboard' 应用级(数据自拉全量 sunx 实例)不绑会话,
                          欢迎页座同渲染(看板钮从侧栏/欢迎页都可进总览) */
                      <div className="sx-tab-empty">
                        <div className="sx-tab-empty-title">{tLabel('Available after a session starts', '会话开始后可用')}</div>
                        <div className="sx-tab-empty-sub">{tLabel('This panel is session-bound. Send a message to bind the draft sidebar to a session.', '此面板绑定会话。发送一条消息即可把当前草稿侧栏绑定到会话。')}</div>
                      </div>
                    ) : t.type === 'newtab' ? (
                      // 新标签页:专属渲染(需 tabState.tabs/recentClosed/isWelcome 等上下文);点击原地替换本签
                      <NewTabPage
                        isWelcome={isWelcome}
                        dev={dev}
                        hiddenTabIds={hiddenTabIds}
                        tabs={tabState.tabs}
                        recentClosed={tabState.recentClosed}
                        conn={connInstance ?? undefined}
                        sessionId={isWelcome ? '' : openSessionId}
                        refreshNonce={panelRefreshNonce}
                        onOpenType={(type) => openFromNewTab(t.uid, type)}
                        onOpenWeb={(url) => openFromNewTab(t.uid, 'web', { url })}
                        onOpenFile={(path) => openFromNewTab(t.uid, 'file', { path })}
                        onOpenArtifact={(a) => {
                          const target = artifactTargetOf(a);
                          openFromNewTab(t.uid, target.type, target.params);
                        }}
                      />
                    ) : t.type === 'web' ? (
                      // 浏览器页签体=占位框:webview 常驻在应用根的页签池(WebTabPool),按此框对位显示
                      <div className="sx-webslot" style={{ height: '100%' }} />
                    ) : (
                    // 4A-5 memo 槽:比较面(tab/conn/sessionId/root/services/sideGoal/三组 focus/
                    // panelRefreshNonce/catalogTick/sideGate 闸值)未变即跳过页签体重渲染。
                    // sideGate 渲染期自 sideReleased 现算(sideReadyStable 恒稳身份判不出放闸)
                    <TabPaneSlot
                      tab={t}
                      sideGate={t.params.sideId !== undefined ? sideReleased.has(t.params.sideId) : undefined}
                      renderProps={{
                        conn: connInstance,
                        // 欢迎页终端:draft 通道(sessionId 空=openPtyAt(root) 直供
                        // cwd=root=当前选工作区;app 域 pty 不绑会话,转移入会话凭盘档 ptyId 直连)
                        sessionId: isWelcome && t.type === 'terminal' ? '' : openSessionId,
                        root: isWelcome && t.type === 'terminal' ? (welcomePicked !== '' ? welcomePicked : openRoot) : openRoot,
                        params: t.params,
                        services,
                        uid: t.uid,
                        openTab: openTabInSession,
                        openFilePath: openFileTab, // 目录回抛走左树定位/配置打开方式外开
                        closeTab: closeTabInSession,
                        startSideChat,
                        openMemory: openMemoryTab,
                        openLearned: openLearnedTab,
                        upgradeSideChat,
                        sideGoal: sideGoals.get(t.uid),
                        onSideGoalDone: onSideGoalDoneStable,
                        onDraftText: onDraftTextStable,
                        onDraftRefContents: onDraftRefContentsStable,
                        ptyIdFor,
                        onPtyAllocated: handlePtyAllocated,
                        chatSinkRef: t.params.sideId !== undefined ? sideSinkFor(t.params.sideId, openSessionId) : undefined,
                        sideReady: sideReadyStable,
                        onOpenSunxInstance: openSunxInstance, // sunx P2 Task 8:SUNX 总览页点卡片进实例
                        memoryFocus,
                        learnedFocus,
                        bgFocus,
                        subagentFocus,
                        subagentRows,
                        panelRefreshNonce,
                        catalogTick,
                      }}
                    />
                    )}
                    </Suspense>
                  </div>
                );
              })}
              </div>
            )}
            {activeTab !== null && (
              // 侧栏自绘 vbar(宽度变化果冻/多余条根修):tabbody 原生条 CSS 退役——
              // 经典条占布局宽,Monaco stale 溢出/内容增减时反复闪现横推内容(gutter 加↔
              // 撤两难连根消);滚轮/键盘原生滚动不变,thumb 拖拽走 ChatScrollbar
              // 同款直写 DOM。key=活动 uid:切签重挂即换数据源(ref 随 commit 先行落位,后到 effect
              // 读到新容器;非活动面 display:none 不产几何)
              <ChatScrollbar key={activeTab.uid} containerRef={tabBodyRef} />
            )}
            {(page === 'chat' || page === 'welcome') && !tabState.collapsed && activeTab === null && (
              // 空侧栏直接显示「新标签页」(2026-12-30 裁定:去掉旧快捷入口页;点选走常规开签,不经页签替换)
              <NewTabPage
                isWelcome={isWelcome}
                dev={dev}
                hiddenTabIds={hiddenTabIds}
                tabs={tabState.tabs}
                recentClosed={tabState.recentClosed}
                conn={connInstance ?? undefined}
                sessionId={isWelcome ? '' : openSessionId}
                refreshNonce={panelRefreshNonce}
                onOpenType={tabOpenTypeStable}
                onOpenWeb={openWebTab}
                onOpenFile={openFileTab}
                onOpenArtifact={(a) => {
                  const target = artifactTargetOf(a);
                  if (target.type === 'web') openWebTab(String(target.params.url ?? ''));
                  else if (target.type === 'terminal') runInTerminalStable(String(target.params.seedCmd ?? ''));
                  else openFileTab(String(target.params.path ?? ''));
                }}
              />
            )}
            {(page === 'chat' || page === 'welcome') && !tabState.collapsed && <div className="sx-resizer" onMouseDown={startResize} />}
          </aside>
          )}
        </>
      {opError !== '' && (
        <div className={`sx-toast${opErrorTone === 'err' ? ' sx-toast-err' : ''}`} role="alert">
          {opError}
        </div>
      )}
      {connInstance !== null && (
        <WebTabPool
          conn={connInstance}
          items={webPoolItems}
          visibleKey={(page === 'chat' || page === 'welcome') && !settingsOpen && !schedulesMain && !tabState.collapsed && openingSession === null && activeTab?.type === 'web' ? poolKey(curSeatRef.current, activeTab.uid) : null}
          activeKey={activeTab?.type === 'web' ? poolKey(curSeatRef.current, activeTab.uid) : null}
          runningSeats={runningIds}
          anchorRef={tabBodyRef}
          root={openRoot}
          draftSeat={WELCOME_TAB_SEAT}
          onMeta={onTabMeta}
          onClose={(seat, uid) => setTabStates((s) => closeTab(s, seat, uid))}
          onActivate={onActivateTab}
        />
      )}
      {/* [|] 唯一渲染=本簇(web 贴窗口最右/桌面 −□× 左),对话页常驻
          不随收展换实现(单一实现保尺寸恒定) */}
      <WindowControls
        showSideToggle={(page === 'chat' || page === 'welcome') && !settingsOpen && !schedulesMain}
        onToggleRightSidebar={toggleRightSidebarStable}
        groupChat={groupChatVisible}
      />
    </div>
    </DirOpenerContext.Provider>
    </EntityOpenerContext.Provider>
  );
}
