import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { MouseEvent as ReactMouseEvent } from 'react';
import type { Connection, ScheduleJobView, SessionRow, SunxGroupRow, SunxTemplateEntry, WorkspaceRow } from '../connection';
import { openExternalUrl, wsName } from '../ui-util';
import { t } from '../i18n';
import { SESSION_ARCHIVE_CHANGED_EVENT, SESSION_RENAMED_EVENT } from '../session-events';
import type { SessionRenamedDetail } from '../session-events';
import { ArrowLeft, Clock, PanelLeft, Search, Settings, Smartphone, SquarePen } from 'lucide-react';
import { SunxIcon } from '../sunx-icon';
import { DEFAULT_GROUP_ID, groupIdOf } from '../group-contract';
import { ProjectCreateDialog } from '../project-picker/ProjectCreateDialog';
import { workspaceEditSnapshot } from '../project-picker/use-rename-workspace';
import { useRenameWorkspace } from '../project-picker/use-rename-workspace';
import { useDeleteWorkspace } from '../project-picker/use-delete-workspace';
import { NewSunxDialog } from '../welcome/NewSunxDialog';
import { NewGroupDialog } from '../welcome/NewGroupDialog';
import { openCreateInChat } from '../settings/create-in-chat-bus';
import { DirectoryTab } from '../tabs/DirectoryTab';
import { NavButtons } from '../NavButtons';
import type { NavControls } from '../nav-history';
import {
  listShallowEqual,
  sideScrollFadeOf,
} from './project-menu-util';
import type { SessionEditTarget } from './project-menu-util';
import { SessionRenameDialog } from './session-rename-dialog';
import { useMenuSeen } from './use-menu-seen';
import { useMenuSearch } from './use-menu-search';
import { useMenuSunx } from './use-menu-sunx';
import { useMenuChannels } from './use-menu-channels';
import { useMenuData } from './use-menu-data';
import { useMenuArchive, useMenuPins, useMenuRecentsDisplay } from './use-menu-sections';
import { ProjectSearch } from './project-menu-search';
import { ProjectsSection } from './project-menu-projects';
import { RecentsSection } from './project-menu-recents';
import { SunxSection } from './project-menu-sunx';
import { ChannelsSection } from './project-menu-channels';
import { ArchiveSection } from './archive-group';
import { PinnedSection } from './pinned-section';
import type { PinEntry } from './pin-store';
import type { SearchAction } from '../search-actions';
import type { RecentArtifactRow } from '../artifacts';
import { onShortcut } from '../shortcuts/dispatch';
import { useShortcutKeys } from '../shortcuts/store';
import { comboParts } from '../shortcuts/registry';
import type { ShortcutId } from '../shortcuts/registry';


/** 手机档鉴权完成事件（连接过程门）：App 门内同步步派发——本组件监听整组重拉左栏
 *  数据（?tk= 进入期挂载首拉抢在 cookie 落定前 401 的自愈缝；字符串常量导出供 App 同名派发，
 *  两面同源单一出处） */
export const AUTH_RESTORED_EVENT = 'sx-auth-restored';


/**
 * 左栏项目分组菜单(G8a-T4,spec §1):Home 页职能内化——工作区=项目组,一项目一工作区。
 * 组列表(GET /workspaces):组头(chevron+Folder+slug+会话数)点击展开惰拉 GET /sessions?root=
 * (slug 守卫照搬 Home——openSlugRef 过期应答丢弃);root 缺场历史组禁用不可展开;组内「+」
 * 回欢迎页预选该项目(审批模式由欢迎页选择器承载,G10-C16);会话行 Attach 两步(newSession 装配壳
 * → attach 播种)→ onOpenSession(sessionId, root)。Projects 分区头「+」开「创建项目」弹窗(公共项目组件 Task B1——设备下拉/源文件夹三臂/create+rename 补链全在弹窗内);品牌行查找钮开项目/会话搜索面板 + 30s 定时自动刷新(G10-C13);
 * Home 的 modal-overlay 结构原样)。activeRoot 组自动展开(T5 App 壳传当前活动工作区;自动加开自己,不关其他已开组)。
 * 样式用 app.css T1 的 sx- 类 + Home 既有测试钩子类(workspace-、ws-、session- 前缀与
 * attach、no-root,零 e2e 迁移);唯一内联样式为组行锚定(mode 弹层定位面)与 chevron 旋转。
 */

/** 连接面:Home.tsx HomeConn 原样五方法(G8a-T4 平移源;本文件独立等价声明,不 import
 *  Home——T5 删 Home 页时本组件零牵连) */
export interface ProjectMenuConn {
  workspaces(): Promise<WorkspaceRow[]>;
  sessionsOf(root: string): Promise<SessionRow[]>;
  /** 跨工作区扁平最近会话(G10-C2 侧栏 Recents 区;daemon /sessions/recent 聚合) */
  recentSessions(): Promise<Array<SessionRow & { root: string; slug: string }>>;
  /** GET /sunx/sessions(sunx P3 Task 3 数据源改向):sunx 域容器全域枚举——SUNX 过滤组数据源单点 */
  sunxSessions(): Promise<SessionRow[]>;
  /** GET /sunx/groups（群组规格）：群列表（默认群/成员数/lastMessageAt）；
   *  旧测试桩缺名=降级平铺（合成默认群，不阻塞既有侧栏） */
  sunxGroups?(): Promise<SunxGroupRow[]>;
  /** POST /sunx/groups（新群组弹窗/创建弹窗行内新建）：旧测试桩缺名=入口不渲染 */
  createSunxGroup?(name: string): Promise<{ ok: true; group: { id: string; name: string } }>;
  /** GET /channels/sessions(channels Task 13):通道域容器全域枚举——侧栏「通道」
   *  组数据源(可选声明同 schedules? 先例:旧测试桩缺名=组不渲染,App 实传整只 Connection) */
  channelSessions?(): Promise<SessionRow[]>;
  /** GET /settings/channels(channels Task 12):通道配置读面——平台图标按 SessionRow.channel 反查 */
  settingsChannels?(): Promise<{ channels: import('../connection-api').ChannelConfigMsg[]; warnings: string[] }>;
  /** GET /schedules(搜索分类扩展):定时任务清单供聚合搜索按类型检索;
   *  旧桩缺名=不出「定时任务」分类(App 传整只 Connection 运行时满足) */
  schedules?(): Promise<{ jobs: ScheduleJobView[] }>;
  /** GET /artifacts/recent(搜索「产物」分类):全局最近产物;旧桩缺名=空清单 */
  recentArtifacts?(limit?: number): Promise<{ items: RecentArtifactRow[] }>;
  /** POST /sunx/attach(sunx P3 Task 3):journalId 直寻址重开 sunx 实例——SUNX 组条目点击链 */
  attachSunx(journalId: string): Promise<{ sessionId: string; root: string; kind?: string }>;
  dirpicker(path?: string): Promise<{ path: string; parent: string; dirs: string[] }>;
  /** 建会话单点(attach 装壳/组内新建;sunx P1 Task 6 增第 5 参 opts——kind/name/charter 透传,
   *  缺席时 body 与旧形态逐字节相同):App 实传整只 Connection(运行时满足) */
  newSession(root: string, mode?: 'acceptEdits' | 'full-access', worktree?: boolean, branch?: string, opts?: { kind?: 'sunx'; name?: string; charter?: string }): Promise<{ sessionId: string; worktree?: { name: string; path: string; branch: string } }>;
  /** GET /settings/sunx-templates(sunx P2 Task 6,NewSunxDialog 模板挑选数据源;只读面无写端点。
   *  App 实传整只 Connection 运行时满足) */
  sunxTemplates(root?: string): Promise<{ entries: SunxTemplateEntry[]; warnings: string[] }>;
  /** 建项目(G10-C11):原生选择器确认后注册/创建工作区;remote=远程注册(T7,创建项目弹窗入列) */
  createWorkspace(body: { name?: string; path?: string; remote?: { hostId: string; path: string } }): Promise<{ ok: true; root: string; slug: string }>;
  /** 工作区显示名别名(rename 面;创建项目弹窗非 basename 名补链)。可选(旧测试桩缺名
   *  =弹窗内跳过补链;App 实传整只 Connection 运行时满足) */
  renameWorkspace?(slug: string, name: string): Promise<{ ok: true }>;
  /** 远程主机清单/目录浏览/SSH 表单写面(公共项目组件 Task B1 创建项目弹窗设备下拉;可选声明同
   *  schedules 先例:旧测试桩缺名=设备下拉坍缩为仅此电脑,App 实传整只 Connection 运行时满足) */
  remoteHosts?(): Promise<import('../connection-types').RemoteHost[]>;
  remoteDirpicker?(host: string, path?: string): Promise<{ path: string; parent: string; dirs: string[] }>;
  remoteHostCreate?(input: import('../connection-types').RemoteHostInput): Promise<{ ok: true; host: import('../connection-types').RemoteHost }>;
  remoteHostTest?(id: string): Promise<{ ok: true; state: 'ready' }>;
  /** 移除工作区:仅摘出侧栏,数据保留;重新 create 即原地加回 */
  hideWorkspace(slug: string, deleteSessions?: boolean): Promise<void>;
  /** 项目引用面(「删除项目弹窗提示相关的 sunx 和通道名称,否则阻断」;
   *  ProjectSelect 行菜单与侧栏组头删除项数据源;缺席=删除项降级隐藏) */
  workspaceRefs?(slug: string): Promise<{ sessions: { count: number; items: Array<{ title: string; kind: string; parent: string; platform: string }> }; channels: Array<{ name: string; platform: string }> }>;
  /** 删除工作区项目（显式删除：整删 projectsRoot/<slug> 持久化数据夹并注销工作区；
   *  缺席=侧栏组头删除项降级隐藏） */
  deleteWorkspace?(slug: string): Promise<{ ok: true }>;
  /** 会话行 hover tooltip 分支信息(source=gitBranches.current) */
  gitBranches(root: string): Promise<{ current: string; branches: string[] }>;
  /** attach:daemon 可能收编同 journal 在座会话(运行中刷新恢复)——返回**实际** sessionId */
  attach(sessionId: string, journalId: string): Promise<{ sessionId: string; root: string; kind?: string }>;
  /** GET /session/:id/charter(sunx P2 Task 7 读面):当前品性全文+rev——CharterDialog 预填数据源 */
  sessionCharter(id: string): Promise<{ text: string | null; charterRev: number }>;
  /** POST /session/:id/charter {text}(sunx P2 Task 7 封装):品性全文替换——成功回新 rev */
  editCharter(id: string, text: string): Promise<{ ok: true; charterRev: number }>;
  /** POST /session/:id/rename {title}(sunx 改名):显示名+尾追同步(daemon 侧) */
  renameSession(id: string, title: string): Promise<{ ok: true; title: string }>;
  /** POST /sessions/attach-by-id {journalId}:双击侧栏编辑按 journal 拿运行时 sessionId(热命中或建壳 attach,不切 GUI 会话) */
  attachById?(journalId: string): Promise<{ sessionId: string; root: string; kind?: string }>;
  /** T6 归档/撤销(Connection 结构化子集):侧栏行归档钮落库面(归档行由服务端列表滤除) */
  archiveSession(id: string, archived: boolean): Promise<void>;
  /** 置顶档(GUI 专属,GET/PUT /app/pins;userConfigDir/gui/pins.json)。kind=sunx 形态
   *  快照(sunx P2 Task 7 徽标透传;服务端 PUT 同键闭合透传,老钉缺省) */
  appPins(): Promise<{ pins: Array<{ id: string; root: string; title?: string; updatedAt?: number; kind?: string }> }>;
  saveAppPins(pins: Array<{ id: string; root: string; title?: string; updatedAt?: number; kind?: string }>): Promise<void>;
  /** 已读档(GET/PUT /app/seen;userConfigDir/gui/seen.json,已读/未读态落底层) */
  appSeen(): Promise<{ seen: Record<string, number> }>;
  saveAppSeen(seen: Record<string, number>): Promise<void>;
  /** config-changed 帧订阅(「输入框添加项目,左侧菜单不同步」根修):
   *  daemon /workspace/create afterCreate 必广播(幂等登记同拍)——侧栏订阅即回源,欢迎页/
   *  他窗建的项目免切页即显。可选(旧测试桩缺名不订阅,守卫同 use-config-changed 先例) */
  onConfigChanged?(cb: (f: { resource: string }) => void): () => void;
  /** 归档区数据面(跨工作区聚合行;GET /sessions/archived)+ 受控删除(已归档态)。kind=sunx 形态
   *  透出(归档行徽标,sunx P2 Task 7) */
  archivedSessions(): Promise<Array<{ id: string; slug: string; root: string; title?: string; updatedAt: number; archivedAt: number; liveSessionId?: string; awaiting?: boolean; kind?: string }>>;
  deleteSession(id: string): Promise<void>;
}

interface ProjectMenuProps {
  readonly conn: ProjectMenuConn;
  readonly connState: string; // 'connecting'|'online'|'offline'|'reconnecting'(显示态)
  readonly activeSessionId: string; // '' = 无会话
  readonly activeRoot: string; // '' = 无(其所属组自动展开)
  /** 冷开在途目标 journalId：主区先切目标加载面，侧栏行同拍高亮目标（可选=独立测试零破坏） */
  readonly openingJournalId?: string;
  /** G14.16 标题统一流联动:rename 落盘后 App bump——变化即重拉 recentSessions(侧栏即时同名) */
  readonly recentVersion?: number;
  /** 置顶档单源(置顶卡顿根修:状态上提 App,顶栏/侧栏共享乐观态,点击零往返) */
  readonly pins?: PinEntry[];
  readonly persistPins?: (next: PinEntry[]) => void;
  /** G14.52 活动会话运行态(App 本地权威,model-start 置位/done·error 复位):圆点亮熄以此为准 */
  readonly runningIds?: ReadonlySet<string>;
  readonly onOpenSession: (sessionId: string, root: string, journalId?: string, kind?: string) => void;
  /** 本运行已打开会话直达(冷进入提速):命中=App 侧直接复用在座运行时打开(零
   *  newSession/attach 往返——实测 attach 198ms);未命中返回 false 走既有两步链 */
  readonly onOpenLiveSeat?: (journalId: string) => boolean;
  /** 冷开过渡面(「切换会话 3-5s,航向卡了,先切会话再加载」):未命中在座表时
   *  先发本回调(宿主关抽屉+主区盖平滑面),attach 后台落定由 onOpenSession 接位;失败发
   *  onOpenFailed(宿主清面+toast——抽屉已收,行内错误不可见)。可选=独立测试装配零破坏 */
  readonly onOpenPending?: (journalId: string, root: string) => void;
  readonly onOpenFailed?: (err: unknown) => void;
  /** 侧栏动作失败统一上浮宿主 toast（菜单内不再画红色错误行；缺席=独立测试装配面静默） */
  readonly onActionError?: (err: unknown) => void;
  /** G8c-T8 设置钮回调:App 开设置态(可选——未配时钮不渲染,免独立测试装配面死 UI) */
  readonly onOpenSettings?: () => void;
  /** 远程访问弹窗入口(远程暴露 Task 6:footer 手机图标钮,开 MobileExposeDialog;可选——未配时
   *  钮不渲染,同 onOpenSettings 先例) */
  readonly onOpenExpose?: () => void;
  /** 本会话即隧道进入(反馈轮④,App 读 sessionStorage 'sx-expose' 标记传入):真则手机图标钮不
   *  渲染——手机端不显示「再开一条隧道」的入口(可选缺省=不隐藏,独立测试装配面免配) */
  readonly exposeHidden?: boolean;
  /** 手机远程控制当前是否已连接（真则底栏手机图标呈绿色线条） */
  readonly exposeConnected?: boolean;
  /** 定时任务主区页:入口在「新建 Sunx」下方(可选——未配时钮不渲染) */
  readonly onOpenSchedules?: () => void;
  /** 定时任务搜索跳转:开任务页并定位到指定任务卡;未配时搜索不出该分类 */
  readonly onOpenSchedule?: (id: string) => void;
  /** 设置项搜索跳转:开设置面板并滚到行锚;未配时搜索不出设置分类 */
  readonly onOpenSettingsItem?: (pane: string, row?: string) => void;
  /** 操作类快捷项(宿主注入:菜单/页面动作从搜索框直达) */
  readonly searchActions?: readonly SearchAction[];
  /** 全局最近产物直达打开(宿主注入:按 kind 开文件/网页/终端,不跳产物页签) */
  readonly onOpenArtifact?: (item: RecentArtifactRow) => void;
  /** 「New chat」:回欢迎页开新对话(G10-C16) */
  readonly onNewChat: () => void;
  /** 项目行「+」:回欢迎页并预选该项目(G10-C16;审批模式由欢迎页选择器承载,旧 auto/manual 直进面退役) */
  readonly onComposeIn: (root: string) => void;
  /** 组头目录钮:开当前会话/项目第一会话的目录页签(宿主解析会话+开页签) */
  readonly onOpenDirectory: (root: string) => void;
  /** 群聊页（群组规格）：当前打开的群（群行高亮）+ 群行「进入群聊」入口 */
  readonly activeSunxGroupId?: string;
  readonly onOpenSunxGroupChat?: (groupId: string) => void;
  /** 目录树入左菜单视图层——App 持状态(openProjectDirectory 落值),
   *  视图=返回+DirectoryTab 复用;文件行点击经 onOpenFileFromTree 开右侧文件标签 */
  /** locate=相对目录(posix /),打开后 DirectoryTab 逐层展开定位 */
  readonly dirView?: { readonly root: string; readonly sessionId: string; readonly locate?: string } | null;
  readonly onCloseDirView?: () => void;
  readonly onOpenFileFromTree?: (path: string, root: string) => void;
  /** 菜单头收起钮(PanelLeft,搜索钮右侧)=宿主收起菜单(抽屉/关闭态由宿主管) */
  readonly onCollapse?: () => void;
  /** 应用级导航(前进/后退)控制面(全局史):菜单开着时钮对驻菜单头(菜单存在=菜单里承载,
   *  收起才回落顶栏/欢迎浮出簇);缺省不渲染(独立装配面免配) */
  readonly nav?: NavControls;
  /** 收起过渡中(「展开和关闭要平滑」):宿主在关闭后保留挂载 200ms,根节点挂
   *  sx-closing 把宽度收到 0 让过渡跑完再卸载;打开时由 sx-panel-in keyframe 入场 */
  readonly closing?: boolean;
  /** 左栏是否处于浮窗抽屉态：打开新建 Sunx / 新建群组 / 搜索等弹窗时立即隐藏左浮窗，关闭弹窗后收起抽屉 */
  readonly floating?: boolean;
}

/** 相对时间:G8e-T2 抽共享 ui-util(与 SettingsForm 同款逻辑本地复制收敛) */

/** runningIds 缺省空集(模块级单例——内联 `new Set()` 每渲染换身份击穿 memo 分区) */
const EMPTY_RUNNING: ReadonlySet<string> = new Set();

/** 项目主页外开地址（菜单底栏 GitHub 图标单点；仓库迁移只改此处） */
const PROJECT_HOME_URL = 'https://github.com/searchforsun/sunshinex';

/** 菜单动作键位角标:注册表生效档渲染(用户改键即时跟随;
 *  与设置·快捷键页同源零漂移),单枚紧凑徽标('Ctrl+Shift+O');未绑/已清除不渲染(免死角标) */
function MenuKbd(props: { readonly id: ShortcutId }): JSX.Element | null {
  const keys = useShortcutKeys(props.id);
  if (keys === null) return null;
  return (
    <kbd className="sx-menu-kbd" aria-hidden="true">
      {comboParts(keys).join('+')}
    </kbd>
  );
}

export function ProjectMenu(props: ProjectMenuProps): JSX.Element {
  const { conn, activeSessionId, activeRoot, openingJournalId = '', onOpenSession, onOpenSettings, onOpenExpose, onOpenSchedules, onOpenSchedule, onOpenSettingsItem, onNewChat, onComposeIn, onOpenDirectory, dirView, onCloseDirView, onOpenFileFromTree, onOpenLiveSeat, onOpenPending, onOpenFailed, onActionError } = props;
  const recentVersion = props.recentVersion ?? 0;
  const pins = props.pins ?? [];
  const persistPins = props.persistPins ?? ((): void => undefined);
  const runningIds = props.runningIds ?? EMPTY_RUNNING;
  /** 工作区清单装载错误（数据钩经此上报，仅用于加载态收口；红字不上侧栏，统一 toast） */
  const [listError, setListError] = useState('');
  const lastListErrorRef = useRef('');
  const onListError = useCallback((message: string): void => {
    setListError(message);
    if (message === '') {
      lastListErrorRef.current = '';
      return;
    }
    if (message === lastListErrorRef.current) return;
    lastListErrorRef.current = message;
    onActionError?.(new Error(message.startsWith('-> 401')
      ? t('Token expired — reopen the URL printed by `serve` (or append ?token=<new> to the address)', 'token 已失效——请重新打开 serve 启动时打印的链接(或在地址后追加 ?token=<新 token>)')
      : message));
  }, [onActionError]);
  /** 轮询/聚焦时展开组会话行同步重拉（宿主 reloadOpenGroups 声明序在后——ref 注入数据钩） */
  const refreshGroupsRef = useRef<() => void>(() => undefined);
  /** 左栏数据装载面(SWR 九族/装载/回写/订阅/轮询)收口 use-menu-data(D73 批) */
  const {
    rows, branchByRoot, ensureBranch, hostAddrById, hostStateById, hostNameById,
    recents, sunxGroups, openSlugs, setOpenSlugs, openSlugsRef, sessionsBySlug, setSessionsBySlug,
    sunxReload, channelReload, reloadSunx, reloadSunxGroups, reloadChannel, loadWorkspaces,
  } = useMenuData(conn, refreshGroupsRef, onListError);
  /** 最近显形簇(开合/逐步显形)收口 use-menu-sections(D62 批J) */
  const { recentsOpen, recentLimit, toggleRecents, recentsShowMore } = useMenuRecentsDisplay(recents);
  /** 「创建项目」弹窗(公共项目组件 Task B1):「添加工作区」入口公共化——浏览器态
   *  目录浏览并入弹窗内嵌浏览面板(DirPicker 本体仍服务 NewSunxDialog/欢迎页/ScheduleConfig) */
  const [createOpen, setCreateOpen] = useState(false);
  /** 「新建 Sunx」弹窗(sunx P1 Task 6;「怎么没有对应入口」:入口提为
   *  顶部快捷区行——与「新对话」主钮真同级(RECENTS 头簇的小钮用户看不见);成功后不走欢迎页,
   *  直接 openSession 打开新会话) */
  const [sunxOpen, setSunxOpen] = useState(false);
  /** 「新建群组」弹窗（SUNX 组头） */
  const [newGroupOpen, setNewGroupOpen] = useState(false);
  /** 侧栏双击编辑:普通会话改名弹窗目标 / Sunx 编辑弹窗目标(runtime sessionId 已解) */
  const [renameTarget, setRenameTarget] = useState<SessionEditTarget | null>(null);
  const [renameBusy, setRenameBusy] = useState(false);
  const [sunxEditTarget, setSunxEditTarget] = useState<(SessionEditTarget & { sessionId: string }) | null>(null);
  /** 从群行新 Sunx 进入时预填的群；顶部快捷区/总览页=undefined（默认群） */
  const [sunxDefaultGroupId, setSunxDefaultGroupId] = useState<string | undefined>(undefined);
  /** attach/组内新建/添加工作区在途(按钮禁用防双发) */
  const [busy, setBusy] = useState(false);
  /** 侧栏动作失败统一上浮宿主 toast（侧栏不画红色错误行） */
  const reportActionError = useCallback((err: unknown): void => {
    onActionError?.(err);
  }, [onActionError]);
  /** 打开会话失败：宿主清过渡面+toast；独立装配面回落到动作错误通道 */
  const reportOpenError = useCallback((err: unknown): void => {
    if (onOpenFailed !== undefined) onOpenFailed(err);
    else reportActionError(err);
  }, [onOpenFailed, reportActionError]);
  /** 组内「+」的 mode 弹层挂哪组(slug;null = 收) */
  /** 分区折叠(G10-C18):PROJECTS/RECENTS 分区头可折叠(平滑过渡) */
  const [projectsOpen, setProjectsOpen] = useState(true);
  // G14.2xx 组内会话默认收窄(多组同开):「显示更多」按组独立(slug → 全量),
  // 收起该组即复位;旧单布尔是全侧栏一份,多组同开下会互相串档
  const [showAllBySlug, setShowAllBySlug] = useState<Record<string, boolean>>({});
  /** 查找面板簇(开合/查询词/聚合会话集/定时任务)收口 use-menu-search(D62 批J) */
  const { searchOpen, setSearchOpen, allSessions, schedules, recentArtifacts, query, setQuery } = useMenuSearch(conn, rows, recentVersion);
  /** 搜索「操作」分类:本面动作(新建 Sunx)+ App 注入的菜单/页面动作 */
  const searchActions = useMemo<readonly SearchAction[]>(
    () => [
      { id: 'new-sunx', en: 'New Sunx', zh: '新建 Sunx', run: () => setSunxOpen(true) },
      ...(props.searchActions ?? []),
    ],
    [props.searchActions],
  );
  /** 各组已载会话行并集(已读映射/journal 行寻址面):多组同开后活跃行不再只认单组数据 */
  const openSessions = useMemo(() => {
    const out: SessionRow[] = [];
    for (const list of Object.values(sessionsBySlug)) {
      if (list !== null && list !== undefined) out.push(...list);
    }
    return out;
  }, [sessionsBySlug]);
  /** 已读档+journal 映射簇收口 use-menu-seen(D62 批J):双写收敛/自动已读/attach 映射 */
  const { isUnseen, markSeen, markJournal, loadSeen, journalOfSession } = useMenuSeen(conn, openSessions, activeSessionId);
  /** 冷开在途：侧栏高亮目标 journal 行（反查映射自指；加载落定 openSession 接管真实映射） */
  const menuActiveSessionId = openingJournalId !== '' ? openingJournalId : activeSessionId;
  const menuJournalOfSession = useMemo(() => {
    if (openingJournalId === '') return journalOfSession;
    const m = new Map(journalOfSession);
    m.set(openingJournalId, openingJournalId);
    return m;
  }, [openingJournalId, journalOfSession]);

  /** 归档区簇(开合/聚合行/装载)收口 use-menu-sections(D62 批J) */
  const { archiveOpen, setArchiveOpen, archivedRows, loadArchived, openArchivedWithReload, exitArchiveView } = useMenuArchive(conn);
  /** 归档层作用域(「归档 Sunx 不能和归档会话混为一谈」;「通道归档和 sunx 一样单独归档,
   *  不和普通会话一起」):SUNX 组头入口='sunx' 专域(标题「归档
   *  Sunx」+行只显 sunx);通道组头入口='channel' 专域(「归档通道」+行只显 channel);项目组头
   *  入口='session'(原通用层,sunx/channel 行滤除) */
  const [archiveScope, setArchiveScope] = useState<'session' | 'sunx' | 'channel'>('session');
  /** SUNX 组行集(域枚举拉取收口 use-menu-sunx,D62 批J);recentVersion=run 起落即时重拉
   *  (liveSessionId 运行圆点跟手,免 4s 轮询窗口残留),reloadSunx=新建成功链即时重拉 nonce */
  const sunxRows = useMenuSunx(conn, rows, recentVersion + sunxReload);
  /** 「通道」组行集(channels Task 13,spec §9.1;域枚举拉取收口 use-menu-channels):空容器=组整块不渲染(组内自守卫);
   *  recentVersion+channelReload 作重拉 nonce(根修:通道会话 IM 侧外来创建,rows 引用不动它——run 起跑
   *  bump/归档动作链 bump 即时重拉,内置 30s tick 兜底) */
  const { rows: channelRows, cfgs: channelCfgs } = useMenuChannels(conn, rows, recentVersion + channelReload);
  /** 手机档鉴权完成整组重拉（连接过程门）：?tk= 进入期本组件挂载即拉，抢在 exchange
   *  cookie 落定前全部 401——分组/最近会话/SUNX/通道全空且无人重试（30s 轮询才自愈，用户见
   *  「左栏还是 401」）。App 门内同步步派发 AUTH_RESTORED_EVENT，此处整组重拉（loadWorkspaces
   *  同入口=30s 轮询路径；sunx/群/通道经各自 reload nonce 即时缝；事件驱动免新 prop 穿 memo 壳） */
  useEffect(() => {
    const onAuthRestored = (): void => {
      loadWorkspaces();
      loadSeen();
      loadArchived();
      reloadSunx();
      reloadSunxGroups();
      reloadChannel();
    };
    window.addEventListener(AUTH_RESTORED_EVENT, onAuthRestored);
    return () => window.removeEventListener(AUTH_RESTORED_EVENT, onAuthRestored);
  }, [loadWorkspaces, loadSeen, loadArchived, reloadSunx, reloadSunxGroups, reloadChannel]);
  // G14.2xx 名称截断隐现(chrome 同形,同标签条):项目名/会话名溢出打 data-cut=右缘渐隐,无省略号。
  // RO 盯滚动容器(拖栏宽度变化即重测);deps 带数据引用——引用不变零扫描,宽变仍由 RO 兜底。
  // 块置于全部数据声明之后(deps 求值需引用在座)
  const sideScrollRef = useRef<HTMLDivElement>(null);
  /** 滚动区上下边缘渐隐态：给滚动容器挂 data-fade-top/bottom（CSS mask-image 渐隐；到顶/到底隐藏） */
  const syncSideScrollFade = useCallback((): void => {
    const root = sideScrollRef.current;
    if (root === null) return;
    const f = sideScrollFadeOf(root);
    root.toggleAttribute('data-fade-top', f.top);
    root.toggleAttribute('data-fade-bottom', f.bottom);
  }, []);
  const markSideCut = useCallback((): void => {
    const root = sideScrollRef.current;
    if (root === null) return;
    for (const el of root.querySelectorAll<HTMLElement>('.sx-ws-name, .session-summary')) {
      if (el.scrollWidth > el.clientWidth + 1) {
        el.setAttribute('data-cut', '');
        // 悬停跑马灯溢出量(2026-12-22 用户裁定):控制器按固定速度匀速滚出全文,
        // 时长=此处实测溢出距离/速度
        el.style.setProperty('--cut-overflow', `${el.scrollWidth - el.clientWidth}px`);
      } else {
        el.removeAttribute('data-cut');
        el.style.removeProperty('--cut-overflow');
      }
    }
  }, []);
  useLayoutEffect(() => {
    markSideCut();
    syncSideScrollFade();
    const el = sideScrollRef.current;
    if (el === null) return;
    const ro = new ResizeObserver(() => {
      markSideCut();
      syncSideScrollFade();
    });
    ro.observe(el);
    const onTransitionEnd = (): void => syncSideScrollFade(); // 折叠过渡结束后内容高度已变，重算边缘渐隐
    el.addEventListener('transitionend', onTransitionEnd, true);
    return () => {
      ro.disconnect();
      el.removeEventListener('transitionend', onTransitionEnd, true);
    };
  }, [markSideCut, syncSideScrollFade, rows, openSessions, recents, sunxRows, channelRows, archivedRows, pins, openSlugs, showAllBySlug, recentLimit, projectsOpen, recentsOpen, archiveOpen, searchOpen]);



  useEffect(() => {
    loadWorkspaces();
    loadArchived(); // 置顶组滤除已归档钉:归档集与钉档同拍重拉
    loadSeen(); // 已读/未读态落底层:与钉档同拍重拉(顶栏标记为未读经 recentVersion bump 驱动)
  }, [loadWorkspaces, loadArchived, loadSeen, recentVersion]); // G14.52:run 起跑经 App recentVersion bump 驱动刷新(liveSessionId 圆点跟手);branchByRoot 走 ref(风暴根修)

  /** 组开合单点(集合同步写 ref:惰拉守卫/异步刷新须已见新集) */
  const setGroupOpen = useCallback((slug: string, open: boolean): void => {
    const cur = openSlugsRef.current;
    if (open === cur.has(slug)) return;
    const next = new Set(cur);
    if (open) next.add(slug);
    else next.delete(slug);
    openSlugsRef.current = next;
    setOpenSlugs(next);
  }, []);

  /** 移除工作区:conn.hideWorkspace 落库后刷新清单;若它正展开即收(多组同开只收自己)。
   *  数据保留——重新「添加工作区」即原地加回。「移除弹窗二选」:
   *  deleteSessions=true 连带清该项目全部会话档(可重加,会话数据已清) */
  const removeWorkspace = useCallback((slug: string, deleteSessions?: boolean): Promise<void> =>
    conn.hideWorkspace(slug, deleteSessions).then(
      () => {
        if (openSlugsRef.current.has(slug)) {
          setGroupOpen(slug, false);
          setSessionsBySlug((prev) => {
            if (!(slug in prev)) return prev;
            const next = { ...prev };
            delete next[slug];
            return next;
          });
        }
        loadWorkspaces();
      },
      (err: unknown) => {
        reportActionError(err);
      },
    ), [conn, loadWorkspaces, setGroupOpen, reportActionError]);

  /** 拉指定组的会话列表(slug 守卫):应答到达时该组已收起/已移除则丢弃(慢应答竞态收口) */
  const loadSessions = useCallback(
    (root: string, slug: string): void => {
      conn.sessionsOf(root).then(
        (list) => {
          if (!openSlugsRef.current.has(slug)) return;
          // 浅等守卫(同 loadWorkspaces——recentVersion bump/30s 重拉内容未变零重渲)
          setSessionsBySlug((prev) => {
            const before = prev[slug];
            if (before !== undefined && before !== null && listShallowEqual(before, list)) return prev;
            return { ...prev, [slug]: list };
          });
        },
        () => undefined, // 静默:导航面错误行退役,SWR 旧数据保留,下轮重拉自愈
      );
    },
    [conn],
  );

  /** 展开组:展开即惰拉 sessionsOf(root);多组可同开(不再收上一组) */
  const expandGroup = useCallback(
    (row: WorkspaceRow): void => {
      if (row.root === undefined) return;
      setGroupOpen(row.slug, true);
      setShowAllBySlug((prev) => (prev[row.slug] === undefined || prev[row.slug] === false ? prev : { ...prev, [row.slug]: false }));
      setSessionsBySlug((prev) => (prev[row.slug] === undefined ? { ...prev, [row.slug]: null } : prev));
      loadSessions(row.root, row.slug);
    },
    [loadSessions, setGroupOpen],
  );

  const toggleGroup = useCallback((row: WorkspaceRow): void => {
    if (row.root === undefined) return;
    if (openSlugsRef.current.has(row.slug)) {
      setGroupOpen(row.slug, false);
      setShowAllBySlug((prev) => (prev[row.slug] === true ? { ...prev, [row.slug]: false } : prev));
      return;
    }
    expandGroup(row);
  }, [expandGroup, setGroupOpen]);

  /** 已开组会话行全量重拉(归档/撤销/运行态变化后同拍回显;多组同开各自独立跟手) */
  const reloadOpenGroups = useCallback((): void => {
    for (const slug of openSlugsRef.current) {
      const row = (rows ?? []).find((r) => r.slug === slug);
      if (row?.root !== undefined) loadSessions(row.root, slug);
    }
  }, [rows, loadSessions]);
  // 30s 轮询/聚焦刷新时数据钩同步重拉已开组行(数据钩声明序在前——ref 赋值在回调定义后)
  refreshGroupsRef.current = reloadOpenGroups;

  /** activeRoot 组自动展开(当前会话所属组;多组同开:只加开自己,不再收其他组) */
  useEffect(() => {
    const row = (rows ?? []).find((r) => r.root === activeRoot);
    if (row === undefined || openSlugsRef.current.has(row.slug)) return;
    expandGroup(row);
  }, [activeRoot, rows, expandGroup]);

  /** G14.52:run 起跑/收束(App recentVersion bump)时,展开中的各组重拉会话行——liveSessionId
   *  运行圆点跟手。组列表只在展开时惰拉,不重拉则行恒为展开时刻快照(圆点不亮/不熄) */
  useEffect(() => {
    if (recentVersion === 0) return;
    reloadOpenGroups();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- recentVersion 即刷新信号;rows/openSlugsRef 取现值
  }, [recentVersion]);

  /** 归档联动即时缝(「顶栏归档后没有和菜单中按钮一样生效」):归档发起面
   *  不止侧栏行(会话顶栏 ⋯ 归档 Sunx/归档会话等)——archiveSession 落库成功即广播
   *  SESSION_ARCHIVE_CHANGED_EVENT,此处对齐 archiveRow 的重拉链:域枚举 nonce(sunx/channel
   *  行集与 rows 解耦,浅等守卫下 bumpRecent 的 loadWorkspaces 内容未变不换引用=域组/归档层
   *  恒旧)+已开组会话行回位。与行内归档链的显式重拉双走幂等(重复拉取内容未变保旧引用) */
  useEffect(() => {
    const onArchiveChanged = (): void => {
      loadArchived();
      reloadOpenGroups();
      reloadChannel();
      reloadSunx();
    };
    window.addEventListener(SESSION_ARCHIVE_CHANGED_EVENT, onArchiveChanged);
    return () => window.removeEventListener(SESSION_ARCHIVE_CHANGED_EVENT, onArchiveChanged);
  }, [loadArchived, reloadOpenGroups, reloadChannel, reloadSunx]);

  /** Attach 两步(daemon 形态对齐,Home 照搬):newSession(root) 装配壳 → attach(sessionId,
   *  journalId) 播种恢复 → onOpenSession(sessionId, root);失败上浮宿主 toast,busy 防双发。
   *  useCallback+busyRef(memo 分区判等面;busy 读 ref 免依赖抖动) */
  const busyRef = useRef(busy);
  busyRef.current = busy;
  const attachJournal = useCallback((root: string, journalId: string, journalUpdatedAt?: number): void => {
    if (busyRef.current) return;
    // 直达快路径:本运行已打开过的会话(daemon 在座、运行时 id 有效)直接复用——省
    // newSession+attach 两次往返(实测 attach 198ms,是冷进入「卡一下才到」的主延迟)
    if (onOpenLiveSeat?.(journalId) === true) {
      markSeen(journalId, journalUpdatedAt ?? Date.now());
      loadWorkspaces();
      return;
    }
    setBusy(true);
    onOpenPending?.(journalId, root); // 冷开过渡面:先切会话面(关抽屉+主区 loading),attach 后台走
    conn
      .newSession(root)
      .then(({ sessionId }) => conn.attach(sessionId, journalId).then((r) => ({ sid: r.sessionId, root: r.root || root, kind: r.kind }))) // G14.2xx daemon 可能收编在座会话,以返回 id 为准;root 同取真根(树会话重挂),缺省回退行根(旧 daemon/应答缺 root 不落 undefined=渲染崩)
      .then(
        ({ sid: sessionId, root: realRoot, kind }) => {
          setBusy(false);
          markSeen(journalId, journalUpdatedAt ?? Date.now());
          markJournal(sessionId, journalId);
          onOpenSession(sessionId, realRoot, journalId, kind); // journalId=滚动位存档稳定键;root=attach 归位真根;kind=应答形态(首帧欢迎面)
          loadWorkspaces(); // 点会话即刷新(G10-C13:计数/最近区即时更新)
        },
        (err: unknown) => {
          setBusy(false);
          reportOpenError(err); // 清过渡面+宿主 toast 上屏（侧栏不画红字错误行）
        },
      );
  }, [conn, markSeen, markJournal, onOpenSession, loadWorkspaces, onOpenLiveSeat, onOpenPending, reportOpenError]);
  /** SUNX 条目点击链（sunx P3 Task 3 数据源改向）：attachSunx(journalId) 直寻址重开——域定位/
   *  壳铸造/attach 全链在 daemon 单点（不再 newSession(root)+attach 两步）。busy 防双发/已读压戳/
   *  journal 映射回填/onOpenSession 下发与 attachJournal 同拍；root 取应答真根（域旁车 meta.root） */
  const attachSunxJournal = useCallback((journalId: string, journalUpdatedAt?: number): void => {
    if (busyRef.current) return;
    setBusy(true);
    onOpenPending?.(journalId, ''); // 冷开过渡面(sunx 域真根 attach 后才有,面只做通用 loading)
    conn
      .attachSunx(journalId)
      .then((r) => {
        setBusy(false);
        markSeen(journalId, journalUpdatedAt ?? Date.now());
        markJournal(r.sessionId, journalId);
        onOpenSession(r.sessionId, r.root, journalId, r.kind ?? 'sunx'); // journalId=滚动位存档键;root=域旁车真根;域重开恒 sunx
        loadWorkspaces(); // 点会话即刷新(G10-C13:计数/最近区即时更新)
      }, (err: unknown) => {
        setBusy(false);
        reportOpenError(err); // 同 attachJournal:清面+宿主 toast
      });
  }, [conn, markSeen, markJournal, onOpenSession, loadWorkspaces, onOpenLiveSeat, onOpenPending, reportOpenError]);
  /** T6 行内归档(确认 morph 由分区组件行级 confirmId 承载):archiveSession 落库后重拉——
   *  组列表计数 + Recents(loadWorkspaces)、归档层列表(loadArchived,置顶行归档时归档层若
   *  开着需即时回显)与展开组会话行(loadSessions,归档行由服务端列表滤除,T2c)。失败经既有
   *  动作错误通道上浮 toast(终审 F4:不再静默,下次 30s/聚焦刷新自愈) */
  const archiveRow = useCallback(
    (id: string, archived: boolean): Promise<void> =>
      conn.archiveSession(id, archived).then(
        () => {
          loadWorkspaces();
          loadArchived();
          reloadOpenGroups();
          reloadChannel(); // 通道组行即时归位/出列(域枚举 nonce 即时缝,项目式布局)
          reloadSunx(); // sunx 组行对称即时缝(归档 Sunx 专域行集同源 /sunx/sessions)
        },
        (err: unknown) => {
          reportActionError(err);
        },
      ),
    [conn, loadWorkspaces, loadArchived, reloadOpenGroups, reloadChannel, reloadSunx, reportActionError],
  );

  const unarchiveArchivedRow = useCallback(
    (id: string): Promise<void> =>
      conn.archiveSession(id, false).then(
        () => {
          loadArchived();
          loadWorkspaces(); // 撤销即回主列表:组计数/Recents 即时归位
          reloadOpenGroups(); // 已开组会话行即时回行(与 archiveRow 对称)
          reloadChannel(); // 「归档通道」行集即时出列(域枚举 nonce)
          reloadSunx(); // 「归档 Sunx」行集对称即时出列
        },
        (err: unknown) => {
          reportActionError(err);
        },
      ),
    [conn, loadArchived, loadWorkspaces, reloadOpenGroups, reloadChannel, reloadSunx, reportActionError],
  );

  /** 归档层行点击（「归档的sunx无法打开吗？又没有删除」/session/sun-.../attach 400）：
   *  归档 SUNX 专域行必须走 attachSunx 直寻址——standard newSession+attach 在 projects 区找不到域档
   *  （sunx 档在 ~/.sunshinex/sunx/<jid>/data）=400；通道/session 域沿用 attachJournal（行 root=域目录） */
  const openArchivedRow = useCallback((root: string, journalId: string, updatedAt?: number): void => {
    if (archiveScope === 'sunx') {
      attachSunxJournal(journalId, updatedAt);
      return;
    }
    attachJournal(root, journalId, updatedAt);
  }, [archiveScope, attachSunxJournal, attachJournal]);
  /** 置顶簇(行快照入列/撤钉/钉 id 集)收口 use-menu-sections(D62 批J) */
  const { pinSessionRow, unpinRow, pinnedIds } = useMenuPins(pins, persistPins, markSeen);
  /** 双击编辑后的侧栏全量即时缝(Recents/展开组/SUNX/通道/归档行) */
  const refreshAfterEdit = useCallback((): void => {
    loadWorkspaces();
    reloadOpenGroups();
    reloadSunx();
    reloadChannel();
    loadArchived();
  }, [loadWorkspaces, reloadOpenGroups, reloadSunx, reloadChannel, loadArchived]);
  const runtimeIdForTarget = useCallback((target: SessionEditTarget): string | null => {
    if (activeSessionId !== '' && journalOfSession.get(activeSessionId) === target.id) return activeSessionId;
    return target.liveSessionId !== undefined && target.liveSessionId !== '' ? target.liveSessionId : null;
  }, [activeSessionId, journalOfSession]);
  /** journalId → 运行时 sessionId(rename/charter 端点寻址):已活跃/在座直用,否则 attach 链解析 */
  const resolveEditSessionId = useCallback(async (target: SessionEditTarget): Promise<string> => {
    const known = runtimeIdForTarget(target);
    if (known !== null) return known;
    if (typeof conn.attachById === 'function') {
      const r = await conn.attachById(target.id);
      return r.sessionId;
    }
    if (target.kind === 'sunx') {
      const r = await conn.attachSunx(target.id);
      return r.sessionId;
    }
    const created = await conn.newSession(target.root ?? 'default');
    const attached = await conn.attach(created.sessionId, target.id);
    return attached.sessionId;
  }, [runtimeIdForTarget, conn]);
  /** 侧栏行双击入口:Sunx→编辑 Sunx 弹窗(先解出运行时 id);普通/通道会话→改名弹窗 */
  const openSessionEdit = useCallback((target: SessionEditTarget): void => {
    const groupId = target.groupId ?? (target.kind === 'sunx' ? (sunxRows ?? []).find((r) => r.id === target.id)?.groupId : undefined);
    const t = groupId !== undefined ? { ...target, groupId } : target;
    if (t.kind === 'sunx') {
      const known = runtimeIdForTarget(t);
      if (known !== null) {
        setSunxEditTarget({ ...t, sessionId: known });
        return;
      }
      void resolveEditSessionId(t).then(
        (sessionId) => setSunxEditTarget({ ...t, sessionId }),
        (err: unknown) => reportActionError(err),
      );
      return;
    }
    setRenameBusy(false);
    setRenameTarget(t);
  }, [runtimeIdForTarget, resolveEditSessionId, reportActionError, sunxRows]);
  const confirmRename = useCallback(async (draft: string): Promise<void> => {
    const target = renameTarget;
    if (target === null || renameBusy) return;
    const next = draft.trim();
    if (next === '') return;
    if (next === target.label.trim()) {
      setRenameTarget(null);
      return;
    }
    setRenameBusy(true);
    try {
      const sessionId = await resolveEditSessionId(target);
      await conn.renameSession(sessionId, next);
      setRenameBusy(false);
      setRenameTarget(null);
      refreshAfterEdit();
      window.dispatchEvent(new CustomEvent<SessionRenamedDetail>(SESSION_RENAMED_EVENT, {
        detail: { sessionId, journalId: target.id, title: next },
      }));
    } catch (err) {
      setRenameBusy(false);
      reportActionError(err);
    }
  }, [renameTarget, renameBusy, resolveEditSessionId, conn, refreshAfterEdit, reportActionError]);
  /** 归档层红删除(二次确认 morph 后):受控删除会话档全家后重拉归档层/组计数/Recents;
   *  真删时随删钉防悬挂钉,保存失败经动作错误 toast 可见化(与 persistPins 同口径) */
  const deleteArchivedRow = useCallback(
    (id: string): Promise<void> =>
      conn.deleteSession(id).then(
        () => {
          loadArchived();
          loadWorkspaces();
          reloadOpenGroups(); // 已开项目组回源：删空后会话行/项目组即出列（末会话删=项目夹已整删）
          persistPins(pins.filter((p) => p.id !== id)); // 真删防悬挂钉(钉档随会话档清除)
          reloadChannel(); // 「归档通道」行集即时出列(域枚举 nonce)
          reloadSunx(); // 「归档 Sunx」行集对称即时出列
        },
        (err: unknown) => {
          reportActionError(err);
        },
      ),
    [conn, loadArchived, loadWorkspaces, reloadOpenGroups, persistPins, pins, reloadChannel, reloadSunx, reportActionError],
  );
  const archivedIds = useMemo(() => new Set((archivedRows ?? []).map((r) => r.id)), [archivedRows]);
  /** 归档层行集按 scope 取源(「通道归档和 sunx 一样单独归档域」):sunx←
   *  /sunx/sessions、channel←/channels/sessions(各专域枚举随列归档行,daemon.archive.test 钉死
   *  /sessions/archived 恒 projects 区);行形对齐 ArchivedRow(archivedAt 缺席以 updatedAt 代——
   *  呈现层只用 updatedAt;rootLabel=来源展示名,通道=应用名,免 domainSlug 长名) */
  const archiveRows = useMemo(() => {
    if (archiveScope === 'sunx') {
      const groupNames = new Map((sunxGroups ?? []).map((g) => [g.id, g.name]));
      return (sunxRows ?? []).filter((r) => r.archived === true).map((r) => {
        const gid = groupIdOf(r.groupId);
        const groupLabel = groupNames.get(gid) ?? (gid === DEFAULT_GROUP_ID ? t('Default group', '默认群组') : gid);
        return {
          id: r.id, slug: '', root: r.root ?? '', ...(r.title !== undefined ? { title: r.title } : {}), updatedAt: r.updatedAt, archivedAt: r.updatedAt,
          kind: 'sunx' as const, groupLabel,
          ...(r.liveSessionId !== undefined ? { liveSessionId: r.liveSessionId } : {}), ...(r.runStartedAt !== undefined ? { runStartedAt: r.runStartedAt } : {}), ...(r.awaiting === true ? { awaiting: true as const } : {}),
        };
      });
    }
    if (archiveScope === 'channel') {
      return (channelRows ?? []).filter((r) => r.archived === true).map((r) => ({
        id: r.id, slug: '', root: r.root, ...(r.title !== undefined ? { title: r.title } : {}), updatedAt: r.updatedAt, archivedAt: r.updatedAt,
        rootLabel: r.channelName ?? r.channelLabel, kind: 'channel' as const,
        ...(r.liveSessionId !== undefined ? { liveSessionId: r.liveSessionId } : {}), ...(r.runStartedAt !== undefined ? { runStartedAt: r.runStartedAt } : {}), ...(r.awaiting === true ? { awaiting: true as const } : {}),
      }));
    }
    return archivedRows; // projects 区原样(/sessions/archived 聚合)
  }, [archiveScope, sunxRows, channelRows, archivedRows, sunxGroups]);
  /** journal → daemon 运行标注(置顶组非当前会话的运行/待确认态数据源;最近会话为运行中会话的超集) */
  const liveJournals = useMemo(() => {
    const m = new Map<string, { liveSessionId: string; awaiting: boolean; runStartedAt?: number }>();
    for (const r of recents ?? []) {
      if (r.liveSessionId === undefined) continue;
      m.set(r.id, { liveSessionId: r.liveSessionId, awaiting: r.awaiting === true, ...(r.runStartedAt !== undefined ? { runStartedAt: r.runStartedAt } : {}) });
    }
    return m;
  }, [recents]);

  /** 「+ 添加工作区」(G10-C11;Task B1 公共化):开「创建项目」弹窗——设备下拉/源文件夹三臂
   *  (桌面壳桥系统对话框/内嵌 web 浏览/远程浏览)与 create+rename 补链全在弹窗内;成功回宿主
   *  重拉清单+回欢迎页预选(行为对齐现行 createWorkspace 后回源)。 */
  const addWorkspaceFromHead = useCallback((e: ReactMouseEvent<HTMLButtonElement>): void => {
    e.stopPropagation();
    setCreateOpen(true);
  }, []);
  /** 组头 ⋯「重命名」(公共项目组件·组件二 C2):use-rename-workspace 单点弹窗(与 ProjectSelect
   *  行菜单同一弹窗),预填名=别名优先回 basename(wsName 单点);成功 loadWorkspaces 重拉清单
   *  (组头即时同名;daemon afterRename 广播帧双走幂等)。conn 缺 renameWorkspace(旧桩)=
   *  ProjectsSection 菜单项不渲染(降级)。B1 携带项:ProjectMenuConn 死声明 locateWorkspace
   *  已随两段式选择面退役一并摘除 */
  const renameWs = useRenameWorkspace(conn, loadWorkspaces);
  const onRenameWorkspace = useCallback(
    (row: WorkspaceRow): void => {
      renameWs.beginRename(workspaceEditSnapshot(row)); // 快照全形:设备/文件夹禁用展示标签合成源
    },
    [renameWs.beginRename], // beginRename useCallback 恒稳(use-rename-workspace;memo 分区判等面)
  );
  /** 组头 ⋯「删除工作区项目」(与 ProjectSelect 行菜单同件 use-delete-workspace):成功
   *  loadWorkspaces 重拉清单（项目夹/注册已删，行即刻消失）；conn 缺 refs/注销面=项不渲染 */
  const deleteWs = useDeleteWorkspace(conn, loadWorkspaces);
  const onDeleteWorkspace = useCallback(
    (row: WorkspaceRow): void => {
      deleteWs.beginDelete({ slug: row.slug, name: wsName(row) });
    },
    [deleteWs.beginDelete],
  );
  const attachSunxFromRow = useCallback((_root: string, journalId: string, updatedAt?: number): void => {
    attachSunxJournal(journalId, updatedAt); // P3 Task 3:条目点击=attachSunx 链(root 参数退役——journalId 直寻址重开)
  }, [attachSunxJournal]);
  /** 创建项目弹窗成功链(Task B1):清单重拉(组列表即时归位,现行 registerAndCompose 同拍)+
   *  回欢迎页预选该项目(root=daemon 应答真根,本地绝对路径/远程 ssh:// URI 原样) */
  const onProjectCreated = useCallback((root: string): void => {
    setCreateOpen(false);
    loadWorkspaces(); // 建项目落位即刷新组列表
    onComposeIn(root); // 纯回调无 busy,目标提交即刻可用
  }, [loadWorkspaces, onComposeIn]);

  /** 新建 Sunx 成功链(sunx P1 Task 6):清单重拉(组计数/Recents 即时归位)+ 既有 openSession
   *  链路打开新会话(回调用经 App 装配——抽屉态自动收抽屉,同 attach 行为) */
  const openCreatedSunx = (sessionId: string, root: string): void => {
    loadWorkspaces();
    reloadSunx(); // 新实例即时入组(不等 30s tick/手动切换)
    onOpenSession(sessionId, root, undefined, 'sunx'); // 新建链恒 sunx(首帧定欢迎面)
  };
  /** 分区回调簇(useCallback 恒稳——五 memo 分区的判等面,内联箭头每渲染
   *  换新即全分区每帧重渲) */
  const toggleProjects = useCallback((): void => setProjectsOpen((v) => !v), []);
  const groupShowMore = useCallback((slug: string): void => {
    setShowAllBySlug((prev) => (prev[slug] === true ? prev : { ...prev, [slug]: true }));
  }, []);
  const openNewSunxDialog = useCallback((groupId?: string): void => {
    setSunxDefaultGroupId(groupId);
    setSunxOpen(true);
  }, []);

  /** 侧栏动作接全局键面(键面匹配在集中分发器,此处只接动作 bus;
   *  处理器回 true=已消费分发器才拦截)。可选回调未配(独立测试装配面)回 false 放行不拦。
   *  菜单收起态本组件卸载=键面随收(与钮同生命周期,可接受) */
  useEffect(() => {
    const offs = [
      onShortcut('app.newChat', () => {
        onNewChat();
        return true;
      }),
      onShortcut('app.newSunx', () => {
        openNewSunxDialog();
        return true;
      }),
      onShortcut('app.schedules', () => {
        if (onOpenSchedules === undefined) return false;
        onOpenSchedules();
        return true;
      }),
      onShortcut('app.search', () => {
        setSearchOpen((v) => !v);
        return true;
      }),
      onShortcut('app.settings', () => {
        if (onOpenSettings === undefined) return false;
        onOpenSettings();
        return true;
      }),
      onShortcut('app.shortcuts', () => {
        if (onOpenSettingsItem === undefined) return false;
        onOpenSettingsItem('shortcuts');
        return true;
      }),
    ];
    return () => {
      for (const off of offs) off();
    };
  }, [onNewChat, onOpenSchedules, onOpenSettings, onOpenSettingsItem, openNewSunxDialog]);

  /** 浮窗抽屉态打开新建 Sunx / 新建群组 / 搜索 / 目录选择弹窗时自动隐去左浮窗，关闭弹窗后收起抽屉。
   *  「点击新的弹窗页面都关闭菜单栏」:隐簇必须在**关闭弹窗的同一帧**就保持住——
   *  若等 effect 里再设抑制态,收起前会先画出一帧可见抽屉(用户实测「侧栏闪一下」)。改为一开即锁
   *  modalUsedRef(渲染期判定,永不主动清):抽屉收起即卸载,下次打开自然是新实例;弹窗在座与
   *  收起动画全程 visibility:hidden,不再闪 */
  const modalCovering = props.floating === true && (sunxOpen || sunxEditTarget !== null || renameTarget !== null || newGroupOpen || searchOpen || createOpen);
  const wasModalCoveringRef = useRef(false);
  const modalUsedRef = useRef(false);
  if (modalCovering) modalUsedRef.current = true;
  useEffect(() => {
    if (wasModalCoveringRef.current && !modalCovering) props.onCollapse?.();
    wasModalCoveringRef.current = modalCovering;
  }, [modalCovering, props.onCollapse]);
  const hideForModal = modalCovering || modalUsedRef.current;

  return (
    <nav className={`sx-menu${props.closing === true ? ' sx-closing' : ''}${hideForModal ? ' sx-menu-behind-modal' : ''}`} aria-label="projects">
      <header className="sx-menu-head" data-drag-band>
        <span className="sx-brand">Sunshinex</span>
        {/* 前进/后退(全局导航史):品牌右侧左聚(浏览器/IDE 惯例位);菜单收起时
            由顶栏/欢迎浮出簇接管(宿主 ChatTopbar/Welcome 簇,单点不双显) */}
        {props.nav !== undefined && <NavButtons nav={props.nav} />}
        {/* 拖拽重构:头部窗拖拽把手=本空白带(品牌字与收起钮的 space-between 空隙,
            margin 安全边两侧避让)——空白带与收起钮几何互斥两全(zoom 下按容器整体拖拽会吞钮) */}
        <div className="sx-menu-head-drag" data-drag-band aria-hidden="true" />
        {/* 收起钮=原面板展开图标镜像(PanelLeft),菜单头右上;顶栏 [|] 与之互斥不双显。 */}
        <button type="button" aria-label="collapse menu" className="sx-winbtn" data-tip={t('Close menu', '收起菜单')} onClick={props.onCollapse}>
          <PanelLeft size={14} strokeWidth={1.75} />
        </button>
      </header>
      {dirView !== undefined && dirView !== null && onCloseDirView !== undefined ? (
        /* 目录视图的返回钮占「新对话」位(同款样式槽),根路径文字不显 */
        <button type="button" className="sx-new-chat" aria-label="back to menu" onClick={onCloseDirView}>
          <ArrowLeft size={16} strokeWidth={1.75} />
          <span>{t('Back', '返回')}</span>
        </button>
      ) : (
        <button
          type="button"
          className="sx-new-chat"
          aria-label="new chat"
          onClick={onNewChat}
        >
          <SquarePen size={16} strokeWidth={1.75} />
          <span>{t('New chat', '新对话')}</span>
          <MenuKbd id="app.newChat" />
        </button>
      )}
      {/* 「新建 Sunx」入口与「新对话」真同级(入口只留这一处,RECENTS
          头簇保留看板钮)。dirView 态随「新对话/搜索」同隐藏 */}
      {dirView === undefined || dirView === null || onCloseDirView === undefined ? (<button
        type="button"
        className="sx-new-chat"
        aria-label="new sunx"
        onClick={() => setSunxOpen(true)}
      >
        <SunxIcon size={16} strokeWidth={1.75} />
        <span>{t('New Sunx', '新建 Sunx')}</span>
        <MenuKbd id="app.newSunx" />
      </button>) : null}
      {/* 定时任务主区页入口:「新建 Sunx」下方、「搜索」上方;dirView 态随同隐藏 */}
      {onOpenSchedules !== undefined && (dirView === undefined || dirView === null || onCloseDirView === undefined) ? (
        <button
          type="button"
          className="sx-new-chat"
          aria-label="scheduled tasks"
          onClick={onOpenSchedules}
        >
          <Clock size={16} strokeWidth={1.75} />
          <span>{t('Scheduled tasks', '定时任务')}</span>
          <MenuKbd id="app.schedules" />
        </button>
      ) : null}
      {/* 搜索升级「新对话」同级项(图标+文字;原头部小钮退役) */}
      {dirView === undefined || dirView === null || onCloseDirView === undefined ? (<button
        type="button"
        className="sx-new-chat"
        aria-label="search"
        onClick={() => setSearchOpen((v) => !v)}
      >
        <Search size={16} strokeWidth={1.75} />
        <span>{t('Search', '搜索')}</span>
        <MenuKbd id="app.search" />
      </button>) : null}
      {searchOpen && (
        <ProjectSearch
          rows={rows}
          allSessions={allSessions}
          allSunx={sunxRows}
          schedules={schedules}
          recentArtifacts={recentArtifacts}
          searchActions={searchActions}
          query={query}
          onQuery={setQuery}
          onClose={() => setSearchOpen(false)}
          activeSessionId={menuActiveSessionId}
          runningIds={runningIds}
          journalOfSession={menuJournalOfSession}
          busy={busy}
          isUnseen={isUnseen}
          onAttach={attachJournal}
          onComposeIn={onComposeIn}
          onAttachSunx={attachSunxJournal}
          onOpenSchedule={onOpenSchedule}
          onOpenArtifact={props.onOpenArtifact}
          onOpenSettingsItem={onOpenSettingsItem}
        />
      )}
            {/* 目录视图层(目录树从右侧栏挪入左菜单,参考 ZCode):返回+树复用
          DirectoryTab(会话寻址 tree API,sessionId 由 App ensureSession 落值)。整替滚动区内容 */}
      {dirView !== undefined && dirView !== null && onCloseDirView !== undefined ? (
        <div className="sx-dirview">
          {/* 「去掉项目路径行,下面整体上移」:dirview-root 行整行退役——
              工作区名仍在树头行(tree-head-name,FlUppercase)不失项目上下文 */}
          <div className="sx-dirview-body">
            <DirectoryTab
              /* ProjectMenuConn=收窄接口,App 实传整只 Connection(运行时满足 tree/searchTree 面) */
              conn={conn as unknown as Connection}
              sessionId={dirView.sessionId}
              root={dirView.root}
              locate={dirView.locate}
              openTab={(type, params) => {
                // DirectoryTab 已在有 root 时产出绝对路径;此处原样上交(兼容旧相对入参)
                if (type === 'file' && params !== undefined && typeof params.path === 'string') {
                  onOpenFileFromTree?.(params.path, dirView.root);
                }
              }}
            />
          </div>
        </div>
      ) : (
      <>
      {/* G14.9:单一滚动区装 PROJECTS + RECENTS;footer 贴底;纵向滚动时上下缘渐隐 */}
      <div className="sx-side-scroll" ref={sideScrollRef} onScroll={syncSideScrollFade}>
        {/* 置顶组:「项目」上方,不支持折叠;无钉不渲染(PinnedSection 判空) */}
        {!archiveOpen && (
        // SUNX 分组第一段(「SUNX 放在第一行」+「SUNX分组常驻」):空态「暂无Sunx」
        // 归档层开启时不渲染(归档层整替语义)
        <SunxSection
          rows={sunxRows}
          groups={sunxGroups}
          activeSunxGroupId={props.activeSunxGroupId}
          activeSessionId={menuActiveSessionId}
          runningIds={runningIds}
          journalOfSession={menuJournalOfSession}
          isUnseen={isUnseen}
          busy={busy}
          onAttach={attachSunxFromRow}
          onEditRow={openSessionEdit}
          onArchiveRow={archiveRow}
          onNewGroup={() => setNewGroupOpen(true)}
          onNewSunxInGroup={openNewSunxDialog}
          onOpenGroupChat={props.onOpenSunxGroupChat}
          onOpenArchive={() => {
            setArchiveScope('sunx'); // 归档 Sunx 专域(标题/行过滤随域)
            loadArchived();
            setArchiveOpen(true);
          }}
          hostAddrById={hostAddrById}
          hostStateById={hostStateById}
        />
        )}
        {!archiveOpen && (
        // 通道组(channels Task 13,spec §9.1):SUNX 组邻位(容器域专属组相邻,基础组「项目」之前);
        // 空容器/装载中整块不渲染(组内自守卫);归档层开启不渲染(整替语义同 SUNX 组);
        // 行点击=attachJournal(root, journalId) 直寻址链(行 root=域目录,attach 落在正确的域)
        <ChannelsSection
          rows={channelRows}
          channels={channelCfgs}
          activeSessionId={menuActiveSessionId}
          runningIds={runningIds}
          journalOfSession={menuJournalOfSession}
          isUnseen={isUnseen}
          busy={busy}
          onAttach={attachJournal}
          onEditRow={openSessionEdit}
          onArchiveRow={archiveRow} // 行内归档(项目式布局:通道会话行=项目会话行同款归档链)
          onOpenArchive={() => {
            setArchiveScope('channel'); // 归档通道专域(「和 sunx 一样单独归档」)
            loadArchived();
            setArchiveOpen(true);
          }}
          onOpenSettings={() => onOpenExpose?.()} // 行尾配置图标(通道移到远程控制处):改开远程访问弹窗(通道列在座)——原跳设置通道页已撤
          hostAddrById={hostAddrById}
          hostStateById={hostStateById}
          hostNameById={hostNameById}
        />
        )}
        <PinnedSection
          pins={pins}
          busy={busy}
          activeSessionId={menuActiveSessionId}
          runningIds={runningIds}
          journalOfSession={menuJournalOfSession}
          isUnseen={isUnseen}
          onOpenSession={attachJournal}
          onEditRow={openSessionEdit}
          onUnpin={unpinRow}
          onArchiveRow={archiveRow}
          archivedIds={archivedIds}
          liveJournals={liveJournals}
        />
        <ProjectsSection
          projectsOpen={projectsOpen}
          onToggleProjects={toggleProjects}
          onRemoveWorkspace={removeWorkspace}
          {...(onOpenSettingsItem !== undefined ? { onOpenHostSettings: () => onOpenSettingsItem('remote') } : {})}
          {...(conn.renameWorkspace !== undefined ? { onRenameWorkspace } : {})}
          {...(conn.workspaceRefs !== undefined && conn.deleteWorkspace !== undefined ? { onDeleteWorkspace } : {})}
          onOpenDirectory={onOpenDirectory}
          branchByRoot={branchByRoot}
          onNeedBranch={ensureBranch}
          busy={busy}
          archiveMode={archiveOpen}
          archiveScope={archiveScope} // 归档层标题随域(「归档 Sunx ≠ 归档会话」)
          onExitArchive={exitArchiveView}
          onAddWorkspace={addWorkspaceFromHead}
          rows={rows}
          loadingWorkspaces={rows === null && listError === ''}
          openSlugs={openSlugs}
          showAllBySlug={showAllBySlug}
          onGroupShowMore={groupShowMore}
          sessionsBySlug={sessionsBySlug}
          activeRoot={activeRoot}
          hostAddrById={hostAddrById}
          hostStateById={hostStateById}
          activeSessionId={menuActiveSessionId}
          runningIds={runningIds}
          journalOfSession={menuJournalOfSession}
          isUnseen={isUnseen}
          onToggleGroup={toggleGroup}
          onComposeIn={onComposeIn}
          onAttach={attachJournal}
          onEditRow={openSessionEdit}
          onArchiveRow={archiveRow}
          onOpenArchived={() => {
            setArchiveScope('session'); // 通用归档层(回归会话域)
            openArchivedWithReload();
          }}
          pinnedIds={pinnedIds}
          onPinRow={pinSessionRow}
        />
        {/* 归档层:整替 Projects 列表体+Recents——无独立分组,组头 X 退出 */}
        {archiveOpen ? (
          <ArchiveSection
            rows={archiveRows}
            scope={archiveScope}
            busy={busy}
            onOpenSession={openArchivedRow}
            onUnarchive={unarchiveArchivedRow}
            onDelete={deleteArchivedRow}
            activeSessionId={menuActiveSessionId}
            runningIds={runningIds}
            journalOfSession={menuJournalOfSession}
          />
        ) : (
          <>
            <RecentsSection
              recentsOpen={recentsOpen}
              onToggleRecents={toggleRecents}
              onNewChat={onNewChat}
              recents={recents}
              recentLimit={recentLimit}
              onShowMore={recentsShowMore}
              activeSessionId={menuActiveSessionId}
              runningIds={runningIds}
              journalOfSession={menuJournalOfSession}
              isUnseen={isUnseen}
              busy={busy}
              onAttach={attachJournal}
              onEditRow={openSessionEdit}
              onArchiveRow={archiveRow}
              pinnedIds={pinnedIds}
              onPinRow={pinSessionRow}
              hostAddrById={hostAddrById}
          hostStateById={hostStateById}
            />
          </>
        )}
        {/* 「创建项目」弹窗(公共项目组件 Task B1):组件全局 portal 到 body,挂载点随原 dirOpen
            弹层惯例;conn 缺可选远程面=设备下拉降级仅此电脑(旧桩容忍) */}
        {createOpen && (
          <ProjectCreateDialog
            conn={conn}
            onConfirm={onProjectCreated}
            onCancel={() => setCreateOpen(false)}
            onCreateInChat={() => openCreateInChat('project')}
          />
        )}
        {/* 「重命名项目」弹窗(公共项目组件 Task C2):组头 ⋯→重命名与 ProjectSelect 行菜单同一
            单点弹窗(use-rename-workspace);conn 缺 renameWorkspace=菜单项不渲染,弹窗恒 null */}
        {renameWs.renameDialog}
        {/* 「删除工作区项目」弹窗(use-delete-workspace 单点):组头 ⋯ 与 ProjectSelect 行菜单同一弹窗 */}
        {deleteWs.deleteDialog}
        {/* 「新建 Sunx」创建弹窗(sunx P1 Task 6):组件全局 portal 到 body,挂载点随「创建项目」弹层惯例 */}
        {sunxOpen && (
          <NewSunxDialog
            open
            onClose={() => setSunxOpen(false)}
            conn={conn}
            onOpenSession={openCreatedSunx}
            defaultGroupId={sunxDefaultGroupId}
            onCreateInChat={() => openCreateInChat('sunx')}
          />
        )}
        {/* 侧栏双击编辑:普通会话改名弹窗 */}
        {renameTarget !== null && (
          <SessionRenameDialog
            key={renameTarget.id}
            initialTitle={renameTarget.label}
            busy={renameBusy}
            onCancel={() => {
              if (!renameBusy) setRenameTarget(null);
            }}
            onConfirm={(title) => void confirmRename(title)}
          />
        )}
        {/* 侧栏双击编辑:Sunx 复用创建弹窗编辑态(名称/品性/群组) */}
        {sunxEditTarget !== null && (
          <NewSunxDialog
            open
            edit={{
              sessionId: sunxEditTarget.sessionId,
              name: sunxEditTarget.label,
              ...(sunxEditTarget.root !== undefined && sunxEditTarget.root !== '' ? { root: sunxEditTarget.root } : {}),
              ...(sunxEditTarget.groupId !== undefined && sunxEditTarget.groupId !== '' ? { groupId: sunxEditTarget.groupId } : {}),
            }}
            conn={conn}
            onClose={() => setSunxEditTarget(null)}
            onCreateInChat={() => openCreateInChat('sunx')}
            onEdited={(name) => {
              const target = sunxEditTarget;
              setSunxEditTarget(null);
              refreshAfterEdit();
              window.dispatchEvent(new CustomEvent<SessionRenamedDetail>(SESSION_RENAMED_EVENT, {
                detail: { sessionId: target.sessionId, journalId: target.id, title: name },
              }));
            }}
          />
        )}
        {newGroupOpen && (
          <NewGroupDialog
            open
            conn={conn}
            onClose={() => setNewGroupOpen(false)}
            onCreateInChat={() => openCreateInChat('sunx-group')}
            onCreated={() => { setNewGroupOpen(false); reloadSunxGroups(); window.dispatchEvent(new CustomEvent('sunx-groups-changed')); }}
          />
        )}
      </div>
      </>
      )}
      <footer className="sx-menu-foot">
        {/* 项目 GitHub 入口：落原底栏左侧位（桌面与手机端均显示），点击外开仓库页 */}
        <button
          type="button"
          aria-label="GitHub"
          className="sx-iconbtn sx-github-btn"
          data-tip="GitHub"
          onClick={() => openExternalUrl(PROJECT_HOME_URL)}
        >
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M15 22v-4a4.8 4.8 0 0 0-1-3.5c3 0 6-2 6-5.5.08-1.25-.27-2.48-1-3.5.28-1.15.28-2.35 0-3.5 0 0-1 0-3 1.5-2.64-.5-5.36-.5-8 0C6 2 5 2 5 2c-.3 1.15-.3 2.35 0 3.5A5.403 5.403 0 0 0 4 9c0 3.5 3 5.5 6 5.5-.39.49-.68 1.05-.85 1.65-.17.6-.22 1.23-.15 1.85v4" />
            <path d="M9 18c-4.51 2-5-2-7-2" />
          </svg>
        </button>
        <span className="sx-menu-foot-right">
          {/* 远程访问手机图标（位于设置左侧一个图标身位，手机端自隐；已连接呈绿色线条） */}
          {onOpenExpose !== undefined && props.exposeHidden !== true && (
            <button
              type="button"
              aria-label="open expose"
              className={`sx-iconbtn sx-expose-btn${props.exposeConnected === true ? ' connected' : ''}`}
              data-tip={props.exposeConnected === true ? t('Remote control · Connected', '手机控制 · 已连接') : t('Remote control', '手机控制')}
              onClick={onOpenExpose}
            >
              <Smartphone size={18} strokeWidth={1.75} />
            </button>
          )}
          {onOpenSettings !== undefined && (
            <button
              type="button"
              aria-label="open settings"
              className="sx-iconbtn"
              data-tip={t('Settings', '设置')}
              onClick={onOpenSettings}
            >
              <Settings size={18} strokeWidth={1.75} />
            </button>
          )}
        </span>
      </footer>
    </nav>
  );
}
