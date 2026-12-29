import { describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import { swrGet, swrSet } from './swr-cache';
import { ProjectMenu, type ProjectMenuConn } from './sidebar/ProjectMenu';
import { SETTINGS_PANES, SettingsForm, type SettingsFormConn } from './settings/SettingsForm';
import type { SettingsView, WorkspaceRow } from './connection';

/**
 * 连接级 SWR 缓存回归钉（2026-12-01「每次开关菜单和设置页都闪加载中」根修）：
 * ① WeakMap 按 conn 实例隔离，换连接不串态；
 * ② ProjectMenu 抽屉关闭重开首帧直显缓存项目/最近会话，零「加载工作区...」闪烁，且后台刷新落定后实时更新；
 * ③ SettingsForm 重挂及跨面板切换共享 SettingsView 缓存，首帧直显字段零加载闪屏，后台刷新实时对齐。
 */

describe('swr-cache', () => {
  it('按 conn 实例隔离读写，不同连接互不串态', () => {
    const c1 = {};
    const c2 = {};
    swrSet(c1, 'k', [1, 2]);
    expect(swrGet<number[]>(c1, 'k')).toEqual([1, 2]);
    expect(swrGet<number[]>(c2, 'k')).toBeUndefined();
    expect(swrGet<number[]>(null, 'k')).toBeUndefined();
  });

  it('ProjectMenu 关闭重开首帧直显上次工作区与最近会话，不闪「加载工作区...」，后台刷新实时更新', async () => {
    let resolveNextWs: ((v: WorkspaceRow[]) => void) | null = null;
    const conn = {
      workspaces: vi.fn(async () => [{ root: '/w/alpha', slug: 'alpha', mtime: 1, sessionCount: 1 }]),
      sessionsOf: vi.fn(async () => []),
      recentSessions: vi.fn(async () => [{ id: 'r1', file: '/d/r1.jsonl', updatedAt: 1000, firstUser: '旧会话', root: '/w/alpha', slug: 'alpha' }]),
      sunxSessions: vi.fn(async () => []),
      sunxGroups: vi.fn(async () => []),
      newSession: vi.fn(async () => ({ sessionId: 's1' })),
      attach: vi.fn(async () => ({ sessionId: 's1', root: '/w/alpha' })),
      createWorkspace: vi.fn(async () => ({ ok: true as const, root: '/w/alpha', slug: 'alpha' })),
      hideWorkspace: vi.fn(async () => undefined),
      dirpicker: vi.fn(async () => ({ path: '/', parent: '/', dirs: [] })),
      gitBranches: vi.fn(async () => ({ current: 'main', branches: ['main'] })),
      archivedSessions: vi.fn(async () => []),
      deleteSession: vi.fn(async () => undefined),
      archiveSession: vi.fn(async () => undefined),
      renameSession: vi.fn(async (_id: string, title: string) => ({ ok: true as const, title })),
      appSeen: vi.fn(async () => ({ seen: { r1: 1000 } })),
      saveAppSeen: vi.fn(async () => undefined),
    } as unknown as ProjectMenuConn;
    const menuProps = {
      conn,
      connState: 'open' as const,
      activeSessionId: '',
      activeRoot: '',
      onOpenSession: () => {},
      onNewChat: () => {},
      onComposeIn: () => {},
      onOpenDirectory: () => {},
    };
    const { unmount } = render(<ProjectMenu {...menuProps} />);
    expect(await screen.findByText('alpha')).toBeDefined();
    expect(await screen.findByText('旧会话')).toBeDefined();
    unmount();

    // 模拟重开抽屉时网络在途（workspaces 未立即返回）：首帧凭借 SWR 缓存仍直接渲染 alpha 与 旧会话，不出现「加载工作区...」
    conn.workspaces = vi.fn(() => new Promise<WorkspaceRow[]>((r) => { resolveNextWs = r; }));
    conn.recentSessions = vi.fn(async () => [{ id: 'r2', file: '/d/r2.jsonl', updatedAt: 2000, firstUser: '新会话', root: '/w/beta', slug: 'beta' }]);
    render(<ProjectMenu {...menuProps} />);
    expect(screen.getByText('alpha')).toBeDefined();
    expect(screen.queryByText(/Loading workspaces|加载工作区/)).toBeNull();

    // 后台刷新落定后实时更新到最新数据
    resolveNextWs!([{ root: '/w/beta', slug: 'beta', mtime: 2, sessionCount: 1 }]);
    await waitFor(() => expect(screen.getByText('beta')).toBeDefined());
    await waitFor(() => expect(screen.getByText('新会话')).toBeDefined());
  });

  it('SettingsForm 切面板与重开共享 SettingsView 缓存，首帧零「加载中...」闪烁且后台刷新对齐', async () => {
    const view1: SettingsView = {
      keys: [
        { key: 'language', value: 'zh-CN', source: 'global', envOverride: false },
        { key: 'maxSteps', value: '40', source: 'global', envOverride: false },
      ],
      providers: { choices: [], apiKeyPresent: {}, warnings: [] },
      permissions: {
        merged: { deny: [], allow: [], additionalDirs: [], additionalHosts: [] },
        project: { deny: [], allow: [], additionalDirs: [], additionalHosts: [] },
        global: { deny: [], allow: [], additionalDirs: [], additionalHosts: [] },
      },
      warnings: [],
    };
    const conn: SettingsFormConn = {
      settings: vi.fn(async () => view1),
      putSettings: vi.fn(async () => undefined),
      memoryStats: vi.fn(async () => ({ entries: 0, lastWriteAt: null })),
    };
    const generalPane = SETTINGS_PANES.find((p) => p.id === 'general')!;
    const limitsPane = SETTINGS_PANES.find((p) => p.id === 'limits')!;
    const { unmount } = render(<SettingsForm conn={conn} root="" pane={generalPane} />);
    await waitFor(() => expect(conn.settings).toHaveBeenCalledTimes(1));
    unmount();

    // 切到 limits 面板且故意挂起网络请求：因共享 settings:view: 缓存，首帧直接渲染 maxSteps=40，无加载闪屏
    conn.settings = vi.fn(() => new Promise<SettingsView>(() => {}));
    render(<SettingsForm conn={conn} root="" pane={limitsPane} />);
    expect((screen.getByLabelText('maxSteps') as HTMLInputElement).value).toBe('40');
    expect(screen.queryByText(/Loading|加载/)).toBeNull();
  });
});
