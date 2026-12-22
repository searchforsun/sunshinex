import { describe, it, expect } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { useOpError } from './use-op-error';

/** GUI-STYLE 铁律 9(提示色四档):底部操作 toast 的错误走 sx-toast-err 红档,正向提示保持默认色。 */
describe('useOpError tone', () => {
  it('showOpError 置 err 档;showOpMessage 保持 info 档', () => {
    const { result } = renderHook(() => useOpError());
    expect(result.current.opErrorTone).toBe('info');
    act(() => result.current.showOpError(new Error('boom')));
    expect(result.current.opError).toBe('boom');
    expect(result.current.opErrorTone).toBe('err');
    act(() => result.current.showOpMessage('done'));
    expect(result.current.opError).toBe('done');
    expect(result.current.opErrorTone).toBe('info');
  });
});
