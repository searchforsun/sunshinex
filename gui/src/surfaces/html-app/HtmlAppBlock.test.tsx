import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { HtmlAppBlock } from './HtmlAppBlock';
import { registerHtmlAppBlock } from './register';
import { MdBlockDraftContext, MdBlockScopeContext, resolveBlockRenderer } from '../../pages/chat/md-blocks';
import { setLanguage } from '../../i18n';
import type { MdBlockScope } from '../../pages/chat/md-blocks';

vi.mock('./HtmlAppHost', () => ({
  HtmlAppHost: (props: { html: string; draft: boolean; conn?: unknown; onSubmitMessage?: (text: string) => Promise<void> }) => (
    <div data-testid="host" data-html={props.html} data-draft={String(props.draft)}>
      <button type="button" data-testid="fake-send" onClick={() => void props.onSubmitMessage?.('from page')}>send</button>
    </div>
  ),
}));

vi.mock('../../pages/chat/md-render', () => ({
  CodeBlock: ({ code, lang }: { code: string; lang?: string }) => (
    <pre data-testid="source-code" data-lang={lang}>{code}</pre>
  ),
}));

setLanguage('en');

function renderBlock(code: string, draft = false, scope: Partial<MdBlockScope> = {}) {
  return render(
    <MdBlockScopeContext.Provider value={{ entryKey: 'k1', ...scope }}>
      <MdBlockDraftContext.Provider value={draft}>
        <HtmlAppBlock info={{ lang: 'html-app', code }} draft={draft} blockKey="b1" />
      </MdBlockDraftContext.Provider>
    </MdBlockScopeContext.Provider>,
  );
}

afterEach(() => {
  vi.useRealTimers();
});

describe('HtmlAppBlock', () => {
  it('renders GPT-style header, preview by default and toggles source', () => {
    const { container } = renderBlock('<h1>Hello</h1>');
    expect(screen.getByText('HTML')).toBeDefined();
    expect(container.querySelector('[data-testid="host"]')?.getAttribute('data-html')).toBe('<h1>Hello</h1>');
    expect(screen.getByRole('button', { name: 'Preview' }).getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(screen.getByRole('button', { name: 'Source' }));
    expect(container.querySelector('[data-testid="host"]')).toBeNull();
    expect(screen.getByTestId('source-code').textContent).toBe('<h1>Hello</h1>');
    fireEvent.click(screen.getByRole('button', { name: 'Preview' }));
    expect(container.querySelector('[data-testid="host"]')).not.toBeNull();
  });

  it('throttles draft preview updates and flushes immediately on final state', () => {
    vi.useFakeTimers();
    const { container, rerender } = renderBlock('<div>a', true);
    const host = () => container.querySelector('[data-testid="host"]');
    expect(host()?.getAttribute('data-draft')).toBe('true');
    expect(host()?.getAttribute('data-html')).toBe('<div>a');
    rerender(
      <MdBlockScopeContext.Provider value={{ entryKey: 'k1' }}>
        <MdBlockDraftContext.Provider value={true}>
          <HtmlAppBlock info={{ lang: 'html-app', code: '<div>ab' }} draft blockKey="b1" />
        </MdBlockDraftContext.Provider>
      </MdBlockScopeContext.Provider>,
    );
    expect(host()?.getAttribute('data-html')).toBe('<div>a');
    act(() => { vi.advanceTimersByTime(200); });
    expect(host()?.getAttribute('data-html')).toBe('<div>ab');
    rerender(
      <MdBlockScopeContext.Provider value={{ entryKey: 'k1' }}>
        <MdBlockDraftContext.Provider value={false}>
          <HtmlAppBlock info={{ lang: 'html-app', code: '<div>final</div>' }} draft={false} blockKey="b1" />
        </MdBlockDraftContext.Provider>
      </MdBlockScopeContext.Provider>,
    );
    expect(host()?.getAttribute('data-draft')).toBe('false');
    expect(host()?.getAttribute('data-html')).toBe('<div>final</div>');
  });

  it('forwards scope conn and onSubmitPlain to the host', () => {
    const submit = vi.fn(async () => {});
    const conn = { mcpSandboxConfig: vi.fn() } as never;
    renderBlock('<p>x</p>', false, { conn, onSubmitPlain: submit });
    fireEvent.click(screen.getByTestId('fake-send'));
    expect(submit).toHaveBeenCalledWith('from page');
  });

  it('registers only html-app fences and leaves ordinary html code blocks alone', () => {
    registerHtmlAppBlock();
    expect(resolveBlockRenderer({ lang: 'html-app', code: '' })?.id).toBe('html-app');
    expect(resolveBlockRenderer({ lang: 'HTML-APP', code: '' })?.id).toBe('html-app');
    expect(resolveBlockRenderer({ lang: 'html', code: '' })).toBeUndefined();
  });
});
