import { describe, it, expect, vi, afterEach } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { GIT_CHANGED_EVENT, nextPollInterval, POLL_MS, useLiveGitChanges } from './use-live-changes';

/**
 * 2026-11-18 多会话卡顿轮实测:/changes 单次约 0.7s(大仓 git status+numstat,单线程 daemon)。
 * 三条约束在此钉住:
 * ①驻留座(active=false → enabled=false)不轮询——打开多个会话后 /changes 请求不随座数增长;
 * ②同会话同一拍的两条消费线(live 改动条 + 顶栏总改动)共享一次在途请求(250ms 窗)。
 * 4B-2 自适应退避:
 * ③纯函数 nextPollInterval:耗时 >300ms 逐级 10s→20s→30s(封顶);≤300ms 复位 10s 基线;
 * ④document.hidden 暂停轮询;visibility 恢复/窗口回焦/git-changed 事件立即复位 10s 并刷新。
 */

const files = [{ path: 'a.ts', status: 'M', added: 1, deleted: 2 }];

describe('nextPollInterval 自适应退避(纯函数)', () => {
  it('>300ms 逐级退避 10s→20s→30s 封顶', () => {
    expect(nextPollInterval(301, 10_000)).toBe(20_000);
    expect(nextPollInterval(700, 10_000)).toBe(20_000);
    expect(nextPollInterval(700, 20_000)).toBe(30_000);
    expect(nextPollInterval(5_000, 30_000)).toBe(30_000); // 封顶不再升
  });
  it('≤300ms 复位 10s 基线(边界 300 归复位档,301 起退避)', () => {
    expect(nextPollInterval(300, 30_000)).toBe(10_000);
    expect(nextPollInterval(250, 30_000)).toBe(10_000);
    expect(nextPollInterval(0, 20_000)).toBe(POLL_MS);
    expect(nextPollInterval(299, 10_000)).toBe(10_000);
  });
});

describe('useLiveGitChanges 请求收口(多会话卡顿轮)', () => {
  afterEach(() => {
    vi.useRealTimers();
    Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
  });

  it('enabled=false 不拉;翻 true 才拉(驻留座零轮询)', async () => {
    const calls = vi.fn(() => Promise.resolve({ files }));
    const { rerender } = renderHook(({ enabled }: { enabled: boolean }) => useLiveGitChanges(calls, 's-no-poll', false, enabled), {
      initialProps: { enabled: false },
    });
    await act(async () => {});
    expect(calls).not.toHaveBeenCalled();
    rerender({ enabled: true });
    await act(async () => {});
    expect(calls).toHaveBeenCalledTimes(1);
  });

  it('同会话同拍两条消费线只发一次请求(共享在途 Promise)', async () => {
    const calls = vi.fn(() => Promise.resolve({ files }));
    const a = renderHook(() => useLiveGitChanges(calls, 's-share', false, true));
    const b = renderHook(() => useLiveGitChanges(calls, 's-share', false, true));
    await act(async () => {});
    expect(calls).toHaveBeenCalledTimes(1);
    expect(a.result.current).toEqual(files);
    expect(b.result.current).toEqual(files);
  });

  it('owner 隔离:跨连接同 sessionId 不共享在途(防旧连接 Promise 串入新连接);同 owner 仍共享', async () => {
    const callsA = vi.fn(() => Promise.resolve({ files }));
    const callsB = vi.fn(() => Promise.resolve({ files: [{ path: 'b.ts', status: 'M', added: 1, deleted: 0 }] }));
    const ownerA = {};
    const ownerB = {};
    const a = renderHook(() => useLiveGitChanges(callsA, 's-owner-iso', false, true, ownerA));
    const b = renderHook(() => useLiveGitChanges(callsB, 's-owner-iso', false, true, ownerB));
    const a2 = renderHook(() => useLiveGitChanges(callsA, 's-owner-iso', false, true, ownerA));
    await act(async () => {});
    expect(callsA).toHaveBeenCalledTimes(1); // ownerA 两钩共享
    expect(callsB).toHaveBeenCalledTimes(1); // ownerB 独立一条不串
    expect(a.result.current).toEqual(files);
    expect(b.result.current?.[0]?.path).toBe('b.ts');
    expect(a2.result.current).toEqual(files);
  });

  it('4B-2:10s 轮询在跑;document.hidden 暂停(到点不拉),恢复可见立即刷新并复位', async () => {
    Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] });
    const calls = vi.fn(() => Promise.resolve({ files }));
    renderHook(() => useLiveGitChanges(calls, 's-pause', false, true));
    await act(async () => {});
    expect(calls).toHaveBeenCalledTimes(1); // 挂载首拉
    await act(async () => {
      vi.advanceTimersByTime(POLL_MS); // 首个轮询周期
    });
    expect(calls).toHaveBeenCalledTimes(2); // 10s 轮询在跑
    // 隐藏:到点跳过(暂停)
    Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
    await act(async () => {
      vi.advanceTimersByTime(POLL_MS * 2);
    });
    expect(calls).toHaveBeenCalledTimes(2);
    // 恢复可见:visibilitychange 立即刷新
    Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
    await act(async () => {
      document.dispatchEvent(new Event('visibilitychange'));
      await Promise.resolve();
    });
    expect(calls).toHaveBeenCalledTimes(3);
    // 恢复后轮询周期继续(复位 10s:再走一个周期即拉)
    await act(async () => {
      vi.advanceTimersByTime(POLL_MS);
    });
    expect(calls).toHaveBeenCalledTimes(4);
  });

  it('4B-2:慢响应退避(10s→20s 不再 10s 轰);git-changed 事件立即复位 10s 并刷新', async () => {
    Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] });
    let slow = false;
    const calls = vi.fn(() => {
      const dur = slow ? 5_000 : 20; // 慢档 5s(远超 300ms,退避判定免伪钟测量噪声);快档立即
      return new Promise<{ files: typeof files }>((resolve) => {
        setTimeout(() => resolve({ files }), dur);
      });
    });
    renderHook(() => useLiveGitChanges(calls, 's-backoff', false, true));
    await act(async () => {
      vi.advanceTimersByTime(5_000); // 挂载首拉(快)落定
    });
    expect(calls).toHaveBeenCalledTimes(1);
    slow = true;
    await act(async () => {
      vi.advanceTimersByTime(POLL_MS); // tick#1:慢响应在途(5s)
    });
    expect(calls).toHaveBeenCalledTimes(2);
    await act(async () => {
      vi.advanceTimersByTime(5_000); // tick#1 慢响应落定 → 间隔退避(>300ms)
    });
    await act(async () => {
      vi.advanceTimersByTime(POLL_MS); // 退避后第 10s:不该拉(旧实现恒 10s 即拉)
    });
    const countAfterTen = calls.mock.calls.length;
    expect(countAfterTen).toBe(2);
    await act(async () => {
      vi.advanceTimersByTime(POLL_MS * 2); // 退避档(≥20s)内:拉取恢复
    });
    expect(calls).toHaveBeenCalledTimes(3); // tick#2(慢,在途)
    // 事件面复位:git-changed → 立即刷新 + 间隔回 10s
    await act(async () => {
      vi.advanceTimersByTime(5_000); // tick#2 慢响应落定(此后无在途,share 窗不遮蔽)
    });
    await act(async () => {
      window.dispatchEvent(new Event(GIT_CHANGED_EVENT));
      await Promise.resolve();
    });
    expect(calls).toHaveBeenCalledTimes(4); // 事件立即刷新
    await act(async () => {
      vi.advanceTimersByTime(5_000); // 事件拉取落定(链自 10s 基线重启)
    });
    await act(async () => {
      vi.advanceTimersByTime(POLL_MS); // 复位后的第 10s:即拉(未复位则 20s/30s 档不拉)
    });
    expect(calls).toHaveBeenCalledTimes(5);
  });

  it('4B-2 fix:卸载时在途 load 落定不复活轮询链(零僵尸定时器)', async () => {
    Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] });
    let phase: 'fast' | 'gated' = 'fast';
    let release!: () => void;
    const gate = new Promise<void>((r) => {
      release = r;
    });
    const calls = vi.fn(() => (phase === 'fast' ? Promise.resolve({ files }) : gate.then(() => ({ files }))));
    const { unmount } = renderHook(() => useLiveGitChanges(calls, 's-zombie', false, true));
    await act(async () => {
      vi.advanceTimersByTime(100); // 挂载首拉(快)落定
    });
    expect(calls).toHaveBeenCalledTimes(1);
    phase = 'gated';
    await act(async () => {
      vi.advanceTimersByTime(POLL_MS); // tick#1 起拍:load 在途(闸门扣住未决)
    });
    expect(calls).toHaveBeenCalledTimes(2);
    unmount(); // 卸载:tick#1 的 load 仍未决——cleanup 后其落定不得再装定时器
    await act(async () => {
      release(); // 在途应答此刻落定
    });
    await act(async () => {
      vi.advanceTimersByTime(POLL_MS * 12); // 若存在僵尸链,任一周期内必再拉
    });
    expect(calls).toHaveBeenCalledTimes(2); // 零僵尸:无第 3 次 /changes
  });
});
