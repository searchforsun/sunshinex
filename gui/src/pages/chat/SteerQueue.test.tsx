/**
 * SteerQueue 组件级测试(2026-12-16 用户裁定「立即也要 loading 直到气泡显示出来;暂停时正常
 * 恢复,和插入时一样,避免状态死锁」):
 * ①立即点击行转圈→队列帧摘除转 ghost 行转圈(文本锚),气泡落出(entryTexts 命中)才撤;
 * ②seq 重排 recycled 行不错锁(实际行转圈要求载荷文本与行文本同源);
 * ③暂停态在途一律解除(2026-11-29 插入同款,2026-12-16 立即对齐)——死锁回归钉;
 * ④插入帧摘除即撤转圈(既有语义,文本锚口径)。
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';
import { SteerQueue } from './SteerQueue';
import type { Connection } from '../../connection';

function mountSteer(
  overrides: Partial<{
    queued: Array<{ seq: number; text: string; images?: string[] }>;
    queuePaused: boolean;
    entryTexts: ReadonlySet<string>;
    editBlocked: boolean;
  }> = {},
): {
  rerender: (overrides: Partial<{ queued: Array<{ seq: number; text: string; images?: string[] }>; queuePaused: boolean; entryTexts: ReadonlySet<string>; editBlocked: boolean }>) => void;
  pauseAndSend: ReturnType<typeof vi.fn>;
  setInput: ReturnType<typeof vi.fn>;
} {
  const pauseAndSend = vi.fn(() => Promise.resolve());
  const setInput = vi.fn();
  const base = {
    queued: [{ seq: 0, text: '排队的一条' }] as Array<{ seq: number; text: string; images?: string[] }>,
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
    entryTexts: new Set<string>() as ReadonlySet<string>,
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
        entryTexts={o.entryTexts ?? base.entryTexts}
        editBlocked={o.editBlocked ?? base.editBlocked}
      />,
    );
  };
  return { rerender: mount, pauseAndSend, setInput };
}

const spinnerRows = (): number => document.querySelectorAll('.run-spinner').length;

beforeEach(() => {
  document.body.innerHTML = '';
});

describe('SteerQueue 立即/插入转圈与暂停恢复(2026-12-16 用户裁定)', () => {
  it('立即:点击转圈→帧摘除转 ghost 行持续转圈→气泡落出(entryTexts 命中)才撤', async () => {
    const { rerender } = mountSteer();
    fireEvent.click(screen.getByText('Now'));
    await waitFor(() => expect(spinnerRows()).toBe(1)); // 行内转圈
    // 队列帧摘除(cancelSteer 后 daemon 帧):行退场,ghost 顶上,转圈持续(不随帧摘除清零)
    rerender({ queued: [] });
    expect(screen.getByText('排队的一条')).toBeTruthy(); // ghost 行文本仍在
    expect(spinnerRows()).toBe(1);
    expect(screen.queryByText('Now')).toBeNull(); // ghost 无四动作
    // 气泡落出:entryTexts 命中 → ghost 撤
    rerender({ queued: [], entryTexts: new Set(['排队的一条']) });
    await waitFor(() => expect(spinnerRows()).toBe(0));
    expect(screen.queryByText('排队的一条')).toBeNull();
  });

  it('seq 重排不错锁:recycled seq 指向不同文本行,该行不显转圈,ghost 承载原条', () => {
    const { rerender } = mountSteer();
    fireEvent.click(screen.getByText('Now'));
    // 帧重排:seq 0 被「另一条」顶替(recycled)
    rerender({ queued: [{ seq: 0, text: '另一条' }] });
    expect(screen.getByText('另一条')).toBeTruthy();
    // 另一条行无转圈(文本锚不符)且四动作可用(ghost 在途锁定仍禁点,但该行本身不错显转圈)
    expect(spinnerRows()).toBe(1); // 唯一转圈=ghost 行
    expect(screen.getByText('排队的一条')).toBeTruthy(); // ghost 在场
  });

  it('暂停态在途一律解除转圈(2026-11-29 插入同款,2026-12-16 立即对齐——死锁回归钉)', async () => {
    const { rerender } = mountSteer();
    fireEvent.click(screen.getByText('Now'));
    await waitFor(() => expect(spinnerRows()).toBe(1));
    // 转圈期用户点停止(停止钮联动队列暂停)→ 暂停态清全部在途(ghost 撤,行归队后四动作恢复)
    rerender({ queued: [], queuePaused: true });
    await waitFor(() => expect(spinnerRows()).toBe(0));
    // 解除暂停+条目归队(送出闸 sessionSteer 回填+refreshQueued)→ 普通排队行,四动作恢复
    rerender({ queued: [{ seq: 0, text: '排队的一条' }], queuePaused: false });
    expect(screen.getByText('Now')).toBeTruthy();
    expect(spinnerRows()).toBe(0);
  });

  it('插入:行转圈至队列帧摘除即撤(文本锚口径,recycled seq 不错锁)', async () => {
    const { rerender } = mountSteer({
      queued: [
        { seq: 0, text: '排队的一条' },
        { seq: 1, text: '第二条' },
      ],
    });
    fireEvent.click(screen.getAllByText('Insert')[0]); // 首行(排队的一条)的插入
    await waitFor(() => expect(spinnerRows()).toBe(1)); // 本行转圈
    // 帧摘除(frontSteer 收编消费):转圈即撤,其余行动作恢复
    rerender({ queued: [{ seq: 0, text: '第二条' }] });
    await waitFor(() => expect(spinnerRows()).toBe(0));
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
