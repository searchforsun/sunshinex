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
    const { result } = renderHook(() => useQueue(conn, 's1', undefined, () => undefined, (text) => text, setChat, new Set<string>()));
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

/** D140①补钉：pauseAndSend 暂停竞窗闸——等待 idle 期暂停翻转即早退、原条回队不 submit；
 *  提交闸换回「无闸直 submit」旧实现即红。 */
describe('useQueue pauseAndSend 暂停竞窗闸(D140)', () => {
  function makeConn(over?: Partial<Record<string, unknown>>): Connection {
    return {
      sessionSnapshot: vi.fn(async () => ({ messages: [], status: 'running', board: { tasks: [] }, delegations: [], team: [], pending: [], lastSeq: 0, queued: [] })),
      cancelSteer: vi.fn(async () => undefined),
      sessionInterrupt: vi.fn(async () => undefined),
      sessionSteer: vi.fn(async () => undefined),
      sessionSubmit: vi.fn(async () => ({})),
      queuePause: vi.fn(async () => undefined),
      queueResume: vi.fn(async () => undefined),
      ...over,
    } as unknown as Connection;
  }
  const noopDispatch = vi.fn() as unknown as React.Dispatch<React.SetStateAction<ChatState>>;

  it('等待 idle 期暂停翻转 → 不 submit、原条 sessionSteer 回队 + 快照重拉(提交闸)', async () => {
    const conn = makeConn(); // 快照恒 running——无闸则轮满 40×250ms 后照旧 submit
    const { result } = renderHook(() => useQueue(conn, 's1', undefined, () => undefined, (t) => t, noopDispatch, new Set<string>()));
    const p = act(async () => {
      await result.current.pauseAndSend({ seq: 7, text: '排队的一条' });
    });
    act(() => {
      result.current.pauseQueue(); // 轮询窗内停止钮联动暂停——ref 即时拍落,环下一拍早退
    });
    await p;
    expect(conn.cancelSteer).toHaveBeenCalledWith('s1', 7);
    expect(conn.sessionSteer).toHaveBeenCalledWith('s1', '排队的一条', undefined);
    expect(conn.sessionSubmit).not.toHaveBeenCalled();
    expect(vi.mocked(conn.sessionSnapshot).mock.calls.length).toBeGreaterThanOrEqual(1); // refreshQueued 快照重拉(闸早退时=回队拉取那一拍)
  });

  it('快照 idle 即出 → sessionSubmit 直送(展开文本)+气泡回显;compacting=true 零回显', async () => {
    const setChat = vi.fn();
    const conn = makeConn({
      sessionSnapshot: vi.fn(async () => ({ messages: [], status: 'idle', board: { tasks: [] }, delegations: [], team: [], pending: [], lastSeq: 0, queued: [] })),
    });
    const { result } = renderHook(() => useQueue(conn, 's1', undefined, () => undefined, (t) => ` Expanded:${t}`, setChat as never, new Set<string>()));
    await act(async () => {
      await result.current.pauseAndSend({ seq: 1, text: '直送的一条' });
    });
    expect(conn.sessionSubmit).toHaveBeenCalledWith('s1', ' Expanded:直送的一条', undefined);
    expect(setChat).toHaveBeenCalled(); // echo=用户气泡不缺席

    const conn2 = makeConn({
      sessionSnapshot: vi.fn(async () => ({ messages: [], status: 'idle', board: { tasks: [] }, delegations: [], team: [], pending: [], lastSeq: 0, queued: [] })),
      sessionSubmit: vi.fn(async () => ({ compacting: true })),
    });
    const setChat2 = vi.fn();
    const { result: r2 } = renderHook(() => useQueue(conn2, 's1', undefined, () => undefined, (t) => t, setChat2 as never, new Set<string>()));
    await act(async () => {
      await r2.current.pauseAndSend({ seq: 2, text: '压缩通道' });
    });
    expect(setChat2).not.toHaveBeenCalled(); // compacting=true 零回显:气泡不抢在压缩提示前面,daemon 压缩完成广播 user 帧落
  });
});

/** 在途 loading 状态上提会话态（2026-12-16 立即转圈契约）：队列清空时 SteerQueue 卸载，
 *  状态若留在组件内会丢 loading；此处钉 useQueue 持有层的保留/收口规则。 */
describe('useQueue inflight 在途条收口', () => {
  const conn = {
    sessionSnapshot: vi.fn(async () => ({ queued: [], status: 'idle' })),
    cancelSteer: vi.fn(async () => undefined),
    sessionInterrupt: vi.fn(async () => undefined),
    sessionSteer: vi.fn(async () => undefined),
    sessionSubmit: vi.fn(async () => ({})),
    queuePause: vi.fn(async () => undefined),
    queueResume: vi.fn(async () => undefined),
  } as unknown as Connection;
  const noopDispatch = vi.fn() as unknown as React.Dispatch<React.SetStateAction<ChatState>>;

  it('立即条:队列帧清空后在途保留(ghost loading 不因 SteerQueue 卸载丢失),气泡落出(entryTexts 命中)才撤', () => {
    const { result, rerender } = renderHook(
      ({ entryTexts }: { entryTexts: ReadonlySet<string> }) =>
        useQueue(conn, 's1', undefined, () => undefined, (t) => t, noopDispatch, entryTexts),
      { initialProps: { entryTexts: new Set<string>() as ReadonlySet<string> } },
    );
    act(() => {
      result.current.setQueued([{ seq: 0, text: '排队的一条' }]);
      result.current.markInflight(0, 'now', '排队的一条');
    });
    expect(result.current.inflight.get(0)).toEqual({ kind: 'now', text: '排队的一条' });
    act(() => { result.current.setQueued([]); });
    expect(result.current.inflight.get(0)).toEqual({ kind: 'now', text: '排队的一条' }); // ghost 承载
    rerender({ entryTexts: new Set(['排队的一条']) });
    expect(result.current.inflight.size).toBe(0); // 气泡落出撤转圈
  });

  it('插入条随队列帧摘除即撤;暂停态清空全部在途(避免死锁)', () => {
    const { result } = renderHook(() =>
      useQueue(conn, 's1', undefined, () => undefined, (t) => t, noopDispatch, new Set<string>()),
    );
    act(() => {
      result.current.setQueued([{ seq: 0, text: '插入条' }]);
      result.current.markInflight(0, 'insert', '插入条');
    });
    expect(result.current.inflight.size).toBe(1);
    act(() => { result.current.setQueued([]); });
    expect(result.current.inflight.size).toBe(0); // 帧摘除=已收编消费

    act(() => { result.current.markInflight(1, 'now', '立即条'); });
    expect(result.current.inflight.size).toBe(1);
    act(() => { result.current.setQueuePaused(true); });
    expect(result.current.inflight.size).toBe(0); // 暂停态统一解除
  });
});
