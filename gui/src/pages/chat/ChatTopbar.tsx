import { memo, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Archive, ArchiveRestore, Bot, Check, ChevronDown, Clock, Cloud, Code2, Copy, Folder, GitBranch, GitCompare, Layers, ListTodo, MailOpen, MessagesSquare, Monitor, MoreHorizontal, NotebookPen, PanelLeft, PenLine, Pin, PinOff, Server, SquareTerminal, UsersRound } from 'lucide-react';
import { icons as vscodeIcons } from '@iconify-json/vscode-icons';
import { t } from '../../i18n';
import { editorIconCached, editorIconPut, isRemoteExpose, OPEN_DEFAULT_KEY, shortLocalTime } from '../../ui-util';
import { isRemoteRoot, parseRemoteRoot } from '../../root-scheme';
import { SESSION_KIND_SUNX } from '../../connection';
import type { Connection } from '../../connection';
import type { RemoteHostState } from '../../connection-types';
import type { NavControls } from '../../nav-history';
import { NavButtons } from '../../NavButtons';
import { NewSunxDialog } from '../../welcome/NewSunxDialog';
import { SessionRowMenu } from '../../components/session-row-menu';
import { CardCopy, RemoteStatusBadge } from '../../components/project-row-ui';
import { isSeenHydrated, loadSeenMap, markSeenHydrated, persistSeenMap, stampSeen, suppressAutoSeen } from '../../sidebar/project-menu-util';
import type { PinEntry } from '../../sidebar/pin-store';
import { COPY_RESET_MS } from '../../use-copy-feedback';
import { isTouchMode } from '../../touch-hover';
import { zoomScale } from '../../ui-zoom';
import { swrGet } from '../../swr-cache';
import { readUsageStats } from '../../usage-stats';
import { usePopOutsideClose } from '../../use-pop-outside-close';

/** 会话顶栏(D32 第六批批F-3 自 Chat.tsx 平移,行为零变化):标题(空/改/显三态,点击重命名)
 *  + 动态计数钮(待办/任务板)+ 侧栏展开钮。标题编辑态与草稿留宿主。
 *  批F-7d:ChatDynButtons 自宿主整迁本文件(唯一消费方,值回引环消解)。 */

/** G14.177 顶栏动态计数按钮(待办/任务/后台任务):转圈图标+数量;点击开对应页签。
 *  G14.213 原子化三改:①仅运行中显示(轮次收束即隐,待办是否完结无关);②侧栏展开不再隐藏
 *  (挂载点去掉 collapsed 门);③幽灵钮化——无底色。
 *  G14.2xx 用户裁定:常显(旧「顶栏 hover 浮现」退役);三钮图标统一灰色转圈(待办钮的绿对号
 *  退役——对号读作「已完成数」与计数语义相反;todoActive 本就是 in_progress+pending 之和) */
export type DynBlockKind = 'todo' | 'plan' | 'task' | 'bgcmd' | 'bgagent';
export interface DynBlock {
  kind: DynBlockKind;
  count: number;
  /** 已完成数(2026-11-11 用户裁定「1/4 待办」口径;计划/后台恒 0 不示) */
  done: number;
  /** 块状态(2026-11-11 用户裁定简化):running=转圈替换前置图标;非运行=前置图标原样(不区分完成/中断) */
  state: 'running' | 'done';
}

const DYN_META: Record<DynBlockKind, { label: string; icon: typeof ListTodo; tab: 'tasks' | 'agents' | 'bgtasks' | 'plans' | 'subagents' }> = {
  todo: { label: '待办', icon: ListTodo, tab: 'tasks' },
  plan: { label: '计划', icon: NotebookPen, tab: 'plans' },
  task: { label: '团队任务', icon: UsersRound, tab: 'agents' }, // 团队域=双人(2026-11-26;Bot 归子智能体)
  // 后台两枚分立(2026-12-07 用户裁定「区分后台命令/子智能体」;子智能体钮开子智能体页签)
  bgcmd: { label: '后台命令', icon: SquareTerminal, tab: 'bgtasks' },
  bgagent: { label: '子智能体', icon: Bot, tab: 'subagents' },
};

/** 顶栏动态信息块(2026-11-11 用户裁定改版):最近两轮(中断轮额外回溯)每类「最后生效块」的终态——
 *  图标=对应页签前缀图标,状态=运行中(转圈)/完成(✓)/中断·跳过(⊘);0 不显示;点击开对应页签。
 *  旧「运行中才显、收束即隐」行为退役 */
function ChatDynButtons({ blocks, onOpenTab }: {
  blocks: readonly DynBlock[];
  onOpenTab?: (type: 'tasks' | 'agents' | 'bgtasks' | 'plans' | 'subagents') => void;
}): JSX.Element | null {
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const [tight, setTight] = useState(false);
  const shown = blocks.length > 0;
  useEffect(() => {
    const el = wrapRef.current;
    if (!shown || el === null) return;
    const judge = (): void => setTight(el.scrollWidth > el.clientWidth + 1);
    judge();
    const ro = new ResizeObserver(judge);
    ro.observe(el);
    return () => ro.disconnect();
  }, [shown, blocks]);
  if (!shown) return null;

  return (
    <div className={`chat-dyn-buttons${tight ? ' tight' : ''}`} ref={wrapRef} role="group" aria-label="live counters">
      {blocks.map((b) => {
        const meta = DYN_META[b.kind];
        const Prefix = meta.icon;
        return (
          <button
            key={b.kind}
            type="button"
            className={`chat-dyn-btn dyn-${b.state}`}
            data-tip={b.state === 'running' ? `${meta.label}: ${t('Running', '运行中')}` : meta.label}
            onClick={() => onOpenTab?.(meta.tab)}
          >
            {/* 运行中=转圈替换前置图标(2026-11-11 用户裁定「不然太啰嗦」);非运行=前置图标原样 */}
            {b.state === 'running' ? (
              <span className="run-spinner" aria-hidden="true" />
            ) : (
              <Prefix size={14} strokeWidth={1.75} aria-hidden="true" />
            )}
            {b.done > 0 ? `${b.done}/${b.count}` : b.count}
            <span>{meta.label}</span>
          </button>
        );
      })}
    </div>
  );
}

interface ChatTopbarProps {
  readonly fixedTitle: string | undefined;
  readonly titleEditing: boolean;
  readonly titleDraft: string;
  readonly setTitleDraft: (v: string) => void;
  readonly commitTitle: () => void;
  readonly setTitleEditing: (v: boolean) => void;
  readonly displayTitle: string;
  /** 会话形态(sunx P2 2026-11-15:title GET 随响应透出)——'sunx' 行菜单编辑 Sunx/复制 Sunx ID 分支 */
  readonly sessionKind?: string;
  /** 通道会话信息(2026-11-22 用户裁定「⋯菜单通道会话去置顶;复制会话 ID=平台聊天 id」):
   *  chatId=飞书 oc_ 等平台聊天会话标识;isChannel=true 时置顶项退役(通道会话置顶无入口) */
  readonly channelChatId?: string;
  /** 编辑 Sunx 改名回显通道(2026-11-15 双模式弹窗):弹窗自管 renameSession 落盘,本通道只做
   *  顶栏乐观上屏+侧栏联动(useChatTitle adoptTitle——不再重发 rename,防双尾追同步行) */
  readonly onAdoptTitle?: (title: string) => void;
  readonly sessionId: string;
  readonly tokens: number;
  readonly steps: number;
  readonly running: boolean;
  /** 顶栏动态信息块(2026-11-11 用户裁定「最近两轮最后生效块」) */
  readonly blocks?: readonly import('./ChatTopbar').DynBlock[];

  readonly conn: Connection;
  readonly onOpenTab?: ((type: 'tasks' | 'agents' | 'bgtasks' | 'diff' | 'plans' | 'subagents') => void);
  /** 工作区未提交改动总量(2026-11-10 用户裁定「主会话顶部实时展示总改动,点击开审查页」);null=无变动/非 git */
  readonly changesTotal?: { add: number; del: number } | null;
  /** 「打开」分体钮失败可见化面(D57④:App showOpError 经 Chat 透传,探测/打开失败 sx-toast) */
  readonly onOpError?: (err: unknown) => void;
  /** 归档态(2026-10-21):快照播种对齐——true 显徽标+撤销钮,false 显归档钮(确认 morph) */
  readonly archived: boolean;
  /** 归档/撤销归档上抛(落 conn.archiveSession;本地 archived 同步归宿主 Chat) */
  readonly onArchive: (archived: boolean) => void;
  /** 会话档身份(置顶档寻址——journalId 跨重启稳定) */
  readonly journalId?: string;
  /** 会话工作区根(置顶条目快照字段) */
  readonly root?: string;
  /** 会话数据变更上抛(置顶/归档/标记未读后,宿主 bump 侧栏联动刷新) */
  readonly onSessionsMutated?: () => void;
  /** 置顶档单源(2026-11-07 置顶卡顿根修):App 乐观态直读,点击零往返(原 GET→取反→PUT 双往返=卡一下) */
  readonly pins?: PinEntry[];
  readonly persistPins?: (next: PinEntry[]) => void;
  /** 2026-10-24 用户裁定:[|] 切换钮=菜单关闭态显示在会话名左(呼出);菜单开着时收起钮在菜单头右上(不双显) */
  readonly menuClosed?: boolean;
  readonly onToggleMenu?: () => void;
  /** 2026-10-25 应用级导航(前进/后退)控制面(App 壳持历史);缺场不渲染钮对(旁路 Chat 免配) */
  readonly nav?: NavControls;
  /** 2026-10-27 电脑控制指示:控制类 computer-use 工具条在跑(use-chat-derived 派生)——顶栏会话名行右亮「正在控制」边框徽标 */
  readonly computerUseActive?: boolean;
  /** Sunx 会话顶栏群入口（2026-11-27 用户裁定「sunx 内部顶部最右侧，[|] 左侧放置群图标，
   *  点击进入群聊」）：App 开群聊覆盖层；未配=不渲染。群 id 由本组件按行反查。 */
  readonly onOpenGroupChat?: (groupId: string) => void;
}

/** 2026-11-25 输入根治轮:memo——宿主 Chat 的草稿 state 每键重渲整棵树,顶栏 props(值 +
 *  App/会话 hook 的稳定回调)与打字无关,memo 让按键帧整段跳过重渲 */
export const ChatTopbar = memo(function ChatTopbar(props: ChatTopbarProps): JSX.Element {
  const { fixedTitle, titleEditing, titleDraft, setTitleDraft, commitTitle, setTitleEditing, displayTitle, sessionKind, onAdoptTitle, sessionId, channelChatId, blocks, computerUseActive, conn, onOpenTab, onOpError, archived, onArchive, journalId, root, onSessionsMutated, pins: pinsList, persistPins, menuClosed, onToggleMenu, nav, changesTotal, onOpenGroupChat } = props;
  // 远程工作区根(Task 14,spec §9):ssh:// 形态会话根——「打开」分体钮(资源管理器/编辑器)不渲染,
  // 编辑器清单探测同拍跳过(daemon editors 直调对远程根 400 拒[T10 面],前端隐藏=双保险);
  // root==='default' 字面量与本地路径不受影响,远程暴露模式既有隐藏面不变。
  // 声明位=解构后即刻(编辑器探测 effect 依赖数组渲染期求值,后置 const 落 TDZ)
  const rootRemote = root !== undefined && root !== '' && isRemoteRoot(root);
  /** 「编辑 Sunx」双模式弹窗编辑态(2026-11-15 用户裁定「复用创建弹窗,禁用工作区」;portal 自挂,
   *  挂载点随 header 尾。原 CharterDialog 退役——功能并入 NewSunxDialog 编辑模式) */
  const [charterOpen, setCharterOpen] = useState(false);
  // ⋯ 会话操作菜单(2026-10-22 用户裁定:归档直连钮收敛为 ⋯ 弹窗——置顶⇄/归档⇄,运行中禁用)
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  // 归档二次弹窗确认(2026-10-23 用户裁定):菜单点「归档会话」不直执行,先弹 确认归档|取消
  const [askArchive, setAskArchive] = useState<{ x: number; y: number } | null>(null);
  // 「打开」分体钮(2026-10-27 用户需求):工作区一键进资源管理器/编辑器——主钮开默认应用,
  // ∨ 菜单列已装预设(只有实际安装的才显示,daemon 探测),点选即设默认(✓)并打开。
  // 默认应用 localStorage 持久(机器级偏好,同 zoom/theme 口径)
  const [editorMenu, setEditorMenu] = useState<{ x: number; y: number } | null>(null);
  const [editors, setEditors] = useState<Array<{ id: string; name: string }>>([]);
  const [defaultEditor, setDefaultEditor] = useState<string>(() => localStorage.getItem(OPEN_DEFAULT_KEY) ?? 'explorer');
  const openIn = (id: string): void => {
    if (root === undefined || root === '') return;
    // 失败可见化(D57④:探测后应用被卸载/daemon 异常——主钮常驻,静默吞=点了没反应)
    conn.openInEditor(root, id).catch((err: unknown) => onOpError?.(err));
  };
  /** 原生图标拉取(D57② 双 effect 归一):进入会话预取全部;菜单打开时对缺失项补拉(服务端有
   *  失败负缓存,重试 404 即回零成本)。拉取失败**不落空串**——留 undefined 走品牌字形回落,
   *  下次菜单开自然重试(原「失败标记 '' 永不重试」缺陷根除) */
  const fetchIcon = (id: string): void => {
    if (typeof conn.editorIcon !== 'function') return; // 测试桩/旧 daemon:优雅跳过(图标回落集内字形)
    void conn
      .editorIcon(id)
      .then((ic) => {
        const url = `data:${ic.mime};base64,${ic.data}`;
        editorIconPut(id, url); // 模块级缓存(跨会话/重挂存续,2026-11-07 抖动根修)
        setNativeIcons((m) => ({ ...m, [id]: url }));
      }, () => undefined);
  };
  /** 预取前置(2026-10-28 用户反馈:菜单首开才拉,窗口期渲染 1/4 加载态):进入会话即拉
    应用列表+逐个原生图标——菜单打开时全部热数据 */
  useEffect(() => {
    // 远程模式/远程工作区根(Task 14)隐藏本地打开入口——探测一并跳过;测试桩/旧 daemon 优雅跳过
    if (isRemoteExpose() || rootRemote || typeof conn.editorsList !== 'function') return;
    let alive = true;
    void conn
      .editorsList()
      .then((r) => {
        if (!alive) return;
        setEditors(r.editors);
        for (const e of r.editors) fetchIcon(e.id);
      }, (err: unknown) => {
        if (alive) onOpError?.(err); // 探测失败可见化(D57④:静默=∨ 菜单零项且无解释)
      });
    return () => {
      alive = false;
    };
  }, [conn, onOpError, rootRemote]);
  const toggleEditorMenu = (anchor: HTMLElement): void => {
    if (editorMenu !== null) {
      setEditorMenu(null);
      return;
    }
    const b = anchor.getBoundingClientRect();
    setEditorMenu({ x: b.right, y: b.bottom + 2 });
  };
  /** 菜单点选=只设默认(✓ 移交+主钮图标随换),**不启动**——启动统一走主钮
    (2026-10-27 用户裁定:点行即开应用会误触) */
  const pickEditor = (id: string): void => {
    localStorage.setItem(OPEN_DEFAULT_KEY, id);
    setDefaultEditor(id);
    setEditorMenu(null);
  };
  /** 应用图标(2026-10-27 用户裁定:用**原生图标**):daemon 从 exe 资源段抽取(机器级缓存),
    dataURL 直显;未取到回落 vscode-icons 集内字形,未知 id 回落 Code2 线性图标 */
  const [nativeIcons, setNativeIcons] = useState<Record<string, string>>({});
  useEffect(() => {
    if (editorMenu === null) return;
    for (const e of editors) {
      // 缺失即补拉(无失败永久标记——服务端负缓存使重试零成本)
      if (nativeIcons[e.id] === undefined) fetchIcon(e.id);
    }
  }, [editorMenu, editors, nativeIcons]);
  const editorIcon = (id: string, size = 18): JSX.Element => {
    // 模块级缓存优先(2026-11-07 抖动根修):App 启动预取后,会话首帧即命中真图标零跳变
    const native = nativeIcons[id] ?? editorIconCached(id);
    // 拉到原生图标直显;失败/未拉到回落品牌字形(D57②:失败不再落 '' 恒跳 Code2——下次菜单开重试)
    if (native !== undefined) return <img src={native} alt="" style={{ width: size, height: size, display: 'block', objectFit: 'contain' }} />;
    const key = id === 'explorer' ? 'default-folder' : id === 'vscode' ? 'file-type-vscode' : id === 'cursor' ? 'folder-type-cursor' : '';
    const body = key === '' ? undefined : (vscodeIcons.icons as Record<string, { body: string } | undefined>)[key]?.body;
    if (body === undefined) return <Code2 size={size - 2} strokeWidth={1.75} />;
    return (
      // 回落字形盒面与真图标同尺寸(2026-11-07 用户裁定「1/4 放大转正常大小」的跳变也源于此:
      // 字形 14/真图标 18 两档)——缓存未命中的首帧也不跳
      <span
        style={{ width: size, height: size, display: 'inline-flex', flex: 'none' }}
        dangerouslySetInnerHTML={{ __html: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16" width="${size}" height="${size}">${body}</svg>` }}
      />
    );
  };
  // 2026-10-24 用户裁定「能显示全就显示全」:标题隐现 mask 仅在真溢出时挂(RO 判 scrollWidth)
  const titleRef = useRef<HTMLSpanElement | null>(null);
  const [titleClipped, setTitleClipped] = useState(false);
  useEffect(() => {
    const el = titleRef.current;
    if (el === null) return;
    const judge = (): void => setTitleClipped(el.scrollWidth > el.clientWidth + 1);
    judge();
    const ro = new ResizeObserver(judge);
    ro.observe(el);
    return () => ro.disconnect();
  }, [displayTitle]);
  const [pinned, setPinned] = useState(false);
  const loadPinned = (): void => {
    if (journalId === undefined) return;
    conn.appPins().then(
      (r) => setPinned(r.pins.some((p) => p.id === journalId)),
      () => undefined,
    );
  };
  /** 已读面压制到 at(stampSeen 单点:localStorage 即时+服务端双写)——置顶时与钉档时间戳对齐用 */
  const touchSeen = (at: number): Promise<void> =>
    journalId === undefined ? Promise.resolve() : stampSeen(conn, journalId, at);
  const togglePin = (): void => {
    if (journalId === undefined) return;
    const pins = pinsList ?? [];
    const isPinned = pins.some((p) => p.id === journalId) || pinned;
    const now = Date.now();
    const rest = pins.filter((p) => p.id !== journalId);
    // 新钉居前(与侧栏 pinRow 同口径);乐观直更(App 单源 setPins 即侧栏即时生效,零往返)
    const next = isPinned ? rest : [{ id: journalId, root: root ?? '', title: displayTitle !== '' ? displayTitle : t('New session', '新会话'), updatedAt: now }, ...rest];
    setPinned(!isPinned);
    persistPins?.(next);
    // 置顶即正在看:已读戳压到钉档同一时刻(钉组判未读不同刻恒亮蓝点);落库后联动侧栏
    const chain = isPinned ? Promise.resolve() : touchSeen(now);
    void chain.then(onSessionsMutated, onSessionsMutated);
  };
  /* 2026-11-06 用户裁定:复制回显全局统一——点击后菜单项尾显 ✓(COPY_RESET_MS 自回),
     与正文代码块(图标换 ✓)/Files 路径菜单(tail ✓)同款,不再静默复制 */
  const [copiedTag, setCopiedTag] = useState('');
  const copiedTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const copyText = (text: string, tag: string): void => {
    void navigator.clipboard?.writeText(text).then(() => setCopiedTag(tag), () => setCopiedTag(''));
    if (copiedTimer.current !== null) clearTimeout(copiedTimer.current);
    copiedTimer.current = setTimeout(() => setCopiedTag(''), COPY_RESET_MS);
  };
  const markUnread = (): void => {
    if (journalId === undefined) return;
    suppressAutoSeen(journalId); // 蓝点压制旗(2026-11-07):打开面压读 effects/侧栏自动已读见旗即跳
    const seen = loadSeenMap();
    delete seen[journalId];
    persistSeenMap(seen); // 本地标记已即时生效——联动成败都上抛(旧 daemon PUT 404 不吞联动)
    if (typeof conn.saveAppSeen !== 'function') {
      onSessionsMutated?.();
      return;
    }
    if (typeof conn.appSeen === 'function' && !isSeenHydrated(conn)) {
      void conn.appSeen().then(
        (r) => {
          markSeenHydrated(conn);
          const merged = { ...r.seen };
          delete merged[journalId];
          persistSeenMap(merged);
          return conn.saveAppSeen(merged).then(onSessionsMutated, onSessionsMutated);
        },
        () => onSessionsMutated?.(),
      );
      return;
    }
    void conn.saveAppSeen(seen).then(onSessionsMutated, onSessionsMutated);
  };
  /** Sunx 所属群反查（2026-11-27 用户裁定「sunx 内部顶部最右侧放置群图标，点击进入群聊」）：
   *  /sunx/sessions 行按 journalId（静态档）或 liveSessionId（活动会话）命中；旧 daemon/失败
   *  不渲染入口，不产死钮。 */
  const [sessionGroupId, setSessionGroupId] = useState<string | undefined>(undefined);
  useEffect(() => {
    if (onOpenGroupChat === undefined || sessionKind !== SESSION_KIND_SUNX || typeof conn.sunxSessions !== 'function') {
      setSessionGroupId(undefined);
      return;
    }
    let alive = true;
    conn.sunxSessions().then(
      (rows) => {
        if (!alive) return;
        const hit = rows.find((r) => (journalId !== undefined && journalId !== '' && r.id === journalId) || r.liveSessionId === sessionId);
        setSessionGroupId(hit?.groupId);
      },
      () => { if (alive) setSessionGroupId(undefined); },
    );
    return () => { alive = false; };
  }, [conn, journalId, onOpenGroupChat, sessionId, sessionKind]);
  // sunx 会话:置顶/归档会话两件退役(2026-11-15 用户实测裁定「置顶和编辑会话不是已经去掉了吗」
  // ——Sunx 归档与会话归档彻底分开,唯一归档入口=侧栏 SUNX 组头归档层);standard 三件原样;
  // 通道会话:置顶退役(2026-11-22 用户裁定「三个点操作下拉行去掉置顶」——归档走通道组头专域)
  const isSunx = sessionKind === SESSION_KIND_SUNX;
  const isChannel = channelChatId !== undefined && channelChatId !== '';
  /** 标题信息卡(2026-12-10 用户裁定「hover 显示,手机上点击出现」;内容=侧栏会话悬浮卡去会话
   *  标题头行——群组/聊天 id/设备/工作区路径/分支/轮步/建档行同语言):桌面 hover 延时出卡、
   *  移入卡体保持、移出延时收(侧栏悬浮卡同款悬停桥);触摸 isTouchMode 点击 toggle,外点收。
   *  数据开卡时一次拼装——sessionsOf 行匹配(轮/步/建档)+gitBranches(菜单 SWR 缓存优先)+远程
   *  remoteHosts join(主机名/地址/状态)+sunxGroups 反查群名,各项独立落态不互相卡。 */
  const [metaOpen, setMetaOpen] = useState(false);
  const [metaPos, setMetaPos] = useState<{ x: number; y: number } | null>(null);
  const [titleMeta, setTitleMeta] = useState<{
    rootPath?: string;
    remotePath?: string;
    branch?: string;
    runs?: number;
    steps?: number;
    createdAt?: string;
    group?: string;
    hostName?: string;
    deviceAddr?: string;
    deviceState?: RemoteHostState;
    chatTitle?: string;
  } | null>(null);
  const metaTimers = useRef<{ open?: number; close?: number }>({});
  const metaArm = (): void => {
    if (metaTimers.current.open !== undefined) window.clearTimeout(metaTimers.current.open);
    if (metaTimers.current.close !== undefined) window.clearTimeout(metaTimers.current.close);
    metaTimers.current = {};
  };
  useEffect(() => () => metaArm(), []); // 卸载清计时器
  useEffect(() => {
    setMetaOpen(false); // 会话切换收卡(keep-alive 多实例各持自状态,不串显)
    setTitleMeta(null);
  }, [sessionId]);
  const metaLoad = (): void => {
    const r0 = root ?? '';
    let remotePath: string | undefined;
    let hostId: string | undefined;
    if (rootRemote) {
      try {
        const pr = parseRemoteRoot(r0);
        remotePath = pr.path;
        hostId = pr.hostId;
      } catch {
        remotePath = r0; // 谓词过而解析炸=配置畸变,原样兜底
      }
    }
    setTitleMeta({ rootPath: r0 !== '' ? r0 : undefined, remotePath, branch: swrGet<Record<string, string>>(conn, 'menu:branchByRoot')?.[r0] });
    if (r0 === '') return;
    conn.gitBranches(r0).then(
      (r) => {
        if (r.current !== '') setTitleMeta((m) => (m !== null ? { ...m, branch: r.current } : m));
      },
      () => undefined,
    );
    // 行数据源分流(2026-12-10 用户实测「顶栏地址对但缺少轮次和时间」):通道会话行不在
    // sessionsOf(项目根) 列表里(行 root=通道域目录)——走 /channels/sessions 按 journalId/
    // liveSessionId 查行,轮/步/建档+聊天名一并取;普通/sunx 会话仍 sessionsOf(root)
    if (isChannel && typeof conn.channelSessions === 'function') {
      conn.channelSessions().then(
        (rows) => {
          const sr =
            (journalId !== undefined && journalId !== '' ? rows.find((x) => x.id === journalId) : undefined) ??
            rows.find((x) => x.liveSessionId === sessionId);
          if (sr !== undefined) {
            const title = (sr as { chatTitle?: string }).chatTitle;
            setTitleMeta((m) => (m !== null ? { ...m, runs: sr.runs, steps: sr.steps, createdAt: sr.createdAt, ...(title !== undefined && title !== '' ? { chatTitle: title } : {}) } : m));
          }
        },
        () => undefined,
      );
    } else {
      conn.sessionsOf(r0).then(
        (rows) => {
          const sr =
            rows.find((x) => x.liveSessionId === sessionId) ??
            (journalId !== undefined && journalId !== '' ? rows.find((x) => x.id === journalId) : undefined);
          if (sr !== undefined) setTitleMeta((m) => (m !== null ? { ...m, runs: sr.runs, steps: sr.steps, createdAt: sr.createdAt } : m));
        },
        () => undefined,
      );
    }
    if (rootRemote && hostId !== undefined) {
      conn.remoteHosts().then(
        (hs) => {
          const h = hs.find((x) => x.id === hostId);
          if (h !== undefined) setTitleMeta((m) => (m !== null ? { ...m, hostName: h.name, deviceAddr: h.host, deviceState: h.state } : m));
        },
        () => undefined,
      );
    }
    if (isSunx && sessionGroupId !== undefined && typeof conn.sunxGroups === 'function') {
      conn.sunxGroups().then(
        (gs) => {
          const g = gs.find((x) => x.id === sessionGroupId);
          if (g !== undefined) setTitleMeta((m) => (m !== null ? { ...m, group: g.name } : m));
        },
        () => undefined,
      );
    }
  };
  const metaTrigger = (el: HTMLElement): void => {
    const anchor = (): void => {
      const r = el.getBoundingClientRect();
      setMetaPos({ x: Math.round(r.left), y: Math.round(r.bottom + 6) });
    };
    if (isTouchMode()) {
      // 触摸无 hover:点击 toggle
      if (metaOpen) setMetaOpen(false);
      else {
        anchor();
        metaLoad();
        setMetaOpen(true);
      }
      return;
    }
    metaArm();
    if (metaOpen) return; // 已开:回入标题仅取消收卡计时,不重拉不重锚
    metaTimers.current.open = window.setTimeout(() => {
      anchor();
      metaLoad();
      setMetaOpen(true);
    }, 250);
  };
  const metaLeave = (): void => {
    if (isTouchMode()) return;
    metaArm();
    metaTimers.current.close = window.setTimeout(() => setMetaOpen(false), 180);
  };
  usePopOutsideClose(metaOpen, '.sx-title-meta-pop', '.chat-title', () => setMetaOpen(false));
  // 通道 Sunx 会话（sessionKind='sunx' + 通道聊天,2026-11-25 用户裁定「品行和工作区是在通道
  // 配置的,页面上不再支持配置,只可重命名会话」）：菜单按**普通通道会话**呈现——归档/重命名
  // 会话/复制会话 ID(平台聊天 id)/标记未读/复制路径,「编辑 Sunx」「复制 Sunx ID」退役
  // （品性编辑入口只属于手建 Sunx）
  const isChannelSunx = isSunx && isChannel;
  const menuItems = [
    ...(!isSunx && !isChannel
      ? [
          {
            id: 'pin',
            label: pinned ? t('Unpin session', '取消置顶会话') : t('Pin session', '置顶会话'),
            icon: pinned ? <PinOff size={14} strokeWidth={1.75} aria-hidden="true" /> : <Pin size={14} strokeWidth={1.75} aria-hidden="true" />,
            // 已归档冻结置顶态(2026-10-22 用户裁定);2026-11-07 撤运行中禁用(用户裁定「运行中也能
            // 置顶,只是切换显示位置」)
            disabled: archived,
            onSelect: () => {
              // 只调 togglePin——它按服务端现态取反且落库后才上抛联动;此处再 loadPinned()
              // 会 GET 到 PUT 落库前的旧档,把刚置的状态打回去(「第一次无效、后续反向」元凶)
              togglePin();
            },
          },
        ]
      : []),
    ...(!(isSunx && !isChannel)
      ? [
          {
            id: 'archive',
            label: archived ? t('Unarchive session', '取消归档会话') : t('Archive session', '归档会话'),
            icon: archived ? <ArchiveRestore size={14} strokeWidth={1.75} aria-hidden="true" /> : <Archive size={14} strokeWidth={1.75} aria-hidden="true" />,
            // 2026-11-07 用户裁定撤运行中禁用:归档运行中会话=切换显示位置(卷起),不杀运行;
            // 通道会话归档保留(2026-11-22 用户裁定只去置顶——归档走「归档通道」专域);
            // 通道 Sunx 同权(2026-11-25:归档随普通通道菜单回归)
            disabled: false,
            onSelect: () => {
              if (archived) onArchive(false);
              else setAskArchive(menu); // 二次确认弹窗(坐标沿用菜单锚点;菜单项回调里 menu 必非空)
            },
          },
          { id: 'divider-1', divider: true, label: '', onSelect: () => undefined },
        ]
      : []),
    // 「归档 Sunx」菜单项退役(2026-11-25 用户裁定「归档 sunx 怎么会存在?只留归档会话」):
    // 通道会话(含通道 Sunx)走 归档会话 项;手建 Sunx 归档唯一入口=侧栏 SUNX 组头归档层
    // (2026-11-21 分域裁定),顶栏不再第二入口
    {
      id: 'rename',
      // 手建 Sunx=编辑 Sunx(品性/定义;名称即身份走创建名);通道 Sunx=重命名会话(品性在通道
      // 配置,页面只可重命名——2026-11-25 用户裁定);standard=重命名会话
      label: isChannelSunx || sessionKind !== SESSION_KIND_SUNX ? t('Rename session', '重命名会话') : t('Edit Sunx', '编辑 Sunx'),
      icon: <PenLine size={14} strokeWidth={1.75} aria-hidden="true" />,
      onSelect: () => {
        if (sessionKind === SESSION_KIND_SUNX && !isChannelSunx) {
          setCharterOpen(true); // 手建 sunx:重命名语义=编辑这个 Sunx(品性/定义;名称即身份走创建名)
          return;
        }
        setTitleDraft(displayTitle);
        setTitleEditing(true);
      },
    },
    {
      id: 'mark-unread',
      label: t('Mark as unread', '标记为未读'),
      icon: <MailOpen size={14} strokeWidth={1.75} aria-hidden="true" />,
      onSelect: () => {
        markUnread(); // 联动已内含(落库后上抛)
      },
    },
    { id: 'divider-2', divider: true, label: '', onSelect: () => undefined },
    {
      id: 'copy-id',
      label: sessionKind === SESSION_KIND_SUNX && !isChannelSunx ? t('Copy Sunx ID', '复制 Sunx ID') : t('Copy session ID', '复制会话 ID'),
      icon: copiedTag === 'id' ? <Check size={14} strokeWidth={2} aria-hidden="true" /> : <Copy size={14} strokeWidth={1.75} aria-hidden="true" />,
      keepOpen: true,
      // 通道会话复制**平台聊天 id**(2026-11-22 用户裁定「复制会话 ID 改成飞书的会话 ID」——
      // oc_ 等;非通道行=内部会话 id 原样)
      onSelect: () => copyText(isChannel ? channelChatId! : sessionId, 'id'),
    },
    {
      id: 'copy-path',
      label: t('Copy path', '复制路径'),
      icon: copiedTag === 'path' ? <Check size={14} strokeWidth={2} aria-hidden="true" /> : <Copy size={14} strokeWidth={1.75} aria-hidden="true" />,
      keepOpen: true,
      onSelect: () => copyText(root ?? '', 'path'),
    },
  ];
  return (
    <>
    <header className="chat-topbar" data-drag-band>
        {/* 2026-10-25 应用级导航(前进/后退):菜单关闭态才驻顶栏最左——菜单开着时由菜单头承载
            (2026-10-25 用户裁定「菜单存在显示在菜单里,收起才显示在当前位置」,单点不双显) */}
        {nav !== undefined && menuClosed === true && <NavButtons nav={nav} />}
        {/* 2026-10-24 用户裁定(二轮修正):[|] 仅菜单关闭态显示在会话名左(呼出);菜单开着时收起钮
            在菜单头右上,不双显。会话名不点击改名(⋯ 菜单→弹窗),长度随主栏 flex 收放 */}
        {menuClosed === true && (
          <button
            type="button"
            className="sx-winbtn sx-menu-toggle"
            aria-label="toggle menu"
            data-tip={t('Open menu', '打开菜单')}
            onClick={onToggleMenu}
          >
            <PanelLeft size={14} strokeWidth={1.75} />
          </button>
        )}
        {/* 「打开」分体钮:常驻顶栏(工作区功能不随菜单开关隐现);主钮=默认应用开工作区,
            ∨=已装预设菜单(✓=当前默认,点选即换即开)。远程模式隐藏(在手机端打开桌面应用无意义且占窄顶栏);
            远程工作区根同样隐藏(Task 14:桌面应用打不开远端路径,直调 400 双保险前端隐藏) */}
        {(fixedTitle === '' || isRemoteExpose() || rootRemote ? null : (
        /* 2026-10-27 用户裁定:辅助对话(fixedTitle==='')去掉工作区应用选择分体钮——旁路面不操作工作区 */
        <span className="sx-open-split" style={{ opacity: root === undefined || root === '' ? 0.4 : 1 }}>
          <button
            type="button"
            className="sx-winbtn sx-open-main"
            aria-label="open workspace"
            data-tip={t('Open workspace', '打开工作区')}
            disabled={root === undefined || root === ''}
            onClick={() => openIn(defaultEditor)}
          >
            {editorIcon(defaultEditor, 14)}
          </button>
          <button
            type="button"
            className="sx-winbtn sx-open-caret"
            aria-label="choose app"
            data-tip={t('Open with', '打开方式')}
            disabled={root === undefined || root === ''}
            onMouseDown={(e) => e.stopPropagation()}
            onClick={(e) => toggleEditorMenu(e.currentTarget)}
          >
            <ChevronDown size={14} strokeWidth={2} />
          </button>
        </span>
        ))}
        {fixedTitle === '' ? (
          // G14.32 辅助对话:顶栏无标题(标签页已具名,双显冗余)
          <span className="chat-title" />
        ) : titleEditing ? (
          /* 2026-10-24 用户裁定:改名=弹窗(⋯ 菜单「重命名会话」触发),内联输入退役;
             2026-11-25 用户裁定:编辑弹窗不点空白关闭(误触不丢草稿),关闭走取消/确认/Esc */
          <div className="modal-overlay">
            <div className="modal-body rename-dialog">
              <div className="dirpicker-head">{t('Rename session', '重命名会话')}</div>
              <input
                className="chat-title-input"
                value={titleDraft}
                maxLength={40}
                autoFocus
                aria-label={t('Session title', '会话标题')}
                onChange={(e) => setTitleDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') commitTitle();
                  if (e.key === 'Escape') setTitleEditing(false);
                }}
              />
              <div className="dirpicker-foot">
                <button onClick={() => setTitleEditing(false)}>{t('Cancel', '取消')}</button>
                <button className="primary" onClick={commitTitle}>{t('Confirm', '确认')}</button>
              </div>
            </div>
          </div>
        ) : (
          <span className="chat-title"
            /* 2026-12-10 用户裁定「hover 显示会话信息卡,手机上点击出现」:hover/点击触发标题
                信息卡(内容=侧栏悬浮卡去标题头行);data-tip 文本提示随撤(同 hover 面双显打架) */
            data-session-id={sessionId} /* 机器可读面(e2e openSessionId 解析锚点,视觉零影响) */
            onMouseEnter={(e) => metaTrigger(e.currentTarget)}
            onMouseLeave={metaLeave}
            onClick={(e) => {
              if (isTouchMode()) {
                e.stopPropagation();
                metaTrigger(e.currentTarget);
              }
            }}
          >
            {/* 设备图标(2026-12-09 用户实测「远程项目的会话顶栏没有云图标」;2026-12-07 设备图标
                全局统一裁定的顶栏补齐):远程工作区 Cloud/本地 Monitor,无根不显——项目下拉同款
                分流(isRemoteRoot 谓词单点,禁手拼前缀) */}
            {root !== undefined && root !== '' && (
              <span className="chat-title-dev" aria-hidden="true">
                {rootRemote ? <Cloud size={14} strokeWidth={1.75} /> : <Monitor size={14} strokeWidth={1.75} />}
              </span>
            )}
            <span className="chat-title-btn">
              <span className={`chat-title-text${titleClipped ? ' clipped' : ''}`} ref={titleRef}>{displayTitle}</span>
            </span>
            {/* G14.52:运行态圆点迁侧栏会话行左缘(顶栏不再双显) */}
          </span>
        )}
        {/* ⋯ 会话操作钮(2026-10-22 用户裁定:归档直连钮收敛为 ⋯ 弹窗——置顶⇄/归档⇄,运行中禁用)。
            辅助对话不渲染(2026-10-23 用户裁定:fixedTitle==='' 即辅助会话,无会话级操作面)。
            2026-10-24 用户裁定:紧跟标题左聚(不再被计数钮的 auto 边距推到最右),计数钮居其右 */}
        {fixedTitle !== '' && (
          <button type="button" className="sx-iconbtn" data-tip={t('Session actions', '会话操作')}
            aria-label={t('Session actions', '会话操作')}
            onMouseDown={(e) => e.stopPropagation()} // 锚钮自身不触发 document 外点收(toggle 不被击穿)
            onClick={(e) => {
              e.stopPropagation();
              setAskArchive(null); // 重开菜单时收掉残留确认弹窗
              loadPinned();
              if (menu !== null) { setMenu(null); return; } // toggle:再点 ⋯ 收起
              const r = e.currentTarget.getBoundingClientRect();
              setMenu({ x: Math.round(r.right), y: Math.round(r.bottom) });
            }}
          >
            <MoreHorizontal size={16} strokeWidth={1.75} />
          </button>
        )}
        {/* 2026-11-17 用户裁定「上面的状态普通模式下应该也显示,不然用户怎么去看当前状态」:
            计数按钮组=会话当前状态可视面,两种模式都显示(空 blocks 自身返回 null) */}
        <ChatDynButtons blocks={blocks ?? []} onOpenTab={onOpenTab} />
        {/* 2026-10-27 用户裁定:电脑控制期间会话名行右亮「正在控制」边框徽标(控制类 computer-use
            工具在跑,use-chat-derived 派生,轮收束即隐) */}
        {computerUseActive === true && (
          <span className="sx-controlling-badge" role="status">
            {t('Sunshinex is controlling your computer', 'Sunshinex 正在控制你的电脑')}
          </span>
        )}
        {/* 2026-10-24 拖拽重构:顶栏窗拖拽单点落本空白带(顶栏左聚布局,钮全在带左,带吸右侧余量)——
            旧「容器 drag+按钮挖孔」在 CSS zoom 下拖拽位图挖孔坐标错位,抽屉态窗控簇([|]−□×)真实
            按下被吞(用户实测「抽屉态 [|] 点不动」根因);空白带与一切按钮几何互斥,无孔可挖 */}
        <div className="sx-topbar-drag" data-drag-band aria-hidden="true" />
        {/* 工作区总改动(2026-11-10 用户裁定「放右侧更和谐;实时 +A −D,点击开审查页」):ghost 钮贴窗控簇左,
            图标+±行数同审查页口径,零变动/非 git 不渲染 */}
        {changesTotal !== undefined && changesTotal !== null && (
          <button type="button" className="chat-changes-total" data-tip={t('Open review', '打开审查')} aria-label="open review" onClick={() => onOpenTab?.('diff')}>
            <GitCompare size={14} strokeWidth={1.75} aria-hidden="true" />
            <span className="sx-change-add">+{changesTotal.add}</span>
            <span className="sx-change-del">−{changesTotal.del}</span>
          </button>
        )}
        {/* Sunx 会话群入口（2026-11-27 用户裁定）：贴窗控簇左，点击进入所属群聊；群不存在/
            旧 daemon 不渲染（sessionGroupId 反查失败=无钮） */}
        {isSunx && sessionGroupId !== undefined && onOpenGroupChat !== undefined && (
          <button
            type="button"
            className="sx-iconbtn chat-group-open"
            aria-label="open group chat"
            data-tip={t('Open group chat', '进入群聊')}
            onClick={() => onOpenGroupChat(sessionGroupId)}
          >
            <MessagesSquare size={16} strokeWidth={1.75} />
          </button>
        )}
        {menu !== null && fixedTitle !== '' && (
          <SessionRowMenu x={menu.x} y={menu.y} onClose={() => setMenu(null)} items={menuItems} />
        )}
        {/* 标题信息卡(2026-12-10 用户裁定:hover 显/触摸点击显;portal 挂 body——顶栏 overflow
            无裁剪语义但 fixed 坐标系干净,SessionRowMenu 同族先例) */}
        {metaOpen && metaPos !== null && (
          <TitleMetaCard
            pos={metaPos}
            label={displayTitle}
            meta={titleMeta}
            isChannelChat={isChannel}
            chatId={channelChatId}
            onEnter={() => {
              if (metaTimers.current.close !== undefined) window.clearTimeout(metaTimers.current.close);
              metaTimers.current.close = undefined;
            }}
            onLeave={metaLeave}
          />
        )}
        {editorMenu !== null && (
          <SessionRowMenu
            x={editorMenu.x}
            y={editorMenu.y}
            onClose={() => setEditorMenu(null)}
            items={editors.map((e) => ({
              id: e.id,
              label: e.name,
              tail: e.id === defaultEditor ? <Check size={14} strokeWidth={2.25} /> : undefined,
              active: e.id === defaultEditor,
              // 默认应用图标位挂 ✓(参考图口径:勾标在选中项上);点选只设默认不启动(误触根因,2d80c7e)
              icon: editorIcon(e.id, 14),
              onSelect: () => pickEditor(e.id),
            }))}
          />
        )}
        {askArchive !== null && fixedTitle !== '' && (
          // 归档二次确认弹窗(同款弹层件;外点/Esc 即取消)
          <SessionRowMenu
            x={askArchive.x}
            y={askArchive.y}
            onClose={() => setAskArchive(null)}
            items={[
              // 确认文案随域(2026-11-24:sunx 走本弹窗=归档 Sunx 语义,与标准 归档会话 区分)
              { id: 'confirm', label: t('Confirm archive', '确认归档'), onSelect: () => onArchive(true) },
              { id: 'cancel', label: t('Cancel', '取消'), onSelect: () => undefined },
            ]}
          />
        )}
        {/* [|] 侧栏开关退役(2026-10-23 用户裁定):全局唯一切换钮=右上窗控簇(桌面)/固定右上钮(web) */}
    </header>
    {charterOpen && (
      <NewSunxDialog
        open
        /* 群组随行（2026-11-28 四轮裁定「编辑 Sunx 也要有固定的群组」）：会话所属群反查值
           （sessionGroupId,群入口钮同源）进编辑档,弹窗禁用态展示 */
        edit={{ sessionId, name: displayTitle, root, ...(sessionGroupId !== undefined ? { groupId: sessionGroupId } : {}) }}
        conn={conn}
        onClose={() => setCharterOpen(false)}
        onEdited={onAdoptTitle} // 改名乐观上屏+侧栏联动(dialog 自管 renameSession 落盘,通道不重发)
      />
    )}
    </>
  );
});

/** 标题信息卡卡体(2026-12-10):侧栏会话悬浮卡(.sx-sess-card)同视觉语言,**内容与菜单 hover 卡
 *  完全一致**(2026-12-10 用户复裁定「把会话名称也显示出来吧,内容完全和菜单 hover 内容一致」
 *  ——头行会话名+复制钮回归,此前「去标题头行」裁定作废);行序/图标/复制钮逐行对齐
 *  SessionHoverCard(名/群组/聊天 id/远程设备两行+状态标/工作区路径/分支/轮步[用量开关]/建档)。
 *  fixed 左对齐锚下(侧栏卡是右缘贴挂+垂直居中,本卡随顶栏锚行);transform 复位走
 *  .sx-sess-card.sx-title-meta-pop(双类压回,单类会被 .sx-sess-card 声明序反杀)。 */
function TitleMetaCard(props: {
  readonly pos: { x: number; y: number };
  readonly label: string;
  readonly meta: {
    rootPath?: string;
    remotePath?: string;
    branch?: string;
    runs?: number;
    steps?: number;
    createdAt?: string;
    group?: string;
    hostName?: string;
    deviceAddr?: string;
    deviceState?: RemoteHostState;
    chatTitle?: string;
  } | null;
  readonly isChannelChat: boolean;
  readonly chatId?: string;
  readonly onEnter: () => void;
  readonly onLeave: () => void;
}): JSX.Element {
  const m = props.meta;
  // 固定宽 280(2026-12-10 用户裁定「应该固定宽度,应用放不下时才缩窄」——侧栏悬浮卡同口径
  // Math.max(120, min(280, 可用宽))):锚在标题左缘、向右铺,可用宽=视口−锚 x 坐标−右留白;
  // 窗口窄到放不下才等比缩,下限 120
  const z = zoomScale();
  const avail = (window.innerWidth - props.pos.x - 12) / z;
  const width = Math.max(120, Math.min(280, avail));
  const remote = m?.rootPath !== undefined && m.rootPath !== '' && isRemoteRoot(m.rootPath);
  const hostLabel = m?.hostName !== undefined && m.hostName !== '' ? m.hostName : t('Remote workspace', '远程工作区');
  const usageOn = readUsageStats();
  const stats: string[] = [];
  if (usageOn && m?.runs !== undefined) stats.push(t(`${m.runs} run${m.runs === 1 ? '' : 's'}`, `${m.runs} 轮`));
  if (usageOn && m?.steps !== undefined) stats.push(t(`${m.steps} step${m.steps === 1 ? '' : 's'}`, `${m.steps} 步`));
  const chatId = props.chatId;
  return createPortal(
    <div className="sx-sess-card sx-title-meta-pop" style={{ left: props.pos.x / z, top: props.pos.y / z, width }} onMouseEnter={props.onEnter} onMouseLeave={props.onLeave}>
      <div className="sx-sess-card-name">
        {props.label}
        <CardCopy text={props.label} label={t('Copy session name', '复制会话名')} />
      </div>
      {m?.group !== undefined && m.group !== '' && (
        <>
          <div className="sx-sess-card-divider" role="separator" />
          <div className="sx-sess-card-path">
            <MessagesSquare size={14} strokeWidth={1.75} aria-hidden="true" />
            <span>{m.group}</span>
          </div>
        </>
      )}
      {props.isChannelChat && (m?.chatTitle ?? chatId) !== undefined && (m?.chatTitle ?? chatId) !== '' && (
        <>
          <div className="sx-sess-card-divider" role="separator" />
          <div className="sx-sess-card-path" data-tip={m?.chatTitle ?? chatId}>
            <MessagesSquare size={14} strokeWidth={1.75} aria-hidden="true" />
            <span>{m?.chatTitle ?? chatId}</span>
            {/* 聊天名缺席只剩 id 时才出复制钮(侧栏卡同口径:有名字时复制在会话名/菜单) */}
            {m?.chatTitle === undefined && chatId !== undefined && chatId !== '' && (
              <CardCopy text={chatId} label={t('Copy chat ID', '复制聊天 ID')} />
            )}
          </div>
        </>
      )}
      {remote && (
        <>
          <div className="sx-sess-card-divider" role="separator" />
          <div className="sx-sess-card-row">
            <Cloud size={14} strokeWidth={1.75} aria-hidden="true" />
            <span>{hostLabel}</span>
            {m?.deviceState !== undefined && <RemoteStatusBadge state={m.deviceState} title={m.deviceAddr} />}
          </div>
          {m?.deviceAddr !== undefined && m.deviceAddr !== '' && (
            <div className="sx-sess-card-row">
              <Server size={14} strokeWidth={1.75} aria-hidden="true" />
              <span>{m.deviceAddr}</span>
            </div>
          )}
        </>
      )}
      {m?.rootPath !== undefined && m.rootPath !== '' && (
        <>
          <div className="sx-sess-card-divider" role="separator" />
          <div className="sx-sess-card-path">
            <Folder size={14} strokeWidth={1.75} aria-hidden="true" />
            <span>{remote ? (m.remotePath ?? m.rootPath) : m.rootPath}</span>
            <CardCopy text={m.rootPath} label={props.isChannelChat ? t('Copy workspace path', '复制工作区路径') : t('Copy project path', '复制项目地址')} />
          </div>
        </>
      )}
      {m?.branch !== undefined && m.branch !== '' && (
        <div className="sx-sess-card-row">
          <GitBranch size={14} strokeWidth={1.75} />
          <span>{m.branch}</span>
          <CardCopy text={m.branch} label={t('Copy branch name', '复制分支名')} />
        </div>
      )}
      {stats.length > 0 && (
        <div className="sx-sess-card-row">
          <Layers size={14} strokeWidth={1.75} />
          <span>{stats.join(' · ')}</span>
        </div>
      )}
      {m?.createdAt !== undefined && (
        <div className="sx-sess-card-row">
          <Clock size={14} strokeWidth={1.75} />
          <span>{t(`created ${shortLocalTime(m.createdAt)}`, `创建于 ${shortLocalTime(m.createdAt)}`)}</span>
        </div>
      )}
    </div>,
    document.body,
  );
}
