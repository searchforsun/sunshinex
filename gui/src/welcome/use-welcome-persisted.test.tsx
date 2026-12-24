import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useWelcomeDraft } from './use-welcome-persisted';

describe('useWelcomeDraft 草稿持久化(按键帧零同步 I/O)', () => {
  beforeEach(() => {
    localStorage.clear();
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('账本回灌只做一次(不在每渲染重复读盘+JSON 解析)', () => {
    localStorage.setItem('sx-draft:welcome:refs', JSON.stringify([['a.ts', 'src/a.ts']]));
    const getSpy = vi.spyOn(Storage.prototype, 'getItem');
    const { result, rerender } = renderHook(() => useWelcomeDraft(undefined));
    const mountReads = getSpy.mock.calls.filter(([k]) => k === 'sx-draft:welcome:refs').length;
    expect(result.current.pickRelRef.current.get('a.ts')).toBe('src/a.ts');
    expect(mountReads).toBe(1);
    rerender();
    rerender();
    expect(getSpy.mock.calls.filter(([k]) => k === 'sx-draft:welcome:refs').length).toBe(mountReads);
  });

  it('goal 变更不按键帧同步写盘;停顿 400ms 批量落档', () => {
    const { result } = renderHook(() => useWelcomeDraft(undefined));
    act(() => result.current.setGoal('hello'));
    expect(localStorage.getItem('sx-draft:welcome')).toBeNull();
    act(() => {
      vi.advanceTimersByTime(399);
    });
    expect(localStorage.getItem('sx-draft:welcome')).toBeNull();
    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(localStorage.getItem('sx-draft:welcome')).toBe('hello');
    expect(localStorage.getItem('sx-draft:welcome:refs')).toBe('[]');
  });

  it('clearDraft 清档并取消在途定时写(发送成功不复活旧草稿)', () => {
    const { result } = renderHook(() => useWelcomeDraft(undefined));
    act(() => result.current.setGoal('bye'));
    act(() => result.current.clearDraft());
    act(() => {
      vi.advanceTimersByTime(5000);
    });
    expect(localStorage.getItem('sx-draft:welcome')).toBeNull();
    expect(localStorage.getItem('sx-draft:welcome:refs')).toBeNull();
    expect(localStorage.getItem('sx-draft:welcome:entities')).toBeNull();
  });
});
