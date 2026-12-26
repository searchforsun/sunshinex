import { memo, useState } from 'react';
import type { MouseEvent as ReactMouseEvent } from 'react';
import type { SessionRow, WorkspaceRow } from '../connection';
import { t, useLanguage } from '../i18n';
import { isRemoteExpose } from '../ui-util';
import { Archive, ChevronRight, Cloud, Folder, FolderOpen, FolderTree, MoreHorizontal, Settings, SquarePen, Trash2, X } from 'lucide-react';
import { SessionRow as SessionRowView, SortPop, useConfirmOutsideCancel } from './project-menu-util';
import type { SessionEditTarget } from './project-menu-util';
import { SessionRowMenu } from '../components/session-row-menu';
import { FolderAddIcon } from '../components/project-row-ui';
import { visibleWorkspaces } from './project-menu-util';
import { sortSidebarSessions } from './sidebar-session-sort';
import { wsName } from '../ui-util';
import { ModalShell } from '../components/modal-shell';
import { BusyContent } from '../components/busy';

/** 项目排序模式(三选):created=创建时间新→旧 / updated=更新时间新→旧 /
 *  natural=名称自然顺序;选择持久化 localStorage */
type WsSortMode = 'created' | 'updated' | 'natural';
const WS_SORT_KEY = 'sunshinex.ws-sort';
const WS_SORT_LABELS: Record<WsSortMode, { en: string; zh: string }> = {
  created: { en: 'Created time', zh: '创建时间' },
  updated: { en: 'Updated time', zh: '更新时间' },
  natural: { en: 'Natural order', zh: '自然顺序' },
};
const loadWsSort = (): WsSortMode => {
  const v = localStorage.getItem(WS_SORT_KEY);
  return v === 'created' || v === 'natural' ? v : 'updated';
};
/** 客户端重排(服务端缺省 mtime 新→旧;旧 daemon 无 createdAt 时该维度回退 mtime) */
const sortRows = (rows: WorkspaceRow[], mode: WsSortMode): WorkspaceRow[] => {
  const out = [...rows];
  if (mode === 'updated') out.sort((a, b) => b.mtime - a.mtime);
  else if (mode === 'created') out.sort((a, b) => (b.createdAt ?? b.mtime) - (a.createdAt ?? a.mtime));
  else out.sort((a, b) => wsName(a).localeCompare(wsName(b), undefined, { numeric: true, sensitivity: 'base' }));
  return out;
};

/** PROJECTS 区(D32 批PM-3 自 ProjectMenu 平移,行为零变化):分区头(折叠 + 添加工作区)
 *  + 工作区组列表(展开惰拉会话/组内行 attach)。纯渲染件,数据/动作 props 注入——
 *  分区折叠与添加工作区在途态(loadingWorkspaces/busy)留宿主；错误统一 toast 上浮，侧栏不画红字。 */
interface ProjectsSectionProps {
  readonly projectsOpen: boolean;
  readonly onToggleProjects: () => void;
  readonly busy: boolean;
  readonly onAddWorkspace: (e: ReactMouseEvent<HTMLButtonElement>) => void;
  readonly rows: WorkspaceRow[] | null;
  /** 工作区清单首拉在途（无缓存且未失败） */
  readonly loadingWorkspaces: boolean;
  /** 展开中的组 slug 集(「打开项目菜单不要自动关闭另一个项目的」:多组同开) */
  readonly openSlugs: ReadonlySet<string>;
  /** 组会话行按 slug 分桶(各组独立惰拉;拉取失败静默降级,下轮轮询自愈) */
  readonly sessionsBySlug: Readonly<Record<string, SessionRow[] | null>>;
  /** G14.2xx 组内会话默认收窄:24h 内活跃全显(上限 10),显示更多放全量,收起复位(按组分桶) */
  readonly showAllBySlug: Readonly<Record<string, boolean>>;
  readonly onGroupShowMore: (slug: string) => void;
  /** 移除工作区:组头 ⋯→移除——仅摘出侧栏,数据保留;重新添加即原地加回。
   *  「移除弹窗二选」:deleteSessions=true 连带清该项目全部会话档 */
  readonly onRemoveWorkspace: (slug: string, deleteSessions?: boolean) => void | Promise<unknown>;
  /** 组头 ⋯→重命名(公共项目组件 C2):use-rename-workspace 单点弹窗由宿主(ProjectMenu)装配,
   *  本区只回抛整行(slug 寻址+预填名=宿主取别名优先);缺席(conn 缺 renameWorkspace 旧桩)=
   *  菜单项不渲染(降级) */
  readonly onRenameWorkspace?: (row: WorkspaceRow) => void;
  /** 组头 ⋯→删除工作区项目(与项目选择器行菜单同件 use-delete-workspace):显式删除工作区
   *  并清理其 projectsRoot 持久化数据夹;缺席(conn 缺 refs/注销面旧桩)=菜单项不渲染(降级) */
  readonly onDeleteWorkspace?: (row: WorkspaceRow) => void;
  /** 目录页签:组头目录钮——开当前会话/项目第一会话的目录页签 */
  readonly onOpenDirectory: (root: string) => void;
  /** 会话行 hover tooltip 分支信息(root→current branch;ProjectMenu 缓存拉取) */
  readonly branchByRoot?: Record<string, string>;
  /** 会话行 hover 按需拉分支（懒加载：未缓存的 root 首次悬停才发 gitBranches） */
  readonly onNeedBranch?: (root: string) => void;
  /** 远程设备地址映射(hostId→档案 host 串 user@hostname/ip;公共项目组件 C3 hover 设备行数据源,
   *  ProjectMenu 按 remoteHosts join 合成;可选——缺席设备行只显主机名/通用标) */
  readonly hostAddrById?: Record<string, string>;
  /** 主机连接状态 join 表(「hover 信息也显示连接状态」;hostId→池观测态) */
  readonly hostStateById?: Record<string, 'ready' | 'idle' | 'connecting' | 'error'>;
  /** 远程主机设置跳转(「远程主机的三个点处,增加远程主机配置按钮,点击
   *  跳转远程主机设置页面」;缺席=菜单项不渲染) */
  readonly onOpenHostSettings?: () => void;
  readonly activeRoot: string;
  readonly activeSessionId: string;
  readonly runningIds: ReadonlySet<string>;
  readonly journalOfSession: ReadonlyMap<string, string>;
  readonly isUnseen: (id: string, updatedAt: number) => boolean;
  readonly onToggleGroup: (row: WorkspaceRow) => void;
  readonly onComposeIn: (root: string) => void;
  readonly onAttach: (root: string, journalId: string, journalUpdatedAt?: number) => void;
  /** 双击会话行打开重命名/编辑弹窗 */
  readonly onEditRow?: (row: SessionEditTarget) => void;
  /** T6 行内归档(落库 + 宿主重拉;确认 morph 由本组件行级 confirmId 承载) */
  readonly onArchiveRow: (id: string, archived: boolean) => void | Promise<unknown>;
  /** T6 归档页入口(组头归档箱钮;可选——未配时钮不渲染) */
  readonly onOpenArchived?: () => void;
  /** 归档层模式——组头改题「归档会话」+X 退出,列表体整替为归档行 */
  readonly archiveMode?: boolean;
  /** 归档层作用域(「归档 Sunx ≠ 归档会话」;「通道归档
   *  单独成域」):标题随域——'sunx'=「归档 Sunx」,'channel'=「归档通道」 */
  readonly archiveScope?: 'session' | 'sunx' | 'channel';
  readonly onExitArchive?: () => void;
  /** 置顶(GUI 专属):已钉 journalId 集(列表滤除)+ 行 hover 状态点位置顶钮。
   *  onPinRow 载荷携 kind 快照(PinEntry 形态字段,菜单分支消费) */
  readonly pinnedIds: ReadonlySet<string>;
  readonly onPinRow: (row: { id: string; root: string; title?: string; updatedAt: number; kind?: string }) => void;
}

export const ProjectsSection = memo(function ProjectsSection(props: ProjectsSectionProps): JSX.Element {
  useLanguage(); // memo 响应面:语言同步强制重渲染(memo bail 否则永钉启动期语言,混排根修)
  const { projectsOpen, onToggleProjects, busy, onAddWorkspace, rows, loadingWorkspaces, openSlugs, sessionsBySlug, activeRoot, activeSessionId, runningIds, journalOfSession, isUnseen, onToggleGroup, onComposeIn, onAttach, onEditRow, onArchiveRow, onOpenArchived, archiveMode, archiveScope, onExitArchive, pinnedIds, onPinRow, showAllBySlug, onGroupShowMore, onRemoveWorkspace, onRenameWorkspace, onDeleteWorkspace, onOpenDirectory, onOpenHostSettings } = props;
  /** T6 行内归档确认 morph:存确认中的行 id('' = 无;行级单份,他行点击即换位) */
  const [confirmId, setConfirmId] = useState('');
  useConfirmOutsideCancel(confirmId, () => setConfirmId('')); // 点外部取消归档确认(用户裁定)
  /** 项目排序(三选:创建时间/更新时间/自然顺序):组头排序钮弹层切换,
   *  localStorage 持久化;服务端缺省序=mtime 新→旧,客户端按模式重排 */
  const [wsSort, setWsSort] = useState<WsSortMode>(loadWsSort);
  const [sortOpen, setSortOpen] = useState(false);
  const pickSort = (m: WsSortMode): void => {
    setWsSort(m);
    localStorage.setItem(WS_SORT_KEY, m);
    setSortOpen(false);
  };
  /** 组头 ⋯ 移除弹层:存锚点坐标+slug,弹层随组头右缘下开 */
  const [removeAsk, setRemoveAsk] = useState<{ slug: string; x: number; y: number } | null>(null);
  /** 移除弹窗(「弹窗二次确认是否同时删除会话数据,还是只是移除项目,再次
   *  添加可显示当前项目会话数据」):deleteSessions 勾选态;确认即 onRemoveWorkspace 二参回抛 */
  const [removeDlg, setRemoveDlg] = useState<{ slug: string; name: string; deleteSessions: boolean } | null>(null);
  /** 移除确认异步在途：钮原地 loading 并禁连点 */
  const [removeBusy, setRemoveBusy] = useState(false);
  /** 可见工作区集(排序+默认锚点滤除单点):列表渲染与空态判据同源——
   *  「怎么没有暂无项目占位」:行集非空但可见集为空(仅剩默认锚点 sunshinex-default 被滤)时
   *  同样出「暂无项目」引导行,项目区不再裸组头 */
  const shownWorkspaces = visibleWorkspaces(sortRows(rows ?? [], wsSort));
  if (archiveMode === true) {
    /* 归档层:组头=「归档会话」+X 退出(无折叠无归档/新增钮);列表体=归档行 */
    return (
      <>
        <div className="sx-side-head sx-side-head-row sx-side-head-btn">
          <span>{archiveScope === 'sunx' ? t('Archive Sunx', '归档 Sunx') : archiveScope === 'channel' ? t('Archive channels', '归档通道') : t('Archived sessions', '归档会话')}</span>
          <span className="sx-side-head-actions">
            <button type="button" className="sx-iconbtn sx-archive-exit" data-tip={t('Exit archive', '退出归档')}
              aria-label="exit archive"
              onClick={(e) => { e.stopPropagation(); onExitArchive?.(); }}>
              <X size={14} strokeWidth={1.75} />
            </button>
          </span>
        </div>
      </>
    );
  }
  return (
    <>
        <div
          className="sx-side-head sx-side-head-row sx-side-head-btn"
          role="button"
          aria-expanded={projectsOpen}
          tabIndex={0}
          onClick={onToggleProjects}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              onToggleProjects();
            }
          }}
        >
          <span>{t('Projects', '项目')}</span>
          <ChevronRight size={14}
            strokeWidth={2}
            aria-hidden="true"
            className={`sx-side-chev${projectsOpen ? ' open' : ''}`}
          />
          {/* 归档钮挨着新项目钮右侧成簇贴右——组头 space-between 会把裸子元素撑散,包右贴容器 */}
          <span className="sx-side-head-actions">
            {/* 排序钮(归档左侧)+三选弹层(SortPop 共用件) */}
            <SortPop
              open={sortOpen}
              ariaLabel={t('Sort projects', '项目排序')}
              buttonLabel="sort projects"
              items={(['created', 'updated', 'natural'] as const).map((m) => ({ mode: m, label: t(WS_SORT_LABELS[m].en, WS_SORT_LABELS[m].zh) }))}
              mode={wsSort}
              onPick={pickSort}
              onClose={() => setSortOpen(false)}
              onToggle={() => setSortOpen((v) => !v)}
            />
            {onOpenArchived !== undefined && (
              <button type="button" className="sx-iconbtn" data-tip={t('Archived sessions', '归档会话')}
                aria-label="archived sessions"
                onClick={(e) => { e.stopPropagation(); onOpenArchived(); }}>
                <Archive size={14} strokeWidth={1.75} />
              </button>
            )}
            {!isRemoteExpose() && (
              <button
                type="button"
                className="sx-iconbtn"
                aria-label="add workspace"
                data-tip={t('Open a folder as workspace', '打开文件夹作为工作区')}
                disabled={busy}
                onClick={onAddWorkspace}
              >
                <FolderAddIcon size={14} />
              </button>
            )}
          </span>
        </div>
        <div className={`sx-collapse${projectsOpen ? ' open' : ''}`}>
          <ul className="workspace-list sx-groups" aria-label="workspace groups">
            {loadingWorkspaces && <li className="home-loading">{t('Loading workspaces...', '加载工作区...')}</li>}
            {rows !== null && shownWorkspaces.length === 0 && (
              <li className="no-sessions">{t('No projects yet', '暂无项目')}</li>
            )}
            {shownWorkspaces.map((row) => {
              const root = row.root; // const 捕获:root 收窄可入回调
              // 本组数据/开合态(多组同开:各行只读自己的桶,互不串档)
              const groupSessions = sessionsBySlug[row.slug] ?? null;
              const groupOpen = openSlugs.has(row.slug);
              // 折叠态运行中蓝点:daemon /workspaces 域级标记 + 客户端实时兜底(当前运行会话/已载组行)
              const isRowRunning = (sr: SessionRow): boolean => {
                const active = activeSessionId !== '' && (sr.liveSessionId === activeSessionId || journalOfSession.get(activeSessionId) === sr.id);
                return active ? runningIds.has(activeSessionId) : sr.liveSessionId !== undefined && sr.liveSessionId !== activeSessionId;
              };
              const groupHasRunning =
                row.running === true ||
                (root !== undefined && activeRoot === root && activeSessionId !== '' && runningIds.has(activeSessionId)) ||
                (groupSessions ?? []).some(isRowRunning);
              // G14.2xx 组内会话默认收窄:默认显 24h 内活跃(最多 10;活跃不足 10 有几条显几条),
              // 「显示更多」放全量、「收起」复位;当前打开的会话恒显(避免点开后从列表消失)
              // 排序:24h 活跃会话按首次活跃(createdAt)定位,不随最新活动时间跳序(2026-12-23 用户裁定)
              const now24 = Date.now() - 24 * 60 * 60 * 1000;
              const sorted24 = sortSidebarSessions(groupSessions ?? []);
              const activeN = sorted24.filter((sr) => sr.updatedAt >= now24).length;
              const defN = Math.min(10, Math.max(activeN, 1));
              const showAll = showAllBySlug[row.slug] === true;
              const isActiveRow = (sr: SessionRow) =>
                activeSessionId !== '' && (sr.liveSessionId === activeSessionId || journalOfSession.get(activeSessionId) === sr.id);
              // 置顶滤除先行(分页只数实际可显示行——钉/归档过滤不计为隐藏内容)
              const listable = sorted24.filter((sr: SessionRow) => !pinnedIds.has(sr.id));
              const headRows = showAll ? listable : listable.slice(0, defN);
              const tailRows = showAll ? [] : listable.slice(defN).filter((sr: SessionRow) => isActiveRow(sr));
              const visible = [...headRows, ...tailRows];
              const hidden = listable.length - visible.length;
              const groupShowMore = () => onGroupShowMore(row.slug);
              return (
                <li
                  key={row.slug}
                  className={`workspace-item${root === undefined ? ' no-root' : ''}`}
                  style={{ position: 'relative' }}
                >
                  <div className="workspace-row" style={{ display: 'flex', alignItems: 'center' }}>
                    <button
                      type="button"
                      className={`workspace-toggle sx-group-head${root !== undefined && root === activeRoot ? ' active' : ''}`}
                      disabled={root === undefined}
                      aria-expanded={groupOpen}
                      data-root={root} /* 路径 tooltip 退役后,测试定位改走无视觉 data-root */
                      onClick={() => onToggleGroup(row)}
                    >
                      {/* 项目位图标分流(「项目分组远程行=云图标 项目名 主机标识」):
                          远程 Cloud/本地 Folder(开合换态);名后缀=主机标识(「默认
                          是主机名(别名),详情只在编辑/hover 露」——别名优先,缺别名回主机地址
                          (hostAddrById 查表),双缺零后缀) */}
                      <span className={`sx-ws-folder${row.kind === 'remote' && row.hostId !== undefined && props.hostStateById?.[row.hostId] === 'error' ? ' is-err' : ''}`} aria-hidden="true">
                        {row.kind === 'remote' ? (
                          // 连接失败云图标变红(「无法连接远程主机时,云图标变成红色」:
                          // hostStateById 池观测 error → err 色标,复连成功随状态帧回落)
                          <Cloud size={16} strokeWidth={1.75} />
                        ) : groupOpen ? (
                          <FolderOpen size={16} strokeWidth={1.75} />
                        ) : (
                          <Folder size={16} strokeWidth={1.75} />
                        )}
                      </span>
                      <span className="ws-slug sx-ws-name">{wsName(row)}</span>
                      {!groupOpen && groupHasRunning && (
                        <span
                          className="sx-ws-running-dot"
                          role="img"
                          aria-label={t('Running session', '运行中会话')}
                          data-tip={t('This project has a running session', '该项目有运行中的会话')}
                        />
                      )}
                      {(() => {
                        const alias = (row.hostName ?? '').trim();
                        const addr = row.hostId !== undefined ? props.hostAddrById?.[row.hostId] : undefined;
                        const suffix = alias !== '' ? alias : (addr ?? '');
                        return suffix !== '' && row.kind === 'remote' && <span className="sx-ws-addr">{suffix}</span>;
                      })()}
                    </button>
                    {/* 计数徽章移出组头按钮,作为行内均匀项贴 ⋯ 簇左侧
                        (与行尾按钮同距同节奏;点击同切换组展开) */}
                    {/* 四图标簇(计数/⋯/目录/新会话)静默态整簇隐没不占位,
                        项目名占满全行;行 hover/focus 整簇淡入覆盖名尾(左缘渐隐垫保可读) */}
                    <span className="ws-row-actions">
                      <button
                        type="button"
                        className="ws-count sx-count"
                        aria-label={`${t('Sessions', '会话数')} ${row.sessionCount}`}
                        disabled={root === undefined}
                        onClick={() => onToggleGroup(row)}
                      >
                        {row.sessionCount}
                      </button>
                      {/* 组头 ⋯ 操作钮(hover 显形 sx-iconbtn 同款,居新会话钮左侧;
                          「远程控制不显示编辑/删除/移除按钮」:暴露面整钮收起) */}
                      {!isRemoteExpose() && (
                        <button
                          type="button"
                          aria-label={`workspace actions ${row.slug}`}
                          className="sx-iconbtn"
                          data-tip={t('Workspace actions', '工作区操作')}
                          onMouseDown={(e) => e.stopPropagation()} // 锚钮自身不触发 document 外点收(toggle 不被击穿)
                          onClick={(e) => {
                            e.stopPropagation();
                            const r = e.currentTarget.getBoundingClientRect();
                            setRemoveAsk((v) => (v?.slug === row.slug ? null : { slug: row.slug, x: Math.round(r.right), y: Math.round(r.bottom) }));
                          }}
                        >
                          <MoreHorizontal size={14} strokeWidth={1.75} />
                        </button>
                      )}
                      {/* 组头目录钮:⋯ 与新会话之间——开当前会话/项目第一会话的
                          目录页签 */}
                      {root !== undefined && (
                        <button
                          type="button"
                          aria-label={`open directory ${row.slug}`}
                          className="sx-iconbtn"
                          data-tip={t('Open directory tab', '打开目录页签')}
                          onMouseDown={(e) => e.stopPropagation()}
                          onClick={(e) => {
                            e.stopPropagation();
                            onOpenDirectory(root);
                          }}
                        >
                          <FolderTree size={14} strokeWidth={1.75} />
                        </button>
                      )}
                      {root !== undefined && (
                        <button
                          type="button"
                          aria-label={`new session in ${row.slug}`}
                          className="sx-iconbtn"
                          data-tip={t('New chat in this project', '在此项目中新对话')}
                          onClick={() => onComposeIn(root)}
                        >
                          <SquarePen size={14} strokeWidth={1.75} />
                        </button>
                      )}
                    </span>
                  </div>
                  {root !== undefined && (
                    <div className={`sx-collapse${groupOpen ? ' open' : ''}`}>
                      <ul className="session-list" aria-label="sessions">
                        {/* G14.35:RECENTS 只收默认锚点会话,组内列表恢复展示本项目全部会话 */}
                        {groupSessions !== null && groupSessions.length === 0 && (
                          <li className="no-sessions">{t('No sessions', '暂无会话')}</li>
                        )}
                        {visible.map((sr) => {
                          // G14.2xx running 身份按会话记(runningIds 含本行映射会话);他会话看 daemon 标注
                          const active =
                            activeSessionId !== '' &&
                            (sr.liveSessionId === activeSessionId || journalOfSession.get(activeSessionId) === sr.id);
                          const running = active
                            ? runningIds.has(activeSessionId)
                            : sr.liveSessionId !== undefined && sr.liveSessionId !== activeSessionId;
                          const label = sr.title ?? sr.firstUser ?? t('New session', '新会话');
                          // G14.188 项目组会话行同样 hover 出会话信息(与最近会话行同款;贴主对话缘);
                          // 四段悬浮卡制:文本 meta 行退役,info 直传卡面(分支名根组取)
                          return (
                            <SessionRowView
                              key={sr.id}
                              rowId={sr.id}
                              label={label}
                              {...(sr.goal !== undefined ? { goal: sr.goal } : {})}
                              onNeedBranch={props.onNeedBranch}
                              info={{
                                // 行根优先(树会话):隔离会话 sr.root=工作树路径,分支/地址都按真根取
                                branch: root !== undefined ? props.branchByRoot?.[sr.root ?? root] ?? props.branchByRoot?.[root] : undefined,
                                runs: sr.runs,
                                steps: sr.steps,
                                createdAt: sr.createdAt,
                                rootPath: sr.root !== undefined && sr.root !== '' ? sr.root : root,
                                // 主机名随组(Task 14):远程组行卡显主机显示名(本地组不落键,卡面零变化)
                                ...(row.kind === 'remote' && row.hostName !== undefined && row.hostName !== '' ? { hostName: row.hostName } : {}),
                                // 设备地址(C3,「hover 加所属设备 ip 用户」):ProjectMenu 按
                                // remoteHosts join 合成 hostId→host 串透传;缺映射=设备行只显主机名/通用标
                                ...(row.kind === 'remote' && row.hostId !== undefined && props.hostAddrById?.[row.hostId] !== undefined ? { deviceAddr: props.hostAddrById[row.hostId] } : {}),
                                ...(row.kind === 'remote' && row.hostId !== undefined && props.hostStateById?.[row.hostId] !== undefined ? { deviceState: props.hostStateById[row.hostId] } : {}),
                              }}
                              updatedAt={sr.updatedAt}
                              {...(sr.runStartedAt !== undefined ? { runStartedAt: sr.runStartedAt } : {})}
                              active={active}
                              running={running}
                              awaiting={sr.awaiting === true}
                              scheduled={sr.scheduled === true}
                              unseen={isUnseen(sr.id, sr.updatedAt)}
                              busy={busy}
                              onOpen={() => {
                                if (root === undefined) return;
                                onAttach(sr.root !== undefined && sr.root !== '' ? sr.root : root, sr.id, sr.updatedAt);
                              }}
                              onEdit={onEditRow !== undefined ? () => onEditRow({
                                id: sr.id, label,
                                root: sr.root !== undefined && sr.root !== '' ? sr.root : root,
                                ...(sr.kind !== undefined ? { kind: sr.kind } : {}),
                                ...(sr.liveSessionId !== undefined ? { liveSessionId: sr.liveSessionId } : {}),
                              }) : undefined}
                              pin={root !== undefined ? {
                                onPin: () => onPinRow({ id: sr.id, root, title: sr.title ?? sr.firstUser ?? '', updatedAt: sr.updatedAt, ...(sr.kind !== undefined ? { kind: sr.kind } : {}) }),
                              } : undefined}
                              confirmId={confirmId}
                              onArm={() => setConfirmId(sr.id)}
                              onConfirm={() => { setConfirmId(''); return onArchiveRow(sr.id, true); }}
                              dragEntity={{
                                kind: row.kind === 'remote' ? 'remote' : 'session',
                                id: sr.id,
                                label,
                                ...(sr.file !== undefined && sr.file !== '' ? { file: sr.file } : {}),
                                ...(root !== undefined ? { root: sr.root !== undefined && sr.root !== '' ? sr.root : root } : {}),
                              }}
                            />
                          );
                            })}
                        {hidden > 0 && (
                          <li key="more" className="session-more" role="button" tabIndex={0} onClick={groupShowMore}
                            onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); groupShowMore(); } }}>
                            {t('Show more', '显示更多')}
                          </li>
                        )}
                      </ul>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        </div>
        {removeAsk !== null && !isRemoteExpose() && (() => {
          // 目标行(removeAsk 期 rows 已在;供远程主机设置项判型)
          const askRow = (rows ?? []).find((x) => x.slug === removeAsk.slug);
          return (
          <SessionRowMenu
            x={removeAsk.x}
            y={removeAsk.y}
            onClose={() => setRemoveAsk(null)}
            items={[
              // 重命名(公共项目组件 C2):use-rename-workspace 单点弹窗,宿主按行装配;conn 缺
              // 写面=项不渲染(降级)。远程暴露面整菜单收起(「远程控制不
              // 显示编辑/删除/移除按钮」)
              ...(onRenameWorkspace !== undefined
                ? [
                    {
                      id: 'edit',
                      label: t('Edit workspace project', '编辑工作区项目'),
                      icon: <SquarePen size={14} strokeWidth={1.75} aria-hidden="true" />,
                      onSelect: () => {
                        const row = (rows ?? []).find((x) => x.slug === removeAsk.slug);
                        if (row !== undefined) onRenameWorkspace(row);
                      },
                    },
                  ]
                : []),
              // 远程主机设置(「远程主机的三个点处,增加远程主机配置按钮,点击
              // 跳转远程主机设置页面」):远程行专属,宿主 onOpenHostSettings 跳设置远程主机面
              ...(askRow?.kind === 'remote' && onOpenHostSettings !== undefined
                ? [
                    {
                      id: 'host-settings',
                      label: t('Remote host settings', '远程主机设置'),
                      icon: <Settings size={14} strokeWidth={1.75} aria-hidden="true" />,
                      onSelect: () => onOpenHostSettings(),
                    },
                  ]
                : []),
              {
                id: 'remove',
                label: t('Remove project', '移除项目'),
                icon: <X size={14} strokeWidth={1.75} aria-hidden="true" />,
                onSelect: () => {
                  setRemoveDlg({ slug: removeAsk.slug, name: askRow !== undefined ? wsName(askRow) : removeAsk.slug, deleteSessions: false });
                },
              },
              // 删除工作区项目(与项目选择器行菜单同件 use-delete-workspace):显式删除=清理
              // projectsRoot/<slug> 持久化数据夹并注销工作区;conn 缺 refs/注销面=项不渲染(降级)
              ...(onDeleteWorkspace !== undefined
                ? [
                    {
                      id: 'delete',
                      label: t('Delete workspace project', '删除工作区项目'),
                      icon: <Trash2 size={14} strokeWidth={1.75} aria-hidden="true" />,
                      danger: true,
                      onSelect: () => {
                        const row = (rows ?? []).find((x) => x.slug === removeAsk.slug);
                        if (row !== undefined) onDeleteWorkspace(row);
                      },
                    },
                  ]
                : []),
            ]}
          />
          );
        })()}
        {/* 移除弹窗：二选一整卡（默认仅移除项目保留数据/选删=移除并永久删除全部会话）——
            两种模式各自说明整体后果（侧栏/下拉/文件夹/会话/重新添加），按钮文案与危险色随选态切换 */}
        {removeDlg !== null && (
          <ModalShell
            title={t('Remove project', '移除项目')}
            onClose={() => { if (!removeBusy) setRemoveDlg(null); }}
            modifier="sx-turn-confirm"
            portal
            closeButton={false}
          >
            <div className="sx-turn-confirm-body sx-remove-body">
              <p className="sx-remove-lead">{t(`Remove "${removeDlg.name}" from the left project list?`, `将「${removeDlg.name}」从左侧项目列表中移除？`)}</p>
              <div className="sx-remove-options" role="radiogroup" aria-label={t('Removal mode', '移除方式')}>
                <label className={`sx-remove-option${removeDlg.deleteSessions ? '' : ' selected'}`}>
                  <input
                    type="radio"
                    name="sx-remove-project-mode"
                    checked={!removeDlg.deleteSessions}
                    disabled={removeBusy}
                    onChange={() => setRemoveDlg({ ...removeDlg, deleteSessions: false })}
                  />
                  <span className="sx-remove-option-body">
                    <span className="sx-remove-option-title">{t('Remove from sidebar only', '仅从侧栏移除')}</span>
                    <span className="sx-remove-option-desc">
                      {t(
                        'Hides the project from the left project list. The project folder and all sessions are kept, and the project stays available in the project selector; re-adding it restores the sidebar entry and every session.',
                        '只从左侧项目列表隐藏，不删除项目文件夹或任何会话。项目仍可在项目下拉中选用，重新添加即可恢复侧栏显示和全部会话。',
                      )}
                    </span>
                  </span>
                </label>
                <label className={`sx-remove-option is-danger${removeDlg.deleteSessions ? ' selected' : ''}`}>
                  <input
                    type="radio"
                    name="sx-remove-project-mode"
                    checked={removeDlg.deleteSessions}
                    disabled={removeBusy}
                    onChange={() => setRemoveDlg({ ...removeDlg, deleteSessions: true })}
                  />
                  <span className="sx-remove-option-body">
                    <span className="sx-remove-option-title">{t('Remove and permanently delete all sessions', '移除并永久删除全部会话')}</span>
                    <span className="sx-remove-option-desc">
                      {t(
                        'Removes the project from the left list and permanently deletes every session in it — this cannot be undone. The project folder itself is untouched, and re-adding it later starts with no sessions.',
                        '从左侧列表移除项目，并永久删除该项目的全部会话记录，删除后无法恢复。项目文件夹本身不受影响，之后重新添加只会得到一个空项目。',
                      )}
                    </span>
                  </span>
                </label>
              </div>
            </div>
            <div className="sx-turn-confirm-actions">
              <button type="button" disabled={removeBusy} onClick={() => setRemoveDlg(null)}>
                {t('Cancel', '取消')}
              </button>
              <button
                type="button"
                className={removeDlg.deleteSessions ? 'sx-danger-solid' : 'sx-confirm-solid'}
                disabled={removeBusy}
                aria-busy={removeBusy}
                onClick={() => {
                  if (removeBusy) return;
                  const result = onRemoveWorkspace(removeDlg.slug, removeDlg.deleteSessions);
                  if (result !== undefined && typeof (result as PromiseLike<unknown>).then === 'function') {
                    setRemoveBusy(true);
                    void Promise.resolve(result).catch(() => undefined).finally(() => {
                      setRemoveBusy(false);
                      setRemoveDlg(null);
                    });
                    return;
                  }
                  setRemoveDlg(null);
                }}
              >
                <BusyContent busy={removeBusy}>
                  {removeDlg.deleteSessions ? t('Remove and delete sessions', '移除并删除会话') : t('Remove only', '仅移除')}
                </BusyContent>
              </button>
            </div>
          </ModalShell>
        )}
    </>
  );
});
