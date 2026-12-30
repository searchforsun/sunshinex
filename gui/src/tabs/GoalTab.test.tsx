import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, waitFor, act } from '@testing-library/react';
import { GoalTab } from './GoalTab';
import type { Connection } from '../connection';
import type { GoalRun } from '../../../src/types';
import { openGoalTab } from '../goal-focus';

/** 目标页签直测(2026-12-26 用户裁定「每个目标一张卡...1 2 3 显示当前轮次...每个迭代可以再次点开
 *  里面的裁决信息...只有展开时才显示分割线」;2026-12-27 精修批:卡题恒 Goal 图标不转圈、卡头右
 *  侧=bg-dur+todo-card-time(后台任务行同款)、卡面透明(无边框)、数字徽标=圆形环线、结束钮带
 *  方块图标、判据包边框、顶部刷新钮=快照权威面)。 */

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

function connWith(snapshotGoals?: GoalRun[]): Connection {
  return {
    sessionGoalAction: vi.fn(() => Promise.resolve()),
    sessionSnapshot: vi.fn(() => Promise.resolve({ goals: snapshotGoals })),
  } as unknown as Connection;
}

describe('GoalTab(目标页签 2026-12-26,12-27 精修)', () => {
  it('卡=目标名(剥验收标准段)+状态+右侧耗时/创建时间;迭代行=环线数字+迭代名+状态+耗时;运行中出暂停/结束/调整', () => {
    const conn = connWith();
    const r = render(<GoalTab goals={[goal()]} conn={conn} sessionId="s1" />);
    // 目标名剥掉「（验收标准：...）」段
    expect(screen.getByText('修复构建')).toBeTruthy();
    expect(screen.getByText(/执行中|Running/)).toBeTruthy();
    // 卡头右侧=后台任务行同款时长+创建时间(既有类)
    expect(r.container.querySelector('.goal-card-head .bg-dur')).toBeTruthy();
    expect(r.container.querySelector('.goal-card-head .todo-card-time')).toBeTruthy();
    // 状态字紧跟标题(2026-12-27「已完成跟随在目标后面」):标题与状态间无弹性占位,spacer 在状态之后
    expect(r.container.querySelector('.goal-card-spacer')).toBeTruthy();
    // 卡题图标恒 Goal 旗靶(运行中也不转圈——2026-12-27「转圈显示到某个迭代就可以」)
    expect(r.container.querySelector('.goal-card-icon .run-spinner')).toBeNull();
    expect(r.container.querySelector('.goal-card-icon svg.lucide-goal')).toBeTruthy();
    // 迭代名(第一轮=执行目标,之后=修正并复验)
    expect(screen.getByText(/执行目标|Work the goal/)).toBeTruthy();
    expect(screen.getByText(/修正并复验|Fix and re-verify/)).toBeTruthy();
    // chevron=hover 显于迭代名右侧(2026-12-27「不要放最右侧」):常驻 DOM 行悬停显形
    expect(r.container.querySelector('.goal-iter-head .goal-iter-chev')).toBeTruthy();
    // 数字徽标=圆形环线(todo-dot 同族描边环——goal-iter-num 透明底+状态色环;live 轮=转圈)
    const nums = r.container.querySelectorAll('.goal-iter-num');
    expect(nums.length).toBe(2);
    expect(nums[0]!.classList.contains('goal-iter-failed')).toBe(true);
    expect(r.container.querySelector('.goal-iter-num.goal-iter-live .run-spinner')).toBeTruthy();
    // 控制三件套(运行中):结束钮=方块图标前缀(2026-12-27「结束按钮没有图标前缀」)
    expect(screen.getByText(/暂停|Pause/)).toBeTruthy();
    expect(screen.getByText(/结束|End/)).toBeTruthy();
    expect(r.container.querySelector('.goal-action svg.lucide-square')).toBeTruthy();
    expect(screen.getByText(/调整目标|Adjust/)).toBeTruthy();
    fireEvent.click(screen.getByText(/暂停|Pause/));
    expect(conn.sessionGoalAction).toHaveBeenCalledWith('s1', 'pause', undefined);
  });

  it('迭代行点击展开裁决明细(✓/✗+描述+证据,判据包边框);暂停目标=继续+调整,无结束钮', () => {
    const conn = connWith();
    const r = render(<GoalTab goals={[goal({ status: 'paused', iterations: [goal().iterations[0]!] })]} conn={conn} sessionId="s1" />);
    // 折叠态:裁决明细不在场
    expect(screen.queryByText('构建通过')).toBeNull();
    fireEvent.click(screen.getByText(/执行目标|Work the goal/));
    expect(screen.getByText('构建通过')).toBeTruthy();
    expect(screen.getByText('tsc 3 errors')).toBeTruthy();
    // 判据=边框容器(.goal-criteria 后台命令展开同族)+限高可展开(ClampBlock)
    expect(r.container.querySelector('.goal-iter-body .sx-clamp-wrap .goal-criteria')).toBeTruthy();
    expect(r.container.querySelector('.goal-criteria .goal-criterion')).toBeTruthy();
    // 暂停态:继续+调整,无结束
    expect(screen.getByText(/继续|Continue/)).toBeTruthy();
    expect(screen.queryByText(/结束|End/)).toBeNull();
  });

  it('进入页签自动加载:mount 即拉快照权威面(2026-12-27「切换会话后目标页签内容要加载出来」)', () => {
    const conn = connWith([goal({ id: 'g9', text: '自动加载来的目标', status: 'done' })]);
    render(<GoalTab goals={[]} conn={conn} sessionId="s1" />);
    expect(conn.sessionSnapshot).toHaveBeenCalled();
  });

  it('顶栏芯片 openGoalTab({goalId}) → 页签卡级 3s 蓝亮(无 round 不展开迭代)', async () => {
    const conn = connWith();
    const r = render(<GoalTab goals={[goal()]} conn={conn} sessionId="s1" />);
    act(() => {
      openGoalTab({ goalId: 'g1' });
    });
    // 卡级定位走 requestAnimationFrame:等一帧后断言
    await act(async () => {
      await new Promise((res) => setTimeout(res, 60));
    });
    // 目标卡落 .jump-hl 蓝亮(铁律 6 行级高亮),迭代不展开
    const card = r.container.querySelector('[data-goal-card="g1"]');
    expect(card).toBeTruthy();
    expect(card!.classList.contains('jump-hl')).toBe(true);
    expect(screen.queryByText('构建通过')).toBeNull();
  });

  it('正文轮次头 openGoalTab({goalId,round}) → 页签自动展开对应迭代行', () => {
    const conn = connWith();
    render(<GoalTab goals={[goal()]} conn={conn} sessionId="s1" />);
    act(() => {
      openGoalTab({ goalId: 'g1', round: 1 });
    });
    // 第 1 轮自动展开:裁决明细直接在场
    expect(screen.getByText('构建通过')).toBeTruthy();
    expect(screen.getByText('tsc 3 errors')).toBeTruthy();
  });

  it('顶部刷新钮=快照权威面:点击拉 sessionSnapshot 覆盖实时投影', async () => {
    const refreshed = goal({ id: 'g9', text: '刷新来的目标', status: 'done' });
    const conn = connWith([refreshed]);
    const r = render(<GoalTab goals={[goal()]} conn={conn} sessionId="s1" />);
    fireEvent.click(r.container.querySelector('.insight-bar button[aria-label="refresh"]')!);
    await waitFor(() => expect(conn.sessionSnapshot).toHaveBeenCalled());
    await waitFor(() => expect(screen.getByText('刷新来的目标')).toBeTruthy());
    expect(screen.queryByText('修复构建')).toBeNull(); // 权威面整替实时投影
  });

  it('空清单=空态文案;调整目标=应用带文本(弹窗=标题/按钮留白族)', async () => {
    const conn = connWith();
    render(<GoalTab goals={[]} conn={conn} sessionId="s1" />);
    expect(screen.getByText(/暂无目标|No goals yet/)).toBeTruthy();

    const r2 = render(<GoalTab goals={[goal()]} conn={conn} sessionId="s1" />);
    fireEvent.click(screen.getByText(/调整目标|Adjust/));
    // 居中弹窗(portal→body):textarea 预填原文
    const ta = await waitFor(() => screen.getByLabelText('adjust goal')) as HTMLTextAreaElement;
    expect(ta.value).toContain('验收标准');
    // 弹窗版式=既有弹窗族(goal-adjust-dialog:标题下/按钮上留白)
    expect(document.querySelector('.modal-body.goal-adjust-dialog .dirpicker-head')).toBeTruthy();
    expect(document.querySelector('.modal-body.goal-adjust-dialog .dirpicker-foot')).toBeTruthy();
    fireEvent.change(ta, { target: { value: '修复构建 v2（验收标准：t1=构建通过）' } });
    fireEvent.click(screen.getByText(/应用|Apply/));
    await waitFor(() => expect(conn.sessionGoalAction).toHaveBeenCalledWith('s1', 'adjust', '修复构建 v2（验收标准：t1=构建通过）'));
    await waitFor(() => expect(screen.queryByLabelText('adjust goal')).toBeNull()); // 应用后弹窗收口
    r2.unmount();
  });
});


describe('GoalTab 日期分组/搜索/时间列', () => {
  it('按 startedAt 日期分组、右侧仅 HH:mm:ss、搜索目标与判据', () => {
    const at = (dayOffset: number, h: number, m: number, sec: number): number => {
      const d = new Date();
      d.setDate(d.getDate() + dayOffset);
      d.setHours(h, m, sec, 0);
      return d.getTime();
    };
    const conn = connWith();
    const r = render(
      <GoalTab
        goals={[
          goal({ id: 'g-today', text: '今日目标', startedAt: at(0, 10, 20, 30), iterations: [] }),
          goal({ id: 'g-yday', text: '旧目标（验收标准：旧判据）', startedAt: at(-1, 8, 9, 10), iterations: [{ round: 1, startedAt: at(-1, 8, 9, 10), status: 'failed', criteria: [{ desc: '独特判据', passed: false }] }] }),
        ]}
        conn={conn}
        sessionId="s1"
      />,
    );
    expect(r.container.querySelectorAll('.sx-date-group')).toHaveLength(2);
    expect([...r.container.querySelectorAll('.goal-card-head .todo-card-time')].map((el) => el.textContent)).toEqual(['10:20:30', '08:09:10']);
    const input = r.container.querySelector('input[aria-label="Search goals"]') as HTMLInputElement;
    fireEvent.change(input, { target: { value: '独特判据' } });
    expect(r.container.querySelectorAll('.goal-card')).toHaveLength(1);
    expect(r.container.textContent).toContain('旧目标');
    fireEvent.change(input, { target: { value: 'zzz' } });
    expect(r.container.textContent).toMatch(/No matching goals|无匹配目标/);
  });
});
