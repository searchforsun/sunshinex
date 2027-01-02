import { afterEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { HtmlAppHost } from './HtmlAppHost';
import { setLanguage } from '../../i18n';
import type { Connection } from '../../connection-api';
import { HTML_APP_MAX_BYTES, HTML_APP_MAX_MESSAGE } from './html-runtime';

vi.mock('../../pages/chat/md-render', () => ({
  CodeBlock: ({ code, lang }: { code: string; lang?: string }) => (
    <pre data-testid="code-fallback" data-lang={lang}>{code}</pre>
  ),
}));

setLanguage('en');

class FakeFrameWindow {
  posted: Array<{ message: unknown; targetOrigin: string }> = [];
  postMessage(message: unknown, targetOrigin: string): void {
    this.posted.push({ message, targetOrigin });
  }
}

function makeConn(origin = 'http://127.0.0.1:45123'): Connection {
  return {
    mcpSandboxConfig: vi.fn(async () => ({ origin })),
  } as unknown as Connection;
}

function dispatchView(fake: FakeFrameWindow, nonce: string, envelope: unknown): void {
  window.dispatchEvent(new MessageEvent('message', {
    source: fake as unknown as Window,
    data: { __sx: 'mcp-proxy', nonce, message: { __sx: 'mcp-view', message: envelope } },
  }));
}

async function mountHost(overrides: Partial<{ html: string; draft: boolean; conn?: Connection; onSubmitMessage?: (text: string) => Promise<void>; sandboxOriginOverride?: string; onZoomWheel?: (deltaY: number, x: number, y: number) => void; fill?: boolean; zoom?: number }> = {}) {
  const props = {
    html: overrides.html ?? '<div id="app">hi</div>',
    draft: overrides.draft ?? false,
    conn: overrides.conn ?? makeConn(),
    onSubmitMessage: overrides.onSubmitMessage ?? vi.fn(async () => {}),
    ...(overrides.sandboxOriginOverride !== undefined ? { sandboxOriginOverride: overrides.sandboxOriginOverride } : {}),
    ...(overrides.onZoomWheel !== undefined ? { onZoomWheel: overrides.onZoomWheel } : {}),
    ...(overrides.fill !== undefined ? { fill: overrides.fill } : {}),
    ...(overrides.zoom !== undefined ? { zoom: overrides.zoom } : {}),
  };
  const view = render(<HtmlAppHost {...props} />);
  await waitFor(() => expect(view.container.querySelector('iframe')).not.toBeNull());
  const iframe = view.container.querySelector('iframe') as HTMLIFrameElement;
  const fake = new FakeFrameWindow();
  Object.defineProperty(iframe, 'contentWindow', { value: fake, configurable: true });
  fireEvent.load(iframe);
  await waitFor(() => expect(fake.posted.length).toBeGreaterThan(0));
  const init = fake.posted[0]!.message as { __sx: string; type: string; nonce: string; html: string; csp: string };
  return { view, iframe, fake, init, props };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('HtmlAppHost sandbox', () => {
  it('renders the cross-origin proxy iframe and sends a CSP + prelude document', async () => {
    const { iframe, fake, init } = await mountHost();
    expect(iframe.getAttribute('sandbox')).toBe('allow-scripts allow-same-origin');
    expect(iframe.getAttribute('referrerpolicy')).toBe('no-referrer');
    expect(iframe.src).toBe('http://127.0.0.1:45123/sandbox-proxy.html');
    expect(init.__sx).toBe('mcp-proxy-host');
    expect(init.type).toBe('init');
    expect(init.csp).toBe('');
    expect(fake.posted[0]!.targetOrigin).toBe('http://127.0.0.1:45123');
    expect(init.html.startsWith('<meta http-equiv="Content-Security-Policy"')).toBe(true);
    expect(init.html).toContain('sunshinexHtmlApp');
    expect(init.html).toContain('hi');
  });

  it('re-inits the inner preview when html changes', async () => {
    const submitting = vi.fn(async () => {});
    const conn = makeConn();
    const { view, fake, init } = await mountHost({ onSubmitMessage: submitting, conn });
    const nonce = init.nonce;
    expect(fake.posted).toHaveLength(1);
    view.rerender(<HtmlAppHost html={'<div id="app">updated</div>'} draft={false} conn={conn} onSubmitMessage={submitting} />);
    await waitFor(() => expect(fake.posted.length).toBeGreaterThanOrEqual(2));
    const next = fake.posted[fake.posted.length - 1]!.message as { html: string; nonce: string };
    expect(next.nonce).toBe(nonce);
    expect(next.html).toContain('updated');
  });

  it('shows a source fallback when sandbox origin is unavailable or html is too large', async () => {
    const conn = { mcpSandboxConfig: vi.fn(async () => ({ origin: '' })) } as unknown as Connection;
    const onFallbackChange = vi.fn();
    const first = render(<HtmlAppHost html="<p>x</p>" draft={false} conn={conn} onFallbackChange={onFallbackChange} />);
    expect(await screen.findByRole('alert')).toBeDefined();
    expect(first.container.querySelector('iframe')).toBeNull();
    expect(screen.getByTestId('code-fallback').textContent).toBe('<p>x</p>');
    expect(onFallbackChange).toHaveBeenLastCalledWith(true); // 回退态上报宿主块隐藏操作行

    const huge = 'a'.repeat(HTML_APP_MAX_BYTES + 1);
    const second = render(<HtmlAppHost html={huge} draft={false} conn={makeConn()} />);
    expect(await screen.findByText(/too large/i)).toBeDefined();
    expect(second.container.querySelector('iframe')).toBeNull();
  });
});

describe('HtmlAppHost bridge and confirmation', () => {
  it('requires host confirmation before submitting a message', async () => {
    const onSubmit = vi.fn(async () => {});
    const { fake, init } = await mountHost({ onSubmitMessage: onSubmit });
    dispatchView(fake, init.nonce, { type: 'sx-html-app', method: 'send-message', params: { text: 'hello account' } });
    const dialog = await screen.findByRole('dialog', { name: 'Send message from interactive page?' });
    expect(dialog.textContent).toContain('hello account');
    expect(onSubmit).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    await waitFor(() => expect(onSubmit).toHaveBeenCalledWith('hello account'));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('cancels without submitting and ignores messages during draft', async () => {
    const onSubmit = vi.fn(async () => {});
    const { fake, init } = await mountHost({ draft: true, onSubmitMessage: onSubmit });
    dispatchView(fake, init.nonce, { type: 'sx-html-app', method: 'send-message', params: { text: 'draft click' } });
    expect(screen.queryByRole('dialog')).toBeNull();
    const finalView = render(<HtmlAppHost html="<p>ready</p>" draft={false} conn={makeConn()} onSubmitMessage={onSubmit} />);
    await waitFor(() => expect(finalView.container.querySelector('iframe')).not.toBeNull());
    const iframe = finalView.container.querySelector('iframe') as HTMLIFrameElement;
    const fake2 = new FakeFrameWindow();
    Object.defineProperty(iframe, 'contentWindow', { value: fake2, configurable: true });
    fireEvent.load(iframe);
    await waitFor(() => expect(fake2.posted.length).toBeGreaterThan(0));
    const init2 = fake2.posted[0]!.message as { nonce: string };
    dispatchView(fake2, init2.nonce, { type: 'sx-html-app', method: 'send-message', params: { text: 'cancel me' } });
    await screen.findByRole('dialog');
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it('rejects empty/too-long messages and ignores spoofed/unknown envelopes', async () => {
    const { fake, init } = await mountHost();
    dispatchView(fake, 'wrong-nonce', { type: 'sx-html-app', method: 'send-message', params: { text: 'spoof' } });
    dispatchView(fake, init.nonce, { type: 'sx-html-app', method: 'tools/call', params: {} });
    expect(screen.queryByRole('dialog')).toBeNull();
    dispatchView(fake, init.nonce, { type: 'sx-html-app', method: 'send-message', params: { text: '   ' } });
    expect(await screen.findByText('Message must not be empty.')).toBeDefined();
    dispatchView(fake, init.nonce, { type: 'sx-html-app', method: 'send-message', params: { text: 'x'.repeat(HTML_APP_MAX_MESSAGE + 1) } });
    expect(await screen.findByText(new RegExp(`max ${HTML_APP_MAX_MESSAGE}`))).toBeDefined();
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('relays iframe ctrl+wheel zoom to onZoomWheel with iframe coords', async () => {
    const onZoomWheel = vi.fn();
    const { fake, init } = await mountHost({ onZoomWheel });
    dispatchView(fake, init.nonce, { type: 'sx-html-app', method: 'zoom-wheel', params: { deltaY: -120, x: 30, y: 40 } });
    expect(onZoomWheel).toHaveBeenCalledWith(-120, 30, 40);
  });

  it('reports raw page height to iframe height (display surface decides scaling) and shows final runtime errors only', async () => {
    const { view, fake, init } = await mountHost();
    dispatchView(fake, init.nonce, { type: 'sx-html-app', method: 'size-changed', params: { height: 10 } });
    await waitFor(() => expect((view.container.querySelector('iframe') as HTMLIFrameElement).style.height).toBe('120px')); // 120px 下限防病态矮页
    dispatchView(fake, init.nonce, { type: 'sx-html-app', method: 'size-changed', params: { height: 9999 } });
    await waitFor(() => expect((view.container.querySelector('iframe') as HTMLIFrameElement).style.height).toBe('600px')); // 行内视口钳制 600
    dispatchView(fake, init.nonce, { type: 'sx-html-app', method: 'report-error', params: { message: 'boom' } });
    expect(await screen.findByText('Page reported an error: boom')).toBeDefined();
  });

  it('fill mode (lightbox): width 100% with viewport-fill minHeight, iframe fills host, page height unclamped', async () => {
    const { view, fake, init } = await mountHost({ fill: true, zoom: 0.5 });
    const host = view.container.querySelector('.sx-html-app-host') as HTMLElement;
    expect(host.style.width).toBe('100%');
    expect(host.style.minHeight).toBe('200%'); // 100%/zoom——zoom 乘算后恰满视口
    expect((view.container.querySelector('iframe') as HTMLIFrameElement).style.height).toBe('100%');
    dispatchView(fake, init.nonce, { type: 'sx-html-app', method: 'size-changed', params: { height: 9999 } });
    await waitFor(() => expect(host.style.height).toBe('9999px')); // fill 不钳 600：页高于视口由灯箱容器出滚动条
    expect((view.container.querySelector('iframe') as HTMLIFrameElement).style.height).toBe('100%');
  });

  it('keeps the dialog open and shows an error when submission fails', async () => {
    const onSubmit = vi.fn(async () => { throw new Error('nope'); });
    const { fake, init } = await mountHost({ onSubmitMessage: onSubmit });
    dispatchView(fake, init.nonce, { type: 'sx-html-app', method: 'send-message', params: { text: 'fail me' } });
    await screen.findByRole('dialog');
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    expect(await screen.findByText(/Failed to send message: nope/)).toBeDefined();
    expect(screen.getByRole('dialog')).toBeDefined();
  });
});
