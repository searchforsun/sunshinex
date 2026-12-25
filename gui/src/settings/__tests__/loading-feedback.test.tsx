import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { ConfirmDeleteButton, EditorModal } from '../components';
import { BgTasksTab, LearnedSkillsTab, MemoryTab, SubagentsTab } from '../../tabs/InsightTabs';
import { TaskBoardTab } from '../../tabs/TaskBoardTab';
import { ChannelQuickCreate } from '../ChannelQuickCreate';
import { FullAccessConfirmDialog } from '../../composer/full-access-confirm';
import { SteerQueue } from '../../pages/chat/SteerQueue';
import { RunFooter } from '../../pages/chat/RunFooter';
import { WelcomeBranchMenu } from '../../welcome/welcome-branch-menu';
import { SessionRowMenu } from '../../components/session-row-menu';
import type { Connection } from '../../connection';
import type { QuickCreateBeginMsg, QuickCreatePollMsg } from '../../connection-api';
import type { BgTaskRow, TaskBoardState } from '../../projection';
import type { SubagentListRow } from '../../pages/chat/use-chat-derived';
import type { ChatEntry } from '../../chat-reducer';

/** 按钮原地 loading：确认删除异步执行中显示旋转图标并禁用；EditorModal 保存中同款 */
describe('按钮原地 loading 反馈', () => {
  it('ConfirmDeleteButton 二次确认后显示原地 loading，完成后复位', async () => {
    let resolve!: () => void;
    const pending = new Promise<void>((r) => {
      resolve = r;
    });
    const onConfirm = vi.fn(() => pending);
    render(<ConfirmDeleteButton icon ariaLabel="Delete item" onConfirm={onConfirm} />);
    const btn = screen.getByRole('button', { name: 'Delete item' }) as HTMLButtonElement;

    fireEvent.click(btn);
    expect(btn.className).toContain('sx-del-confirm');
    fireEvent.click(btn);

    expect(onConfirm).toHaveBeenCalledTimes(1);
    expect(btn.getAttribute('aria-busy')).toBe('true');
    expect(btn.disabled).toBe(true);
    expect(btn.querySelector('.sx-busy-icon')).not.toBeNull();

    resolve();
    await waitFor(() => expect(btn.getAttribute('aria-busy')).not.toBe('true'));
    expect(btn.disabled).toBe(false);
    expect(btn.querySelector('.sx-busy-icon')).toBeNull();
  });

  it('EditorModal busy 时保存钮原地 loading 且不提交', () => {
    const onSubmit = vi.fn();
    render(<EditorModal open title="Edit thing" busy onClose={vi.fn()} onSubmit={onSubmit} />);
    const save = screen.getByRole('button', { name: 'Save' }) as HTMLButtonElement;
    expect(save.disabled).toBe(true);
    expect(save.getAttribute('aria-busy')).toBe('true');
    expect(save.querySelector('.sx-busy-icon')).not.toBeNull();
    fireEvent.submit(save.closest('form')!);
    expect(onSubmit).not.toHaveBeenCalled();
  });
});

describe('记忆页删除钮原地 loading（二次确认后）', () => {
  it('MemoryTab 两击确认后 aria-busy/旋转图标/禁用，完成后复位', async () => {
    let resolve!: () => void;
    const pending = new Promise<{ removed: string[]; failed: never[] }>((r) => {
      resolve = () => r({ removed: ['a'], failed: [] as never[] });
    });
    const conn = {
      memoryList: vi.fn(async () => [{ slug: 'a', type: 't', created: '', modified: '2026-12-21', description: 'desc', body: 'b' }]),
      removeMemory: vi.fn(() => pending),
    } as unknown as Connection;
    render(<MemoryTab conn={conn} root="r" />);
    const item = await screen.findByText('desc');
    const btn = item.closest('.mem-row')!.querySelector('.mem-del') as HTMLButtonElement;
    fireEvent.click(btn);
    expect(btn.className).toContain('arm');
    fireEvent.click(btn);
    await waitFor(() => expect(btn.getAttribute('aria-busy')).toBe('true'));
    expect(btn.disabled).toBe(true);
    expect(btn.querySelector('.sx-busy-icon')).not.toBeNull();
    expect(btn.getAttribute('data-tip')).not.toBe('Click again to confirm');
    resolve();
    await waitFor(() => expect(btn.getAttribute('aria-busy')).not.toBe('true'));
  });
});

describe('学习技能页删除钮原地 loading（二次确认后）', () => {
  it('LearnedSkillsTab 两击确认后 aria-busy/旋转图标/禁用，完成后复位', async () => {
    let resolve!: () => void;
    const pending = new Promise<void>((r) => {
      resolve = r;
    });
    const conn = {
      skillsGroups: vi.fn(async () => ({
        groups: [{ source: 'learned', skills: [{ id: 'learned-skill', description: 'learned desc', body: 'body' }] }],
      })),
      skillsRemove: vi.fn(() => pending),
    } as unknown as Connection;
    render(<LearnedSkillsTab conn={conn} root="r" />);
    const item = await screen.findByText('learned-skill');
    const btn = item.closest('.mem-row')!.querySelector('.mem-del') as HTMLButtonElement;
    fireEvent.click(btn);
    expect(btn.className).toContain('arm');
    fireEvent.click(btn);
    await waitFor(() => expect(btn.getAttribute('aria-busy')).toBe('true'));
    expect(btn.disabled).toBe(true);
    expect(btn.querySelector('.sx-busy-icon')).not.toBeNull();
    resolve();
    await waitFor(() => expect(btn.getAttribute('aria-busy')).not.toBe('true'));
  });

  it('本地请求毫秒级完成也保持最短 loading 展示窗（不闪没）', async () => {
    const conn = {
      skillsGroups: vi.fn(async () => ({
        groups: [{ source: 'learned', skills: [{ id: 'fast-skill', description: 'fast desc', body: 'body' }] }],
      })),
      skillsRemove: vi.fn(async () => undefined),
    } as unknown as Connection;
    render(<LearnedSkillsTab conn={conn} root="r" />);
    const item = await screen.findByText('fast-skill');
    const btn = item.closest('.mem-row')!.querySelector('.mem-del') as HTMLButtonElement;
    fireEvent.click(btn);
    fireEvent.click(btn);
    await waitFor(() => expect(btn.getAttribute('aria-busy')).toBe('true'));
    expect(btn.querySelector('.sx-busy-icon')).not.toBeNull();
    await new Promise((r) => setTimeout(r, 80));
    expect(btn.getAttribute('aria-busy')).toBe('true'); // 最短 500ms 展示窗内仍为 loading（不可毫秒级闪没）
    await waitFor(() => expect(btn.getAttribute('aria-busy')).not.toBe('true'), { timeout: 1500 });
  });
});

describe('后台任务/子智能体/智能体团队停止钮原地 loading（二次确认后）', () => {
  const bgRow = (kind: 'exec' | 'subagent'): BgTaskRow => ({
    id: kind === 'exec' ? 'bg1' : 'sub1',
    kind,
    label: kind === 'exec' ? 'sleep 9' : 'bg-agent',
    status: 'running',
    startedAt: Date.now() - 1000,
  });

  it('BgTasksTab 停止钮两击确认后原地 loading，完成后复位', async () => {
    let resolve!: () => void;
    const pending = new Promise<void>((r) => {
      resolve = r;
    });
    const conn = { taskStop: vi.fn(() => pending) } as unknown as Connection;
    render(<BgTasksTab conn={conn} sessionId="s1" rows={[bgRow('exec')]} />);
    const btn = screen.getByRole('button', { name: 'stop bg1' }) as HTMLButtonElement;
    fireEvent.click(btn);
    expect(btn.className).toContain('arm');
    fireEvent.click(btn);
    await waitFor(() => expect(btn.getAttribute('aria-busy')).toBe('true'));
    expect(btn.disabled).toBe(true);
    expect(btn.querySelector('.sx-busy-icon')).not.toBeNull();
    resolve();
    await waitFor(() => expect(btn.getAttribute('aria-busy')).not.toBe('true'));
  });

  it('SubagentsTab 异步停止钮两击确认后原地 loading，完成后复位', async () => {
    let resolve!: () => void;
    const pending = new Promise<void>((r) => {
      resolve = r;
    });
    const conn = { taskStop: vi.fn(() => pending), sessionInterrupt: vi.fn(async () => undefined) } as unknown as Connection;
    const row: SubagentListRow = { key: 'task_9', name: 'bg-agent', origin: 'async', status: 'running', ts: Date.now() - 1000 };
    render(<SubagentsTab conn={conn} sessionId="s1" rows={[row]} />);
    const btn = screen.getByRole('button', { name: 'stop task_9' }) as HTMLButtonElement;
    fireEvent.click(btn);
    fireEvent.click(btn);
    await waitFor(() => expect(btn.getAttribute('aria-busy')).toBe('true'));
    expect(btn.disabled).toBe(true);
    expect(btn.querySelector('.sx-busy-icon')).not.toBeNull();
    resolve();
    await waitFor(() => expect(btn.getAttribute('aria-busy')).not.toBe('true'));
  });

  it('SubagentsTab 同步停止钮两击确认后原地 loading，完成后复位', async () => {
    let resolve!: () => void;
    const pending = new Promise<void>((r) => {
      resolve = r;
    });
    const conn = { taskStop: vi.fn(async () => undefined), sessionInterrupt: vi.fn(() => pending) } as unknown as Connection;
    const row: SubagentListRow = { key: 'call_9', name: 'sync-agent', origin: 'sync', status: 'running', ts: Date.now() - 1000 };
    render(<SubagentsTab conn={conn} sessionId="s1" rows={[row]} />);
    const btn = screen.getByRole('button', { name: 'stop call_9' }) as HTMLButtonElement;
    fireEvent.click(btn);
    fireEvent.click(btn);
    await waitFor(() => expect(btn.getAttribute('aria-busy')).toBe('true'));
    expect(btn.querySelector('.sx-busy-icon')).not.toBeNull();
    resolve();
    await waitFor(() => expect(btn.getAttribute('aria-busy')).not.toBe('true'));
  });

  it('TaskBoardTab 停止钮两击确认后原地 loading，完成后复位', async () => {
    let resolve!: () => void;
    const pending = new Promise<void>((r) => {
      resolve = r;
    });
    const onStopTask = vi.fn(() => pending);
    const board: TaskBoardState = {
      tasks: {
        t1: { id: 't1', title: '任务甲', spec: '', status: 'running', teamId: 'alpha', dependsOn: [], createdAt: 1, updatedAt: 1 },
      },
      seq: 1,
    };
    render(<TaskBoardTab board={board} delegations={[]} teams={[{ teamId: 'alpha', name: 'Alpha Squad', createdAt: 1 }]} onStopTask={onStopTask} />);
    const btn = screen.getByRole('button', { name: 'Stop t1' }) as HTMLButtonElement;
    fireEvent.click(btn);
    expect(btn.className).toContain('arm');
    fireEvent.click(btn);
    await waitFor(() => expect(btn.getAttribute('aria-busy')).toBe('true'));
    expect(btn.disabled).toBe(true);
    expect(btn.querySelector('.sx-busy-icon')).not.toBeNull();
    resolve();
    await waitFor(() => expect(btn.getAttribute('aria-busy')).not.toBe('true'));
  });
});

describe('其余异步一次/二次确认按钮原地 loading', () => {
  it('全权限确认弹窗确认钮在途 loading 并禁关闭', async () => {
    let resolve!: () => void;
    const pending = new Promise<void>((r) => {
      resolve = r;
    });
    const onCancel = vi.fn();
    render(<FullAccessConfirmDialog onCancel={onCancel} onConfirm={() => pending} />);
    const btn = screen.getByRole('button', { name: /Enable full access|开启完全访问/ }) as HTMLButtonElement;
    fireEvent.click(btn);
    expect(btn.getAttribute('aria-busy')).toBe('true');
    expect(btn.disabled).toBe(true);
    expect(btn.querySelector('.sx-busy-icon')).not.toBeNull();
    expect((screen.getByRole('button', { name: /Cancel|取消/ }) as HTMLButtonElement).disabled).toBe(true);
    resolve();
    await waitFor(() => expect(btn.getAttribute('aria-busy')).not.toBe('true'));
    expect(onCancel).not.toHaveBeenCalled();
  });

  it('快速创建刷新二维码钮在途 loading，完成后复位', async () => {
    let resolveSecond!: (v: QuickCreateBeginMsg) => void;
    const begin1: QuickCreateBeginMsg = {
      deviceCode: 'd1',
      userCode: 'u1',
      verifyUrl: 'https://example.test',
      expiresInSeconds: 60,
      intervalSeconds: 60,
    };
    const begins: Array<Promise<QuickCreateBeginMsg>> = [
      Promise.resolve(begin1),
      new Promise<QuickCreateBeginMsg>((r) => { resolveSecond = r; }),
    ];
    let call = 0;
    const conn = {
      quickCreateBegin: vi.fn(() => begins[call++]!),
      quickCreatePoll: vi.fn(() => new Promise<QuickCreatePollMsg>(() => undefined)),
    };
    render(<ChannelQuickCreate conn={conn} onCredentials={vi.fn()} />);
    const btn = await screen.findByRole('button', { name: /Refresh QR code|刷新二维码/ }) as HTMLButtonElement;
    await waitFor(() => expect(btn.disabled).toBe(false));
    fireEvent.click(btn);
    await waitFor(() => expect(btn.getAttribute('aria-busy')).toBe('true'));
    expect(btn.disabled).toBe(true);
    // 刷新钮本身带 RefreshCw: 在途只转原图标，不再叠一层 BusyContent 转圈
    expect(btn.querySelector('.sx-busy-icon')).toBeNull();
    expect((btn.querySelector('svg') as SVGElement).style.animation).toContain('sx-spin');
    expect(btn.textContent).toContain('Refresh QR code');
    resolveSecond({ ...begin1, deviceCode: 'd2', verifyUrl: 'https://example.test/2' });
    await waitFor(() => expect(btn.getAttribute('aria-busy')).not.toBe('true'));
    expect((btn.querySelector('svg') as SVGElement).style.animation).toBe('');
  });

  it('队列暂停横幅「继续」钮在途 loading 并禁连点', async () => {
    let resolve!: () => void;
    const pending = new Promise<void>((r) => {
      resolve = r;
    });
    render(
      <SteerQueue
        queued={[]}
        queueFolded={false}
        queuePaused
        onResumeQueue={() => pending}
        setQueueFolded={() => undefined}
        setQueued={() => undefined}
        conn={{} as Connection}
        sessionId="s1"
        refreshQueued={() => undefined}
        pauseAndSend={() => undefined}
        setInput={() => undefined}
        setImages={() => undefined}
        inflight={new Map()}
        markInflight={() => undefined}
      />,
    );
    const btn = screen.getByRole('button', { name: /Resume|继续/ }) as HTMLButtonElement;
    fireEvent.click(btn);
    expect(btn.getAttribute('aria-busy')).toBe('true');
    expect(btn.disabled).toBe(true);
    expect(btn.querySelector('.sx-busy-icon')).not.toBeNull();
    resolve();
    await waitFor(() => expect(btn.getAttribute('aria-busy')).not.toBe('true'));
  });

  it('分叉钮在途 loading，完成后复位', async () => {
    let resolve!: () => void;
    const pending = new Promise<void>((r) => {
      resolve = r;
    });
    const run = { key: 'r1', kind: 'run', md: '', ts: 1 } as unknown as ChatEntry;
    render(<RunFooter text="reply" run={run} onFork={() => pending} />);
    const btn = screen.getByRole('button', { name: 'fork session' }) as HTMLButtonElement;
    fireEvent.click(btn);
    expect(btn.getAttribute('aria-busy')).toBe('true');
    expect(btn.disabled).toBe(true);
    expect(btn.querySelector('.sx-busy-icon')).not.toBeNull();
    resolve();
    await waitFor(() => expect(btn.getAttribute('aria-busy')).not.toBe('true'));
  });

  it('分支弹层新建分支钮在途 loading 并禁用', () => {
    render(<WelcomeBranchMenu gitBr={{ current: 'main', branches: ['main', 'dev'] }} onPick={vi.fn()} onCreate={vi.fn()} creating />);
    const input = screen.getByLabelText(/Filter or create branch|筛选或新建分支/);
    fireEvent.change(input, { target: { value: 'feature' } });
    const btn = screen.getByRole('button', { name: /Create branch|创建分支/ }) as HTMLButtonElement;
    expect(btn.disabled).toBe(true);
    expect(btn.getAttribute('aria-busy')).toBe('true');
    expect(btn.querySelector('.sx-busy-icon')).not.toBeNull();
  });

  it('会话操作菜单异步项（归档）在途原地 loading，落定后关菜单', async () => {
    let resolve!: () => void;
    const pending = new Promise<void>((r) => {
      resolve = r;
    });
    const onClose = vi.fn();
    render(
      <SessionRowMenu
        x={0}
        y={0}
        onClose={onClose}
        items={[{ id: 'confirm', label: 'Confirm archive', onSelect: () => pending }]}
      />,
    );
    const item = screen.getByRole('menuitem', { name: 'Confirm archive' }) as HTMLButtonElement;
    fireEvent.click(item);
    expect(item.getAttribute('aria-busy')).toBe('true');
    expect(item.disabled).toBe(true);
    expect(item.querySelector('.sx-busy-icon')).not.toBeNull();
    expect(onClose).not.toHaveBeenCalled();
    resolve();
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
  });
});
