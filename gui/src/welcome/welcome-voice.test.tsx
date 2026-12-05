import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { WelcomeComposer } from './WelcomeComposer';
import { setLanguage } from '../i18n';
import type { WelcomeComposerConn } from './welcome-conn';

/** 欢迎页语音输入占位测(2026-12-05 语音输入轮):默认(空草稿)声纹麦占位发送钮——落字/附图
 *  即让位发送回位;矩阵与主对话同语言(判定单点 hasDraftContent)。 */

function mkConn(): WelcomeComposerConn {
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
  return conn as unknown as WelcomeComposerConn;
}

beforeEach(() => {
  setLanguage('en');
  localStorage.clear();
});

describe('欢迎页语音输入占位(2026-12-05 二轮:声纹麦恒在)', () => {
  it('空草稿:声纹麦独占槽位,发送钮不在', async () => {
    render(<WelcomeComposer conn={mkConn()} onOpened={vi.fn()} />);
    await screen.findByLabelText('welcome goal');
    expect(screen.getByRole('button', { name: 'voice input' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'send' })).toBeNull();
  });

  it('落字:发送回位且声纹麦恒在其左侧(写到一半随时续说);清空回声纹麦独占', async () => {
    render(<WelcomeComposer conn={mkConn()} onOpened={vi.fn()} />);
    const goal = await screen.findByLabelText('welcome goal');
    fireEvent.change(goal, { target: { value: 'do it' } });
    expect(screen.getByRole('button', { name: 'send' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'voice input' })).toBeTruthy();
    fireEvent.change(goal, { target: { value: '' } });
    expect(screen.getByRole('button', { name: 'voice input' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'send' })).toBeNull();
  });
});
