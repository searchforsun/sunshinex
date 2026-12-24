import { describe, expect, it, vi } from 'vitest';
import { act, renderHook, waitFor } from '@testing-library/react';
import { useAppLinks } from './use-app-links';

/** 目录相关回调引用恒稳：打开目录树（menuDir 状态更新）不得换新 openProjectDirectory /
 *  openDirectoryPath / openFileTab。它们分别挂在 DirOpenerContext 与 Chat onOpenFile 上，
 *  换新会令正文全部 ChatEntryView 重渲染、buildMdComponents 重建 → 文件 chip 抖动。 */
describe('useAppLinks 目录回调引用稳定', () => {
  it('点击目录路径定位目录树（menuDir 落定）后 open* 回调引用不变', async () => {
    const conn = {
      sessionsOf: vi.fn(async () => [{ liveSessionId: 's1' }]),
      newSession: vi.fn(async () => ({ sessionId: 's1' })),
      workspaces: vi.fn(async () => [{ root: '/w' }]),
      openInEditor: vi.fn(async () => undefined),
      attachSunx: vi.fn(async () => ({ sessionId: 's1', root: '/w' })),
    };
    const connRef = { current: conn };
    const openSession = vi.fn();
    const openTabInSession = vi.fn();
    const openBoardTab = vi.fn();
    const setTaskFocus = vi.fn();
    const setMenuClosed = vi.fn();
    const showOpError = vi.fn();
    const { result } = renderHook(() =>
      useAppLinks({
        connInstance: conn,
        connRef,
        openRoot: '/w',
        openSessionId: 's1',
        openSession,
        openTabInSession,
        openBoardTab,
        setTaskFocus,
        setMenuClosed,
        showOpError,
      }),
    );
    const before = {
      openProjectDirectory: result.current.openProjectDirectory,
      openDirectoryPath: result.current.openDirectoryPath,
      openFileTab: result.current.openFileTab,
    };

    act(() => {
      result.current.openFileTab('/w/skills/');
    });
    await waitFor(() => expect(result.current.menuDir).not.toBeNull());
    expect(result.current.menuDir?.root).toBe('/w');
    expect(result.current.menuDir?.locate).toBe('skills');
    expect(setMenuClosed).toHaveBeenCalledWith(false);

    expect(result.current.openProjectDirectory).toBe(before.openProjectDirectory);
    expect(result.current.openDirectoryPath).toBe(before.openDirectoryPath);
    expect(result.current.openFileTab).toBe(before.openFileTab);
  });
});
