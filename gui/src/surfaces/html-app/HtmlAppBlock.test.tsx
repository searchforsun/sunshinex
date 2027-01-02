import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { HtmlAppBlock } from './HtmlAppBlock';
import { registerHtmlAppBlock } from './register';
import { MdBlockDraftContext, MdBlockScopeContext, resolveBlockRenderer } from '../../pages/chat/md-blocks';
import { setLanguage } from '../../i18n';
import type { MdBlockScope } from '../../pages/chat/md-blocks';

vi.mock('./HtmlAppHost', () => ({
  HtmlAppHost: (props: { html: string; draft: boolean; conn?: unknown; onSubmitMessage?: (text: string) => Promise<void>; onFallbackChange?: (fallback: boolean) => void; onZoomWheel?: (deltaY: number, fx: number, fy: number) => void; zoom?: number; zoomAnchor?: { factor: number; fx: number; fy: number }; fill?: boolean }) => (
    <div
      data-testid="host"
      data-html={props.html}
      data-draft={String(props.draft)}
      data-zoom={props.zoom === undefined ? '' : String(props.zoom)}
      data-zoom-anchor={props.zoomAnchor === undefined ? '' : JSON.stringify(props.zoomAnchor)}
      data-fill={String(props.fill === true)}
    >
      <button type="button" data-testid="fake-send" onClick={() => void props.onSubmitMessage?.('from page')}>send</button>
      <button type="button" data-testid="fake-fallback" onClick={() => props.onFallbackChange?.(true)}>fallback</button>
      <button type="button" data-testid="fake-zoom-wheel" onClick={() => props.onZoomWheel?.(-120, 0.25, 0.75)}>wheel</button>
    </div>
  ),
}));

vi.mock('../../pages/chat/md-render', () => ({
  CodeBlock: ({ code, lang, bare }: { code: string; lang?: string; bare?: boolean }) => (
    <pre data-testid="source-code" data-lang={lang} data-bare={String(bare === true)}>{code}</pre>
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
  it('renders an icon actions row above the card (table-actions pattern), preview by default, single toggle to bare source', () => {
    const { container } = renderBlock('<h1>Hello</h1>');
    // 操作行在卡面外（卡面上方兄弟行，复用 md 表格操作行几何;无语言标签——图标即全部操作面）
    expect(screen.getByRole('button', { name: 'Source' })).toBeDefined(); // 图标钮:aria-label=目标视图
    expect(screen.getByRole('button', { name: 'Copy' })).toBeDefined();
    expect(container.querySelector('.sx-html-app-head')).toBeNull(); // 卡内头栏退役
    expect(container.querySelector('[data-testid="host"]')?.getAttribute('data-html')).toBe('<h1>Hello</h1>');
    // 切源码：host 卸载，CodeBlock 以 bare 挂载（宿主操作行是唯一按钮面——源码 chrome 不重复）
    fireEvent.click(screen.getByRole('button', { name: 'Source' }));
    expect(container.querySelector('[data-testid="host"]')).toBeNull();
    const source = screen.getByTestId('source-code');
    expect(source.textContent).toBe('<h1>Hello</h1>');
    expect(source.getAttribute('data-bare')).toBe('true');
    expect(screen.queryByRole('button', { name: 'preview code' })).toBeNull(); // 无重复头栏按钮
    // 切回预览：图标翻转（目标视图=预览）
    fireEvent.click(screen.getByRole('button', { name: 'Preview' }));
    expect(container.querySelector('[data-testid="host"]')).not.toBeNull();
  });

  it('trailing-throttles draft preview updates and flushes immediately on final state', () => {
    vi.useFakeTimers();
    const { container, rerender } = renderBlock('<div>a', true);
    const host = () => container.querySelector('[data-testid="host"]');
    const rerenderBlock = (code: string, isDraft: boolean) => rerender(
      <MdBlockScopeContext.Provider value={{ entryKey: 'k1' }}>
        <MdBlockDraftContext.Provider value={isDraft}>
          <HtmlAppBlock info={{ lang: 'html-app', code }} draft={isDraft} blockKey="b1" />
        </MdBlockDraftContext.Provider>
      </MdBlockScopeContext.Provider>,
    );

    // mount：首个草稿分片立即上屏
    expect(host()?.getAttribute('data-draft')).toBe('true');
    expect(host()?.getAttribute('data-html')).toBe('<div>a');

    // 窗口未决期间的新代码：仍显示旧值，且窗口不被重排——把变更放在 t=50ms 才可观察这一点，
    // 若实现是 debounce，刷新点会被推到 t=250ms，下方 t=200ms 的断言将失败
    act(() => { vi.advanceTimersByTime(50); });
    rerenderBlock('<div>ab', true);
    expect(host()?.getAttribute('data-html')).toBe('<div>a');
    act(() => { vi.advanceTimersByTime(150); });
    expect(host()?.getAttribute('data-html')).toBe('<div>ab');

    // 刷新后的下一个变更开启新窗口
    rerenderBlock('<div>abc', true);
    expect(host()?.getAttribute('data-html')).toBe('<div>ab');
    act(() => { vi.advanceTimersByTime(200); });
    expect(host()?.getAttribute('data-html')).toBe('<div>abc');

    // 终态：同步刷新，不等窗口
    rerenderBlock('<div>final</div>', false);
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

  it('hides the actions row when the host falls back to error+source (no duplicate chrome)', () => {
    renderBlock('<p>x</p>', false, { conn: { mcpSandboxConfig: vi.fn() } as never });
    expect(screen.getByRole('button', { name: 'Source' })).toBeDefined();
    fireEvent.click(screen.getByTestId('fake-fallback'));
    expect(screen.queryByRole('button', { name: 'Source' })).toBeNull(); // 操作行整行隐藏
    expect(screen.queryByRole('button', { name: 'Copy' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Zoom preview' })).toBeNull();
    expect(screen.getByTestId('host')).toBeDefined(); // 回退态(错误条+源码)由宿主承载
  });

  it('zoom opens the fullscreen lightbox (reload/zoom/close buttons, fill host); Esc closes', () => {
    const { container } = renderBlock('<p>zoom me</p>', false, { conn: { mcpSandboxConfig: vi.fn() } as never });
    expect(screen.getByRole('button', { name: 'Zoom preview' })).toBeDefined();
    // 源码视图无放大钮（放大的是渲染页）
    fireEvent.click(screen.getByRole('button', { name: 'Source' }));
    expect(screen.queryByRole('button', { name: 'Zoom preview' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Preview' }));
    fireEvent.click(screen.getByRole('button', { name: 'Zoom preview' }));
    const lightbox = screen.getByRole('dialog', { name: 'Zoom preview' });
    expect(lightbox).toBeDefined();
    const zoomHostEl = lightbox.querySelector('[data-testid="host"]');
    expect(zoomHostEl?.getAttribute('data-html')).toBe('<p>zoom me</p>');
    // 浏览器式按钮在座
    expect(screen.getByRole('button', { name: 'Reload' })).toBeDefined();
    expect(screen.getByRole('button', { name: 'Zoom in' })).toBeDefined();
    expect(screen.getByRole('button', { name: 'Zoom out' })).toBeDefined();
    expect(screen.getByRole('button', { name: 'Reset view' })).toBeDefined();
    expect(lightbox.querySelector('.sx-html-app-lightbox-zoom')?.textContent).toBe('100%');
    expect(lightbox.querySelector('[data-testid="host"]')?.getAttribute('data-zoom')).toBe('1');
    expect(lightbox.querySelector('[data-testid="host"]')?.getAttribute('data-zoom-anchor')).toBe('');
    // iframe 内 Ctrl/⌘+滚轮经 Host 转发：绕指针（归一化坐标）步进缩放并下发锚点补偿
    const zoomHost = () => lightbox.querySelector('[data-testid="host"]');
    fireEvent.click(lightbox.querySelector('[data-testid="fake-zoom-wheel"]') as HTMLElement);
    expect(lightbox.querySelector('.sx-html-app-lightbox-zoom')?.textContent).toBe('120%');
    expect(zoomHost()?.getAttribute('data-zoom')).toBe('1.2');
    expect(JSON.parse(zoomHost()?.getAttribute('data-zoom-anchor') ?? '{}')).toEqual({ factor: 1.2, fx: 0.25, fy: 0.75 });
    // 重新读取：锚点清空（新页面从滚动零点起算），比例保留
    fireEvent.click(screen.getByRole('button', { name: 'Reload' }));
    expect(zoomHost()?.getAttribute('data-zoom')).toBe('1.2');
    expect(zoomHost()?.getAttribute('data-zoom-anchor')).toBe('');
    // 关闭：内联预览不受影响
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(screen.queryByRole('dialog', { name: 'Zoom preview' })).toBeNull();
    expect(container.querySelector('[data-testid="host"]')).not.toBeNull();
  });

  it('registers only html-app fences and leaves ordinary html code blocks alone', () => {
    registerHtmlAppBlock();
    expect(resolveBlockRenderer({ lang: 'html-app', code: '' })?.id).toBe('html-app');
    expect(resolveBlockRenderer({ lang: 'HTML-APP', code: '' })?.id).toBe('html-app');
    expect(resolveBlockRenderer({ lang: 'html', code: '' })).toBeUndefined();
  });
});
