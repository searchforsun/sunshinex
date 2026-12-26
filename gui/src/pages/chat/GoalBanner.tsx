import { Target } from 'lucide-react';
import { t } from '../../i18n';
import type { GoalRun } from '../../../../src/types';
import { goalDisplayName, goalStatusLabel, openGoalTab } from '../../goal-focus';

/** 顶部目标条（/goal 目标模式）：极简单行药丸——
 *  运行中：转圈图标 + 目标名称；其他状态：目标图标 + 目标名称 + 更灰的状态字。
 *  点击打开目标页签（迭代明细与暂停/结束/调整在页签内操作）。 */
export function GoalBanner({ goals }: { readonly goals: readonly GoalRun[] }): JSX.Element | null {
  const goal = goals.length > 0 ? goals[goals.length - 1] : undefined;
  if (goal === undefined) return null;
  const running = goal.status === 'running';
  return (
    <div className="goal-banner-wrap">
      <button
        type="button"
        className={`goal-pill${running ? ' running' : ''}`}
        data-tip={`${t('View goal', '查看目标')}: ${goal.text}`}
        aria-label={t('Goal', '目标')}
        onClick={() => openGoalTab()}
      >
        {running ? (
          <span className="run-spinner" aria-hidden="true" />
        ) : (
          <Target size={15} strokeWidth={1.75} aria-hidden="true" />
        )}
        <span className="goal-pill-name">{goalDisplayName(goal.text)}</span>
        {!running && <span className="goal-pill-status">{goalStatusLabel(goal.status)}</span>}
      </button>
    </div>
  );
}
