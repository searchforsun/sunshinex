import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { setLanguage } from '../../i18n';
import { useActionError } from '../../action-error';
import { setResolveInChatHandler } from '../create-in-chat-bus';
import { creatorToken, resolveInChatPrompt } from '../create-in-chat';
import type { CreatorTarget } from '../create-in-chat';

/**
 * 设置页主动报错弹窗直测：①弹窗显示报错原文 + 在会话中解决/复制报错两按钮；②复制写剪贴板并
 * 短暂回显「已复制」；③在会话中解决关闭弹窗并经 bus 交对应 skill 目标+报错原文给 App 处理器；
 * ④target 缺席（无对应创作者技能）只展示复制按钮；⑤resolveInChatPrompt = 技能 token 开头 +
 * 报错原文 + 排查/解决说明（用户可在发送前审阅）。
 */

function Harness({ target }: { readonly target?: CreatorTarget }): JSX.Element {
  const { showActionError, showActionErrorFrom, actionErrorDialog } = useActionError(target);
  return (
    <div>
      <button type="button" onClick={() => showActionError('raw error text')}>
        trigger
      </button>
      <button type="button" onClick={() => showActionErrorFrom(new Error('thrown failure'))}>
        triggerErr
      </button>
      {actionErrorDialog}
    </div>
  );
}

beforeEach(() => {
  setLanguage('zh');
  setResolveInChatHandler(null);
});

describe('设置页主动报错弹窗（action-error）', () => {
  it('弹窗显示报错原文 + 复制报错在前/在会话中解决在后；复制写剪贴板并短暂显示已复制（双文案叠格定宽）', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    render(<Harness target="external-agents" />);
    fireEvent.click(screen.getByRole('button', { name: 'trigger' }));
    const dlg = await screen.findByRole('dialog', { name: '操作失败' });
    expect(dlg.textContent).toContain('raw error text');
    const copyBtn = within(dlg).getByRole('button', { name: '复制报错' });
    const resolveBtn = within(dlg).getByRole('button', { name: '在会话中解决' });
    // 顺序：复制报错在左、在会话中解决在右
    expect(copyBtn.compareDocumentPosition(resolveBtn) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // 双文案叠格（宽度稳定）：两 label 同时在场，未生效文案隐身
    expect(copyBtn.querySelectorAll('.sx-action-error-copy-labels > *')).toHaveLength(2);
    fireEvent.click(copyBtn);
    expect(writeText).toHaveBeenCalledWith('raw error text');
    expect(await within(dlg).findByRole('button', { name: '已复制' })).toBeDefined();
    expect(copyBtn.querySelectorAll('.sx-action-error-copy-labels > *')).toHaveLength(2);
  });

  it('在会话中解决 → 关闭弹窗并把对应 skill 目标+报错原文交给注册处理器', async () => {
    const resolve = vi.fn();
    setResolveInChatHandler(resolve);
    render(<Harness target="providers" />);
    fireEvent.click(screen.getByRole('button', { name: 'trigger' }));
    const dlg = await screen.findByRole('dialog', { name: '操作失败' });
    fireEvent.click(within(dlg).getByRole('button', { name: '在会话中解决' }));
    expect(resolve).toHaveBeenCalledTimes(1);
    expect(resolve).toHaveBeenCalledWith('providers', 'raw error text');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('无对应创作者技能（target 缺席）只展示复制报错；showActionErrorFrom 走 errText 归一', async () => {
    render(<Harness />);
    fireEvent.click(screen.getByRole('button', { name: 'triggerErr' }));
    const dlg = await screen.findByRole('dialog', { name: '操作失败' });
    expect(dlg.textContent).toContain('thrown failure');
    expect(within(dlg).queryByRole('button', { name: '在会话中解决' })).toBeNull();
    expect(within(dlg).getByRole('button', { name: '复制报错' })).toBeDefined();
  });

  it('resolveInChatPrompt：技能 token 开头 + 报错原文 + 简短排查说明（按界面语言 i18n）', () => {
    const zh = resolveInChatPrompt('external-agents', 'not_installed: codex: command not found');
    expect(zh.startsWith(creatorToken('external-agents'))).toBe(true);
    expect(zh).toContain('not_installed: codex: command not found');
    expect(zh).toContain('请排查并解决这个报错。');
    expect(creatorToken('external-agents')).toContain('external-agent-creator');
    setLanguage('en');
    expect(resolveInChatPrompt('external-agents', 'boom')).toContain('Please look into this error and help me fix it.');
  });
});
