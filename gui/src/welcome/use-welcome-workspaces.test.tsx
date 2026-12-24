import { beforeEach, describe, it, expect } from 'vitest';
import { useState } from 'react';
import { renderHook, waitFor, act } from '@testing-library/react';
import { useWelcomeWorkspaces } from './use-welcome-workspaces';
import type { WelcomeComposerConn } from './welcome-conn';

const DEFAULT_ROOT = '/tmp/sunshinex-default';
const conn = {
  workspaces: async () => [
    { slug: 'd', root: DEFAULT_ROOT, isDefault: true, sessionCount: 0 },
    { slug: 'p', root: '/w/proj-a', sessionCount: 2 },
  ],
} as unknown as WelcomeComposerConn;
const noop = (): void => undefined;

function useHarness(presetRoot: string | undefined, presetSeq: number, init = '') {
  const [picked, setPicked] = useState(init);
  // C2 收敛:io 只剩三 setter(旧 setDirOpen 随两段式浏览面退役摘除)
  useWelcomeWorkspaces(conn, presetRoot, presetSeq, { setPicked, setProjOpen: noop, setHint: noop });
  return picked;
}

describe('useWelcomeWorkspaces 预选意图', () => {
  beforeEach(() => localStorage.clear());

  it('项目「+」预选该项目;显式新对话(无 preset、seq 递增)回默认工作区并清写持久档', async () => {
    localStorage.setItem('sx-welcome:project', '/w/proj-a');
    const { result, rerender } = renderHook(({ root, seq }: { root: string | undefined; seq: number }) => useHarness(root, seq), {
      initialProps: { root: undefined as string | undefined, seq: 0 },
    });
    await waitFor(() => expect(result.current).toBe(DEFAULT_ROOT));
    rerender({ root: '/w/proj-a', seq: 1 });
    await waitFor(() => expect(result.current).toBe('/w/proj-a'));
    rerender({ root: undefined, seq: 2 });
    await waitFor(() => expect(result.current).toBe(DEFAULT_ROOT));
    expect(localStorage.getItem('sx-welcome:project')).toBe('');
  });

  it('同一项目重复「+」(seq 递增)幂等保持;显式新对话回默认', async () => {
    const { result, rerender } = renderHook(({ root, seq }: { root: string | undefined; seq: number }) => useHarness(root, seq), {
      initialProps: { root: '/w/proj-a' as string | undefined, seq: 1 },
    });
    await waitFor(() => expect(result.current).toBe('/w/proj-a'));
    rerender({ root: undefined, seq: 2 });
    await waitFor(() => expect(result.current).toBe(DEFAULT_ROOT));
    await act(async () => rerender({ root: '/w/proj-a', seq: 3 }));
    await waitFor(() => expect(result.current).toBe('/w/proj-a'));
  });

  it('显式新对话首挂(行表未到位)先落哨兵,回源后归位默认锚根', async () => {
    localStorage.setItem('sx-welcome:project', '/w/proj-a');
    const { result } = renderHook(() => useHarness(undefined, 1, '/w/proj-a'));
    await waitFor(() => expect(result.current).toBe(DEFAULT_ROOT));
    expect(localStorage.getItem('sx-welcome:project')).toBe('');
  });

  it('挂载恢复仍在册的持久化项目(切会话/重开不强制回默认)', async () => {
    localStorage.setItem('sx-welcome:project', '/w/proj-a');
    const { result } = renderHook(() => useHarness(undefined, 0, '/w/proj-a'));
    await waitFor(() => expect(result.current).toBe('/w/proj-a'));
  });

  it('挂载恢复的持久化项目已注销 → 回默认(不留幽灵选择)', async () => {
    const { result } = renderHook(({ root, seq, init }: { root: string | undefined; seq: number; init: string }) => useHarness(root, seq, init), {
      initialProps: { root: undefined as string | undefined, seq: 0, init: '/w/gone' },
    });
    await waitFor(() => expect(result.current).toBe(DEFAULT_ROOT));
  });
});
