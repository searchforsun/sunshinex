import { useCallback, useEffect, useRef, useState } from 'react';
import type { CSSProperties } from 'react';
import { ArrowLeft, ChevronDown, PanelLeft, Plus, RefreshCw, SquarePen } from 'lucide-react';
import { msg } from '../i18n';
import type { MessageKey } from '../i18n';
import { errText } from '../ui-util';
import { usePopOutsideClose } from '../use-pop-outside-close';
import { chatMaxFor } from '../thread-width';
import { swrGet, swrSet } from '../swr-cache';
import type { Connection, ScheduleJobView } from '../connection';
import { ScheduleCard } from './ScheduleCard';
import { ScheduleConfig } from './ScheduleConfig';
import { ScheduleRuns } from './ScheduleRuns';

/**
 * 定时任务页（设置页式布局改版）：页顶是空白拖拽条（只有全局窗控 −□×，与本仓
 * 设置页同构），标题/筛选/刷新/创建全部落在内容区——不再把动作钮塞进窗顶。列表恒三行卡片，
 * 筛选按最近一次执行状态（进行中/完成/失败）；「创建定时任务 ▾ → 在会话中创建」走欢迎页
 * 示例提示词（自然语言创建，由 create_scheduled_task 工具落档）。
 * 列表 10s 静默重拉、1s 倒计时 tick；保存/取消/记录返回后对应卡 is-focus ~1.6s；
 * Esc 层级：创建下拉/卡片菜单 → 配置/记录 → 列表 → onExit。删除两步确认（首点改文案，再点才发）。
 */
interface SchedulePageProps {
  readonly conn: Connection;
  readonly onOpenSession: (journalId: string, root: string, kind?: 'sunx') => void;
  readonly onExit: () => void;
  /** 左侧菜单开合（菜单收起时仍能从本页重开；App 传 toggleMenuStable） */
  readonly onToggleMenu?: () => void;
  /** 「在会话中创建」：App 负责退层、切欢迎页并把示例提示词预填进输入框 */
  readonly onCreateInChat?: () => void;
  /** 搜索「定时任务」条目落点:开页即定位该卡——过滤回全部、列表视图、
   *  滚入视野+短高亮(沿既有 focusId 链,1.6s 自动褪) */
  readonly focusJobId?: string;
}

type View = { kind: 'list' } | { kind: 'config'; editingId?: string } | { kind: 'records'; jobId: string };
type Filter = 'all' | 'running' | 'done' | 'failed';

const FOCUS_MS = 1600;

const FILTERS: ReadonlyArray<{ id: Filter; key: MessageKey }> = [
  { id: 'all', key: 'common.field.all' },
  { id: 'running', key: 'schedule.filter.running' },
  { id: 'done', key: 'schedule.filter.completed' },
  { id: 'failed', key: 'schedule.status.failed' },
];

/** 筛选口径：按最近一次 run 的终态（无 run 的任务只落「全部」） */
function matchesFilter(job: ScheduleJobView, filter: Filter): boolean {
  if (filter === 'all') return true;
  const status = job.lastRun?.status;
  if (filter === 'running') return status === 'running';
  if (filter === 'done') return status === 'succeeded';
  return status === 'failed';
}

function emptyText(filter: Filter): string {
  switch (filter) {
    case 'all':
      return msg('schedule.status.noTasks');
    case 'running':
      return msg('schedule.status.noRunningTasks');
    case 'done':
      return msg('schedule.status.noCompletedTasks');
    case 'failed':
      return msg('schedule.status.noFailedTasks');
  }
}

export function SchedulePage({ conn, onOpenSession, onExit, onToggleMenu, onCreateInChat, focusJobId,
}: SchedulePageProps): JSX.Element {
  /** 连接级 SWR 缓存（「进入定时任务页面每次都会加载，没有缓存」）：重进
   *  本页首帧直出上次列表，后台照常 10s 轮询/挂载即拉对齐——不再每次白屏「加载中...」等往返 */
  const warm = swrGet<{ jobs: ScheduleJobView[]; defaultModel: string }>(conn, 'schedules:list');
  const [jobs, setJobs] = useState<ScheduleJobView[] | null>(warm?.jobs ?? null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [defaultModel, setDefaultModel] = useState(warm?.defaultModel ?? '');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [view, setView] = useState<View>({ kind: 'list' });
  const [filter, setFilter] = useState<Filter>('all');
  const [createOpen, setCreateOpen] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const [refreshing, setRefreshing] = useState(false);
  const [now, setNow] = useState(Date.now());
  const [menuId, setMenuId] = useState('');
  const [confirmId, setConfirmId] = useState('');
  const [busyId, setBusyId] = useState('');
  /** 菜单异步动作在途（立即执行/确认删除：按钮原地 loading，菜单保持到落定） */
  const [acting, setActing] = useState<{ id: string; kind: 'run' | 'delete' } | null>(null);
  const [focusId, setFocusId] = useState('');
  const [chatMax, setChatMax] = useState<number | null>(null);
  const pageRef = useRef<HTMLDivElement | null>(null);
  const confirmTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const runReloadTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const refreshStarted = useRef<number | null>(null);
  const refreshTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const cardRefs = useRef(new Map<string, HTMLDivElement>());
  /** 搜索跳转落点去重:同一 focusJobId 只落一次(卡片/轮询重渲染不反复高亮);
   *  父级清空落点(退出任务页)后可再次落同一任务 */
  const appliedFocusRef = useRef('');
  const reload = useCallback(() => setRefresh((v) => v + 1), []);
  // 「点刷新不转圈」：手动刷新给转圈反馈，快速返回也至少转 420ms；
  // 轮询/自动刷新走 reload，不转圈；在途时按钮禁用，忽略连点。
  const manualReload = useCallback(() => {
    if (refreshStarted.current !== null) return;
    refreshStarted.current = Date.now();
    setRefreshing(true);
    setRefresh((v) => v + 1);
  }, []);

  useEffect(() => {
    let alive = true;
    const settleRefresh = (): void => {
      if (refreshStarted.current === null) return;
      const wait = Math.max(0, 420 - (Date.now() - refreshStarted.current));
      if (refreshTimer.current !== null) clearTimeout(refreshTimer.current);
      refreshTimer.current = setTimeout(() => {
        refreshStarted.current = null;
        setRefreshing(false);
      }, wait);
    };
    conn.schedules().then(
      (r) => {
        if (alive) {
          swrSet(conn, 'schedules:list', { jobs: r.jobs, defaultModel: r.defaultModel });
          setJobs(r.jobs);
          setDefaultModel(r.defaultModel);
          setError('');
          setLoadFailed(false);
          settleRefresh();
        }
      },
      (e: unknown) => {
        if (alive) {
          // 首拉失败不得永挂「加载中...」：失败旗 + 错误条，列表体不渲染；后续轮询成功自愈
          setError(errText(e));
          setLoadFailed(true);
          settleRefresh();
        }
      },
    );
    return () => {
      alive = false;
    };
  }, [conn, refresh]);
  useEffect(() => {
    const h = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(h);
  }, []);
  // 宽度阶梯（「整体宽度参考输入框的宽度，动态阶梯变换」）：与主对话同一 chatMaxFor 策略。
  // 2026-12-22 用户实测「菜单打开时右侧 + 按钮左右闪动」根修：盯固定层(=窗口宽)而非本页——
  // 页宽随菜单让位滑移逐帧变，RO 异步晚一拍=「让位先动、列宽下帧追赶修正」每帧振荡；
  // 窗口宽与菜单无关，阶梯只在缩放窗口时重排，菜单开合期间列宽恒定（纯 CSS 同帧滑移零振荡）
  useEffect(() => {
    const el = pageRef.current;
    if (el === null || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver((entries) => {
      for (const e of entries) setChatMax(chatMaxFor(e.contentRect.width));
    });
    ro.observe(el.parentElement ?? el);
    return () => ro.disconnect();
  }, []);
  useEffect(() => {
    const h = setInterval(reload, 10_000);
    return () => clearInterval(h);
  }, [reload]);
  useEffect(() => {
    if (focusId === '') return;
    const h = setTimeout(() => setFocusId(''), FOCUS_MS);
    return () => clearTimeout(h);
  }, [focusId]);
  // 搜索「定时任务」落点:任务清单落定后落卡——过滤回全部+列表视图+短高亮;
  // 卡片 ref 已挂载时下方 focusId 效应滚入视野。父级清空落点即复位去重标记。
  useEffect(() => {
    if (focusJobId === undefined || focusJobId === '') {
      appliedFocusRef.current = '';
      return;
    }
    if (jobs === null || appliedFocusRef.current === focusJobId) return;
    appliedFocusRef.current = focusJobId;
    setFilter('all');
    setView({ kind: 'list' });
    setFocusId(focusJobId);
  }, [focusJobId, jobs]);
  // 保存/取消回列表后把对应卡滚进视野（spec §9.2；block:'nearest' 已在视野内不动）
  useEffect(() => {
    if (focusId === '') return;
    cardRefs.current.get(focusId)?.scrollIntoView({ block: 'nearest' });
  }, [focusId, jobs]);
  // 视图切换：上一条视图的错误/提示不带入新视图；创建下拉随之收起
  useEffect(() => {
    setError('');
    setNotice('');
    setCreateOpen(false);
  }, [view]);
  useEffect(() => {
    if (notice === '') return;
    const h = setTimeout(() => setNotice(''), 2200);
    return () => clearTimeout(h);
  }, [notice]);
  useEffect(
    () => () => {
      if (confirmTimer.current !== null) clearTimeout(confirmTimer.current);
      if (runReloadTimer.current !== null) clearTimeout(runReloadTimer.current);
      if (refreshTimer.current !== null) clearTimeout(refreshTimer.current);
    },
    [],
  );

  const clearConfirm = useCallback((): void => {
    if (confirmTimer.current !== null) {
      clearTimeout(confirmTimer.current);
      confirmTimer.current = null;
    }
    setConfirmId('');
  }, []);
  // 菜单外点关闭：待确认删除态一并清（确认窗不得在菜单已关后残留）
  usePopOutsideClose(menuId !== '', '.sx-menu-pop', '.sx-schedule-more', () => {
    setMenuId('');
    clearConfirm();
  });
  usePopOutsideClose(createOpen, '.sx-schedule-create-menu', '.sx-schedule-create-caret', () => setCreateOpen(false));

  const jobOf = (id: string): ScheduleJobView | undefined => (jobs ?? []).find((j) => j.id === id);
  const backToList = useCallback((focus?: string): void => {
    if (focus !== undefined && focus !== '') setFocusId(focus);
    setView({ kind: 'list' });
  }, []);

  const editing = view.kind === 'config' && view.editingId !== undefined ? jobOf(view.editingId) : undefined;
  const recordsJob = view.kind === 'records' ? jobOf(view.jobId) : undefined;

  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.key !== 'Escape') return;
      // 弹层最内层：先收创建下拉/卡片菜单（与其余弹层 Esc 收口一致），不连带跳出页面
      if (createOpen) {
        setCreateOpen(false);
        return;
      }
      if (menuId !== '') {
        setMenuId('');
        clearConfirm();
        return;
      }
      if (view.kind !== 'list') {
        backToList(view.kind === 'config' ? editing?.id : recordsJob?.id);
        return;
      }
      onExit();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [view, editing, recordsJob, menuId, createOpen, backToList, clearConfirm, onExit]);

  const toggle = (job: ScheduleJobView): void => {
    if (busyId !== '') return;
    setBusyId(job.id);
    conn
      .setScheduleEnabled(job.id, !job.enabled)
      .then(
        (updated) => setJobs((list) => (list ?? []).map((j) => (j.id === updated.id ? updated : j))),
        (e: unknown) => setError(errText(e)),
      )
      .finally(() => setBusyId(''));
  };
  const runNow = (job: ScheduleJobView): void => {
    if (acting !== null) return;
    clearConfirm();
    setActing({ id: job.id, kind: 'run' });
    void conn.runScheduleNow(job.id).then(
      () => {
        setActing(null);
        setMenuId('');
        // 成功提示改为上部居中 toast（普通 info），不再行内状态条
        setNotice(msg('schedule.notice.triggered'));
        if (runReloadTimer.current !== null) clearTimeout(runReloadTimer.current);
        runReloadTimer.current = setTimeout(() => {
          runReloadTimer.current = null;
          reload();
        }, 700);
      },
      (e: unknown) => {
        setActing(null);
        setMenuId('');
        setError(errText(e));
      },
    );
  };
  const remove = (job: ScheduleJobView): void => {
    if (confirmId !== job.id) {
      if (acting !== null) return;
      if (confirmTimer.current !== null) clearTimeout(confirmTimer.current);
      setConfirmId(job.id);
      confirmTimer.current = setTimeout(() => {
        confirmTimer.current = null;
        setConfirmId('');
      }, 2600);
      return;
    }
    if (acting !== null) return;
    clearConfirm();
    setActing({ id: job.id, kind: 'delete' });
    void conn.deleteSchedule(job.id).then(
      () => {
        setActing(null);
        setMenuId('');
        setJobs((list) => (list ?? []).filter((j) => j.id !== job.id));
      },
      (e: unknown) => {
        setActing(null);
        setMenuId('');
        setError(errText(e));
      },
    );
  };
  const saved = (job: ScheduleJobView): void => {
    setJobs((list) => {
      const l = list ?? [];
      return l.some((j) => j.id === job.id) ? l.map((j) => (j.id === job.id ? job : j)) : [job, ...l];
    });
    setFocusId(job.id);
    setView({ kind: 'list' });
  };

  const visibleJobs = (jobs ?? []).filter((j) => matchesFilter(j, filter));

  return (
    <div
      className="sx-schedule-page"
      ref={pageRef}
      style={{ '--chat-max': `${chatMax !== null && chatMax > 0 ? chatMax : 750}px` } as CSSProperties}
    >
      {/* 左菜单收起时的重开钮：与欢迎页同款浮动左上角（「【|】显示在左上角」），
          不占标题行——大标题恒独占一行 */}
      {onToggleMenu !== undefined && (
        <div className="sx-schedule-nav">
          <button
            type="button"
            className="sx-winbtn sx-menu-reopen"
            aria-label={msg('schedule.aria.openMenu')}
            data-tip={msg('schedule.aria.openMenu')}
            onClick={onToggleMenu}
          >
            <PanelLeft size={14} strokeWidth={1.75} />
          </button>
        </div>
      )}
      {/* 设置页同构页顶：空白拖拽条，只有全局窗控 −□×（按钮全部在内容区） */}
      <div className="sx-schedules-topbar" data-drag-band aria-hidden="true" />
      <div className="sx-schedules-scroll">
        <div className="sx-schedules-content">
          {view.kind === 'list' ? (
            <div className="sx-schedule-head">
              <h1 className="sx-schedule-title">{msg('schedule.title.page')}</h1>
              <div className="sx-schedule-toolbar">
                <div className="sx-schedule-filters" role="group" aria-label={msg('common.action.filter')}>
                  {FILTERS.map((f) => (
                    <button
                      key={f.id}
                      type="button"
                      className={`sx-schedule-filter${filter === f.id ? ' is-active' : ''}`}
                      aria-pressed={filter === f.id}
                      onClick={() => setFilter(f.id)}
                    >
                      {msg(f.key)}
                    </button>
                  ))}
                </div>
                <div className="sx-schedule-tools">
                  <button
                    type="button"
                    className={`sx-iconbtn${refreshing ? ' is-spinning' : ''}`}
                    aria-label={msg('common.action.refresh')}
                    aria-busy={refreshing}
                    disabled={refreshing}
                    onClick={manualReload}
                  >
                    <RefreshCw size={16} strokeWidth={1.75} />
                  </button>
                  <div className="sx-schedule-create">
                    <button
                      type="button"
                      className="sx-schedule-create-main"
                      onClick={() => setView({ kind: 'config' })}
                    >
                      <Plus size={14} strokeWidth={1.75} aria-hidden="true" />
                      {msg('schedule.action.create')}
                    </button>
                    {onCreateInChat !== undefined && (
                      <>
                        <button
                          type="button"
                          className="sx-schedule-create-caret"
                          aria-label={msg('schedule.action.moreCreate')}
                          aria-haspopup="menu"
                          aria-expanded={createOpen}
                          onClick={() => setCreateOpen((v) => !v)}
                        >
                          <ChevronDown size={14} strokeWidth={1.75} />
                        </button>
                        {createOpen && (
                          <div className="sx-menu-pop sx-schedule-create-menu" role="menu" onClick={(e) => e.stopPropagation()}>
                            <button
                              type="button"
                              className="sx-menuitem"
                              role="menuitem"
                              onClick={() => {
                                setCreateOpen(false);
                                onCreateInChat();
                              }}
                            >
                              <SquarePen size={14} strokeWidth={1.75} aria-hidden="true" />
                              {msg('common.action.createInChat')}
                            </button>
                          </div>
                        )}
                      </>
                    )}
                  </div>
                </div>
              </div>
            </div>
          ) : view.kind === 'records' ? (
            <div className="sx-schedule-head">
              {/* 大标题恒独占一行；返回与任务名在下一行 */}
              <h1 className="sx-schedule-title">{msg('schedule.action.runHistory')}</h1>
              <div className="sx-schedule-subhead">
                <button type="button" className="sx-schedule-back" onClick={() => backToList(recordsJob?.id)}>
                  <ArrowLeft size={14} strokeWidth={1.75} aria-hidden="true" />
                  {msg('common.action.back')}
                </button>
                <span className="sx-schedule-subtitle">{recordsJob?.name ?? ''}</span>
              </div>
            </div>
          ) : null}
          {error !== '' && (
            <p className="sx-schedule-error" role="alert">
              {error}
            </p>
          )}
          {view.kind === 'list' &&
            (loadFailed && jobs === null ? null : jobs === null ? (
              <p className="sx-schedule-empty">{msg('common.status.loading')}</p>
            ) : visibleJobs.length === 0 ? (
              <p className="sx-schedule-empty">{emptyText(filter)}</p>
            ) : (
              <div className="sx-schedule-grid">
                {visibleJobs.map((job) => (
                  <ScheduleCard
                    key={job.id}
                    job={job}
                    now={now}
                    busy={busyId !== '' || acting !== null}
                    pendingAction={acting?.id === job.id ? acting.kind : undefined}
                    menuOpen={menuId === job.id}
                    confirmDelete={confirmId === job.id || (acting?.id === job.id && acting.kind === 'delete')}
                    focus={focusId === job.id}
                    cardRef={(el) => {
                      if (el !== null) cardRefs.current.set(job.id, el);
                      else cardRefs.current.delete(job.id);
                    }}
                    onOpen={() => {
                      clearConfirm();
                      setView({ kind: 'records', jobId: job.id });
                    }}
                    onToggle={() => toggle(job)}
                    onMenu={() => {
                      clearConfirm();
                      setMenuId((v) => (v === job.id ? '' : job.id));
                    }}
                    onRun={() => runNow(job)}
                    onRecords={() => {
                      setMenuId('');
                      clearConfirm();
                      setView({ kind: 'records', jobId: job.id });
                    }}
                    onEdit={() => {
                      setMenuId('');
                      clearConfirm();
                      setView({ kind: 'config', editingId: job.id });
                    }}
                    onDelete={() => remove(job)}
                  />
                ))}
              </div>
            ))}
          {view.kind === 'config' && (
            <ScheduleConfig
              conn={conn}
              job={editing}
              defaultModel={defaultModel}
              onSaved={saved}
              onBack={() => backToList(editing?.id)}
            />
          )}
          {view.kind === 'records' && recordsJob !== undefined && (
            <ScheduleRuns conn={conn} job={recordsJob} onOpenSession={onOpenSession} tick={refresh} />
          )}
        </div>
      </div>
      {notice !== '' && (
        <div className="sx-toast sx-schedule-toast" role="status">
          {notice}
        </div>
      )}
    </div>
  );
}
