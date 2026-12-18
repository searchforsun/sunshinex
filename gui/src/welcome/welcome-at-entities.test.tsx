import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { WelcomeComposer } from './WelcomeComposer';
import { setLanguage } from '../i18n';
import type { WelcomeComposerConn } from './welcome-conn';

/** 2026-12-18 用户实测「@ 时不展示会话了,@ 上下文啊」——欢迎页 @ 面板与会话内同源：
 *  共享 useSessionPicks/atEntitiesOf 实体行（项目分组）+ 文件组，实体行在前并共享键盘游标，
 *  Enter 插入会话实体 chip。 */

function mkConn(): WelcomeComposerConn & Record<string, unknown> {
  const conn = {
    dirpicker: vi.fn(async () => ({ path: '/w', parent: '/', dirs: [] })),
    workspaces: vi.fn(async () => [{ slug: 'repo', root: '/w/repo', sessionCount: 2 }]),
    recentSessions: vi.fn(async () => [{ id: 'sess_other', title: '另一会话', root: '/w/repo', slug: 'repo', updatedAt: 100, file: '/data/sessions/sess_other.jsonl' }]),
    sessionsOf: vi.fn(async () => [{ id: 'sess_other', title: '另一会话', updatedAt: 100 }]),
    newSession: vi.fn(async () => ({ sessionId: 's9' })),
    createWorkspace: vi.fn(async () => ({ ok: true as const, root: '/w/repo', slug: 'repo' })),
    gitBranches: vi.fn(async () => ({ current: 'main', branches: ['main'] })),
    gitCheckout: vi.fn(async () => undefined),
    gitBranchCreate: vi.fn(async () => undefined),
    gitFetchRemote: vi.fn(async () => ({ fetched: [] })),
    commands: vi.fn(async () => ({ commands: [], descriptions: {}, supported: [] })),
    skillsGroups: vi.fn(async () => ({ groups: [] })),
    tree: vi.fn(async () => ({ entries: [] })),
    settings: vi.fn(async () => ({ keys: [], providers: { choices: [] } })),
    workspaceFiles: vi.fn(async () => ({ files: [{ path: 'src/a.ts', mtime: 1 }] })),
    setSessionModel: vi.fn(async () => undefined),
    setSessionEffort: vi.fn(async () => undefined),
    setSessionMode: vi.fn(async () => undefined),
  };
  return conn as unknown as WelcomeComposerConn & Record<string, unknown>;
}

beforeEach(() => {
  setLanguage('en');
  localStorage.clear();
});

describe('欢迎页 @ 面板实体组(会话上下文)', () => {
  it('输入 @ 展示会话实体行(项目分组)与文件组;Enter 首选实体插入会话 chip', async () => {
    render(<WelcomeComposer conn={mkConn()} onOpened={vi.fn()} />);
    const goal = (await screen.findByLabelText('welcome goal')) as HTMLTextAreaElement;
    fireEvent.change(goal, { target: { value: '@' } });
    await screen.findByRole('listbox', { name: 'Workspace files' });
    await screen.findByText('另一会话'); // 会话实体行
    const heads = [...document.querySelectorAll('.sx-plus-sec')].map((el) => el.textContent);
    expect(heads[0]).toBe('Projects');
    expect(heads).toContain('Files');
    fireEvent.keyDown(goal, { key: 'Enter' });
    await waitFor(() => expect(goal.value).toContain('另一会话'));
    expect(goal.value).not.toContain('@'); // 实体 chip 替换 @query
  });
});
