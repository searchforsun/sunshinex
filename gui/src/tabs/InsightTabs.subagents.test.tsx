import { describe, it, expect, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { SubagentsTab } from './InsightTabs';
import type { Connection } from '../connection';
import type { SubagentListRow } from '../pages/chat/use-chat-derived';

/** 子智能体页(2026-12-11 用户裁定「参考后台命令页:左上角刷新图标,运行中行支持终止图标」):
 *  刷新钮走 GET /tasks(onRefresh);终止分流——异步腿账本 id → taskStop,同步腿父 run 内联 → sessionInterrupt;
 *  两段确认首击只武装不执行;终态行无终止钮。 */

const rowOf = (over: Partial<SubagentListRow> & Pick<SubagentListRow, 'key' | 'name'>): SubagentListRow => ({
  origin: 'async',
  status: 'running',
  ts: Date.now() - 5_000,
  ...over,
});

const connStub = (): { conn: Connection; taskStop: ReturnType<typeof vi.fn>; sessionInterrupt: ReturnType<typeof vi.fn> } => {
  const taskStop = vi.fn(() => Promise.resolve());
  const sessionInterrupt = vi.fn(() => Promise.resolve());
  return { conn: { taskStop, sessionInterrupt } as unknown as Connection, taskStop, sessionInterrupt };
};

describe('SubagentsTab 刷新/终止', () => {
  it('左上角刷新钮 → onRefresh(GET /tasks 整替)', async () => {
    const { conn } = connStub();
    const onRefresh = vi.fn(() => Promise.resolve());
    render(<SubagentsTab conn={conn} sessionId="s1" rows={[]} onRefresh={onRefresh} />);
    fireEvent.click(screen.getByRole('button', { name: 'refresh' }));
    await waitFor(() => expect(onRefresh).toHaveBeenCalledTimes(1));
  });

  it('异步运行行:两段确认 → taskStop(sessionId, 账本 id)', async () => {
    const { conn, taskStop, sessionInterrupt } = connStub();
    const onRefresh = vi.fn(() => Promise.resolve());
    render(<SubagentsTab conn={conn} sessionId="s1" rows={[rowOf({ key: 'task_1', name: 'bg-agent', origin: 'async' })]} onRefresh={onRefresh} />);
    fireEvent.click(screen.getByRole('button', { name: 'stop task_1' }));
    expect(taskStop).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'stop task_1' }));
    await waitFor(() => expect(taskStop).toHaveBeenCalledWith('s1', 'task_1'));
    expect(sessionInterrupt).not.toHaveBeenCalled();
    expect(onRefresh).toHaveBeenCalledTimes(1);
  });

  it('同步运行行:两段确认 → sessionInterrupt(父 run 内联,唯一停法)', async () => {
    const { conn, taskStop, sessionInterrupt } = connStub();
    render(<SubagentsTab conn={conn} sessionId="s1" rows={[rowOf({ key: 'call_1', name: 'sync-agent', origin: 'sync' })]} />);
    fireEvent.click(screen.getByRole('button', { name: 'stop call_1' }));
    fireEvent.click(screen.getByRole('button', { name: 'stop call_1' }));
    await waitFor(() => expect(sessionInterrupt).toHaveBeenCalledWith('s1'));
    expect(taskStop).not.toHaveBeenCalled();
  });

  it('终态行无终止钮', () => {
    const { conn } = connStub();
    render(<SubagentsTab conn={conn} sessionId="s1" rows={[rowOf({ key: 'done_1', name: 'done-agent', status: 'done', endedAt: Date.now() })]} />);
    expect(screen.queryByRole('button', { name: 'stop done_1' })).toBeNull();
  });
});
