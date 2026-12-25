import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { ConfirmDeleteButton, EditorModal } from '../components';
import { MemoryTab } from '../../tabs/InsightTabs';
import type { Connection } from '../../connection';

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
