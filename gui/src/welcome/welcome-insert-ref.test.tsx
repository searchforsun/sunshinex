import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { WelcomeComposer } from './WelcomeComposer';
import { setLanguage } from '../i18n';
import type { WelcomeComposerConn } from './welcome-conn';

/** 欢迎页无会话 composer 时承接文件/终端/浏览器选区「添加到当前会话」：
 *  主目标广播落入 welcome 草稿（短写 @文件 入 pickRelRef、片段 token 入 refContentsRef），
 *  发送期同会话面口径展开；side 作用域广播不消费。 */

function mkConn(): WelcomeComposerConn & Record<string, ReturnType<typeof vi.fn>> {
  const conn = {
    dirpicker: vi.fn(async () => ({ path: '/w', parent: '/', dirs: [] })),
    workspaces: vi.fn(async () => [{ slug: 'repo', root: '/w/repo', sessionCount: 0 }]),
    newSession: vi.fn(async () => ({ sessionId: 's9' })),
    createWorkspace: vi.fn(async () => ({ ok: true as const, root: '/w/repo', slug: 'repo' })),
    locateWorkspace: vi.fn(async () => ({ path: null })),
    gitBranches: vi.fn(async () => ({ current: 'main', branches: ['main'] })),
    gitCheckout: vi.fn(async () => undefined),
    gitCommitCheckout: vi.fn(async () => undefined),
    gitBranchCreate: vi.fn(async () => undefined),
    gitFetchRemote: vi.fn(async () => ({ fetched: [] })),
    branchDiffStat: vi.fn(async () => ({ files: 0, added: 0, deleted: 0, dirty: 0, dirtyAdded: 0, dirtyDeleted: 0, missing: false })),
    commands: vi.fn(async () => ({ commands: [], descriptions: {}, supported: [] })),
    skillsGroups: vi.fn(async () => ({ groups: [] })),
    tree: vi.fn(async () => ({ entries: [] })),
    settings: vi.fn(async () => ({ keys: [], providers: { choices: [] } })),
    workspaceFiles: vi.fn(async () => ({ files: [] })),
    setSessionModel: vi.fn(async () => undefined),
    setSessionEffort: vi.fn(async () => undefined),
    setSessionMode: vi.fn(async () => undefined),
  };
  return conn as unknown as WelcomeComposerConn & Record<string, ReturnType<typeof vi.fn>>;
}

beforeEach(() => {
  setLanguage('en');
  localStorage.clear();
});

describe('欢迎页选区「添加到当前会话」', () => {
  it('文件短写与终端片段落入欢迎页草稿并聚焦尾端；发送期展开为会话口径', async () => {
    localStorage.setItem('sx-welcome:project', '/w/repo');
    const conn = mkConn();
    const onOpened = vi.fn();
    render(<WelcomeComposer conn={conn} onOpened={onOpened} />);
    const goal = (await screen.findByLabelText('welcome goal')) as HTMLTextAreaElement;
    fireEvent.change(goal, { target: { value: '先看 ' } });

    act(() => {
      window.dispatchEvent(new CustomEvent('sunshinex:insert-ref', { detail: { text: '@a.ts:L1-L2', rel: 'src/a.ts' } }));
    });
    expect(goal.value).toBe('先看 @a.ts:L1-L2');
    await waitFor(() => expect(document.activeElement).toBe(goal));
    expect(goal.selectionStart).toBe(goal.value.length);

    act(() => {
      window.dispatchEvent(new CustomEvent('sunshinex:insert-ref', { detail: { kind: 'ref', token: '⟦   终端片段⟧', content: 'npm test\n' } }));
    });
    // ComposerCard canonicalizeRefTokens 把无后缀旧形规范为草稿序 1；refLedger 随迁保内容不丢
    expect(goal.value).toBe('先看 @a.ts:L1-L2 ⟦   终端片段1⟧');

    // side 作用域广播（辅助会话草稿）不得落进欢迎页
    act(() => {
      window.dispatchEvent(new CustomEvent('sunshinex:insert-ref', { detail: { text: '@b.ts', target: 'side' } }));
    });
    expect(goal.value).toBe('先看 @a.ts:L1-L2 ⟦   终端片段1⟧');

    fireEvent.click(screen.getByRole('button', { name: 'send' }));
    await waitFor(() => expect(onOpened).toHaveBeenCalledTimes(1));
    const sent = onOpened.mock.calls[0]![2] as string;
    expect(sent).toContain('先看 [a.ts L1-L2](./src/a.ts#L1-L2)');
    expect(sent).toContain('```text-selection\nnpm test\n```');
  });
});
