import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { ConfirmDeleteButton, EditorModal } from '../components';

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
