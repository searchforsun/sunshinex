import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { WelcomeComposer } from './WelcomeComposer';
import { setLanguage } from '../i18n';
import type { WelcomeComposerConn } from './welcome-conn';

/** 欢迎页发送单飞幂等锚（用户报障「发送消息卡且可点多次产生两个会话」）：
 *  建会话在途 busy 必须立即置位（此前普通发送路径漏 setBusy(true)，按钮不置灰、连点即可发出
 *  多个 POST /session/new → 两个会话）；失败/BRANCH_HELD 收口后才释放重发。 */
type Stat = { files: number; added: number; deleted: number; dirty: number; dirtyAdded: number; dirtyDeleted: number; missing: boolean };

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
    branchDiffStat: vi.fn(async (): Promise<Stat> => ({ files: 0, added: 0, deleted: 0, dirty: 0, dirtyAdded: 0, dirtyDeleted: 0, missing: false })),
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
  localStorage.setItem('sx-welcome:project', '/w/repo');
});

describe('欢迎页发送单飞幂等（连点不产生双会话）', () => {
  it('newSession 在途:发送钮立即禁用,连点两次只调用一次 newSession/onOpened', async () => {
    const conn = mkConn();
    let resolveNew: ((v: { sessionId: string }) => void) | null = null;
    conn.newSession = vi.fn(
      () =>
        new Promise<{ sessionId: string }>((resolve) => {
          resolveNew = resolve;
        }),
    );
    const onOpened = vi.fn();
    render(<WelcomeComposer conn={conn} onOpened={onOpened} />);
    const goal = await screen.findByLabelText('welcome goal');
    fireEvent.change(goal, { target: { value: 'do it' } });
    const sendBtn = screen.getByRole('button', { name: 'send' }) as HTMLButtonElement;
    fireEvent.click(sendBtn);
    fireEvent.click(sendBtn);
    expect(conn.newSession).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(sendBtn.disabled).toBe(true));
    resolveNew!({ sessionId: 's1' });
    await waitFor(() => expect(onOpened).toHaveBeenCalledWith('s1', '/w/repo', 'do it', undefined));
    expect(conn.newSession).toHaveBeenCalledTimes(1);
    expect(onOpened).toHaveBeenCalledTimes(1);
  });

  it('建会话失败:释放 busy 恢复可重发（错误条可见）', async () => {
    const conn = mkConn();
    conn.newSession = vi.fn(async () => {
      throw new Error('boom');
    });
    render(<WelcomeComposer conn={conn} onOpened={vi.fn()} />);
    const goal = await screen.findByLabelText('welcome goal');
    fireEvent.change(goal, { target: { value: 'do it' } });
    const sendBtn = screen.getByRole('button', { name: 'send' }) as HTMLButtonElement;
    fireEvent.click(sendBtn);
    await waitFor(() => expect(screen.getByText('boom')).toBeTruthy());
    await waitFor(() => expect(sendBtn.disabled).toBe(false));
    fireEvent.click(sendBtn);
    await waitFor(() => expect(conn.newSession).toHaveBeenCalledTimes(2));
  });
});
