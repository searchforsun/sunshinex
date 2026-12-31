import { describe, expect, it } from 'vitest';
import { registerBlockRenderer, resolveBlockRenderer } from './md-blocks';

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
});
