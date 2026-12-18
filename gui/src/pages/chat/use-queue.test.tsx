import { describe, it, expect, vi } from 'vitest';
import { renderHook, act, waitFor } from '@testing-library/react';
import { useQueue } from './use-queue';
import type { Connection } from '../../connection';
import type { ChatState } from '../../chat-reducer';

/** 2026-12-17 用户实测「之前点过暂停，之后再次发送队列突然出现暂停行」:resumeQueue 必须先等
 *  daemon 恢复 POST 落定再拉快照——并发时快照可能先于 POST 返回旧 queuePaused=true,把
 *  本地暂停态又点亮成横幅。 */
describe('useQueue 暂停/恢复时序(2026-12-17 用户实测)', () => {
  it('resumeQueue:queueResume POST 未落定前不拉快照,落定后快照同步归 false', async () => {
    let releaseResume: (() => void) | null = null;
    const queueResume = vi.fn(() => new Promise<void>((resolve) => { releaseResume = resolve; }));
    const sessionSnapshot = vi.fn(async () => ({ queued: [], queuePaused: false, status: 'idle' }));
    const conn = {
      queueResume,
      queuePause: vi.fn(async () => undefined),
      sessionSnapshot,
      cancelSteer: vi.fn(async () => undefined),
      sessionInterrupt: vi.fn(async () => undefined),
      sessionSteer: vi.fn(async () => undefined),
      sessionSubmit: vi.fn(async () => ({})),
    } as unknown as Connection;
    const setChat = vi.fn() as unknown as React.Dispatch<React.SetStateAction<ChatState>>;
    const { result } = renderHook(() => useQueue(conn, 's1', undefined, () => undefined, (text) => text, setChat));
    act(() => { result.current.setQueuePaused(true); });
    expect(result.current.queuePaused).toBe(true);
    act(() => { result.current.resumeQueue(); });
    expect(result.current.queuePaused).toBe(false);
    expect(queueResume).toHaveBeenCalledTimes(1);
    expect(sessionSnapshot).not.toHaveBeenCalled(); // POST 未落定:不抢跑拉快照
    await act(async () => { releaseResume?.(); });
    await waitFor(() => expect(sessionSnapshot).toHaveBeenCalledTimes(1));
    expect(result.current.queuePaused).toBe(false);
  });
});
