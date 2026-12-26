import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, waitFor, act } from '@testing-library/react';
import { GoalTab } from './GoalTab';
import type { Connection } from '../connection';
import type { GoalRun } from '../../../src/types';
import { openGoalTab } from '../goal-focus';

/** 目标页签直测(2026-12-26 用户裁定「每个目标一张卡...1 2 3 显示当前轮次...每个迭代可以再次点开
 *  里面的裁决信息...只有展开时才显示分割线」):卡=目标名+状态+耗时;迭代行=数字徽标+迭代名+状态+耗时;
 *  点击展开裁决明细;正文轮次头 openGoalTab 定位展开对应迭代;运行中出暂停/结束/调整控制。 */

function goal(over?: Partial<GoalRun>): GoalRun {
  return {
    id: 'g1',
    text: '修复构建（验收标准：t1=构建通过）',
    status: 'running',
    startedAt: Date.now() - 65_000,
    iterations: [
      { round: 1, startedAt: Date.now() - 65_000, endedAt: Date.now() - 30_000, status: 'failed', criteria: [{ desc: '构建通过', passed: false, evidence: 'tsc 3 errors' }] },
      { round: 2, startedAt: Date.now() - 30_000, status: 'verifying' },
    ],
    ...over,
  };
}

describe('GoalTab(目标页签 2026-12-26)', () => {
  it('卡=目标名(剥验收标准段)+状态+耗时;迭代行=数字+迭代名+状态+耗时;运行中出暂停/结束/调整', () => {
    const conn = { sessionGoalAction: vi.fn(() => Promise.resolve()) } as unknown as Connection;
    render(<GoalTab goals={[goal()]} conn={conn} sessionId="s1" />);
    // 目标名剥掉「（验收标准：...）」段
    expect(screen.getByText('修复构建')).toBeTruthy();
    expect(screen.getByText(/执行中|Running/)).toBeTruthy();
    // 迭代名(第一轮=执行目标,之后=修正并复验)
    expect(screen.getByText(/执行目标|Work the goal/)).toBeTruthy();
    expect(screen.getByText(/修正并复验|Fix and re-verify/)).toBeTruthy();
    // 控制三件套(运行中)
    expect(screen.getByText(/暂停|Pause/)).toBeTruthy();
    expect(screen.getByText(/结束|End/)).toBeTruthy();
    expect(screen.getByText(/调整目标|Adjust/)).toBeTruthy();
    fireEvent.click(screen.getByText(/暂停|Pause/));
    expect(conn.sessionGoalAction).toHaveBeenCalledWith('s1', 'pause', undefined);
  });

  it('迭代行点击展开裁决明细(✓/✗+描述+证据);暂停目标=继续+调整,无结束钮', () => {
    const conn = { sessionGoalAction: vi.fn(() => Promise.resolve()) } as unknown as Connection;
    render(<GoalTab goals={[goal({ status: 'paused', iterations: [goal().iterations[0]!] })]} conn={conn} sessionId="s1" />);
    // 折叠态:裁决明细不在场
    expect(screen.queryByText('构建通过')).toBeNull();
    fireEvent.click(screen.getByText(/执行目标|Work the goal/));
    expect(screen.getByText('构建通过')).toBeTruthy();
    expect(screen.getByText('tsc 3 errors')).toBeTruthy();
    // 暂停态:继续+调整,无结束
    expect(screen.getByText(/继续|Continue/)).toBeTruthy();
    expect(screen.queryByText(/结束|End/)).toBeNull();
  });

  it('正文轮次头 openGoalTab({goalId,round}) → 页签自动展开对应迭代行', () => {
    const conn = { sessionGoalAction: vi.fn(() => Promise.resolve()) } as unknown as Connection;
    render(<GoalTab goals={[goal()]} conn={conn} sessionId="s1" />);
    act(() => {
      openGoalTab({ goalId: 'g1', round: 1 });
    });
    // 第 1 轮自动展开:裁决明细直接在场
    expect(screen.getByText('构建通过')).toBeTruthy();
    expect(screen.getByText('tsc 3 errors')).toBeTruthy();
  });

  it('空清单=空态文案;调整目标=应用带文本', async () => {
    const conn = { sessionGoalAction: vi.fn(() => Promise.resolve()) } as unknown as Connection;
    render(<GoalTab goals={[]} conn={conn} sessionId="s1" />);
    expect(screen.getByText(/暂无目标|No goals yet/)).toBeTruthy();

    const r2 = render(<GoalTab goals={[goal()]} conn={conn} sessionId="s1" />);
    fireEvent.click(screen.getByText(/调整目标|Adjust/));
    // 居中弹窗(portal→body):textarea 预填原文
    const ta = await waitFor(() => screen.getByLabelText('adjust goal')) as HTMLTextAreaElement;
    expect(ta.value).toContain('验收标准');
    fireEvent.change(ta, { target: { value: '修复构建 v2（验收标准：t1=构建通过）' } });
    fireEvent.click(screen.getByText(/应用|Apply/));
    await waitFor(() => expect(conn.sessionGoalAction).toHaveBeenCalledWith('s1', 'adjust', '修复构建 v2（验收标准：t1=构建通过）'));
    await waitFor(() => expect(screen.queryByLabelText('adjust goal')).toBeNull()); // 应用后弹窗收口
    r2.unmount();
  });
});
