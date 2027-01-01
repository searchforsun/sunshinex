import { RunSpinner } from '../components/run-spinner';
import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AlarmClock, ChevronDown, ChevronRight, Clock, Goal, Pause, Play, RefreshCw, Square, SquarePen } from 'lucide-react';
import { t } from '../i18n';
import type { Connection } from '../connection';
import type { GoalRun } from '../../../src/types';
import { BoardEmptyState } from './tab-bits';
import { BusyContent } from '../components/busy';
import {
  consumeGoalFocus,
  goalDisplayName,
  goalStatusLabel,
  iterationName,
  iterationStatusLabel,
  onGoalFocus,
  type GoalFocusDetail,
} from '../goal-focus';
import { ClampBlock } from '../clamp-block';
import { groupByDate, ListSearchInput, matchesQuery } from './time-list';
import { fmtDurMs, markJumpHighlight, timeStampMs, withMinSpin } from '../ui-util';

/** 目标页签（/goal 目标模式）：一个目标一张卡（面=待办卡同族透明语言，2026-12-27 用户裁定），
 *  卡头=Goal 图标+名称（恒目标图标不转圈，转圈收进迭代行——2026-12-27 裁定）+状态+右侧
 *  耗时/创建时间（bg-dur/todo-card-time 既有类，后台任务行同款）；卡内每条=一轮迭代
 *  （圆形环线数字徽标+名称+状态+耗时），默认折叠，点击展开裁决判据（判据框=后台命令展开
 *  同族边框容器）；运行中/暂停的目标卡头提供暂停/结束/调整/继续。
 *  顶部刷新钮=TodoCardsTab 同款：conn.sessionSnapshot 拉 daemon 权威 goals 投影覆盖实时面
 *  （拉失败/空集回退实时投影）。 */
export function GoalTab({ goals, conn, sessionId }: { readonly goals: readonly GoalRun[]; readonly conn: Connection; readonly sessionId: string }): JSX.Element {
  const [refreshing, setRefreshing] = useState(false);
  /** 刷新面:快照拉到的 goals(权威投影);非空才覆盖实时帧面,空集=旧 daemon/无记录回退。
   *  实时帧优先:goals 投影变更即清覆盖(防刷新面遮蔽实时状态——2026-12-27「页签没有实时更新目标状态」) */
  const [refreshed, setRefreshed] = useState<readonly GoalRun[]>([]);
  const refresh = (): void => {
    if (refreshing) return;
    setRefreshing(true);
    withMinSpin(conn.sessionSnapshot(sessionId, undefined, { bumpSeq: false }))
      .then((snap) => setRefreshed(Array.isArray(snap.goals) ? (snap.goals as GoalRun[]) : []))
      .catch(() => {})
      .finally(() => setRefreshing(false));
  };
  const list = refreshed.length > 0 ? refreshed : goals;
  const [query, setQuery] = useState('');
  const filtered = list.filter((g) => matchesQuery(query, [
    g.name,
    g.text,
    g.status,
    ...g.iterations.map((it) => `${it.round} ${it.status}`),
    ...g.iterations.flatMap((it) => (it.criteria ?? []).flatMap((c) => [c.desc, c.evidence])),
  ]));
  const dateGroups = groupByDate(filtered, (g) => g.startedAt);
  // 进入页签/切换会话自动加载(2026-12-27「切换会话后目标页签内容要加载出来」):mount+sessionId
  // 变化即拉快照权威面,不依赖上抛链
  useEffect(() => {
    refresh();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sessionId, conn]);
  // 实时帧优先:goals 投影一变即清刷新覆盖(状态翻转/新轮即时上签)
  useEffect(() => {
    setRefreshed([]);
  }, [goals]);
  const latestId = list.length > 0 ? list[list.length - 1]!.id : '';
  const hasRunning = list.some((g) => g.status === 'running' || g.iterations.some((it) => it.status === 'running' || it.status === 'verifying'));
  const [, setTick] = useState(0);
  useEffect(() => {
    if (!hasRunning) return;
    const h = setInterval(() => setTick((v) => v + 1), 1_000);
    return () => clearInterval(h);
  }, [hasRunning]);
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set());
  const [adjusting, setAdjusting] = useState<GoalRun | null>(null);
  const [adjustText, setAdjustText] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const rootRef = useRef<HTMLDivElement | null>(null);
  // 标题隐现裁切标记(2026-12-26 用户裁定「长度不足使用隐现,不要用省略号」):超宽卡题落
  // data-cut + --cut-overflow(CSS mask 渐隐单点),goals/计时变化后重测
  useEffect(() => {
    const root = rootRef.current;
    if (root === null) return;
    for (const el of root.querySelectorAll<HTMLElement>('.goal-card-title')) {
      if (el.scrollWidth > el.clientWidth + 1) {
        el.setAttribute('data-cut', '');
        el.style.setProperty('--cut-overflow', `${el.scrollWidth - el.clientWidth}px`);
      } else {
        el.removeAttribute('data-cut');
        el.style.removeProperty('--cut-overflow');
      }
    }
  });

  const toggleRow = (key: string): void => {
    setExpanded((s) => {
      const next = new Set(s);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const focusRow = (d: GoalFocusDetail): void => {
    if (d.goalId === undefined) return;
    const goalId = d.goalId;
    const round = d.round;
    if (round === undefined) {
      // 卡级定位(顶栏目标芯片点击,2026-12-27「点击顶部目标右侧 3 秒高亮」):滚动+行级蓝亮
      // (铁律 6 markJumpHighlight 3s 自动解除);下一帧等滚动容器就位
      requestAnimationFrame(() => {
        const el = rootRef.current?.querySelector(`[data-goal-card="${CSS.escape(goalId)}"]`);
        if (el instanceof HTMLElement) {
          el.scrollIntoView({ block: 'center' });
          markJumpHighlight(el);
        }
      });
      return;
    }
    const key = `${goalId}:${round}`;
    setExpanded((s) => (s.has(key) ? s : new Set([...s, key])));
    // 下一帧等展开与滚动容器就位后定位高亮
    requestAnimationFrame(() => {
      const el = rootRef.current?.querySelector(`[data-goal-id="${CSS.escape(goalId)}"][data-goal-round="${round}"]`);
      if (el instanceof HTMLElement) {
        el.scrollIntoView({ block: 'center' });
        markJumpHighlight(el);
      }
    });
  };
  useEffect(() => {
    const off = onGoalFocus(focusRow);
    const pending = consumeGoalFocus();
    if (pending !== null) focusRow(pending);
    return off;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const act = (action: 'pause' | 'stop' | 'resume' | 'adjust', text?: string): void => {
    if (busy) return;
    if (typeof conn.sessionGoalAction !== 'function') return;
    setBusy(true);
    setErr('');
    conn
      .sessionGoalAction(sessionId, action, text)
      .then(() => {
        if (action === 'adjust') {
          setAdjusting(null);
          setAdjustText('');
        }
      })
      .catch((e: unknown) => setErr(e instanceof Error ? e.message : String(e)))
      .finally(() => setBusy(false));
  };

  const now = Date.now();
  return (
    <div className="insight-tab goal-tab" ref={rootRef}>
      <div className="insight-bar">
        <button
          type="button"
          className="sx-changes-act"
          aria-label="refresh"
          data-tip={refreshing ? t('Refreshing...', '刷新中...') : t('Refresh', '刷新')}
          disabled={refreshing}
          onClick={refresh}
        >
          <RefreshCw size={14} strokeWidth={1.75} className={refreshing ? 'sx-fetching' : undefined} />
        </button>
        <ListSearchInput value={query} onChange={setQuery} placeholder={t('Search goals', '搜索目标')} ariaLabel={t('Search goals', '搜索目标')} />
      </div>
      <div className="goal-cards" aria-label="goal cards">
        {list.length === 0 && (
          <BoardEmptyState title={t('No goals yet', '暂无目标')} hint={t('Use /goal to set an objective; its verification rounds will appear here.', '使用 /goal 设定目标后，每轮执行与验收会显示在这里。')} />
        )}
        {list.length > 0 && filtered.length === 0 && (
          <BoardEmptyState title={t('No matching goals', '无匹配目标')} />
        )}
        {dateGroups.length > 0 && (
          <div className="sx-date-groups">
            {dateGroups.map((g) => (
              <section key={g.key} className="sx-date-group" data-date-group={g.key}>
                <h3 className="sx-date-heading">{g.label}</h3>
                <div className="sx-date-items">
                  {g.items.map((goal) => {
          const isLatest = goal.id === latestId;
          const running = goal.status === 'running';
          const totalMs = (goal.endedAt ?? (running ? now : goal.startedAt)) - goal.startedAt;
          const canControl = isLatest && (running || goal.status === 'paused');
          return (
            <section key={goal.id} className="goal-card" data-goal-card={goal.id}>
              <header className="goal-card-head">
                {/* 卡题图标恒 Goal 旗靶(2026-12-27 用户裁定「运行中也不转圈,转圈显示到迭代」) */}
                <span className="goal-card-icon" aria-hidden="true">
                  <Goal size={15} strokeWidth={1.75} />
                </span>
                <span className="goal-card-title" data-tip={goal.text}>{goalDisplayName(goal.text, goal.name)}</span>
                {/* 状态字紧跟标题(2026-12-27「已完成跟随在目标后面」):弹性 spacer 吸收余量,
                    窄时 spacer 归零状态字自然贴右、标题隐现隐藏 */}
                <span className={`goal-card-status ${goal.status}`}>{goalStatusLabel(goal.status)}</span>
                <span className="goal-card-spacer" aria-hidden="true" />
                {/* 右侧耗时+创建时间(后台任务行同款 bg-dur/todo-card-time 既有类) */}
                <span className="bg-dur" data-tip={t('Elapsed', '运行时长')}>
                  <AlarmClock size={14} strokeWidth={1.75} aria-hidden="true" />
                  {fmtDurMs(totalMs)}
                </span>
                <span className="todo-card-time" data-tip={t('Created', '创建时间')}>
                  <Clock size={14} strokeWidth={1.75} aria-hidden="true" />
                  {timeStampMs(goal.startedAt)}
                </span>
              </header>
              {canControl && (
                <div className="goal-card-actions">
                  {running ? (
                    <button type="button" className="goal-action" disabled={busy} onClick={() => act('pause')}>
                      <Pause size={14} strokeWidth={1.75} aria-hidden="true" />{t('Pause', '暂停')}
                    </button>
                  ) : (
                    <button type="button" className="goal-action" disabled={busy} onClick={() => act('resume')}>
                      <Play size={14} strokeWidth={1.75} aria-hidden="true" />{t('Continue', '继续')}
                    </button>
                  )}
                  {running && (
                    <button type="button" className="goal-action" disabled={busy} onClick={() => act('stop')}>
                      <Square size={14} strokeWidth={1.75} aria-hidden="true" />{t('End', '结束')}
                    </button>
                  )}
                  <button
                    type="button"
                    className="goal-action"
                    disabled={busy}
                    onClick={() => {
                      setAdjusting(goal);
                      setAdjustText(goal.text);
                    }}
                  >
                    <SquarePen size={14} strokeWidth={1.75} aria-hidden="true" />{t('Adjust', '调整目标')}
                  </button>
                </div>
              )}

              {err !== '' && <div className="goal-card-error" role="status">{err}</div>}
              {goal.iterations.length > 0 && (
                <ol className="goal-iters">
                  {goal.iterations.map((it) => {
                    const key = `${goal.id}:${it.round}`;
                    const open = expanded.has(key);
                    const live = it.status === 'running' || it.status === 'verifying';
                    const dur = (it.endedAt ?? (live ? now : it.startedAt)) - it.startedAt;
                    return (
                      <li key={it.round} className={`goal-iter${open ? ' open' : ''}`} data-goal-id={goal.id} data-goal-round={it.round}>
                        <button type="button" className="goal-iter-head" aria-expanded={open} onClick={() => toggleRow(key)}>
                          {/* 徽标=状态语言(圆形环线=todo-dot 同族,已入 G14.207 豁免组修超椭圆扭椭圆):
                              passed=绿环,failed=红环,paused=灰环,running/verifying=环内转圈 */}
                          {it.status === 'running' || it.status === 'verifying' ? (
                            <span className="goal-iter-num goal-iter-live" aria-hidden="true"><RunSpinner /></span>
                          ) : (
                            <span className={`goal-iter-num goal-iter-${it.status}`} aria-hidden="true">{it.round}</span>
                          )}
                          <span className="goal-iter-name">{iterationName(it.round)}</span>
                          {/* 状态字跟到名称后面(2026-12-27 用户裁定「迭代的状态也显示到文字后面,参考目标」) */}
                          <span className={`goal-iter-status ${it.status}`}>{iterationStatusLabel(it.status)}</span>
                          {/* chevron=hover 显于状态字后面(2026-12-27 复裁定「>再完成状态后面」) */}
                          <span className="goal-iter-chev" aria-hidden="true">
                            {open ? <ChevronDown size={14} strokeWidth={1.75} /> : <ChevronRight size={14} strokeWidth={1.75} />}
                          </span>
                          <span className="goal-iter-spacer" aria-hidden="true" />
                          {/* 耗时件=卡头创建时间 todo-card-time 同标准(图标/字号/灰度一致;hover 显运行时长
                              ——2026-12-27 用户裁定「以目标行创建时间的图标和时间为标准,hover 显示运行时长」) */}
                          <span className="todo-card-time" data-tip={t('Elapsed', '运行时长')}><AlarmClock size={14} strokeWidth={1.75} aria-hidden="true" />{fmtDurMs(dur)}</span>
                        </button>
                        {open && (
                          <div className="goal-iter-body">
                            {it.criteria !== undefined && it.criteria.length > 0 ? (
                              /* 判据框=限高可展开(ClampBlock 后台命令展开体同族,2026-12-27 用户裁定「有最大高度,可展开」) */
                              <ClampBlock className="goal-criteria">
                                {it.criteria.map((c, i) => (
                                  <div key={i} className={`goal-criterion${c.passed ? ' passed' : ' failed'}`}>
                                    <span className="goal-criterion-mark" aria-hidden="true">{c.passed ? '✓' : '✗'}</span>
                                    <span className="goal-criterion-desc">{c.desc}</span>
                                    {c.evidence !== undefined && c.evidence !== '' && <span className="goal-criterion-evidence">{c.evidence}</span>}
                                  </div>
                                ))}
                              </ClampBlock>
                            ) : (
                              <div className="goal-iter-empty">{t('No verdict details', '暂无裁决信息')}</div>
                            )}
                          </div>
                        )}
                      </li>
                    );
                  })}
                </ol>
              )}
            </section>
                  );
                  })}
                </div>
              </section>
            ))}
          </div>
        )}
      </div>
      {adjusting !== null
        ? createPortal(
            <div className="modal-overlay" onClick={() => !busy && setAdjusting(null)}>
              <div
                className="modal-body goal-adjust-dialog"
                role="dialog"
                aria-label={t('Adjust goal', '调整目标')}
                onClick={(e) => e.stopPropagation()}
              >
                <p className="dirpicker-head">{t('Adjust goal', '调整目标')}</p>
                <textarea
                  className="goal-adjust-input"
                  aria-label="adjust goal"
                  rows={4}
                  autoFocus
                  value={adjustText}
                  onChange={(e) => setAdjustText(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Escape') setAdjusting(null);
                    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && adjustText.trim() !== '') act('adjust', adjustText.trim());
                  }}
                  placeholder={t('Describe the adjusted goal...', '输入调整后的目标...')}
                />
                <div className="dirpicker-foot">
                  <button type="button" disabled={busy} onClick={() => setAdjusting(null)}>
                    {t('Cancel', '取消')}
                  </button>
                  <button
                    type="button"
                    className="primary"
                    disabled={busy || adjustText.trim() === ''}
                    aria-busy={busy}
                    onClick={() => act('adjust', adjustText.trim())}
                  >
                    {/* 提交在途=转圈(2026-12-27 用户裁定「确认按钮应该 load 一下」=rename-dialog 同款) */}
                    <BusyContent busy={busy}>{t('Apply', '应用')}</BusyContent>
                  </button>
                </div>
              </div>
            </div>,
            document.body,
          )
        : null}
    </div>
  );
}
