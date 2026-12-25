import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { useMenuData } from './use-menu-data';

/** 侧栏刷新订阅锚：CLI/daemon 创建的 Sunx 会话与群组经 config-changed 帧（resource=sessions /
 *  sunx-groups）即时重拉侧栏群列表与 SUNX 行集，300ms 合帧防抖；其他资源帧只重拉工作区。 */
const mkConn = () => {
  let captured: ((f: { resource: string }) => void) | null = null;
  let offCalls = 0;
  const conn = {
    workspaces: vi.fn(async () => []),
    recentSessions: vi.fn(async () => []),
    gitBranches: vi.fn(async () => ({ current: '', branches: [] })),
    remoteHosts: vi.fn(async () => []),
    sunxGroups: vi.fn(async () => []),
    onConfigChanged: vi.fn((cb: (f: { resource: string }) => void) => {
      captured = cb;
      return () => { offCalls += 1; };
    }),
  };
  return {
    conn,
    emit: (resource: string) => captured?.({ resource }),
    offCalls: () => offCalls,
  };
};

const flush = async (ms = 0): Promise<void> => {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
};

describe('侧栏订阅 config-changed 即时重拉 Sunx 与群组', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('sessions/sunx-groups 帧 300ms 合帧重拉 sunxGroups;settings 帧只重拉工作区', async () => {
    vi.useFakeTimers();
    try {
      const { conn, emit, offCalls } = mkConn();
      const refreshRef = { current: () => undefined };
      const onListError = () => undefined;
      const { unmount } = renderHook(() => useMenuData(conn as never, refreshRef as never, onListError));
      await flush(0);
      expect(conn.sunxGroups).toHaveBeenCalledTimes(1); // 初次挂载拉一次群列表

      // 防抖窗内两帧 sessions 只触发一次重拉（300ms 到点）
      act(() => {
        emit('sessions');
        emit('sessions');
      });
      await flush(299);
      expect(conn.sunxGroups).toHaveBeenCalledTimes(1);
      await flush(1);
      expect(conn.sunxGroups).toHaveBeenCalledTimes(2);
      expect(conn.workspaces).toHaveBeenCalledTimes(1);

      // sunx-groups 帧同样重拉
      act(() => { emit('sunx-groups'); });
      await flush(300);
      expect(conn.sunxGroups).toHaveBeenCalledTimes(3);

      // settings 帧不重拉 sunxGroups（仅 loadWorkspaces）
      act(() => { emit('settings'); });
      await flush(300);
      expect(conn.sunxGroups).toHaveBeenCalledTimes(3);
      expect(conn.workspaces).toHaveBeenCalledTimes(3);

      // 卸载即退订并清掉挂起定时器：卸载后到点不再发请求
      act(() => { emit('sessions'); });
      unmount();
      expect(offCalls()).toBe(1);
      await flush(300);
      expect(conn.sunxGroups).toHaveBeenCalledTimes(3);
      expect(conn.workspaces).toHaveBeenCalledTimes(3);
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });
});
