import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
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

describe('SubagentsTab 行点击开转录档(聚卡键随行)', () => {
  it('异步行点击:openSubagent 收 label+账本 id(activityKey=分派级唯一键,同 label 异分派各开各档)', () => {
    const { conn } = connStub();
    const openSubagent = vi.fn();
    render(
      <SubagentsTab
        conn={conn}
        sessionId="s1"
        rows={[
          rowOf({ key: 'task_1', name: 'xalert分析 1', origin: 'async', status: 'done', ts: 2000 }),
          rowOf({ key: 'task_2', name: 'xalert分析 1', origin: 'async', status: 'running', ts: 1000 }),
        ]}
        openSubagent={openSubagent}
      />,
    );
    fireEvent.click(screen.getAllByText('xalert分析 1')[0]!.closest('.todo-card-head')!);
    expect(openSubagent).toHaveBeenCalledWith('xalert分析 1', undefined, 'task_1');
  });

  it('同步行点击:无 wire id——activityKey 缺省(label 聚卡兜底)', () => {
    const { conn } = connStub();
    const openSubagent = vi.fn();
    render(
      <SubagentsTab
        conn={conn}
        sessionId="s1"
        rows={[rowOf({ key: 'call_1', name: 'sync-agent', origin: 'sync', status: 'done' })]}
        openSubagent={openSubagent}
      />,
    );
    fireEvent.click(screen.getByText('sync-agent').closest('.todo-card-head')!);
    expect(openSubagent).toHaveBeenCalledWith('sync-agent', undefined, undefined);
  });
});

describe('SubagentsTab 行定位 nonce 消费制(「莫名高亮+滚动被拽回」根修钉)', () => {
  // jsdom 无 scrollIntoView:定位断言面(count 调用)按原型桩承接
  beforeEach(() => {
    Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', { configurable: true, value: vi.fn() });
  });
  afterEach(() => {
    delete (HTMLElement.prototype as unknown as { scrollIntoView?: unknown }).scrollIntoView;
  });

  it('focus 消费一次后,行数组换新引用不再重复定位/点亮;onFocusConsumed 回收恰一次', async () => {
    const { conn } = connStub();
    const rows = [rowOf({ key: 'task_1', name: 'bg-agent', origin: 'async' })];
    const onFocusConsumed = vi.fn();
    const focus = { id: 'task_1', nonce: 1000 };
    const { rerender } = render(
      <SubagentsTab conn={conn} sessionId="s1" rows={rows} focus={focus} onFocusConsumed={onFocusConsumed} />,
    );
    await waitFor(() => expect(onFocusConsumed).toHaveBeenCalledTimes(1));
    expect(HTMLElement.prototype.scrollIntoView).toHaveBeenCalledTimes(1);
    // 行数组身份随 services/转录派生逐事件高频换新——旧 focus 不得复燃(此前 deps=[focus, rows]
    // 每次换新都 scrollIntoView+重臂高亮=滚动被拽回+高亮常亮)
    rerender(<SubagentsTab conn={conn} sessionId="s1" rows={[...rows]} focus={focus} onFocusConsumed={onFocusConsumed} />);
    rerender(<SubagentsTab conn={conn} sessionId="s1" rows={[...rows]} focus={focus} onFocusConsumed={onFocusConsumed} />);
    expect(HTMLElement.prototype.scrollIntoView).toHaveBeenCalledTimes(1);
    expect(onFocusConsumed).toHaveBeenCalledTimes(1);
  });

  it('数据未到时等行到场重试(同 nonce 未消费即重查),到场定位一次', async () => {
    const { conn } = connStub();
    const onFocusConsumed = vi.fn();
    const focus = { id: 'task_9', nonce: 2000 };
    const { rerender } = render(
      <SubagentsTab conn={conn} sessionId="s1" rows={[]} focus={focus} onFocusConsumed={onFocusConsumed} />,
    );
    expect(onFocusConsumed).not.toHaveBeenCalled();
    rerender(
      <SubagentsTab
        conn={conn}
        sessionId="s1"
        rows={[rowOf({ key: 'task_9', name: 'late-agent', origin: 'async' })]}
        focus={focus}
        onFocusConsumed={onFocusConsumed}
      />,
    );
    await waitFor(() => expect(onFocusConsumed).toHaveBeenCalledTimes(1));
    expect(HTMLElement.prototype.scrollIntoView).toHaveBeenCalledTimes(1);
  });
});
