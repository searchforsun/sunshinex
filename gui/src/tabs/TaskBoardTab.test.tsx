import { describe, it, expect, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { render, screen, fireEvent } from '@testing-library/react';
import { TaskBoardTab } from './TaskBoardTab';
import type { BoardTask, TaskBoardState } from '../projection';

const task = (id: string, over: Partial<BoardTask> = {}): BoardTask => ({
  id,
  title: `任务${id}`,
  spec: '',
  status: 'pending',
  teamId: 'alpha',
  dependsOn: [],
  createdAt: 1,
  updatedAt: 1,
  ...over,
});

const boardOf = (tasks: BoardTask[]): TaskBoardState => ({
  tasks: Object.fromEntries(tasks.map((item) => [item.id, item])),
  seq: tasks.length,
});

const teams = [
  { teamId: 'alpha', name: 'Alpha Squad', createdAt: 1 },
  { teamId: 'beta', name: 'Beta Squad', createdAt: 2 },
];

describe('TaskBoardTab 队卡', () => {
  it('按 teamId 分卡，卡头是快照团队名', () => {
    const { container } = render(
      <TaskBoardTab
        board={boardOf([
          task('t1', { teamId: 'alpha', title: '甲' }),
          task('t2', { teamId: 'beta', title: '乙', createdAt: 2 }),
        ])}
        delegations={[]}
        teams={teams}
      />,
    );
    const cards = [...container.querySelectorAll('.tb-card')];
    expect(cards).toHaveLength(2);
    expect(cards[0]?.querySelector('.tb-team-name')?.textContent).toBe('Beta Squad');
    expect(cards[0]?.textContent).toContain('乙');
    expect(cards[1]?.querySelector('.tb-team-name')?.textContent).toBe('Alpha Squad');
    expect(cards[1]?.textContent).toContain('甲');
    expect(screen.queryByText('(no turn input)')).toBeNull();
    expect(screen.queryByText('(未关联轮次输入)')).toBeNull();
  });

  it('三分栏默认任务；成员|任务|编排可切换；成员行 click 触发 onOpenAgent', () => {
    const onOpenAgent = vi.fn();
    render(
      <TaskBoardTab
        board={boardOf([task('t1', { teamId: 'alpha', title: '甲' })])}
        delegations={[]}
        teams={[{ teamId: 'alpha', name: 'Alpha Squad', createdAt: 1 }]}
        members={[
          { name: 'w1', busy: false, teamId: 'alpha' },
          { name: 'w2', busy: true, teamId: 'beta' },
        ]}
        onOpenAgent={onOpenAgent}
      />,
    );
    const toggle = screen.getByRole('group', { name: 'task card view' });
    expect(toggle.querySelector('button.active')?.textContent).toMatch(/Tasks|任务/);
    expect(screen.getByRole('list', { name: 'task list' })).toBeDefined();

    fireEvent.click(screen.getByRole('button', { name: /Members|成员/ }));
    expect(screen.getByRole('list', { name: 'member list' })).toBeDefined();
    expect(screen.getByRole('button', { name: 'w1' })).toBeDefined();
    expect(screen.queryByRole('button', { name: /w2/ })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'w1' }));
    expect(onOpenAgent).toHaveBeenCalledWith('w1', 'w1');

    fireEvent.click(screen.getByRole('button', { name: /Orchestration|编排/ }));
    expect(document.querySelector('.tb-dag-wrap')).not.toBeNull();
  });

  it('成员空态「暂无成员」', () => {
    render(
      <TaskBoardTab
        board={boardOf([task('t1', { teamId: 'alpha', title: '甲' })])}
        delegations={[]}
        teams={[{ teamId: 'alpha', name: 'Alpha Squad', createdAt: 1 }]}
        members={[]}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: /Members|成员/ }));
    expect(screen.getByText(/^No members|暂无成员$/)).toBeDefined();
  });

  it('任务行显创建时间与完成耗时；成员行显创建时间', () => {
    const created = Date.UTC(2026, 10, 1, 15, 30); // 本地会折算；断言走 shortStampMs 同源
    render(
      <TaskBoardTab
        board={boardOf([
          task('t1', {
            teamId: 'alpha',
            title: '甲',
            status: 'success',
            createdAt: created,
            updatedAt: created + 90_000,
            artifact: { durationMs: 90_000 },
          }),
        ])}
        delegations={[]}
        teams={[{ teamId: 'alpha', name: 'Alpha Squad', createdAt: created }]}
        members={[{ name: 'w1', busy: false, teamId: 'alpha', createdAt: created }]}
      />,
    );
    const taskRow = screen.getByRole('button', { name: /t1 \[success\]/ });
    expect(taskRow.querySelector('.bg-dur')?.textContent).toBe('1:30');
    expect(taskRow.querySelector('.todo-card-time')).not.toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /Members|成员/ }));
    const memberRow = screen.getByRole('button', { name: 'w1' });
    expect(memberRow.querySelector('.todo-card-time')).not.toBeNull();
  });

  it('失败任务无文字徽标，也无 Approve/Deny', () => {
    render(
      <TaskBoardTab
        board={boardOf([task('t1', { status: 'failed', title: '炸掉' })])}
        delegations={[]}
        teams={teams}
      />,
    );
    expect(screen.queryByText('failed')).toBeNull();
    expect(screen.queryByText('失败')).toBeNull();
    expect(screen.queryByText('cancelled')).toBeNull();
    expect(screen.queryByText('已取消')).toBeNull();
    expect(screen.queryByRole('button', { name: /Approve/ })).toBeNull();
    expect(screen.queryByRole('button', { name: /Deny/ })).toBeNull();
    expect(document.querySelector('.tb-status-dot.task-status-failed')).not.toBeNull();
  });

  it('cancelled 标题带划线 class', () => {
    render(
      <TaskBoardTab
        board={boardOf([task('t1', { status: 'cancelled', title: '停掉' })])}
        delegations={[]}
        teams={teams}
      />,
    );
    expect(screen.getByText('停掉').className).toContain('tb-struck');
    expect(document.querySelector('.tb-status-dot.task-status-cancelled')).not.toBeNull();
  });

  it('pending 与 running 有停钮并上抛 onStopTask；终态无停钮', () => {
    const onStopTask = vi.fn();
    render(
      <TaskBoardTab
        board={boardOf([
          task('t1', { status: 'pending', title: '等' }),
          task('t2', { status: 'running', title: '跑', createdAt: 2 }),
          task('t3', { status: 'success', title: '成', createdAt: 3 }),
        ])}
        delegations={[]}
        teams={teams}
        onStopTask={onStopTask}
      />,
    );
    expect(document.querySelector('.tb-status-dot.task-status-running .run-spinner')).not.toBeNull();
    expect(document.querySelector('.tb-status-dot.task-status-success')).not.toBeNull();
    // 二段确认：首击武装，再击执行
    fireEvent.click(screen.getByRole('button', { name: 'Stop t1' }));
    fireEvent.click(screen.getByRole('button', { name: 'Stop t1' }));
    fireEvent.click(screen.getByRole('button', { name: 'Stop t2' }));
    fireEvent.click(screen.getByRole('button', { name: 'Stop t2' }));
    expect(onStopTask.mock.calls).toEqual([['t1'], ['t2']]);
    expect(screen.queryByRole('button', { name: 'Stop t3' })).toBeNull();
  });
});

describe('跳转定位蓝亮（2026-11-28 八轮「打开智能体团队要高亮显示蓝色的」）', () => {
  const waitHl = async (sel: string): Promise<Element | null> => {
    for (let i = 0; i < 30; i += 1) {
      const hit = document.querySelector(`${sel}.jump-hl`);
      if (hit !== null) return hit;
      await new Promise((r) => setTimeout(r, 32));
    }
    return null;
  };
  it('#团队 focus=team：目标队卡加 jump-hl（开签首帧未渲染由重试窗兜住）', async () => {
    render(
      <TaskBoardTab
        board={boardOf([task('t1', { teamId: 'alpha' })])}
        delegations={[]}
        teams={teams}
        focus={{ ref: 'alpha', nonce: 1, kind: 'team' }}
      />,
    );
    expect(await waitHl('.tb-card')).not.toBeNull();
  });

  it('$子智能体 focus=agent：成员行加 jump-hl（大小写不敏感匹配）', async () => {
    render(
      <TaskBoardTab
        board={boardOf([task('t1', { teamId: 'alpha' })])}
        delegations={[]}
        teams={teams}
        members={[{ name: 'Planner', busy: false, teamId: 'alpha' }]}
        focus={{ ref: 'planner', nonce: 2, kind: 'agent' }}
      />,
    );
    const hit = await waitHl('.tb-task-main[data-member-name]');
    expect(hit).not.toBeNull();
    expect(hit?.getAttribute('data-member-name')).toBe('Planner');
  });
});

describe('智能体团队点色 class', () => {
  it('running 转圈、success 蓝点、cancelled 黄点规则挂在 task-status-* 上', () => {
    const cssPath = [resolve(process.cwd(), 'src/app.css'), resolve(process.cwd(), 'gui/src/app.css')].find((p) => {
      try { readFileSync(p); return true; } catch { return false; }
    });
    expect(cssPath, `app.css from ${process.cwd()}`).toBeDefined();
    const css = readFileSync(cssPath!, 'utf8');
    expect(css).toMatch(/\.tb-status-dot\.task-status-running\s*\{[^}]*display:\s*inline-flex/);
    expect(css).not.toMatch(/\.tb-status-dot\.task-status-running\s*\{[^}]*animation:\s*sx-spin/);
    expect(css).toMatch(/\.tb-status-dot\.task-status-success\s*\{[^}]*var\(--accent\)/);
    expect(css).toMatch(/\.tb-status-dot\.task-status-cancelled\s*\{[^}]*var\(--warn\)/);
    expect(css).toMatch(/\.tb-struck\s*\{[^}]*line-through/);
  });
});


describe('TaskBoardTab 日期分组/搜索/时间列', () => {
  it('每张队卡按卡头时间当作一条时间分组,不受卡内任务时间影响;右侧仅时分秒;搜索过滤', () => {
    const at = (dayOffset: number, h: number, m: number, sec: number): number => {
      const d = new Date();
      d.setDate(d.getDate() + dayOffset);
      d.setHours(h, m, sec, 0);
      return d.getTime();
    };
    const today = at(0, 11, 22, 33);
    const yday = at(-1, 6, 7, 8);
    const { container } = render(
      <TaskBoardTab
        board={boardOf([
          task('t1', { teamId: 'alpha', title: '今日任务', createdAt: yday, updatedAt: yday }),
          task('t2', { teamId: 'beta', title: '昨日卡片任务', createdAt: today, updatedAt: today }),
        ])}
        delegations={[]}
        teams={[
          { teamId: 'alpha', name: 'Alpha Squad', createdAt: today },
          { teamId: 'beta', name: 'Beta Squad', createdAt: yday },
        ]}
      />,
    );
    expect(container.querySelectorAll('.sx-date-group')).toHaveLength(2);
    const cards = [...container.querySelectorAll('.tb-card')];
    expect(cards.map((c) => c.querySelector('.tb-team-name')?.textContent)).toEqual(['Alpha Squad', 'Beta Squad']);
    expect([...container.querySelectorAll('.tb-card-head .todo-card-time')].map((el) => el.textContent)).toEqual(['11:22:33', '06:07:08']);
    const input = container.querySelector('input[aria-label="Search agent teams"]') as HTMLInputElement;
    fireEvent.change(input, { target: { value: 'Beta' } });
    expect(container.querySelectorAll('.tb-card')).toHaveLength(1);
    expect(container.textContent).toContain('Beta Squad');
    fireEvent.change(input, { target: { value: 'zzz' } });
    expect(container.textContent).toMatch(/No matching agent teams|无匹配智能体团队/);
  });
});
