import { useEffect, useRef } from 'react';
import { Goal } from 'lucide-react';
import { t } from '../../i18n';
import type { GoalRun } from '../../../../src/types';
import { goalDisplayName, goalStatusLabel, openGoalTab } from '../../goal-focus';
import { startTitleMarquee } from '../../sidebar/title-marquee';

/** 顶栏目标芯片（/goal 目标模式，2026-12-26 用户裁定「显示在顶栏，和后台命令和任务一起」）：
 *  运行中=转圈+目标名；其他状态=Goal 旗靶图标+目标名+更灰状态字。
 *  名称限长（超宽裁切渐隐），hover 停留后跑马灯轮转全文（侧栏 title-marquee 同一控制器）；
 *  点击开目标页签（迭代明细与暂停/结束/调整在页签内操作）。 */
export function GoalBanner({ goals }: { readonly goals: readonly GoalRun[] }): JSX.Element | null {
  const goal = goals.length > 0 ? goals[goals.length - 1] : undefined;
  const innerRef = useRef<HTMLSpanElement | null>(null);
  const marqueeRef = useRef<(() => void) | null>(null);
  const stopMarquee = (): void => {
    marqueeRef.current?.();
    marqueeRef.current = null;
  };
  useEffect(() => stopMarquee, []);
  if (goal === undefined) return null;
  const running = goal.status === 'running';
  return (
    <button
      type="button"
      className={`goal-top-chip${running ? ' running' : ''}`}
      data-tip={`${t('View goal', '查看目标')}: ${goal.text}`}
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
      {!running && <span className="goal-chip-status">{goalStatusLabel(goal.status)}</span>}
    </button>
  );
}
