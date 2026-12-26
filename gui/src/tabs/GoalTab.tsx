import { useEffect, useRef, useState } from 'react';
import { ChevronDown, ChevronRight, Pause, Play, SquarePen, Target } from 'lucide-react';
import { t } from '../i18n';
import type { Connection } from '../connection';
import type { GoalRun } from '../../../src/types';
import { BoardEmptyState } from './tab-bits';
import {
  consumeGoalFocus,
  formatGoalDuration,
  goalDisplayName,
  goalStatusLabel,
  iterationName,
  iterationStatusLabel,
  onGoalFocus,
  type GoalFocusDetail,
} from '../goal-focus';
import { markJumpHighlight } from '../ui-util';

/** 目标页签（/goal 目标模式）：一个目标一张带边框卡，卡内每条=一轮迭代（图标数字+名称+状态+耗时）；
 *  默认折叠，点击迭代展开裁决信息（仅展开时显示分割线）；运行中/暂停的目标卡头提供暂停/结束/调整/继续。 */
export function GoalTab({ goals, conn, sessionId }: { readonly goals: readonly GoalRun[]; readonly conn: Connection; readonly sessionId: string }): JSX.Element {
  const list = goals;
  const latestId = list.length > 0 ? list[list.length - 1]!.id : '';
  const hasRunning = list.some((g) => g.status === 'running' || g.iterations.some((it) => it.status === 'running' || it.status === 'verifying'));
  const [, setTick] = useState(0);
  useEffect(() => {
    if (!hasRunning) return;
    const h = setInterval(() => setTick((v) => v + 1), 1_000);
    return () => clearInterval(h);
  }, [hasRunning]);
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set());
  const [adjustedGoalId, setAdjustedGoalId] = useState<string | null>(null);
  const [adjustText, setAdjustText] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const rootRef = useRef<HTMLDivElement | null>(null);

  const toggleRow = (key: string): void => {
    setExpanded((s) => {
      const next = new Set(s);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const focusRow = (d: GoalFocusDetail): void => {
    if (d.goalId === undefined || d.round === undefined) return;
    const key = `${d.goalId}:${d.round}`;
    setExpanded((s) => (s.has(key) ? s : new Set([...s, key])));
    // 下一帧等展开与滚动容器就位后定位高亮
    requestAnimationFrame(() => {
      const el = rootRef.current?.querySelector(`[data-goal-id="${CSS.escape(d.goalId!)}"][data-goal-round="${d.round}"]`);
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
          setAdjustedGoalId(null);
          setAdjustText('');
        }
      })
      .catch((e: unknown) => setErr(e instanceof Error ? e.message : String(e)))
      .finally(() => setBusy(false));
  };

  const now = Date.now();
  return (
    <div className="insight-tab goal-tab" ref={rootRef}>
      <div className="goal-cards" aria-label="goal cards">
        {list.length === 0 && (
          <BoardEmptyState title={t('No goals yet', '暂无目标')} hint={t('Use /goal to set an objective; its verification rounds will appear here.', '使用 /goal 设定目标后，每轮执行与验收会显示在这里。')} />
        )}
        {[...list].reverse().map((goal) => {
          const isLatest = goal.id === latestId;
          const running = goal.status === 'running';
          const totalMs = (goal.endedAt ?? (running ? now : goal.startedAt)) - goal.startedAt;
          const canControl = isLatest && (running || goal.status === 'paused');
          return (
            <section key={goal.id} className="goal-card" data-goal-card={goal.id}>
              <header className="goal-card-head">
                <span className="goal-card-icon" aria-hidden="true">
                  {running ? <span className="run-spinner" /> : <Target size={15} strokeWidth={1.75} />}
                </span>
                <span className="goal-card-title" data-tip={goal.text}>{goalDisplayName(goal.text)}</span>
                <span className={`goal-card-status ${goal.status}`}>{goalStatusLabel(goal.status)}</span>
                <span className="goal-card-dur">{formatGoalDuration(totalMs)}</span>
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
                      {t('End', '结束')}
                    </button>
                  )}
                  <button
                    type="button"
                    className="goal-action"
                    disabled={busy}
                    onClick={() => {
                      setAdjustedGoalId(adjustedGoalId === goal.id ? null : goal.id);
                      setAdjustText(goal.text);
                    }}
                  >
                    <SquarePen size={14} strokeWidth={1.75} aria-hidden="true" />{t('Adjust', '调整目标')}
                  </button>
                </div>
              )}
              {adjustedGoalId === goal.id && (
                <div className="goal-adjust-row">
                  <textarea
                    className="goal-adjust-input"
                    aria-label="adjust goal"
                    rows={2}
                    value={adjustText}
                    onChange={(e) => setAdjustText(e.target.value)}
                    placeholder={t('Describe the adjusted goal...', '输入调整后的目标...')}
                  />
                  <div className="goal-adjust-actions">
                    <button type="button" className="goal-action primary" disabled={busy || adjustText.trim() === ''} onClick={() => act('adjust', adjustText.trim())}>
                      {t('Apply', '应用')}
                    </button>
                    <button type="button" className="goal-action" disabled={busy} onClick={() => setAdjustedGoalId(null)}>
                      {t('Cancel', '取消')}
                    </button>
                  </div>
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
                          <span className="goal-iter-num" aria-hidden="true">{it.round}</span>
                          <span className="goal-iter-name">{iterationName(it.round)}</span>
                          <span className={`goal-iter-status ${it.status}`}>{iterationStatusLabel(it.status)}</span>
                          <span className="goal-iter-time">{formatGoalDuration(dur)}</span>
                          {open ? <ChevronDown size={14} strokeWidth={1.75} aria-hidden="true" /> : <ChevronRight size={14} strokeWidth={1.75} aria-hidden="true" />}
                        </button>
                        {open && (
                          <div className="goal-iter-body">
                            {it.criteria !== undefined && it.criteria.length > 0 ? (
                              it.criteria.map((c, i) => (
                                <div key={i} className={`goal-criterion${c.passed ? ' passed' : ' failed'}`}>
                                  <span className="goal-criterion-mark" aria-hidden="true">{c.passed ? '✓' : '✗'}</span>
                                  <span className="goal-criterion-desc">{c.desc}</span>
                                  {c.evidence !== undefined && c.evidence !== '' && <span className="goal-criterion-evidence">{c.evidence}</span>}
                                </div>
                              ))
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
    </div>
  );
}
