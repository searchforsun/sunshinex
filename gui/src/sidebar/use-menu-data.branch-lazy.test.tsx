import { describe, expect, it, vi } from 'vitest';
import { act, renderHook, waitFor } from '@testing-library/react';
import { useMenuData } from './use-menu-data';

/** 侧栏分支信息懒加载锚：启动装载工作区清单不得按全量工作区批量拉 /git/branches（每 root 背后
 *  是 2–3 个 git 子进程；大量工作区时启动即 N×3 进程风暴堵死主进程/daemon）；改由会话行悬停经
 *  ensureBranch 按 root 单次拉取并缓存（在途去重、失败/非 git 落空串负缓存）。 */
const mkConn = (gitBranches: ReturnType<typeof vi.fn>) => ({
  workspaces: vi.fn(async () => [
    { slug: 'p1', root: 'D:/w/p1', sessionCount: 1, mtime: 1 },
    { slug: 'p2', root: 'D:/w/p2', sessionCount: 1, mtime: 1 },
  ]),
  recentSessions: vi.fn(async () => []),
  gitBranches,
  remoteHosts: vi.fn(async () => []),
  sunxGroups: vi.fn(async () => []),
});

describe('侧栏分支信息懒加载（启动不预拉 git 分支）', () => {
  it('装载工作区清单零 gitBranches；ensureBranch 首次触发按 root 单次拉取并缓存,连点去重', async () => {
    const gitBranches = vi.fn(async (root: string) => ({ current: `br-${root.slice(-2)}`, branches: [] }));
    const conn = mkConn(gitBranches);
    const refreshRef = { current: () => undefined };
    const { result } = renderHook(() => useMenuData(conn as never, refreshRef as never, () => undefined));
    act(() => result.current.loadWorkspaces());
    await waitFor(() => expect(result.current.rows).not.toBeNull());
    expect(gitBranches).not.toHaveBeenCalled();

    act(() => {
      result.current.ensureBranch('D:/w/p1');
      result.current.ensureBranch('D:/w/p1');
    });
    await waitFor(() => expect(result.current.branchByRoot['D:/w/p1']).toBe('br-p1'));
    expect(gitBranches).toHaveBeenCalledTimes(1);

    act(() => result.current.ensureBranch('D:/w/p1'));
    expect(gitBranches).toHaveBeenCalledTimes(1);
  });

  it('非 git/失败应答落空串负缓存:同一 root 再次 ensureBranch 不重复请求', async () => {
    const gitBranches = vi.fn(async () => ({ current: '', branches: [] }));
    const conn = mkConn(gitBranches);
    const refreshRef = { current: () => undefined };
    const { result } = renderHook(() => useMenuData(conn as never, refreshRef as never, () => undefined));
    act(() => result.current.loadWorkspaces());
    await waitFor(() => expect(result.current.rows).not.toBeNull());
    act(() => result.current.ensureBranch('D:/w/p2'));
    await waitFor(() => expect(result.current.branchByRoot['D:/w/p2']).toBe(''));
    act(() => result.current.ensureBranch('D:/w/p2'));
    expect(gitBranches).toHaveBeenCalledTimes(1);
  });
});
