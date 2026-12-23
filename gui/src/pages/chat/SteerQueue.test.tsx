/**
 * SteerQueue 组件级测试(2026-12-16 用户裁定「立即也要 loading 直到气泡显示出来;暂停时正常
 * 恢复,和插入时一样,避免状态死锁」):
 * ①立即/插入点击上报在途条（markInflight）+ 行内转圈，队列清空后由在途条呈现 ghost 行转圈；
 * ②seq 重排 recycled 行不错锁(实际行转圈要求载荷文本与行文本同源);
 * ③编辑拦截 toast。
 * 在途状态的保留/收口规则（气泡落出/队列帧摘除/暂停态清空）归 useQueue，见 use-queue.test；
 * 真实 Chat 挂载下队列清空不丢 loading 见 Chat.pause-send.test。
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import { SteerQueue } from './SteerQueue';
import type { Connection } from '../../connection';
import type { QueueInflightEntry } from './use-queue';

type QueuedRow = { seq: number; text: string; images?: string[] };

function mountSteer(
  overrides: Partial<{
    queued: QueuedRow[];
    queuePaused: boolean;
    inflight: ReadonlyMap<number, QueueInflightEntry>;
    editBlocked: boolean;
  }> = {},
): {
  rerender: (overrides: Partial<{ queued: QueuedRow[]; queuePaused: boolean; inflight: ReadonlyMap<number, QueueInflightEntry>; editBlocked: boolean }>) => void;
  pauseAndSend: ReturnType<typeof vi.fn>;
  markInflight: ReturnType<typeof vi.fn>;
  setInput: ReturnType<typeof vi.fn>;
} {
  const pauseAndSend = vi.fn(() => Promise.resolve());
  const markInflight = vi.fn();
  const setInput = vi.fn();
  const base = {
    queued: [{ seq: 0, text: '排队的一条' }] as QueuedRow[],
    queueFolded: false,
    queuePaused: false,
    onResumeQueue: () => {},
    setQueueFolded: () => {},
    setQueued: () => {},
    conn: { moveSteer: vi.fn(), frontSteer: vi.fn(() => Promise.resolve()), cancelSteer: vi.fn(() => Promise.resolve()) } as unknown as Connection,
    sessionId: 's1',
    refreshQueued: () => {},
    pauseAndSend,
    setInput,
    setImages: () => {},
    inflight: new Map<number, QueueInflightEntry>(),
    markInflight,
    editBlocked: false,
    ...overrides,
  };
  const { rerender } = render(<SteerQueue {...base} />);
  const mount = (o: typeof overrides): void => {
    rerender(
      <SteerQueue
        {...base}
        queued={o.queued ?? base.queued}
        queuePaused={o.queuePaused ?? base.queuePaused}
        inflight={o.inflight ?? base.inflight}
        editBlocked={o.editBlocked ?? base.editBlocked}
      />,
    );
  };
  return { rerender: mount, pauseAndSend, markInflight, setInput };
}

const spinnerRows = (): number => document.querySelectorAll('.run-spinner').length;

beforeEach(() => {
  document.body.innerHTML = '';
});

describe('SteerQueue 立即/插入转圈呈现', () => {
  it('立即:点击上报在途条并调用 pauseAndSend;行内转圈→队列帧摘除后 ghost 行转圈→在途清空才撤', () => {
    const { rerender, markInflight, pauseAndSend } = mountSteer();
    fireEvent.click(screen.getByText('Now'));
    expect(markInflight).toHaveBeenCalledWith(0, 'now', '排队的一条');
    expect(pauseAndSend).toHaveBeenCalledWith({ seq: 0, text: '排队的一条' });
    // 在途条落位:行内转圈（busy 行四动作整体让位）
    rerender({ inflight: new Map([[0, { kind: 'now', text: '排队的一条' }]]) });
    expect(spinnerRows()).toBe(1);
    expect(screen.queryByText('Now')).toBeNull();
    // 队列帧摘除(cancelSteer 后 daemon 帧):行退场,ghost 顶上,转圈持续(不随帧摘除清零)
    rerender({ queued: [], inflight: new Map([[0, { kind: 'now', text: '排队的一条' }]]) });
    expect(screen.getByText('排队的一条')).toBeTruthy(); // ghost 行文本仍在
    expect(spinnerRows()).toBe(1);
    expect(screen.queryByText('Now')).toBeNull(); // ghost 无四动作
    // 在途清空(气泡落出,useQueue 收口):ghost 撤
    rerender({ queued: [], inflight: new Map() });
    expect(spinnerRows()).toBe(0);
    expect(screen.queryByText('排队的一条')).toBeNull();
  });

  it('seq 重排不错锁:recycled seq 指向不同文本行,该行不显转圈,ghost 承载原条', () => {
    const { rerender } = mountSteer();
    // 帧重排:seq 0 被「另一条」顶替(recycled),在途条仍锚原文本
    rerender({
      queued: [{ seq: 0, text: '另一条' }],
      inflight: new Map([[0, { kind: 'now', text: '排队的一条' }]]),
    });
    expect(screen.getByText('另一条')).toBeTruthy();
    // 另一条行无转圈(文本锚不符)且四动作可用(ghost 在途锁定仍禁点,但该行本身不错显转圈)
    expect(spinnerRows()).toBe(1); // 唯一转圈=ghost 行
    expect(screen.getByText('排队的一条')).toBeTruthy(); // ghost 在场
  });

  it('插入:点击上报 insert 在途条并调用 frontSteer;行内转圈随在途清空即撤', () => {
    const { markInflight, rerender } = mountSteer({
      queued: [
        { seq: 0, text: '排队的一条' },
        { seq: 1, text: '第二条' },
      ],
    });
    fireEvent.click(screen.getAllByText('Insert')[0]); // 首行(排队的一条)的插入
    expect(markInflight).toHaveBeenCalledWith(0, 'insert', '排队的一条');
    rerender({
      queued: [
        { seq: 0, text: '排队的一条' },
        { seq: 1, text: '第二条' },
      ],
      inflight: new Map([[0, { kind: 'insert', text: '排队的一条' }]]),
    });
    expect(spinnerRows()).toBe(1); // 本行转圈
    // 帧摘除+在途清空(useQueue 收口):转圈即撤,其余行动作恢复
    rerender({ queued: [{ seq: 0, text: '第二条' }], inflight: new Map() });
    expect(spinnerRows()).toBe(0);
  });

  it('编辑拦截(2026-12-16 用户裁定「输入框存在内容,不可编辑」):editBlocked 时点编辑弹 toast 不回填;空输入放行', () => {
    const { setInput } = mountSteer({ editBlocked: true });
    fireEvent.click(screen.getByRole('button', { name: 'Edit in input box' }));
    expect(screen.getByText('Input box has content. Edit blocked.')).toBeTruthy(); // toast 在场
    expect(setInput).not.toHaveBeenCalled(); // 不回填顶掉用户内容
    // 空输入放行:回填+队列行移除
    cleanup();
    const { setInput: setInput2 } = mountSteer({ editBlocked: false });
    fireEvent.click(screen.getByRole('button', { name: 'Edit in input box' }));
    expect(setInput2).toHaveBeenCalledTimes(1);
    expect(screen.queryByText('Input box has content. Edit blocked.')).toBeNull();
  });
});
