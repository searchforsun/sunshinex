import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { NewGroupDialog } from './NewGroupDialog';
import { openCreateInChat, setCreateInChatHandler } from '../settings/create-in-chat-bus';

/** 双语容忍正解(D37 家族):测试环境钉 en,单语钉必脆——双语 regex */
const bi = (en: string, zh: string): RegExp =>
  new RegExp(`^(?:${[en, zh].map((s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})$`);

afterEach(() => {
  setCreateInChatHandler(null);
});

describe('NewGroupDialog(新建群组弹窗)', () => {
  const conn = { createSunxGroup: vi.fn(async (name: string) => ({ ok: true as const, group: { id: 'g-1', name } })) };

  it('onCreateInChat 在会话中创建入口:缺省不渲染;传入后点击=先关弹窗再触发 sunx-group 目标', () => {
    const absent = render(<NewGroupDialog open conn={conn} onClose={() => {}} onCreated={() => {}} />);
    expect(screen.queryByRole('button', { name: bi('Create in chat', '在会话中创建') })).toBeNull();
    absent.unmount();
    const spy = vi.fn();
    setCreateInChatHandler(spy);
    const onClose = vi.fn();
    render(
      <NewGroupDialog
        open
        conn={conn}
        onClose={onClose}
        onCreated={() => {}}
        onCreateInChat={() => openCreateInChat('sunx-group')}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: bi('Create in chat', '在会话中创建') }));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(spy).toHaveBeenCalledWith('sunx-group');
  });
});
