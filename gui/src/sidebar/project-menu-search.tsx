import { RunSpinner } from '../components/run-spinner';
import { useRef, useState } from 'react';
import type { ScheduleJobView, SessionRow, WorkspaceRow } from '../connection';
import type { RecentArtifactRow } from '../artifacts';
import { artifactKey, artifactKindLabel, artifactTitleOf } from '../artifacts';
import { wsName } from '../ui-util';
import { entryTexts, getLanguage, msg } from '../i18n';
import { LiveTime } from '../components/live-time';
import { Clock, FileText, Folder, Globe, Keyboard, Search, Settings, Terminal, Zap } from 'lucide-react';
import { SunxIcon } from '../sunx-icon';
import { fuzzyHit, rowRunning, sessionMetaLine, visibleWorkspaces } from './project-menu-util';
import { SearchCatBar, SearchSectionHead, useSearchListNav } from '../search-kit';
import { SETTINGS_SEARCH_ITEMS } from '../settings/settings-search';
import type { SettingsSearchItem } from '../settings/settings-search';
import type { SearchAction } from '../search-actions';

/** 分类过滤(搜索框下常驻:内容类型 + 设置项 + 操作,全 App 可搜) */

/** BiText 呈现取词(P5 批F 数据契约豁免，spec §5.3 第 7 项：词库派生 BiText 对的当前语言面——settings-search 索引消费;词库键一律走 msg) */
const pickBi = (en: string, zh: string): string => (getLanguage() === 'zh' ? zh : en);
/** 搜索动作双语匹配面(entryTexts 直读注册表,en+zh+键位提示全进索引,语言无关检索) */
const actionTextsOf = (a: SearchAction): string => {
  const t = entryTexts(a.key);
  return `${t?.text.en ?? ''} ${t?.text.zh ?? ''} ${a.hint ?? ''}`;
};
type SearchCat = 'all' | 'project' | 'session' | 'sunx' | 'artifact' | 'schedule' | 'settings' | 'action';

type SessionHit = SessionRow & { root: string; slug: string };
type SearchEntry =
  | { readonly kind: 'project'; readonly row: WorkspaceRow }
  | { readonly kind: 'session' | 'sunx'; readonly row: SessionHit }
  | { readonly kind: 'artifact'; readonly row: RecentArtifactRow }
  | { readonly kind: 'schedule'; readonly row: ScheduleJobView }
  | { readonly kind: 'setting'; readonly row: SettingsSearchItem }
  | { readonly kind: 'action'; readonly row: SearchAction };

/** 定时任务行右侧元信息:终态/暂停优先,其次下次运行倒计时(UI 相对时间,非写链面) */
function scheduleMetaOf(job: ScheduleJobView): string {
  if (job.ended === true) return msg('schedule.state.ended');
  if (job.enabled === false) return msg('schedule.state.paused');
  if (job.nextRunAt === null) return msg('sidebar.search.scheduledIdle');
  const diff = job.nextRunAt - Date.now();
  if (diff <= 0) return msg('sidebar.search.dueNow');
  const m = Math.floor(diff / 60_000);
  if (m < 60) return msg('sidebar.search.inMinutes', { m });
  const h = Math.floor(m / 60);
  if (h < 24) return msg('sidebar.search.inHours', { h });
  const d = Math.floor(h / 24);
  return msg('sidebar.search.inDays', { d });
}

/** 查找面板(G10-C13):品牌行查找钮开的全 App 搜索弹层(D32 批PM-2 自 ProjectMenu 平移)。
 *  搜索框下常驻分类条(不显示数量),结果分组头吸顶,↑↓/Home/End 移动
 *  + Enter 直达;宽度参考整体应用宽度(不绑主会话列宽)。覆盖类型:
 *  项目/会话/SUNX/定时任务(内容) + 设置项/快捷键说明(设置页直达行锚) + 操作(菜单动作)——
 *  「不用单独点击设置页、菜单、侧栏的东西」全部从搜索框直达。 */
interface ProjectSearchProps {
  readonly rows: WorkspaceRow[] | null;
  readonly allSessions: ReadonlyArray<SessionHit> | null;
  /** SUNX 域会话全域枚举(null=装载中) */
  readonly allSunx: ReadonlyArray<SessionHit> | null;
  /** 定时任务清单(null=装载中;undefined/空=无任务) */
  readonly schedules: ReadonlyArray<ScheduleJobView> | null;
  /** 全局最近产物(null=装载中;空=无产物) */
  readonly recentArtifacts: ReadonlyArray<RecentArtifactRow> | null;
  /** 操作类快捷项(宿主注入可执行闭包;未接=不出操作分类) */
  readonly searchActions?: readonly SearchAction[];
  readonly query: string;
  readonly onQuery: (q: string) => void;
  readonly onClose: () => void;
  readonly activeSessionId: string;
  readonly runningIds: ReadonlySet<string>;
  readonly journalOfSession: ReadonlyMap<string, string>;
  readonly busy: boolean;
  readonly isUnseen: (id: string, updatedAt: number) => boolean;
  readonly onAttach: (root: string, journalId: string, journalUpdatedAt?: number) => void;
  readonly onComposeIn: (root: string) => void;
  /** SUNX 条目:journalId 域直寻址重开(宿主 attachSunx 包装) */
  readonly onAttachSunx: (journalId: string, journalUpdatedAt?: number) => void;
  /** 定时任务条目:开任务页并定位到该卡(未接线=不出定时任务分类) */
  readonly onOpenSchedule?: (id: string) => void;
  /** 最近产物条目:按 kind 直达打开文件/网页/终端(未接线=不出产物分类) */
  readonly onOpenArtifact?: (row: RecentArtifactRow) => void;
  /** 设置项/快捷键:开设置面板并滚到行锚(未接线=不出设置分类) */
  readonly onOpenSettingsItem?: (pane: string, row?: string) => void;
}

export function ProjectSearch(props: ProjectSearchProps): JSX.Element {
  const { rows, allSessions, allSunx, schedules, recentArtifacts, searchActions = [], query, onQuery, onClose, activeSessionId, runningIds, journalOfSession, busy, isUnseen, onAttach, onComposeIn, onAttachSunx, onOpenSchedule, onOpenArtifact, onOpenSettingsItem } = props;
  /** 分类态:切换即回焦点到搜索框,键盘流不断(↑↓ 仍可直达结果) */
  const [cat, setCat] = useState<SearchCat>('all');
  const inputRef = useRef<HTMLInputElement>(null);
  const q = query.trim();
  // 项目行同侧栏渲染门(0 会话/hidden 行不入 PROJECTS——会话仍可经 Sessions 组搜到)
  const projects = visibleWorkspaces(rows ?? []).filter((r) => fuzzyHit(wsName(r) + ' ' + r.slug, query));
  const sessions = (allSessions ?? [])
    .filter((r) => fuzzyHit((r.title ?? r.firstUser ?? '') + ' ' + r.id, query))
    .sort((a, b) => b.updatedAt - a.updatedAt)
    .slice(0, 20);
  const sunx = (allSunx ?? [])
    .filter((r) => r.archived !== true) // 归档行不进查找面(行集共源后随列归档行,对齐 recents 滤除)
    .filter((r) => fuzzyHit((r.title ?? r.firstUser ?? '') + ' ' + r.id, query))
    .sort((a, b) => b.updatedAt - a.updatedAt)
    .slice(0, 20);
  const scheduleHits = (schedules ?? []).filter((j) => fuzzyHit(j.name + ' ' + j.prompt + ' ' + j.root, query));
  const artifactHits = (recentArtifacts ?? []).filter((a) => {
    const name = artifactTitleOf(a);
    const full = a.kind === 'file' ? a.path : a.kind === 'url' ? a.url : a.command;
    return fuzzyHit(`${name} ${a.desc ?? ''} ${artifactKindLabel(a)} ${full} ${a.root} ${a.sessionTitle ?? ''}`, query);
  });
  // 设置项/操作条目多,默认只在按键后进「全部」结果;分类条点选时全量列出
  const showSettings = onOpenSettingsItem !== undefined && (cat === 'settings' || (cat === 'all' && q !== ''));
  const showActions = searchActions.length > 0 && (cat === 'action' || (cat === 'all' && q !== ''));
  const settingsHits = showSettings
    ? SETTINGS_SEARCH_ITEMS.filter((it) =>
        fuzzyHit(
          `${it.label.en} ${it.label.zh} ${it.desc?.en ?? ''} ${it.desc?.zh ?? ''} ${it.paneTitle.en} ${it.paneTitle.zh} ${(it.keys ?? []).join(' ')}`,
          query,
        ),
      ).slice(0, 60)
    : [];
  const actionHits = showActions
    ? searchActions.filter((a) => fuzzyHit(actionTextsOf(a), query))
    : [];
  const showProjects = cat === 'all' || cat === 'project';
  const showSessions = cat === 'all' || cat === 'session';
  const showSunx = cat === 'all' || cat === 'sunx';
  const showArtifacts = onOpenArtifact !== undefined && (cat === 'all' || cat === 'artifact');
  const showSchedules = onOpenSchedule !== undefined && (cat === 'all' || cat === 'schedule');
  const entries: SearchEntry[] = [
    ...(showProjects ? projects.map((row): SearchEntry => ({ kind: 'project', row })) : []),
    ...(showSessions ? sessions.map((row): SearchEntry => ({ kind: 'session', row })) : []),
    ...(showSunx ? sunx.map((row): SearchEntry => ({ kind: 'sunx', row })) : []),
    ...(showArtifacts ? artifactHits.map((row): SearchEntry => ({ kind: 'artifact', row })) : []),
    ...(showSchedules ? scheduleHits.map((row): SearchEntry => ({ kind: 'schedule', row })) : []),
    ...settingsHits.map((row): SearchEntry => ({ kind: 'setting', row })),
    ...actionHits.map((row): SearchEntry => ({ kind: 'action', row })),
  ];
  const pick = (index: number): void => {
    const entry = entries[index];
    if (entry === undefined) return;
    if (entry.kind === 'project') {
      if (entry.row.root !== undefined) onComposeIn(entry.row.root);
      onClose();
      return;
    }
    if (entry.kind === 'artifact') {
      onOpenArtifact?.(entry.row);
      onClose();
      return;
    }
    if (entry.kind === 'schedule') {
      onOpenSchedule?.(entry.row.id);
      onClose();
      return;
    }
    if (entry.kind === 'setting') {
      onOpenSettingsItem?.(entry.row.pane, entry.row.row);
      onClose();
      return;
    }
    if (entry.kind === 'action') {
      entry.row.run();
      onClose();
      return;
    }
    if (busy) return;
    if (entry.kind === 'sunx') onAttachSunx(entry.row.id, entry.row.updatedAt);
    else onAttach(entry.row.root, entry.row.id, entry.row.updatedAt);
    onClose();
  };
  const nav = useSearchListNav({ count: entries.length, onPick: pick, resetKey: query + '|' + cat });
  const sessionOffset = showProjects ? projects.length : 0;
  const sunxOffset = sessionOffset + (showSessions ? sessions.length : 0);
  const artifactOffset = sunxOffset + (showSunx ? sunx.length : 0);
  const scheduleOffset = artifactOffset + (showArtifacts ? artifactHits.length : 0);
  const settingsOffset = scheduleOffset + (showSchedules ? scheduleHits.length : 0);
  const actionOffset = settingsOffset + settingsHits.length;
  const pickCat = (id: string): void => {
    setCat(id as SearchCat);
    inputRef.current?.focus(); // 分类条点击后焦点回搜索框:方向键/Enter 连续可用
  };
  /** 会话行身份/状态段(SUNX 与普通会话同款口径;图标由宿主外置) */
  const sessionStatusOf = (r: SessionHit): { running: boolean; unseen: boolean } => {
    const active = r.liveSessionId === activeSessionId || journalOfSession.get(activeSessionId) === r.id;
    return {
      running: rowRunning(active, activeSessionId, runningIds, r.liveSessionId),
      unseen: isUnseen(r.id, r.updatedAt),
    };
  };
  const sessionTimeAnchor = (r: SessionHit, running: boolean): number =>
    running && r.runStartedAt !== undefined ? r.runStartedAt : r.updatedAt;

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div
        className="sx-search-modal"
        role="search"
        aria-label={msg('sidebar.search.title')}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="sx-search-input-wrap">
          <Search size={14} strokeWidth={1.75} aria-hidden="true" className="sx-search-glyph" />
          <input
            ref={inputRef}
            autoFocus
            value={query}
            placeholder={msg('sidebar.search.placeholder')}
          onChange={(e) => onQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Escape') {
              onClose();
              return;
            }
            nav.onKeyDown(e);
          }}
          />
        </div>
        <SearchCatBar
          cats={[
            { id: 'all', label: msg('common.field.all') },
            { id: 'project', label: msg('project.select.menuLabel') },
            { id: 'session', label: msg('sidebar.section.sessions') },
            { id: 'sunx', label: msg('sidebar.section.sunx') },
            ...(onOpenArtifact !== undefined ? [{ id: 'artifact', label: msg('tabs.registry.artifacts') }] : []),
            ...(onOpenSchedule !== undefined ? [{ id: 'schedule', label: msg('sidebar.search.catScheduled') }] : []),
            ...(onOpenSettingsItem !== undefined ? [{ id: 'settings', label: msg('shell.tray.settings') }] : []),
            ...(searchActions.length > 0 ? [{ id: 'action', label: msg('sidebar.search.catActions') }] : []),
          ]}
          active={cat}
          onPick={pickCat}
        />
        <div className="sx-search-modal-list">
          {showProjects && (
            <>
              <SearchSectionHead label={msg('project.select.menuLabel')} />
              {projects.map((r, i) => (
                <button
                  key={r.slug}
                  ref={i === nav.active ? nav.activeRef : undefined}
                  type="button"
                  className={`sx-search-row${i === nav.active ? ' sx-kbd-active' : ''}`}
                  onMouseEnter={() => nav.setActive(i)}
                  onClick={() => pick(i)}
                >
                  <Folder size={14} strokeWidth={1.75} aria-hidden="true" />
                  <span className="sx-search-label">{wsName(r)}</span>
                </button>
              ))}
              {projects.length === 0 && <div className="sx-search-empty">{msg('sidebar.search.noProjects')}</div>}
            </>
          )}
          {showSessions && (
            <>
              <SearchSectionHead label={msg('sidebar.section.sessions')} />
              {allSessions === null && <div className="sx-search-empty">{msg('sidebar.search.loadingSessions')}</div>}
              {sessions.map((r, i) => {
                const index = sessionOffset + i;
                // G14.2xx running 身份按会话记(runningIds 含本行映射会话);他会话看 daemon 标注
                const { running } = sessionStatusOf(r);
                const label = r.title ?? r.firstUser ?? msg('shell.session.untitled');
                const metaLine = sessionMetaLine(r);
                return (
                  <button
                    key={r.root + '/' + r.id}
                    ref={index === nav.active ? nav.activeRef : undefined}
                    type="button"
                    className={`sx-search-row${index === nav.active ? ' sx-kbd-active' : ''}`}
                    data-tip={`${label}${metaLine !== '' ? `\n${metaLine}` : ''}`}
                    onMouseEnter={() => nav.setActive(index)}
                    onClick={() => pick(index)}
                  >
                    {/* 搜索结果行去 unseen 蓝点(弹窗窄行,点状标注与侧栏语义重复) */}
                    {running ? <span className="sx-session-dot running"><RunSpinner /></span> : null}
                    <span className="sx-search-label">{label}</span>
                    <span className="sx-search-meta"><LiveTime ts={sessionTimeAnchor(r, running)} /></span>
                  </button>
                );
              })}
              {allSessions !== null && sessions.length === 0 && <div className="sx-search-empty">{msg('sidebar.search.noSessions')}</div>}
            </>
          )}
          {showSunx && (
            <>
              <SearchSectionHead label="Sunx" />
              {allSunx === null && <div className="sx-search-empty">{msg('sidebar.search.loadingSunx')}</div>}
              {sunx.map((r, i) => {
                const index = sunxOffset + i;
                const { running } = sessionStatusOf(r);
                const label = r.title ?? r.firstUser ?? msg('welcome.newSunx.title.new');
                const metaLine = sessionMetaLine(r);
                return (
                  <button
                    key={'sunx:' + r.id}
                    ref={index === nav.active ? nav.activeRef : undefined}
                    type="button"
                    className={`sx-search-row${index === nav.active ? ' sx-kbd-active' : ''}`}
                    data-tip={`${label}${metaLine !== '' ? `\n${metaLine}` : ''}`}
                    onMouseEnter={() => nav.setActive(index)}
                    onClick={() => pick(index)}
                  >
                    <SunxIcon size={14} strokeWidth={1.75} />
                    {/* 搜索结果行去 unseen 蓝点(弹窗窄行,点状标注与侧栏语义重复) */}
                    {running ? <span className="sx-session-dot running"><RunSpinner /></span> : null}
                    <span className="sx-search-label">{label}</span>
                    <span className="sx-search-meta"><LiveTime ts={sessionTimeAnchor(r, running)} /></span>
                  </button>
                );
              })}
              {allSunx !== null && sunx.length === 0 && <div className="sx-search-empty">{msg('sidebar.search.noSunx')}</div>}
            </>
          )}
          {showArtifacts && (
            <>
              <SearchSectionHead label={msg('sidebar.search.recentArtifacts')} />
              {recentArtifacts === null && <div className="sx-search-empty">{msg('sidebar.search.loadingArtifacts')}</div>}
              {artifactHits.map((a, i) => {
                const index = artifactOffset + i;
                const label = artifactTitleOf(a);
                const full = a.kind === 'file' ? a.path : a.kind === 'url' ? a.url : a.command;
                const Icon = a.kind === 'file' ? FileText : a.kind === 'url' ? Globe : Terminal;
                const tip = `${artifactKindLabel(a)}\n${full}${a.sessionTitle !== undefined ? `\n${a.sessionTitle}` : a.root !== '' ? `\n${a.root}` : ''}`;
                return (
                  <button
                    key={`artifact:${a.kind}:${a.journalId}:${artifactKey(a)}`}
                    ref={index === nav.active ? nav.activeRef : undefined}
                    type="button"
                    className={`sx-search-row${index === nav.active ? ' sx-kbd-active' : ''}`}
                    data-artifact-kind={a.kind}
                    data-tip={tip}
                    onMouseEnter={() => nav.setActive(index)}
                    onClick={() => pick(index)}
                  >
                    <Icon size={14} strokeWidth={1.75} aria-hidden="true" />
                    <span className="sx-search-label">{label}</span>
                    <span className="sx-search-meta">{artifactKindLabel(a)}</span>
                  </button>
                );
              })}
              {recentArtifacts !== null && artifactHits.length === 0 && (
                <div className="sx-search-empty">{msg('artifacts.page.noMatch')}</div>
              )}
            </>
          )}
          {showSchedules && (
            <>
              <SearchSectionHead label={msg('schedule.title.page')} />
              {schedules === null && <div className="sx-search-empty">{msg('sidebar.search.loadingSchedules')}</div>}
              {scheduleHits.map((job, i) => {
                const index = scheduleOffset + i;
                const label = job.name !== '' ? job.name : job.prompt;
                return (
                  <button
                    key={'schedule:' + job.id}
                    ref={index === nav.active ? nav.activeRef : undefined}
                    type="button"
                    className={`sx-search-row${index === nav.active ? ' sx-kbd-active' : ''}`}
                    data-tip={`${job.name}\n${job.prompt}`}
                    onMouseEnter={() => nav.setActive(index)}
                    onClick={() => pick(index)}
                  >
                    <Clock size={14} strokeWidth={1.75} aria-hidden="true" />
                    <span className="sx-search-label">{label}</span>
                    <span className="sx-search-meta">{scheduleMetaOf(job)}</span>
                  </button>
                );
              })}
              {schedules !== null && scheduleHits.length === 0 && (
                <div className="sx-search-empty">{msg('sidebar.search.noSchedules')}</div>
              )}
            </>
          )}
          {showSettings && (
            <>
              <SearchSectionHead label={msg('shell.tray.settings')} />
              {settingsHits.map((it, i) => {
                const index = settingsOffset + i;
                const label = pickBi(it.label.en, it.label.zh);
                const desc = it.desc !== undefined ? pickBi(it.desc.en, it.desc.zh) : '';
                return (
                  <button
                    key={'setting:' + it.id}
                    ref={index === nav.active ? nav.activeRef : undefined}
                    type="button"
                    className={`sx-search-row${index === nav.active ? ' sx-kbd-active' : ''}`}
                    data-tip={desc !== '' ? `${label}\n${desc}` : label}
                    onMouseEnter={() => nav.setActive(index)}
                    onClick={() => pick(index)}
                  >
                    {it.keys !== undefined ? <Keyboard size={14} strokeWidth={1.75} aria-hidden="true" /> : <Settings size={14} strokeWidth={1.75} aria-hidden="true" />}
                    <span className="sx-search-label">{label}</span>
                    <span className="sx-search-meta">{it.keys !== undefined ? it.keys.join(' + ') : pickBi(it.paneTitle.en, it.paneTitle.zh)}</span>
                  </button>
                );
              })}
              {settingsHits.length === 0 && <div className="sx-search-empty">{msg('sidebar.search.noSettings')}</div>}
            </>
          )}
          {showActions && (
            <>
              <SearchSectionHead label={msg('sidebar.search.catActions')} />
              {actionHits.map((a, i) => {
                const index = actionOffset + i;
                return (
                  <button
                    key={'action:' + a.id}
                    ref={index === nav.active ? nav.activeRef : undefined}
                    type="button"
                    className={`sx-search-row${index === nav.active ? ' sx-kbd-active' : ''}`}
                    onMouseEnter={() => nav.setActive(index)}
                    onClick={() => pick(index)}
                  >
                    <Zap size={14} strokeWidth={1.75} aria-hidden="true" />
                    <span className="sx-search-label">{msg(a.key)}</span>
                    {a.hint !== undefined && <span className="sx-search-meta">{a.hint}</span>}
                  </button>
                );
              })}
              {actionHits.length === 0 && <div className="sx-search-empty">{msg('sidebar.search.noActions')}</div>}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
