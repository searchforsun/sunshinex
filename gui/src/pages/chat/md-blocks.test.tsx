import { describe, expect, it, vi } from 'vitest';
import { lazy } from 'react';
import { render, waitFor } from '@testing-library/react';
import { MdBlockScopeContext, registerBlockRenderer, resolveBlockRenderer } from './md-blocks';
import { mdComponentsPlain, renderMdCached } from './md-render';
import { setLanguage } from '../../i18n';

function TestBlock(): JSX.Element {
  return <div />;
}

describe('MdBlockRenderer registry', () => {
  it('resolves the first matching renderer and returns undefined for unmatched fences', () => {
    registerBlockRenderer({ id: 'test-lang-a', match: (i) => i.lang === 'lang-a', streaming: 'after-close', Component: TestBlock });
    registerBlockRenderer({ id: 'test-lang-b', match: (i) => i.lang === 'lang-b', streaming: 'incremental', Component: TestBlock });
    expect(resolveBlockRenderer({ lang: 'lang-a', code: '' })?.id).toBe('test-lang-a');
    expect(resolveBlockRenderer({ lang: 'lang-b', code: '' })?.id).toBe('test-lang-b');
    expect(resolveBlockRenderer({ lang: 'unknown', code: '' })).toBeUndefined();
  });

  it('rejects duplicate renderer ids', () => {
    registerBlockRenderer({ id: 'test-dup', match: () => false, streaming: 'fade', Component: TestBlock });
    expect(() => registerBlockRenderer({ id: 'test-dup', match: () => false, streaming: 'fade', Component: TestBlock })).toThrow(/duplicate/i);
  });

  it('renders localized error and source fallback when a lazy block chunk fails to load', async () => {
    setLanguage('en');
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
    const RejectingBlock = lazy(() => Promise.reject(new Error('chunk load failed')));
    registerBlockRenderer({ id: 'test-lazy-fail', match: (i) => i.lang === 'lazy-fail', streaming: 'after-close', Component: RejectingBlock });
    const { container } = render(
      <MdBlockScopeContext.Provider value={{ entryKey: 'lazy-fail-entry' }}>
        {renderMdCached('```lazy-fail\nboom-source\n```', mdComponentsPlain)}
      </MdBlockScopeContext.Provider>,
    );
    await waitFor(() => expect(container.querySelector('.sx-md-block-error')).not.toBeNull());
    expect(container.querySelector('.sx-md-block-error')?.textContent).toContain('Unable to load this block.');
    expect(container.querySelector('pre code')?.textContent).toContain('boom-source');
    consoleError.mockRestore();
  });
});
