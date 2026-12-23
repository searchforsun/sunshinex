import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import { act, render } from '@testing-library/react';
import { Files } from './Files';
import type { Connection } from '../connection';

/** 行锚高亮(2026-12-23 用户裁定):点击 #L 文件链接后行高亮一阵子(3s)即自动熄灭,
 *  主动点击文档内容也立即熄灭——不常驻;参考跳转落点 .jump-hl 同款交互。 */
const state = vi.hoisted(() => ({
  decorations: [] as Array<{ range: { startLineNumber: number; endLineNumber: number }; options: { className?: string } }>,
  mouseDown: null as null | (() => void),
  deltaCalls: 0,
}));

vi.mock('monaco-editor', () => ({ editor: { defineTheme: vi.fn(), setTheme: vi.fn() } }));
vi.mock('@monaco-editor/react', async () => {
  const React = await import('react');
  const makeEditor = () => {
    let seq = 0;
    return {
      updateOptions: () => undefined,
      layout: () => undefined,
      getContainerDomNode: () => document.createElement('div'),
      getModel: () => ({ getLineCount: () => 40, getLineMaxColumn: () => 20 }),
      revealLineInCenter: () => undefined,
      setSelection: () => undefined,
      deltaDecorations: (_old: string[], ranges: typeof state.decorations) => {
        state.deltaCalls += 1;
        state.decorations = ranges;
        return ranges.length === 0 ? [] : ranges.map(() => `d${(seq += 1)}`);
      },
      getScrolledVisiblePosition: () => null,
      getDomNode: () => document.createElement('div'),
      onDidChangeCursorSelection: () => ({ dispose: () => undefined }),
      hasTextFocus: () => false,
      getSelection: () => null,
      onDidScrollChange: () => ({ dispose: () => undefined }),
      onDidBlurEditorText: () => ({ dispose: () => undefined }),
      onMouseDown: (cb: () => void) => {
        state.mouseDown = cb;
        return { dispose: () => undefined };
      },
    };
  };
  return {
    loader: { config: vi.fn() },
    Editor: (props: { onMount?: (ed: unknown) => void; value?: string }) => {
      React.useEffect(() => {
        props.onMount?.(makeEditor());
        // eslint-disable-next-line react-hooks/exhaustive-deps -- 同 @monaco-editor/react 挂载一次
      }, []);
      return React.createElement('div', { className: 'mock-monaco-editor' }, props.value);
    },
  };
});

describe('Files 行锚高亮瞬态', () => {
  beforeEach(() => {
    state.decorations = [];
    state.mouseDown = null;
    state.deltaCalls = 0;
  });
  afterEach(() => vi.useRealTimers());

  it('3s 自动熄灭;点击文档内容(mousedown)立即熄灭;重复点击重新高亮', async () => {
    vi.useFakeTimers();
    const conn = { readFile: async () => ({ path: 'a.ts', type: 'file', content: 'line\n'.repeat(30) }) } as unknown as Connection;
    const { rerender } = render(<Files conn={conn} sessionId="s1" initialPath="a.ts" initialLine={10} initialLineEnd={12} lineNonce={1} />);
    const flush = async (): Promise<void> => {
      for (let i = 0; i < 8 && state.decorations.length === 0; i += 1) {
        // eslint-disable-next-line no-await-in-loop
        await act(async () => { await vi.advanceTimersByTimeAsync(0); });
      }
    };
    await flush();
    expect(state.decorations).toHaveLength(1);
    expect(state.decorations[0]!.range.startLineNumber).toBe(10);
    expect(state.decorations[0]!.range.endLineNumber).toBe(12);
    expect(state.decorations[0]!.options.className).toBe('files-line-focus');

    // 3s 自熄
    act(() => { vi.advanceTimersByTime(3000); });
    expect(state.decorations).toHaveLength(0);

    // 同链接再点(新 nonce)重新高亮;点击文档内容立即熄灭
    rerender(<Files conn={conn} sessionId="s1" initialPath="a.ts" initialLine={10} initialLineEnd={12} lineNonce={2} />);
    await flush();
    expect(state.decorations).toHaveLength(1);
    expect(state.mouseDown).not.toBeNull();
    act(() => { state.mouseDown?.(); });
    expect(state.decorations).toHaveLength(0);
  });
});
