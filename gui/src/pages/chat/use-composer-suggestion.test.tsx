import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook, waitFor } from '@testing-library/react';
import { useComposerSuggestion } from './use-composer-suggestion';
import type { ChatEntry } from '../../chat-reducer';
import type { Connection } from '../../connection';

const USER: ChatEntry = { key: 'k1', kind: 'user', md: '帮我检查登录' };
const ASSISTANT: ChatEntry = { key: 'k2', kind: 'assistant', md: '登录检查已完成。' };

afterEach(() => {
  vi.unstubAllGlobals();
});

function mount(opts: { idleMs?: number; input?: string; running?: boolean; enabled?: boolean; entries?: ChatEntry[]; sessionSuggest?: Connection['sessionSuggest'] } = {}) {
  const onDeltaRef: { current: ((delta: string) => void) | null } = { current: null };
  const signalRef: { current: AbortSignal | undefined } = { current: undefined };
  const finishRef: { current: ((r: { text: string }) => void) | null } = { current: null };
  const sessionSuggest = opts.sessionSuggest ?? vi.fn((_id: string, onDelta: (delta: string) => void, signal?: AbortSignal) => {
    onDeltaRef.current = onDelta;
    signalRef.current = signal;
    return new Promise<{ text: string }>((resolve) => {
      finishRef.current = resolve;
    });
  });
  const setInput = vi.fn();
  const inputRef = { current: null } as unknown as { current: HTMLTextAreaElement | null };
  const conn = { sessionSuggest } as unknown as Connection;
  const base = {
    conn,
    sessionId: 's1',
    active: true,
    connState: 'open',
    seeding: false,
    enabled: opts.enabled ?? true,
    running: opts.running ?? false,
    blocked: false,
    input: opts.input ?? '',
    imagesCount: 0,
    entries: opts.entries ?? [USER, ASSISTANT],
    setInput,
    inputRef,
    idleMs: opts.idleMs ?? 20,
  };
  const view = renderHook((props: typeof base) => useComposerSuggestion(props), { initialProps: base });
  return { ...view, setInput, inputRef, sessionSuggest: sessionSuggest as ReturnType<typeof vi.fn>, onDeltaRef, signalRef, finishRef, base };
}

describe('useComposerSuggestion 触发与收口', () => {
  it('assistant 回复收束后空输入空闲触发一次；流式增量累积、终稿落定，不重复请求', async () => {
    const { result, sessionSuggest, onDeltaRef, finishRef } = mount({ idleMs: 20 });
    await waitFor(() => expect(sessionSuggest).toHaveBeenCalledTimes(1));
    expect(sessionSuggest.mock.calls[0]![0]).toBe('s1');
    act(() => onDeltaRef.current?.('继续'));
    expect(result.current.suggestion).toBe('继续');
    act(() => onDeltaRef.current?.('运行测试'));
    expect(result.current.suggestion).toBe('继续运行测试');
    act(() => finishRef.current?.({ text: '继续运行测试' }));
    expect(result.current.suggestion).toBe('继续运行测试');
    await new Promise((r) => setTimeout(r, 50));
    expect(sessionSuggest).toHaveBeenCalledTimes(1);
  });

  it('运行中不触发；空输入触发后开始输入会 abort/清空且清空输入不回触', async () => {
    const { result, rerender, sessionSuggest, onDeltaRef, signalRef, base } = mount({ idleMs: 15, running: true });
    await new Promise((r) => setTimeout(r, 40));
    expect(sessionSuggest).not.toHaveBeenCalled();
    rerender({ ...base, running: false });
    await waitFor(() => expect(sessionSuggest).toHaveBeenCalledTimes(1));
    act(() => onDeltaRef.current?.('建议'));
    expect(result.current.suggestion).toBe('建议');
    rerender({ ...base, running: false, input: '我' });
    expect(result.current.suggestion).toBe('');
    expect(signalRef.current?.aborted).toBe(true);
    rerender({ ...base, running: false, input: '' });
    await new Promise((r) => setTimeout(r, 40));
    expect(sessionSuggest).toHaveBeenCalledTimes(1);
  });

  it('设置开关关闭不触发；显示中关掉即清空并 abort，再打开不重发', async () => {
    const h = mount({ idleMs: 10, enabled: false });
    await new Promise((r) => setTimeout(r, 35));
    expect(h.sessionSuggest).not.toHaveBeenCalled();
    h.rerender({ ...h.base, enabled: true });
    await waitFor(() => expect(h.sessionSuggest).toHaveBeenCalledTimes(1));
    act(() => h.onDeltaRef.current?.('建议'));
    expect(h.result.current.suggestion).toBe('建议');
    h.rerender({ ...h.base, enabled: false });
    expect(h.result.current.suggestion).toBe('');
    expect(h.signalRef.current?.aborted).toBe(true);
    h.rerender({ ...h.base, enabled: true });
    await new Promise((r) => setTimeout(r, 35));
    expect(h.sessionSuggest).toHaveBeenCalledTimes(1);
    expect(h.result.current.suggestion).toBe('');
  });

  it('Tab 接受把建议写入输入为草稿（不发送）；Esc 取消置空', async () => {
    const raf = vi.fn((cb: FrameRequestCallback) => { cb(0); return 1; });
    vi.stubGlobal('requestAnimationFrame', raf);
    const focus = vi.fn();
    const setSelectionRange = vi.fn();
    const first = mount({ idleMs: 10 });
    first.inputRef.current = { focus, setSelectionRange } as unknown as HTMLTextAreaElement;
    await waitFor(() => expect(first.sessionSuggest).toHaveBeenCalledTimes(1));
    act(() => first.onDeltaRef.current?.('下一步'));
    act(() => first.finishRef.current?.({ text: '下一步' }));
    let accepted = false;
    act(() => { accepted = first.result.current.acceptSuggestion(); });
    expect(accepted).toBe(true);
    expect(first.setInput).toHaveBeenCalledWith('下一步');
    expect(first.result.current.suggestion).toBe('');
    expect(focus).toHaveBeenCalledTimes(1);
    expect(setSelectionRange).toHaveBeenCalledWith(3, 3);

    const second = mount({ idleMs: 10 });
    await waitFor(() => expect(second.sessionSuggest).toHaveBeenCalledTimes(1));
    act(() => second.onDeltaRef.current?.('另一条建议'));
    expect(second.result.current.suggestion).toBe('另一条建议');
    let dismissed = false;
    act(() => { dismissed = second.result.current.dismissSuggestion(); });
    expect(dismissed).toBe(true);
    expect(second.result.current.suggestion).toBe('');
  });
});
