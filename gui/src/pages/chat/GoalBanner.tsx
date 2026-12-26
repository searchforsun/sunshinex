import { useEffect, useRef, useState } from 'react';
import { AlarmClock, Check, Clock, Goal, Pause, Square, XCircle } from 'lucide-react';
import { t } from '../../i18n';
import type { GoalRun } from '../../../../src/types';
import { goalDisplayName, openGoalTab } from '../../goal-focus';
import { fmtDurMs, shortStampMs } from '../../ui-util';
import { startTitleMarquee } from '../../sidebar/title-marquee';

/** 终态图标(既有图标语言:done=✓ ok 色,failed/impossible=✗ err 色,paused=暂停,ended=停止;
 *  运行中=转圈,由调用点直渲)。图标-only 状态字(「状态尽量使用已有图标显示」),含义随 data-tip。 */
function GoalStatusIcon({ status }: { readonly status: GoalRun['status'] }): JSX.Element | null {
  switch (status) {
    case 'done':
      return <Check size={14} strokeWidth={1.75} aria-label={t('Completed', '已完成')} className="goal-chip-status goal-status-ok" />;
    case 'failed':
      return <XCircle size={14} strokeWidth={1.75} aria-label={t('Not completed', '未完成')} className="goal-chip-status goal-status-err" />;
    case 'paused':
      return <Pause size={14} strokeWidth={1.75} aria-label={t('Paused', '已暂停')} className="goal-chip-status" />;
    case 'ended':
      return <Square size={14} strokeWidth={1.75} aria-label={t('Ended', '已结束')} className="goal-chip-status" />;
    default:
      return null;
  }
}

/** 顶栏目标芯片（/goal 目标模式，2026-12-26 用户裁定「显示在顶栏，和后台命令和任务一起」）：
 *  纯图标+文字无底色（chat-dyn-btn 同族，透明底模式安全）。运行中=转圈+目标名+实时耗时；
 *  终态=Goal 旗靶+目标名+状态图标。右侧=耗时+创建时间（bg-dur/todo-card-time 既有类，
 *  Insight 后台任务同款）；名称限宽裁切渐隐，hover 停留后跑马灯轮转（title-marquee 同控制器）；
 *  tooltip=生成后的目标名（用户原文含验收标准段不上浮层——用户裁定）。点击开目标页签。 */
export function GoalBanner({ goals }: { readonly goals: readonly GoalRun[] }): JSX.Element | null {
  const goal = goals.length > 0 ? goals[goals.length - 1] : undefined;
  const innerRef = useRef<HTMLSpanElement | null>(null);
  const marqueeRef = useRef<(() => void) | null>(null);
  const [, setTick] = useState(0);
  const running = goal?.status === 'running';
  useEffect(() => {
    if (!running) return;
    const h = window.setInterval(() => setTick((v) => v + 1), 1_000);
    return () => window.clearInterval(h);
  }, [running]);
  const stopMarquee = (): void => {
    marqueeRef.current?.();
    marqueeRef.current = null;
  };
  useEffect(() => stopMarquee, []);
  if (goal === undefined) return null;
  const now = Date.now();
  const elapsed = (goal.endedAt ?? (running ? now : goal.startedAt)) - goal.startedAt;
  return (
    <button
      type="button"
      className="goal-top-chip"
      data-tip={goalDisplayName(goal.text)}
      aria-label={t('Goal', '目标')}
      onClick={() => openGoalTab()}
    >
      {running ? (
        <span className="run-spinner" aria-hidden="true" />
      ) : (
        <Goal size={14} strokeWidth={1.75} aria-hidden="true" className="goal-chip-icon" />
      )}
      <span
        className="goal-chip-name"
        onMouseEnter={(e) => {
          const outer = e.currentTarget;
          const inner = innerRef.current;
          if (inner === null) return;
          if (outer.scrollWidth > outer.clientWidth + 1) {
            outer.setAttribute('data-cut', '');
            outer.style.setProperty('--cut-overflow', `${outer.scrollWidth - outer.clientWidth}px`);
            stopMarquee();
            marqueeRef.current = startTitleMarquee(outer, inner);
          }
        }}
        onMouseLeave={() => {
          stopMarquee();
          const outer = innerRef.current?.parentElement;
          if (outer !== undefined && outer !== null) {
            outer.removeAttribute('data-cut');
            outer.style.removeProperty('--cut-overflow');
          }
        }}
      >
        <span className="goal-chip-name-inner" ref={innerRef}>{goalDisplayName(goal.text)}</span>
      </span>
      {!running && <GoalStatusIcon status={goal.status} />}
      {/* 右侧耗时+创建时间(Insight 后台任务行同款 bg-dur/todo-card-time,既有类零新样式) */}
      <span className="bg-dur" data-tip={t('Elapsed', '运行时长')}>
        <AlarmClock size={14} strokeWidth={1.75} aria-hidden="true" />
        {fmtDurMs(elapsed)}
      </span>
      <span className="todo-card-time" data-tip={t('Created', '创建时间')}>
        <Clock size={14} strokeWidth={1.75} aria-hidden="true" />
        {shortStampMs(goal.startedAt)}
      </span>
    </button>
  );
}
