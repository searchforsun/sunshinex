import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { MouseEvent as ReactMouseEvent } from 'react';
import type { Connection, ScheduleJobView, SessionRow, SunxGroupRow, SunxTemplateEntry, WorkspaceRow } from '../connection';
import { errText, openExternalUrl } from '../ui-util';
import { swrGet, swrSet } from '../swr-cache';
import { t } from '../i18n';
import { SESSION_ARCHIVE_CHANGED_EVENT } from '../session-events';
import { ArrowLeft, Clock, PanelLeft, Search, Settings, Smartphone, SquarePen } from 'lucide-react';
import { SunxIcon } from '../sunx-icon';
import { DEFAULT_GROUP_ID, groupIdOf } from '../group-contract';
import { ProjectCreateDialog } from '../project-picker/ProjectCreateDialog';
import { workspaceEditSnapshot } from '../project-picker/use-rename-workspace';
import { useRenameWorkspace } from '../project-picker/use-rename-workspace';
import { NewSunxDialog } from '../welcome/NewSunxDialog';
import { NewGroupDialog } from '../welcome/NewGroupDialog';
import { DirectoryTab } from '../tabs/DirectoryTab';
import { NavButtons } from '../NavButtons';
import type { NavControls } from '../nav-history';
import {
  listShallowEqual,
} from './project-menu-util';
import { useMenuSeen } from './use-menu-seen';
import { useMenuSearch } from './use-menu-search';
import { useMenuSunx } from './use-menu-sunx';
import { useMenuChannels } from './use-menu-channels';
import { useMenuArchive, useMenuPins, useMenuRecentsDisplay } from './use-menu-sections';
import { ProjectSearch } from './project-menu-search';
import { ProjectsSection } from './project-menu-projects';
import { RecentsSection } from './project-menu-recents';
import { SunxSection } from './project-menu-sunx';
import { ChannelsSection } from './project-menu-channels';
import { CHANNELS_CHANGED_EVENT } from '../channel-platforms';
import { ArchiveSection } from './archive-group';
import { PinnedSection } from './pinned-section';
import type { PinEntry } from './pin-store';
import type { SearchAction } from '../search-actions';
import { onShortcut } from '../shortcuts/dispatch';
import { useShortcutKeys } from '../shortcuts/store';
import { comboParts } from '../shortcuts/registry';
import type { ShortcutId } from '../shortcuts/registry';


/** 手机档鉴权完成事件（2026-12-01 连接过程门）：App 门内同步步派发——本组件监听整组重拉左栏
 *  数据（?tk= 进入期挂载首拉抢在 cookie 落定前 401 的自愈缝；字符串常量导出供 App 同名派发，
 *  两面同源单一出处） */
export const AUTH_RESTORED_EVENT = 'sx-auth-restored';


/**
 * 左栏项目分组菜单(G8a-T4,spec §1):Home 页职能内化——工作区=项目组,一项目一工作区。
 * 组列表(GET /workspaces):组头(chevron+Folder+slug+会话数)点击展开惰拉 GET /sessions?root=
 * (slug 守卫照搬 Home——openSlugRef 过期应答丢弃);root 缺场历史组禁用不可展开;组内「+」
 * 回欢迎页预选该项目(审批模式由欢迎页选择器承载,G10-C16);会话行 Attach 两步(newSession 装配壳
 * → attach 播种)→ onOpenSession(sessionId, root)。Projects 分区头「+」开「创建项目」弹窗(公共项目组件 Task B1,2026-12-06——设备下拉/源文件夹三臂/create+rename 补链全在弹窗内,原原生文件选择器直选面退役);品牌行查找钮开项目/会话搜索面板 + 30s 定时自动刷新(G10-C13);
 * Home 的 modal-overlay 结构原样)。连接态显示退役(G10:一体本地,无连接语义可显)。
 * activeRoot 组自动展开(T5 App 壳传当前活动工作区;自动加开自己,不关其他已开组)。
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
  /** GET /sunx/groups（2026-11-26 群组规格）：群列表（默认群/成员数/lastMessageAt）；
   *  旧测试桩缺名=降级平铺（合成默认群，不阻塞既有侧栏） */
  sunxGroups?(): Promise<SunxGroupRow[]>;
  /** POST /sunx/groups（新群组弹窗/创建弹窗行内新建）：旧测试桩缺名=入口不渲染 */
  createSunxGroup?(name: string): Promise<{ ok: true; group: { id: string; name: string } }>;
  /** GET /channels/sessions(2026-11-21 channels Task 13):通道域容器全域枚举——侧栏「通道」
   *  组数据源(可选声明同 schedules? 先例:旧测试桩缺名=组不渲染,App 实传整只 Connection) */
  channelSessions?(): Promise<SessionRow[]>;
  /** GET /settings/channels(channels Task 12):通道配置读面——平台图标按 SessionRow.channel 反查 */
  settingsChannels?(): Promise<{ channels: import('../connection-api').ChannelConfigMsg[]; warnings: string[] }>;
  /** GET /schedules(2026-11-21 搜索分类扩展):定时任务清单供聚合搜索按类型检索;
   *  旧桩缺名=不出「定时任务」分类(App 传整只 Connection 运行时满足) */
  schedules?(): Promise<{ jobs: ScheduleJobView[] }>;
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
  /** 工作区显示名别名(2026-12-06 rename 面;创建项目弹窗非 basename 名补链)。可选(旧测试桩缺名
   *  =弹窗内跳过补链;App 实传整只 Connection 运行时满足) */
  renameWorkspace?(slug: string, name: string): Promise<{ ok: true }>;
  /** 远程主机清单/目录浏览/SSH 表单写面(公共项目组件 Task B1 创建项目弹窗设备下拉;可选声明同
   *  schedules 先例:旧测试桩缺名=设备下拉坍缩为仅此电脑,App 实传整只 Connection 运行时满足) */
  remoteHosts?(): Promise<import('../connection-types').RemoteHost[]>;
  remoteDirpicker?(host: string, path?: string): Promise<{ path: string; parent: string; dirs: string[] }>;
  remoteHostCreate?(input: import('../connection-types').RemoteHostInput): Promise<{ ok: true; host: import('../connection-types').RemoteHost }>;
  remoteHostTest?(id: string): Promise<{ ok: true; state: 'ready' }>;
  /** 移除工作区(2026-10-23):仅摘出侧栏,数据保留;重新 create 即原地加回 */
  hideWorkspace(slug: string, deleteSessions?: boolean): Promise<void>;
  /** 项目引用面(2026-12-08 用户裁定「删除项目弹窗提示相关的 sunx 和通道名称,否则阻断」;
   *  ProjectSelect 行菜单删除项数据源;缺席=删除项降级隐藏) */
  workspaceRefs?(slug: string): Promise<{ sessions: { count: number; items: Array<{ title: string; kind: string; parent: string; platform: string }> }; channels: Array<{ name: string; platform: string }> }>;
  /** 2026-10-24 用户裁定:会话行 hover tooltip 分支信息(source=gitBranches.current) */
  gitBranches(root: string): Promise<{ current: string; branches: string[] }>;
  /** attach:daemon 可能收编同 journal 在座会话(运行中刷新恢复)——返回**实际** sessionId */
  attach(sessionId: string, journalId: string): Promise<{ sessionId: string; root: string; kind?: string }>;
  /** GET /session/:id/charter(sunx P2 Task 7 读面):当前品性全文+rev——CharterDialog 预填数据源 */
  sessionCharter(id: string): Promise<{ text: string | null; charterRev: number }>;
  /** POST /session/:id/charter {text}(sunx P2 Task 7 封装):品性全文替换——成功回新 rev */
  editCharter(id: string, text: string): Promise<{ ok: true; charterRev: number }>;
  /** POST /session/:id/rename {title}(sunx 改名):显示名+尾追同步(daemon 侧) */
  renameSession(id: string, title: string): Promise<{ ok: true; title: string }>;
  /** T6 归档/撤销(Connection 结构化子集):侧栏行归档钮落库面(归档行由服务端列表滤除) */
  archiveSession(id: string, archived: boolean): Promise<void>;
  /** 置顶档(2026-10-21 GUI 专属,GET/PUT /app/pins;userConfigDir/gui/pins.json)。kind=sunx 形态
   *  快照(sunx P2 Task 7 徽标透传;服务端 PUT 同键闭合透传,老钉缺省) */
  appPins(): Promise<{ pins: Array<{ id: string; root: string; title?: string; updatedAt?: number; kind?: string }> }>;
  saveAppPins(pins: Array<{ id: string; root: string; title?: string; updatedAt?: number; kind?: string }>): Promise<void>;
  /** 已读档(2026-10-23,GET/PUT /app/seen;userConfigDir/gui/seen.json,已读/未读态落底层) */
  appSeen(): Promise<{ seen: Record<string, number> }>;
  saveAppSeen(seen: Record<string, number>): Promise<void>;
  /** config-changed 帧订阅(2026-11-11 用户实测「输入框添加项目,左侧菜单不同步」根修):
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
  /** G14.16 标题统一流联动:rename 落盘后 App bump——变化即重拉 recentSessions(侧栏即时同名) */
  readonly recentVersion?: number;
  /** 置顶档单源(2026-11-07 置顶卡顿根修:状态上提 App,顶栏/侧栏共享乐观态,点击零往返) */
  readonly pins?: PinEntry[];
  readonly persistPins?: (next: PinEntry[]) => void;
  /** G14.52 活动会话运行态(App 本地权威,model-start 置位/done·error 复位):圆点亮熄以此为准 */
  readonly runningIds?: ReadonlySet<string>;
  readonly onOpenSession: (sessionId: string, root: string, journalId?: string, kind?: string) => void;
  /** 本运行已打开会话直达(2026-11-18 冷进入提速):命中=App 侧直接复用在座运行时打开(零
   *  newSession/attach 往返——实测 attach 198ms);未命中返回 false 走既有两步链 */
  readonly onOpenLiveSeat?: (journalId: string) => boolean;
  /** 冷开过渡面(2026-12-02 用户反馈「切换会话 3-5s,航向卡了,先切会话再加载」):未命中在座表时
   *  先发本回调(宿主关抽屉+主区盖平滑面),attach 后台落定由 onOpenSession 接位;失败发
   *  onOpenFailed(宿主清面+toast——抽屉已收,行内错误不可见)。可选=独立测试装配零破坏 */
  readonly onOpenPending?: (journalId: string, root: string) => void;
  readonly onOpenFailed?: (err: unknown) => void;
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
  /** 定时任务主区页(2026-11-20):入口在「新建 Sunx」下方(可选——未配时钮不渲染) */
  readonly onOpenSchedules?: () => void;
  /** 定时任务搜索跳转(2026-11-21):开任务页并定位到指定任务卡;未配时搜索不出该分类 */
  readonly onOpenSchedule?: (id: string) => void;
  /** 设置项搜索跳转(2026-11-21):开设置面板并滚到行锚;未配时搜索不出设置分类 */
  readonly onOpenSettingsItem?: (pane: string, row?: string) => void;
  /** 操作类快捷项(宿主注入:菜单/页面动作从搜索框直达) */
  readonly searchActions?: readonly SearchAction[];
  /** 「New chat」:回欢迎页开新对话(G10-C16) */
  readonly onNewChat: () => void;
  /** 项目行「+」:回欢迎页并预选该项目(G10-C16;审批模式由欢迎页选择器承载,旧 auto/manual 直进面退役) */
  readonly onComposeIn: (root: string) => void;
  /** 组头目录钮(2026-10-23 用户裁定):开当前会话/项目第一会话的目录页签(宿主解析会话+开页签) */
  readonly onOpenDirectory: (root: string) => void;
  /** 群聊页（2026-11-26 群组规格）：当前打开的群（群行高亮）+ 群行「进入群聊」入口 */
  readonly activeSunxGroupId?: string;
  readonly onOpenSunxGroupChat?: (groupId: string) => void;
  /** 2026-10-27 用户裁定:目录树入左菜单视图层——App 持状态(openProjectDirectory 落值),
   *  视图=返回+DirectoryTab 复用;文件行点击经 onOpenFileFromTree 开右侧文件标签 */
  /** locate=相对目录(posix /),打开后 DirectoryTab 逐层展开定位 */
  readonly dirView?: { readonly root: string; readonly sessionId: string; readonly locate?: string } | null;
  readonly onCloseDirView?: () => void;
  readonly onOpenFileFromTree?: (path: string, root: string) => void;
  /** 2026-10-24 用户裁定:菜单头收起钮(PanelLeft,搜索钮右侧)=宿主收起菜单(抽屉/关闭态由宿主管) */
  readonly onCollapse?: () => void;
  /** 2026-10-25 应用级导航(前进/后退)控制面(全局史):菜单开着时钮对驻菜单头(用户裁定——
   *  菜单存在=菜单里承载,收起才回落顶栏/欢迎浮出簇);缺省不渲染(独立装配面免配) */
  readonly nav?: NavControls;
  /** 收起过渡中(2026-11-18 用户裁定「展开和关闭要平滑」):宿主在关闭后保留挂载 200ms,根节点挂
   *  sx-closing 把宽度收到 0 让过渡跑完再卸载;打开时由 sx-panel-in keyframe 入场 */
  readonly closing?: boolean;
  /** 左栏是否处于浮窗抽屉态：打开新建 Sunx / 新建群组 / 搜索等弹窗时立即隐藏左浮窗，关闭弹窗后收起抽屉 */
  readonly floating?: boolean;
}

/** 相对时间:G8e-T2 抽共享 ui-util(与 SettingsForm 同款逻辑本地复制收敛) */

/** runningIds 缺省空集(2026-11-16 流畅轮:模块级单例——内联 `new Set()` 每渲染换身份击穿 memo 分区) */
const EMPTY_RUNNING: ReadonlySet<string> = new Set();

/** 项目主页外开地址（菜单底栏 GitHub 图标单点；仓库迁移只改此处） */
const PROJECT_HOME_URL = 'https://github.com/searchforsun/sunshinex';

/** 菜单动作键位角标(2026-11-25 快捷键注册表轮):注册表生效档渲染(用户改键即时跟随;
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
  const { conn, activeSessionId, activeRoot, onOpenSession, onOpenSettings, onOpenExpose, onOpenSchedules, onOpenSchedule, onOpenSettingsItem, onNewChat, onComposeIn, onOpenDirectory, dirView, onCloseDirView, onOpenFileFromTree, onOpenLiveSeat, onOpenPending, onOpenFailed } = props;
  const recentVersion = props.recentVersion ?? 0;
  const pins = props.pins ?? [];
  const persistPins = props.persistPins ?? ((): void => undefined);
  const runningIds = props.runningIds ?? EMPTY_RUNNING;
  const [rows, setRows] = useState<WorkspaceRow[] | null>(() => swrGet<WorkspaceRow[]>(conn, 'menu:workspaces') ?? null);
  /** 2026-10-24 用户裁定:会话行 hover tooltip 附分支信息(如 dev1)——按工作区 root 拉 gitBranches
   *  current 缓存(失败落 '' 防重试风暴);ProjectsSection 消费 */
  const [branchByRoot, setBranchByRoot] = useState<Record<string, string>>(() => swrGet<Record<string, string>>(conn, 'menu:branchByRoot') ?? {});
  /** 远程设备地址映射(hostId→{label 主机显示名, addr 档案 host 串 user@hostname/ip};公共项目组件
   *  C3,2026-12-06 用户裁定「会话 hover 加所属设备信息 ip 用户」):loadWorkspaces 每轮随行,挂
   *  Sections hover 设备行;缺席键=设备行只显主机名/通用标 */
  const [hostAddrById, setHostAddrById] = useState<Record<string, string>>(() => swrGet<Record<string, string>>(conn, 'menu:hostAddrById') ?? {});
  /** 主机连接状态 join(2026-12-07 用户裁定「hover 信息也显示连接状态」):hostId→池观测态,SWR 同族键 */
  const [hostStateById, setHostStateById] = useState<Record<string, 'ready' | 'idle' | 'connecting' | 'error'>>(() => swrGet<Record<string, 'ready' | 'idle' | 'connecting' | 'error'>>(conn, 'menu:hostStateById') ?? {});
  /** 主机显示名映射(2026-12-10 通道行 hover 设备行用:通道会话行无 WorkspaceRow.hostName,
   *  按 root 拆出的 hostId 查档名——与项目行「云+主机名」同语言) */
  const [hostNameById, setHostNameById] = useState<Record<string, string>>(() => swrGet<Record<string, string>>(conn, 'menu:hostNameById') ?? {});
  /** 分支缓存镜像 ref(2026-11-07 用户实测「置顶/归档卡+Failed to fetch」根修):state 值原在
   *  loadWorkspaces 闭包与 effect deps 双现——每个分支应答都重跑全部加载请求=请求风暴,daemon
   *  忙时(会话运行中)同源 fetch 被重置=「Failed to fetch」+动作假卡。ref 直读即只拉一次 */
  const branchByRootRef = useRef(branchByRoot);
  branchByRootRef.current = branchByRoot;
  /** Recents 扁平最近会话(G10-C2;跨工作区,daemon 聚合) */
  const [recents, setRecents] = useState<Array<SessionRow & { root: string; slug: string }> | null>(
    () => swrGet<Array<SessionRow & { root: string; slug: string }>>(conn, 'menu:recents') ?? null,
  );
  /** 最近显形簇(开合/逐步显形)收口 use-menu-sections(D62 批J) */
  const { recentsOpen, recentLimit, toggleRecents, recentsShowMore, recentsCollapse } = useMenuRecentsDisplay(recents);
  const [listError, setListError] = useState('');
  /** 「创建项目」弹窗(公共项目组件 Task B1,2026-12-06):「添加工作区」入口公共化——原 G14.51
   *  两段式 DirPicker 直选面退役(浏览器态目录浏览并入弹窗内嵌浏览面板, DirPicker 本体暂留
   *  NewSunxDialog/欢迎页/ScheduleConfig 消费点,归下任务「组件二」收敛) */
  const [createOpen, setCreateOpen] = useState(false);
  /** 「新建 Sunx」弹窗(sunx P1 Task 6;2026-11-15 用户实测反馈「怎么没有对应入口」:入口提为
   *  顶部快捷区行——与「新对话」主钮真同级(RECENTS 头簇的小钮用户看不见);成功后不走欢迎页,
   *  直接 openSession 打开新会话) */
  const [sunxOpen, setSunxOpen] = useState(false);
  /** 「新建群组」弹窗（SUNX 组头） */
  const [newGroupOpen, setNewGroupOpen] = useState(false);
  /** 从群行新 Sunx 进入时预填的群；顶部快捷区/总览页=undefined（默认群） */
  const [sunxDefaultGroupId, setSunxDefaultGroupId] = useState<string | undefined>(undefined);
  /** 展开中的组 slug 集(2026-11-18 用户裁定「左侧打开项目菜单,不要自动关闭另一个项目的」):
   *  多组可同开——旧单 openSlug 是手风琴语义(开一组=收上一组)。集合同步进 ref:惰拉应答守卫/
   *  30s 聚焦刷新/归档重拉都在异步回调里读现值 */
  const [openSlugs, setOpenSlugs] = useState<ReadonlySet<string>>(() => swrGet<ReadonlySet<string>>(conn, 'menu:openSlugs') ?? new Set());
  const openSlugsRef = useRef<ReadonlySet<string>>(openSlugs);
  openSlugsRef.current = openSlugs;
  /** 组会话行/「显示更多」按 slug 分桶:各组独立惰拉、独立放开。拉取失败静默降级
   *  (2026-12-07 用户裁定「经常爆出 Fail fetch 不应该显示」:30s 轮询/run bump 高频重拉下,
   *  daemon 忙时网络抖动 err.message 直上屏=导航面间歇爆错;对齐 recents/remoteHosts 静默先例,
   *  SWR 旧数据保留,下轮重拉自愈) */
  const [sessionsBySlug, setSessionsBySlug] = useState<Record<string, SessionRow[] | null>>(
    () => swrGet<Record<string, SessionRow[] | null>>(conn, 'menu:sessionsBySlug') ?? {},
  );
  /** attach/组内新建/添加工作区在途(按钮禁用防双发) */
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState('');
  /** 组内「+」的 mode 弹层挂哪组(slug;null = 收) */
  /** 分区折叠(G10-C18):PROJECTS/RECENTS 分区头可折叠(平滑过渡) */
  const [projectsOpen, setProjectsOpen] = useState(true);
  // G14.2xx 组内会话默认收窄(2026-11-18 多组同开):「显示更多」按组独立(slug → 全量),
  // 收起该组即复位;旧单布尔是全侧栏一份,多组同开下会互相串档
  const [showAllBySlug, setShowAllBySlug] = useState<Record<string, boolean>>({});
  /** 查找面板簇(开合/查询词/聚合会话集/定时任务)收口 use-menu-search(D62 批J) */
  const { searchOpen, setSearchOpen, allSessions, schedules, query, setQuery } = useMenuSearch(conn, rows);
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

  const loadWorkspaces = useCallback((): void => {
    // 设备地址 join(C3):remoteHosts 与工作区清单同轮刷新;SWR 缓存键面 menu:hostAddrById 同族
    conn.remoteHosts?.().then(
      (list) => {
        const map: Record<string, string> = {};
        const states: Record<string, 'ready' | 'idle' | 'connecting' | 'error'> = {};
        const names: Record<string, string> = {};
        for (const h of list) {
          map[h.id] = h.host;
          states[h.id] = h.state;
          names[h.id] = h.name;
        }
        setHostNameById((prev) => {
          const next = { ...prev, ...names };
          swrSet<Record<string, string>>(conn, 'menu:hostNameById', next);
          return next;
        });
        setHostAddrById((prev) => {
          const next = { ...prev, ...map };
          swrSet<Record<string, string>>(conn, 'menu:hostAddrById', next);
          return Object.keys(next).length === Object.keys(prev).length && next === prev ? prev : next;
        });
        setHostStateById((prev) => {
          const next = { ...prev, ...states };
          swrSet<Record<string, 'ready' | 'idle' | 'connecting' | 'error'>>(conn, 'menu:hostStateById', next);
          return next === prev ? prev : next;
        });
      },
      () => undefined, // 静默:设备行降级主机名/通用标
    );
    conn.workspaces().then(
      (list) => {
        // 2026-11-16 流畅轮:浅等守卫——30s 轮询/聚焦刷新内容未变时保旧引用,下游 memo 分区零重渲
        setRows((prev) => (listShallowEqual(prev, list) ? prev : list));
        setListError('');
        // 分支缓存补拉:每个未缓存的 root 一次(缓存守卫防风暴;失败落空串标记已试)
        for (const w of list) {
          const rt = w.root;
          if (!rt || branchByRootRef.current[rt] !== undefined) continue;
          conn.gitBranches(rt).then(
            (r) => { if (r.current) setBranchByRoot((m) => (m[rt] === undefined ? { ...m, [rt]: r.current } : m)); },
            () => setBranchByRoot((m) => ({ ...m, [rt]: '' })),
          );
        }
      },
      (err: unknown) => setListError(err instanceof Error ? err.message : String(err)),
    );
    conn.recentSessions().then(
      (list) => setRecents((prev) => (listShallowEqual(prev, list) ? prev : list)), // Recents 静默降级:空列表即可用
      () => setRecents([]),
    );
  }, [conn]);

  /** 归档区簇(开合/聚合行/装载)收口 use-menu-sections(D62 批J) */
  const { archiveOpen, setArchiveOpen, archivedRows, loadArchived, openArchivedWithReload, exitArchiveView } = useMenuArchive(conn);
  /** 归档层作用域(2026-11-16 用户裁定「归档 Sunx 不能和归档会话混为一谈」;2026-11-22 用户裁定
   *  「通道归档和 sunx 一样单独归档,不和普通会话一起」):SUNX 组头入口='sunx' 专域(标题「归档
   *  Sunx」+行只显 sunx);通道组头入口='channel' 专域(「归档通道」+行只显 channel);项目组头
   *  入口='session'(原通用层,sunx/channel 行滤除) */
  const [archiveScope, setArchiveScope] = useState<'session' | 'sunx' | 'channel'>('session');
  /** SUNX 组行集(域枚举拉取收口 use-menu-sunx,D62 批J) */
  /** SUNX 组即时重拉触发(2026-11-16 用户实测「创建后没有立刻显示到 SUNX 下」):新建成功链
   *  setSunxReload——workspaces 未变(rows 保引用)时既有驱动点全不触发,nonce 即时缝兜底 */
  const [sunxReload, setSunxReload] = useState(0);
  const sunxRows = useMenuSunx(conn, rows, sunxReload);
  /** 群列表（2026-11-26 群组规格）：与 SUNX 行集同源刷新；旧 daemon 404/缺名=[]（渲染面合成默认群） */
  const [sunxGroups, setSunxGroups] = useState<SunxGroupRow[] | null>(
    () => swrGet<SunxGroupRow[]>(conn, 'menu:sunxGroups') ?? null,
  );
  /** SWR 写回单点：菜单抽屉关闭即卸载，重新划开时首帧直显上次数据零「加载工作区…」闪烁，
   *  挂载后照常后台静默刷新保持实时性 */
  useEffect(() => { if (rows !== null) swrSet(conn, 'menu:workspaces', rows); }, [conn, rows]);
  useEffect(() => { if (recents !== null) swrSet(conn, 'menu:recents', recents); }, [conn, recents]);
  useEffect(() => { if (sunxGroups !== null) swrSet(conn, 'menu:sunxGroups', sunxGroups); }, [conn, sunxGroups]);
  useEffect(() => { swrSet(conn, 'menu:branchByRoot', branchByRoot); }, [conn, branchByRoot]);
  useEffect(() => { swrSet(conn, 'menu:openSlugs', openSlugs); }, [conn, openSlugs]);
  useEffect(() => { swrSet(conn, 'menu:sessionsBySlug', sessionsBySlug); }, [conn, sessionsBySlug]);
  const [sunxGroupsReload, setSunxGroupsReload] = useState(0);
  useEffect(() => {
    if (conn.sunxGroups === undefined) {
      setSunxGroups([]);
      return;
    }
    let alive = true;
    conn.sunxGroups().then(
      (g) => { if (alive) setSunxGroups(g); },
      () => { if (alive) setSunxGroups([]); },
    );
    return () => { alive = false; };
  }, [conn, sunxReload, sunxGroupsReload]);
  useEffect(() => {
    const bump = (): void => {
      setSunxGroupsReload((v) => v + 1);
      setSunxReload((v) => v + 1);
    };
    window.addEventListener('sunx-groups-changed', bump);
    return () => window.removeEventListener('sunx-groups-changed', bump);
  }, []);
  /** 「通道」组行集(channels Task 13,spec §9.1;域枚举拉取收口 use-menu-channels):空容器=组整块不渲染(组内自守卫);
   *  recentVersion+channelReload 作重拉 nonce(2026-11-22 根修:通道会话 IM 侧外来创建,rows 引用不动它——run 起跑
   *  bump/归档动作链 bump 即时重拉,内置 30s tick 兜底) */
  const [channelReload, setChannelReload] = useState(0);
  const { rows: channelRows, cfgs: channelCfgs } = useMenuChannels(conn, rows, recentVersion + channelReload);
  /** 手机档鉴权完成整组重拉（2026-12-01 连接过程门）：?tk= 进入期本组件挂载即拉，抢在 exchange
   *  cookie 落定前全部 401——分组/最近会话/SUNX/通道全空且无人重试（30s 轮询才自愈，用户见
   *  「左栏还是 401」）。App 门内同步步派发 AUTH_RESTORED_EVENT，此处整组重拉（loadWorkspaces
   *  同入口=30s 轮询路径；sunx/群/通道经各自 reload nonce 即时缝；事件驱动免新 prop 穿 memo 壳） */
  useEffect(() => {
    const onAuthRestored = (): void => {
      loadWorkspaces();
      loadSeen();
      loadArchived();
      setSunxReload((v) => v + 1);
      setSunxGroupsReload((v) => v + 1);
      setChannelReload((v) => v + 1);
    };
    window.addEventListener(AUTH_RESTORED_EVENT, onAuthRestored);
    return () => window.removeEventListener(AUTH_RESTORED_EVENT, onAuthRestored);
  }, [loadWorkspaces, loadSeen, loadArchived]);
  // G14.2xx 名称截断隐现(chrome 同形,同标签条):项目名/会话名溢出打 data-cut=右缘渐隐,无省略号。
  // RO 盯滚动容器(拖栏宽度变化即重测)。2026-11-16 流畅轮:补数据依赖(原无 deps=每次渲染全量
  // DOM 扫描+重建 RO,App 壳高频态即触发);数据引用不变时零扫描,宽变仍由 RO 兜底。
  // 块置于全部数据声明之后(deps 求值需引用在座)
  const sideScrollRef = useRef<HTMLDivElement>(null);
  const markSideCut = useCallback((): void => {
    const root = sideScrollRef.current;
    if (root === null) return;
    for (const el of root.querySelectorAll<HTMLElement>('.sx-ws-name, .session-summary')) {
      if (el.scrollWidth > el.clientWidth + 1) el.setAttribute('data-cut', '');
      else el.removeAttribute('data-cut');
    }
  }, []);
  useLayoutEffect(() => {
    markSideCut();
    const el = sideScrollRef.current;
    if (el === null) return;
    const ro = new ResizeObserver(markSideCut);
    ro.observe(el);
    return () => ro.disconnect();
  }, [markSideCut, rows, openSessions, recents, sunxRows, channelRows, archivedRows, pins, openSlugs, showAllBySlug, recentLimit, projectsOpen, archiveOpen, searchOpen]);



  useEffect(() => {
    loadWorkspaces();
    loadArchived(); // 2026-10-23 置顶组滤除已归档钉:归档集与钉档同拍重拉
    loadSeen(); // 2026-10-23 已读/未读态落底层:与钉档同拍重拉(顶栏标记为未读经 recentVersion bump 驱动)
  }, [loadWorkspaces, loadArchived, loadSeen, recentVersion]); // G14.52:run 起跑经 App recentVersion bump 驱动刷新(liveSessionId 圆点跟手);branchByRoot 走 ref(风暴根修)

  /** config-changed 回源(2026-11-11):他面(欢迎页输入框「添加工作区项目…」/他窗)创建/登记工作区后
   *  daemon afterCreate 广播帧——300ms 合帧防抖(skills 等高频帧幂等 GET)静默重拉组列表,新项目
   *  免切页即显。conn 缺 onConfigChanged(旧测试桩)不订阅 */
  useEffect(() => {
    if (typeof conn.onConfigChanged !== 'function') return;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const off = conn.onConfigChanged(() => {
      if (timer !== null) return;
      timer = setTimeout(() => {
        timer = null;
        loadWorkspaces();
      }, 300);
    });
    return () => {
      off();
      if (timer !== null) clearTimeout(timer);
    };
  }, [conn, loadWorkspaces]);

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

  /** 移除工作区(2026-10-23):conn.hideWorkspace 落库后刷新清单;若它正展开即收(多组同开只收自己)。
   *  数据保留——重新「添加工作区」即原地加回。2026-12-08 用户裁定「移除弹窗二选」:
   *  deleteSessions=true 连带清该项目全部会话档(可重加,会话数据已清) */
  const removeWorkspace = useCallback((slug: string, deleteSessions?: boolean): void => {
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
      (err: unknown) => setActionError(errText(err)),
    );
  }, [conn, loadWorkspaces, setGroupOpen]);

  /** 拉指定组的会话列表(slug 守卫):应答到达时该组已收起/已移除则丢弃(慢应答竞态收口) */
  const loadSessions = useCallback(
    (root: string, slug: string): void => {
      conn.sessionsOf(root).then(
        (list) => {
          if (!openSlugsRef.current.has(slug)) return;
          // 2026-11-16 流畅轮:浅等守卫(同 loadWorkspaces——recentVersion bump/30s 重拉内容未变零重渲)
          setSessionsBySlug((prev) => {
            const before = prev[slug];
            if (before !== undefined && before !== null && listShallowEqual(before, list)) return prev;
            return { ...prev, [slug]: list };
          });
          // 树会话行分支缓存补拉(2026-11-11):隔离会话 sr.root=工作树路径,悬浮卡分支按真根取
          for (const r of list) {
            const rt = r.root;
            if (rt === undefined || rt === '' || branchByRootRef.current[rt] !== undefined) continue;
            conn.gitBranches(rt).then(
              (b) => { if (b.current) setBranchByRoot((m) => (m[rt] === undefined ? { ...m, [rt]: b.current } : m)); },
              () => setBranchByRoot((m) => ({ ...m, [rt]: '' })),
            );
          }
        },
        () => undefined, // 静默:导航面错误行退役(2026-12-07 用户裁定),SWR 旧数据保留,下轮重拉自愈
      );
    },
    [conn],
  );

  /** 展开组:展开即惰拉 sessionsOf(root);多组可同开(2026-11-18 用户裁定——不再收上一组) */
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

  /** 归档联动即时缝(2026-11-24 用户实测「顶栏归档后没有和菜单中按钮一样生效」):归档发起面
   *  不止侧栏行(会话顶栏 ⋯ 归档 Sunx/归档会话等)——archiveSession 落库成功即广播
   *  SESSION_ARCHIVE_CHANGED_EVENT,此处对齐 archiveRow 的重拉链:域枚举 nonce(sunx/channel
   *  行集与 rows 解耦,浅等守卫下 bumpRecent 的 loadWorkspaces 内容未变不换引用=域组/归档层
   *  恒旧)+已开组会话行回位。与行内归档链的显式重拉双走幂等(重复拉取内容未变保旧引用) */
  useEffect(() => {
    const onArchiveChanged = (): void => {
      loadArchived();
      reloadOpenGroups();
      setChannelReload((v) => v + 1);
      setSunxReload((v) => v + 1);
    };
    window.addEventListener(SESSION_ARCHIVE_CHANGED_EVENT, onArchiveChanged);
    return () => window.removeEventListener(SESSION_ARCHIVE_CHANGED_EVENT, onArchiveChanged);
  }, [loadArchived, reloadOpenGroups]);
  useEffect(() => {
    // 通道变更信号(2026-11-25 用户裁定「删除后要立即隐藏对应的通道显示」):设置页删除/保存
    // 成功即广播,此处 bump 通道域枚举 nonce——通道组立即重拉(容器域已删/配置已改双源即时)
    const onChannelsChanged = (): void => setChannelReload((v) => v + 1);
    window.addEventListener(CHANNELS_CHANGED_EVENT, onChannelsChanged);
    return () => window.removeEventListener(CHANNELS_CHANGED_EVENT, onChannelsChanged);
  }, []);




  // 30s 定时自动刷新(G10-C13)+ 窗口聚焦刷新(G14.9:回窗即见最新会话列表)。
  // 2026-10-23:展开组会话行同拍重拉——后台会话收束后 liveSessionId 卡旧列表即「已完成仍在转圈」
  // (workspaces 只刷计数/recents,组行本不在此列;他端/他页起落的运行态 30s/聚焦自愈)
  const refreshExpandedGroupRef = useRef<() => void>(() => undefined);
  refreshExpandedGroupRef.current = reloadOpenGroups;
  useEffect(() => {
    const tick = (): void => {
      loadWorkspaces();
      refreshExpandedGroupRef.current();
    };
    const timer = setInterval(() => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return; // 切后台/熄屏停轮询，回到前台由 focus/visibilitychange 补刷
      tick();
    }, 30_000);
    const onFocus = (): void => tick();
    const onVisible = (): void => {
      if (document.visibilityState === 'visible') tick();
    };
    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      clearInterval(timer);
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [loadWorkspaces]);



  /** Attach 两步(daemon 形态对齐,Home 照搬):newSession(root) 装配壳 → attach(sessionId,
   *  journalId) 播种恢复 → onOpenSession(sessionId, root);失败行内报错,busy 防双发。
   *  2026-11-16 流畅轮:useCallback+busyRef(memo 分区判等面;busy 读 ref 免依赖抖动) */
  const busyRef = useRef(busy);
  busyRef.current = busy;
  const attachJournal = useCallback((root: string, journalId: string, journalUpdatedAt?: number): void => {
    if (busyRef.current) return;
    // 2026-11-18 直达快路径:本运行已打开过的会话(daemon 在座、运行时 id 有效)直接复用——省
    // newSession+attach 两次往返(实测 attach 198ms,是冷进入「卡一下才到」的主延迟)
    if (onOpenLiveSeat?.(journalId) === true) {
      markSeen(journalId, journalUpdatedAt ?? Date.now());
      loadWorkspaces();
      return;
    }
    setBusy(true);
    setActionError('');
    onOpenPending?.(journalId, root); // 冷开过渡面:先切会话面(关抽屉+主区 loading),attach 后台走
    conn
      .newSession(root)
      .then(({ sessionId }) => conn.attach(sessionId, journalId).then((r) => ({ sid: r.sessionId, root: r.root || root, kind: r.kind }))) // G14.2xx daemon 可能收编在座会话,以返回 id 为准;root 同取真根(树会话重挂),缺省回退行根(旧 daemon/应答缺 root 不落 undefined=渲染崩)
      .then(
        ({ sid: sessionId, root: realRoot, kind }) => {
          setBusy(false);
          markSeen(journalId, journalUpdatedAt ?? Date.now());
          markJournal(sessionId, journalId);
          onOpenSession(sessionId, realRoot, journalId, kind); // journalId=滚动位存档稳定键;root=attach 归位真根;kind=应答形态(2026-11-17 首帧欢迎面)
          loadWorkspaces(); // 点会话即刷新(G10-C13:计数/最近区即时更新)
        },
        (err: unknown) => {
          setBusy(false);
          setActionError(err instanceof Error ? err.message : String(err));
          onOpenFailed?.(err); // 抽屉已收,行内错误不可见:清过渡面+宿主 toast 上屏
        },
      );
  }, [conn, markSeen, markJournal, onOpenSession, loadWorkspaces, onOpenLiveSeat, onOpenPending, onOpenFailed]);
  /** SUNX 条目点击链（sunx P3 Task 3 数据源改向）：attachSunx(journalId) 直寻址重开——域定位/
   *  壳铸造/attach 全链在 daemon 单点（不再 newSession(root)+attach 两步）。busy 防双发/已读压戳/
   *  journal 映射回填/onOpenSession 下发与 attachJournal 同拍；root 取应答真根（域旁车 meta.root） */
  const attachSunxJournal = useCallback((journalId: string, journalUpdatedAt?: number): void => {
    if (busyRef.current) return;
    setBusy(true);
    setActionError('');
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
        setActionError(errText(err));
        onOpenFailed?.(err); // 同 attachJournal:抽屉已收,失败上抛宿主清面+toast
      });
  }, [conn, markSeen, markJournal, onOpenSession, loadWorkspaces, onOpenLiveSeat, onOpenPending, onOpenFailed]);
  /** T6 行内归档(确认 morph 由分区组件行级 confirmId 承载):archiveSession 落库后重拉——
   *  组列表计数 + Recents(loadWorkspaces)、归档层列表(loadArchived,置顶行归档时归档层若
   *  开着需即时回显)与展开组会话行(loadSessions,归档行由服务端列表滤除,T2c)。失败经既有
   *  actionError 通道上屏(终审 F4:不再静默,下次 30s/聚焦刷新自愈) */
  const archiveRow = useCallback(
    (id: string, archived: boolean): void => {
      conn.archiveSession(id, archived).then(() => {
        loadWorkspaces();
        loadArchived();
        reloadOpenGroups();
        setChannelReload((v) => v + 1); // 通道组行即时归位/出列(域枚举 nonce 即时缝,2026-11-22 项目式布局)
        setSunxReload((v) => v + 1); // sunx 组行对称即时缝(归档 Sunx 专域行集同源 /sunx/sessions)
      }, (err: unknown) => setActionError(errText(err)));
    },
    [conn, loadWorkspaces, loadArchived, reloadOpenGroups],
  );

  const unarchiveArchivedRow = useCallback(
    (id: string): void => {
      conn.archiveSession(id, false).then(() => {
        loadArchived();
        loadWorkspaces(); // 撤销即回主列表:组计数/Recents 即时归位
        reloadOpenGroups(); // 已开组会话行即时回行(与 archiveRow 对称)
        setChannelReload((v) => v + 1); // 「归档通道」行集即时出列(域枚举 nonce)
        setSunxReload((v) => v + 1); // 「归档 Sunx」行集对称即时出列
      }, (err: unknown) => setActionError(errText(err)));
    },
    [conn, loadArchived, loadWorkspaces, reloadOpenGroups],
  );

  /** 归档层行点击（2026-11-26 用户实测「归档的sunx无法打开吗？又没有删除」/session/sun-…/attach 400）：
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
  /** 归档层红删除(二次确认 morph 后):受控删除会话档全家后重拉归档层/组计数/Recents;
   *  真删时随删钉防悬挂钉,保存失败经 actionError 可见化(与 persistPins 同口径) */
  const deleteArchivedRow = useCallback(
    (id: string): void => {
      conn.deleteSession(id).then(() => {
        loadArchived();
        loadWorkspaces();
        persistPins(pins.filter((p) => p.id !== id)); // 真删防悬挂钉(钉档随会话档清除)
        setChannelReload((v) => v + 1); // 「归档通道」行集即时出列(域枚举 nonce)
        setSunxReload((v) => v + 1); // 「归档 Sunx」行集对称即时出列
      }, (err: unknown) => setActionError(errText(err)));
    },
    [conn, loadArchived, loadWorkspaces, persistPins, pins],
  );
  const archivedIds = useMemo(() => new Set((archivedRows ?? []).map((r) => r.id)), [archivedRows]);
  /** 归档层行集按 scope 取源(2026-11-22 用户裁定「通道归档和 sunx 一样单独归档域」):sunx←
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
          ...(r.liveSessionId !== undefined ? { liveSessionId: r.liveSessionId } : {}), ...(r.awaiting === true ? { awaiting: true as const } : {}),
        };
      });
    }
    if (archiveScope === 'channel') {
      return (channelRows ?? []).filter((r) => r.archived === true).map((r) => ({
        id: r.id, slug: '', root: r.root, ...(r.title !== undefined ? { title: r.title } : {}), updatedAt: r.updatedAt, archivedAt: r.updatedAt,
        rootLabel: r.channelName ?? r.channelLabel, kind: 'channel' as const,
        ...(r.liveSessionId !== undefined ? { liveSessionId: r.liveSessionId } : {}), ...(r.awaiting === true ? { awaiting: true as const } : {}),
      }));
    }
    return archivedRows; // projects 区原样(/sessions/archived 聚合)
  }, [archiveScope, sunxRows, channelRows, archivedRows, sunxGroups]);
  /** journal → daemon 运行标注(置顶组非当前会话的运行/待确认态数据源;最近会话为运行中会话的超集) */
  const liveJournals = useMemo(() => {
    const m = new Map<string, { liveSessionId: string; awaiting: boolean }>();
    for (const r of recents ?? []) if (r.liveSessionId !== undefined) m.set(r.id, { liveSessionId: r.liveSessionId, awaiting: r.awaiting === true });
    return m;
  }, [recents]);

  /** 「+ 添加工作区」(G10-C11;Task B1 公共化):开「创建项目」弹窗——设备下拉/源文件夹三臂
   *  (桌面壳桥系统对话框/内嵌 web 浏览/远程浏览)与 create+rename 补链全在弹窗内;成功回宿主
   *  重拉清单+回欢迎页预选(行为对齐现行 createWorkspace 后回源)。 */
  const addWorkspaceFromHead = useCallback((e: ReactMouseEvent<HTMLButtonElement>): void => {
    e.stopPropagation();
    setActionError('');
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
    setSunxReload((v) => v + 1); // 新实例即时入组(2026-11-16 用户实测;不等 30s tick/手动切换)
    onOpenSession(sessionId, root, undefined, 'sunx'); // 新建链恒 sunx(2026-11-17 首帧定欢迎面)
  };
  /** 分区回调簇(2026-11-16 流畅轮:useCallback 恒稳——五 memo 分区的判等面,内联箭头每渲染
   *  换新即全分区每帧重渲) */
  const toggleProjects = useCallback((): void => setProjectsOpen((v) => !v), []);
  const groupShowMore = useCallback((slug: string): void => {
    setShowAllBySlug((prev) => (prev[slug] === true ? prev : { ...prev, [slug]: true }));
  }, []);
  const openNewSunxDialog = useCallback((groupId?: string): void => {
    setSunxDefaultGroupId(groupId);
    setSunxOpen(true);
  }, []);

  /** 侧栏动作接全局键面(2026-11-25 快捷键注册表轮:键面匹配在集中分发器,此处只接动作 bus;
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
   *  2026-12-02 用户裁定「点击新的弹窗页面都关闭菜单栏」:隐簇必须在**关闭弹窗的同一帧**就保持住——
   *  若等 effect 里再设抑制态,收起前会先画出一帧可见抽屉(用户实测「侧栏闪一下」)。改为一开即锁
   *  modalUsedRef(渲染期判定,永不主动清):抽屉收起即卸载,下次打开自然是新实例;弹窗在座与
   *  收起动画全程 visibility:hidden,不再闪 */
  const modalCovering = props.floating === true && (sunxOpen || newGroupOpen || searchOpen || createOpen);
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
        {/* 2026-10-25 前进/后退(全局导航史):品牌右侧左聚(浏览器/IDE 惯例位);菜单收起时
            由顶栏/欢迎浮出簇接管(宿主 ChatTopbar/Welcome 簇,单点不双显) */}
        {props.nav !== undefined && <NavButtons nav={props.nav} />}
        {/* 2026-10-24 拖拽重构:头部窗拖拽把手=本空白带(品牌字与收起钮的 space-between 空隙,
            margin 安全边两侧避让)——旧「容器 drag+挖孔」在 zoom 下位图错位吞收起钮(实证),
            故当年裁定头部整体退出拖拽区,「菜单头区域拖不动窗」即其代价;空白带几何互斥两全 */}
        <div className="sx-menu-head-drag" data-drag-band aria-hidden="true" />
        {/* 收起钮=原面板展开图标镜像(PanelLeft),菜单头右上;顶栏 [|] 与之互斥不双显。 */}
        <button type="button" aria-label="collapse menu" className="sx-winbtn" data-tip={t('Close menu', '收起菜单')} onClick={props.onCollapse}>
          <PanelLeft size={14} strokeWidth={1.75} />
        </button>
      </header>
      {dirView !== undefined && dirView !== null && onCloseDirView !== undefined ? (
        /* 2026-10-27 用户裁定:目录视图的返回钮占「新对话」位(同款样式槽),根路径文字不显 */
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
      {/* 「新建 Sunx」入口与「新对话」真同级(2026-11-15 用户实测反馈;sunx P1 Task 6 的 RECENTS
          头簇小钮撤除——入口只留这一处,RECENTS 头簇保留看板钮)。dirView 态随「新对话/搜索」同隐藏 */}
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
      {/* 定时任务主区页入口(2026-11-20):「新建 Sunx」下方、「搜索」上方;dirView 态随同隐藏 */}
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
      {/* 2026-10-24 用户裁定:搜索升级「新对话」同级项(图标+文字;原头部小钮退役) */}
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
          searchActions={searchActions}
          query={query}
          onQuery={setQuery}
          onClose={() => setSearchOpen(false)}
          activeSessionId={activeSessionId}
          runningIds={runningIds}
          journalOfSession={journalOfSession}
          busy={busy}
          isUnseen={isUnseen}
          onAttach={attachJournal}
          onComposeIn={onComposeIn}
          onAttachSunx={attachSunxJournal}
          onOpenSchedule={onOpenSchedule}
          onOpenSettingsItem={onOpenSettingsItem}
        />
      )}
            {/* 2026-10-27 目录视图层(用户裁定:目录树从右侧栏挪入左菜单,参考 ZCode):返回+树复用
          DirectoryTab(会话寻址 tree API,sessionId 由 App ensureSession 落值)。整替滚动区内容 */}
      {dirView !== undefined && dirView !== null && onCloseDirView !== undefined ? (
        <div className="sx-dirview">
          {/* 2026-10-29 用户裁定「去掉项目路径行,下面整体上移」:dirview-root 行整行退役——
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
      {/* G14.9:单一滚动区装 PROJECTS + RECENTS;footer 贴底 */}
      <div className="sx-side-scroll" ref={sideScrollRef}>
        {/* 置顶组(2026-10-21 用户裁定):「项目」上方,不支持折叠;无钉不渲染(PinnedSection 判空) */}
        {!archiveOpen && (
        // SUNX 分组第一段(2026-11-15 用户裁定「SUNX 放在第一行」+「SUNX分组常驻」):空态「暂无Sunx」
        // 归档层开启时不渲染(归档层整替语义)
        <SunxSection
          rows={sunxRows}
          groups={sunxGroups}
          activeSunxGroupId={props.activeSunxGroupId}
          activeSessionId={activeSessionId}
          runningIds={runningIds}
          journalOfSession={journalOfSession}
          isUnseen={isUnseen}
          busy={busy}
          onAttach={attachSunxFromRow}
          onArchiveRow={archiveRow}
          onNewGroup={() => setNewGroupOpen(true)}
          onNewSunxInGroup={openNewSunxDialog}
          onOpenGroupChat={props.onOpenSunxGroupChat}
          onOpenArchive={() => {
            setArchiveScope('sunx'); // 归档 Sunx 专域(标题/行过滤随域,2026-11-16 用户裁定)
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
          activeSessionId={activeSessionId}
          runningIds={runningIds}
          journalOfSession={journalOfSession}
          isUnseen={isUnseen}
          busy={busy}
          onAttach={attachJournal}
          onArchiveRow={archiveRow} // 行内归档(2026-11-22 项目式布局裁定:通道会话行=项目会话行同款归档链)
          onOpenArchive={() => {
            setArchiveScope('channel'); // 归档通道专域(2026-11-22 用户裁定「和 sunx 一样单独归档」)
            loadArchived();
            setArchiveOpen(true);
          }}
          onOpenSettings={() => onOpenExpose?.()} // 行尾配置图标(反馈轮 2026-11-30 通道移到远程控制处):改开远程访问弹窗(通道列在座)——原跳设置通道页已撤
          hostAddrById={hostAddrById}
          hostStateById={hostStateById}
          hostNameById={hostNameById}
        />
        )}
        <PinnedSection
          pins={pins}
          busy={busy}
          activeSessionId={activeSessionId}
          runningIds={runningIds}
          journalOfSession={journalOfSession}
          isUnseen={isUnseen}
          onOpenSession={attachJournal}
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
          onOpenDirectory={onOpenDirectory}
          branchByRoot={branchByRoot}
          busy={busy}
          archiveMode={archiveOpen}
          archiveScope={archiveScope} // 归档层标题随域(2026-11-16 用户裁定「归档 Sunx ≠ 归档会话」)
          onExitArchive={exitArchiveView}
          onAddWorkspace={addWorkspaceFromHead}
          actionError={actionError}
          rows={rows}
          listError={listError}
          openSlugs={openSlugs}
          showAllBySlug={showAllBySlug}
          onGroupShowMore={groupShowMore}
          sessionsBySlug={sessionsBySlug}
          activeRoot={activeRoot}
          hostAddrById={hostAddrById}
          hostStateById={hostStateById}
          activeSessionId={activeSessionId}
          runningIds={runningIds}
          journalOfSession={journalOfSession}
          isUnseen={isUnseen}
          onToggleGroup={toggleGroup}
          onComposeIn={onComposeIn}
          onAttach={attachJournal}
          onArchiveRow={archiveRow}
          onOpenArchived={() => {
            setArchiveScope('session'); // 通用归档层(回归会话域)
            openArchivedWithReload();
          }}
          pinnedIds={pinnedIds}
          onPinRow={pinSessionRow}
        />
        {/* 归档层(2026-10-21 用户裁定):整替 Projects 列表体+Recents——无独立分组,组头 X 退出 */}
        {archiveOpen ? (
          <ArchiveSection
            rows={archiveRows}
            scope={archiveScope}
            busy={busy}
            onOpenSession={openArchivedRow}
            onUnarchive={unarchiveArchivedRow}
            onDelete={deleteArchivedRow}
            activeSessionId={activeSessionId}
            runningIds={runningIds}
            journalOfSession={journalOfSession}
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
              onCollapse={recentsCollapse}
              activeSessionId={activeSessionId}
              runningIds={runningIds}
              journalOfSession={journalOfSession}
              isUnseen={isUnseen}
              busy={busy}
              onAttach={attachJournal}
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
          />
        )}
        {/* 「重命名项目」弹窗(公共项目组件 Task C2):组头 ⋯→重命名与 ProjectSelect 行菜单同一
            单点弹窗(use-rename-workspace);conn 缺 renameWorkspace=菜单项不渲染,弹窗恒 null */}
        {renameWs.renameDialog}
        {/* 「新建 Sunx」创建弹窗(sunx P1 Task 6):组件全局 portal 到 body,挂载点随「创建项目」弹层惯例 */}
        {sunxOpen && (
          <NewSunxDialog
            open
            onClose={() => setSunxOpen(false)}
            conn={conn}
            onOpenSession={openCreatedSunx}
            defaultGroupId={sunxDefaultGroupId}
          />
        )}
        {newGroupOpen && (
          <NewGroupDialog
            open
            conn={conn}
            onClose={() => setNewGroupOpen(false)}
            onCreated={() => { setNewGroupOpen(false); setSunxGroupsReload((v) => v + 1); window.dispatchEvent(new CustomEvent('sunx-groups-changed')); }}
          />
        )}
      </div>
      </>
      )}
      <footer className="sx-menu-foot">
        {/* 项目 GitHub 入口（2026-12-01 用户裁定）：落原底栏左侧位（桌面与手机端均显示），点击外开仓库页 */}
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
