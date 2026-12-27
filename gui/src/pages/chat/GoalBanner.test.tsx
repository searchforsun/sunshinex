import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, act } from '@testing-library/react';
import { GoalBanner } from './GoalBanner';
import type { GoalRun } from '../../../../src/types';
import { OPEN_GOAL_TAB_EVENT } from '../../goal-focus';

/** 顶栏目标芯片直测(2026-12-26 用户裁定「显示在顶栏,和后台命令和任务一起」+「旗帜靶的图标,
 *  不是纯靶」;2026-12-27 复裁定「只显示图标+目标名称」:运行中=转圈、终态=Goal 旗靶,状态
 *  图标/耗时/创建时间撤出;名称超宽恒隐现渐隐——data-cut 不只在 hover)。点击派发
 *  OPEN_GOAL_TAB_EVENT 开目标页签;空清单=不渲染。 */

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

describe('GoalBanner(顶栏目标芯片 2026-12-26,12-27 精修)', () => {
  it('运行中=转圈+目标名;终态=Goal 旗靶图标+目标名;零状态图标/耗时/创建时间', () => {
    const r = render(<GoalBanner goals={[goal()]} />);
    expect(screen.getByText('修复构建')).toBeTruthy();
    expect(screen.queryByText(/执行中|Running/)).toBeNull();
    expect(r.container.querySelector('.run-spinner')).toBeTruthy();
    expect(r.container.querySelector('.goal-chip-name')).toBeTruthy();
    // 2026-12-27:耗时/创建时间(bg-dur/todo-card-time)撤出顶栏芯片,归目标卡卡头
    expect(r.container.querySelector('.bg-dur')).toBeNull();
    expect(r.container.querySelector('.todo-card-time')).toBeNull();
    r.unmount();

    const r2 = render(<GoalBanner goals={[goal({ status: 'done', iterations: [{ round: 1, startedAt: 1, endedAt: 2, status: 'passed' }] })]} />);
    expect(screen.getByText('修复构建')).toBeTruthy();
    // 2026-12-27:终态=Goal 旗靶(非转圈);✓/✗/暂停/停止状态图标撤出芯片
    expect(r2.container.querySelector('.run-spinner')).toBeNull();
    expect(screen.queryByLabelText(/已完成|Completed/)).toBeNull();
    const svgs = r2.container.querySelectorAll('svg');
    expect([...svgs].some((v) => v.classList.contains('lucide-goal'))).toBe(true);
    expect([...svgs].some((v) => v.classList.contains('lucide-target'))).toBe(false);
    expect(r2.container.querySelector('.bg-dur')).toBeNull();
    expect(r2.container.querySelector('.todo-card-time')).toBeNull();
    r2.unmount();
  });

  it('名称超宽=恒隐现(data-cut 掩码常在,不只在 hover);移出 hover 不撤掩码', () => {
    // jsdom 无布局:scrollWidth/clientWidth 恒 0——用原型桩造超宽量测(滚动 300>视口 100)
    const swDesc = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'scrollWidth');
    const cwDesc = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'clientWidth');
    Object.defineProperty(HTMLElement.prototype, 'scrollWidth', { configurable: true, get: function () { return this.classList?.contains('goal-chip-name') ? 300 : (swDesc?.get?.call(this) ?? 0); } });
    Object.defineProperty(HTMLElement.prototype, 'clientWidth', { configurable: true, get: function () { return this.classList?.contains('goal-chip-name') ? 100 : (cwDesc?.get?.call(this) ?? 0); } });
    try {
      const r = render(<GoalBanner goals={[goal()]} />);
      act(() => { r.container.querySelector('.goal-chip-name')!.dispatchEvent(new Event('mouseover')); });
      // 首帧量测即落掩码(恒隐现)
      expect(r.container.querySelector('.goal-chip-name')!.hasAttribute('data-cut')).toBe(true);
      // 移出 hover:轮转停(环形副本撤),隐现掩码保持(layout effect 量测面所有)
      fireEvent.mouseLeave(r.container.querySelector('.goal-chip-name')!);
      expect(r.container.querySelector('.goal-chip-name')!.hasAttribute('data-cut')).toBe(true);
      r.unmount();
    } finally {
      if (swDesc) Object.defineProperty(HTMLElement.prototype, 'scrollWidth', swDesc);
      if (cwDesc) Object.defineProperty(HTMLElement.prototype, 'clientWidth', cwDesc);
    }
  });

  it('点击派发 OPEN_GOAL_TAB_EVENT 携 goalId(开目标页签+卡级 3s 蓝亮)', () => {
    const onOpen = vi.fn();
    window.addEventListener(OPEN_GOAL_TAB_EVENT, onOpen);
    render(<GoalBanner goals={[goal()]} />);
    fireEvent.click(screen.getByRole('button', { name: /目标|Goal/ }));
    expect(onOpen).toHaveBeenCalledTimes(1);
    const detail = (onOpen.mock.calls[0]?.[0] as CustomEvent).detail as { goalId?: string };
    expect(detail.goalId).toBe('g1');
    window.removeEventListener(OPEN_GOAL_TAB_EVENT, onOpen);
  });

  it('空清单=不渲染', () => {
    const r = render(<GoalBanner goals={[]} />);
    expect(r.container.querySelector('.goal-top-chip')).toBeNull();
  });
});
