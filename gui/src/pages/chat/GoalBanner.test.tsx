import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { GoalBanner } from './GoalBanner';
import type { GoalRun } from '../../../../src/types';
import { OPEN_GOAL_TAB_EVENT } from '../../goal-focus';

/** 顶栏目标芯片直测(2026-12-26 用户裁定「显示在顶栏,和后台命令和任务一起」+「旗帜靶的图标,
 *  不是纯靶」+名称限长 hover 轮转):运行中=转圈+目标名(无状态字);终态=Goal 旗靶图标+目标名+
 *  灰状态字;点击派发 OPEN_GOAL_TAB_EVENT 开目标页签;空清单=不渲染。 */

function goal(over?: Partial<GoalRun>): GoalRun {
  return {
    id: 'g1',
    text: '修复构建（验收标准：t1=构建通过）',
    status: 'running',
    startedAt: Date.now() - 10_000,
    iterations: [{ round: 1, startedAt: Date.now() - 10_000, status: 'running' }],
    ...over,
  };
}

describe('GoalBanner(顶栏目标芯片 2026-12-26)', () => {
  it('运行中=转圈+目标名,无状态字;终态=Goal 旗靶图标+目标名+状态字', () => {
    const r = render(<GoalBanner goals={[goal()]} />);
    expect(screen.getByText('修复构建')).toBeTruthy();
    expect(screen.queryByText(/执行中|Running/)).toBeNull();
    expect(r.container.querySelector('.run-spinner')).toBeTruthy();
    expect(r.container.querySelector('.goal-chip-name')).toBeTruthy();
    r.unmount();

    const r2 = render(<GoalBanner goals={[goal({ status: 'done', iterations: [{ round: 1, startedAt: 1, endedAt: 2, status: 'passed' }] })]} />);
    expect(screen.getByText('修复构建')).toBeTruthy();
    // 状态=既有图标语言(done=✓ ok 色 aria-label,无状态文字)
    expect(screen.getByLabelText(/已完成|Completed/)).toBeTruthy();
    expect(screen.queryByText(/已完成|Completed/)).toBeNull();
    // 旗靶图标=lucide Goal(lucide-goal 类),非纯靶心(lucide-target)
    const svgs = r2.container.querySelectorAll('svg');
    expect([...svgs].some((v) => v.classList.contains('lucide-goal'))).toBe(true);
    expect([...svgs].some((v) => v.classList.contains('lucide-target'))).toBe(false);
    r2.unmount();
  });

  it('点击派发 OPEN_GOAL_TAB_EVENT(开目标页签)', () => {
    const onOpen = vi.fn();
    window.addEventListener(OPEN_GOAL_TAB_EVENT, onOpen);
    render(<GoalBanner goals={[goal()]} />);
    fireEvent.click(screen.getByRole('button', { name: /目标|Goal/ }));
    expect(onOpen).toHaveBeenCalledTimes(1);
    window.removeEventListener(OPEN_GOAL_TAB_EVENT, onOpen);
  });

  it('空清单=不渲染', () => {
    const r = render(<GoalBanner goals={[]} />);
    expect(r.container.querySelector('.goal-top-chip')).toBeNull();
  });
});
