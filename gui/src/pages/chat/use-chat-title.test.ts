import { renderHook } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { useChatTitle } from './use-chat-title';
import type { Connection } from '../../connection';

describe('useChatTitle commitTitle 引用稳定(ChatTopbar memo 判等面)', () => {
  it('宿主重渲染(打字帧)不换 commitTitle 身份,顶栏 memo 不被击穿', () => {
    const conn = {} as Connection;
    const { result, rerender } = renderHook(
      ({ entries }) => useChatTitle({ conn, sessionId: 's-stable-title', fixedTitle: 'Fixed', entries }),
      { initialProps: { entries: [] as [] } },
    );
    const first = result.current.commitTitle;
    rerender({ entries: [] });
    expect(result.current.commitTitle).toBe(first);
  });
});
