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
    localStorage.setItem('sx-draft:welcome:contents', JSON.stringify([['⟦   终端片段⟧', 'npm test\n']]));
    const getSpy = vi.spyOn(Storage.prototype, 'getItem');
    const { result, rerender } = renderHook(() => useWelcomeDraft(undefined));
    const mountReads = getSpy.mock.calls.filter(([k]) => k === 'sx-draft:welcome:refs').length;
    expect(result.current.pickRelRef.current.get('a.ts')).toBe('src/a.ts');
    expect(result.current.refContentsRef.current.get('⟦   终端片段⟧')).toBe('npm test\n');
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

  it('片段内容账本随草稿落盘(仅含 ⟦ 时),clearDraft 一并清档', () => {
    const { result } = renderHook(() => useWelcomeDraft(undefined));
    act(() => result.current.refContentsRef.current.set('⟦   终端片段⟧', 'npm test\n'));
    act(() => result.current.setGoal('看 ⟦   终端片段⟧'));
    act(() => {
      vi.advanceTimersByTime(400);
    });
    expect(JSON.parse(localStorage.getItem('sx-draft:welcome:contents') ?? 'null')).toEqual([['⟦   终端片段⟧', 'npm test\n']]);
    act(() => result.current.clearDraft());
    expect(localStorage.getItem('sx-draft:welcome:contents')).toBeNull();
  });

  it('clearDraft 清档并取消在途定时写(发送成功不复活旧草稿)', () => {
    localStorage.setItem('sx-draft:welcome:contents', JSON.stringify([['⟦   终端片段⟧', 'npm test\n']]));
    const { result } = renderHook(() => useWelcomeDraft(undefined));
    act(() => result.current.setGoal('bye'));
    act(() => result.current.clearDraft());
    act(() => {
      vi.advanceTimersByTime(5000);
    });
    expect(localStorage.getItem('sx-draft:welcome')).toBeNull();
    expect(localStorage.getItem('sx-draft:welcome:refs')).toBeNull();
    expect(localStorage.getItem('sx-draft:welcome:entities')).toBeNull();
    expect(localStorage.getItem('sx-draft:welcome:contents')).toBeNull();
  });
});
