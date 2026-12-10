import { test, expect, describe, beforeEach, afterEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import { useChatComposerSide } from './use-chat-composer-side';
import { setMainRevealHandler } from '../../main-reveal';

/** 2026-12-10 用户裁定「侧栏中文件/浏览器/终端添加到主对话时自动打开主对话」:
 *  main 目标 insert-ref 广播 → revealMain 唤起([|] 覆盖态主区不可见,插入否则静默);
 *  side 目标广播不唤起(右栏页签恒可见)。 */

function harness(target: 'main' | 'side') {
  const pickRel = new Map<string, string>();
  const refContents = new Map<string, string>();
  const inputRef = { current: document.createElement('textarea') };
  document.body.appendChild(inputRef.current);
  let input = '';
  const setInput = (updater: unknown): void => {
    input = typeof updater === 'function' ? (updater as (p: string) => string)(input) : String(updater);
    inputRef.current.value = input;
  };
  const hook = renderHook(() =>
    useChatComposerSide({
      pickRelRef: { current: pickRel },
      refContents: { current: refContents },
      inputRef,
      setInput: setInput as never,
      input: '',
      resolveFileRef: () => undefined,
      target,
    }),
  );
  return { hook, input: () => input, inputRef };
}

describe('insert-ref 主区唤起(2026-12-10)', () => {
  let revealed = 0;
  beforeEach(() => {
    revealed = 0;
    setMainRevealHandler(() => { revealed += 1; });
  });
  afterEach(() => {
    setMainRevealHandler(null);
    document.body.innerHTML = '';
  });

  test('main 目标广播插入 → revealMain 调用 + token 落输入框', async () => {
    const h = harness('main');
    act(() => {
      window.dispatchEvent(new CustomEvent('sunshinex:insert-ref', { detail: { text: '@a.md:L1-L2', rel: 'src/a.md' } }));
    });
    expect(revealed).toBe(1);
    expect(h.input()).toContain('@a.md:L1-L2');
    h.hook.unmount();
  });

  test('main 目标 ref 片段广播 → 同样唤起', () => {
    const h = harness('main');
    act(() => {
      window.dispatchEvent(new CustomEvent('sunshinex:insert-ref', { detail: { kind: 'ref', token: '⟦ 片段 ⟧', content: 'x' } }));
    });
    expect(revealed).toBe(1);
    expect(h.input()).toContain('⟦ 片段 ⟧');
    h.hook.unmount();
  });

  test('side 目标广播不唤起(右栏页签恒可见)', () => {
    const h = harness('side');
    act(() => {
      window.dispatchEvent(new CustomEvent('sunshinex:insert-ref', { detail: { text: '@a.md:L1', target: 'side', sideId: 's1' } }));
    });
    expect(revealed).toBe(0);
    h.hook.unmount();
  });

  test('main 目标广播但 token 内容缺失 → 不唤起(空派发零副作用)', () => {
    const h = harness('main');
    act(() => {
      window.dispatchEvent(new CustomEvent('sunshinex:insert-ref', { detail: { rel: 'src/a.md' } }));
    });
    expect(revealed).toBe(0);
    h.hook.unmount();
  });
});
