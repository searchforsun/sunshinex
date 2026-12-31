import { afterEach, describe, expect, it, vi } from 'vitest';
import { configure, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { McpAppHost } from './McpAppHost';
import type { Connection } from '../../connection-api';
import { setLanguage } from '../../i18n';
import { ToolEntryView } from '../../pages/chat/ToolEntry';
import type { ChatEntry } from '../../chat-reducer';

configure({ asyncUtilTimeout: 5000 });
setLanguage('en');

class FakeFrameWindow {
  posted: Array<{ message: unknown; targetOrigin: string }> = [];
  postMessage(message: unknown, targetOrigin: string): void {
    this.posted.push({ message, targetOrigin });
  }
}

function makeConn(over: Partial<Connection> = {}): Connection {
  return {
    mcpUi: vi.fn(async () => ({
      uri: 'ui://demo/app.html',
      mimeType: 'text/html;profile=mcp-app',
      html: '<html><body><script>window.__app=1</script></body></html>',
      csp: { resourceDomains: ['https://cdn.example.com'], connectDomains: ['https://api.example.com'] },
      sandboxOrigin: 'http://127.0.0.1:45123',
      preferredSize: { height: 420 },
    })),
    mcpSandboxConfig: vi.fn(async () => ({ origin: 'http://127.0.0.1:45123' })),
    mcpUiToolCall: vi.fn(async () => ({ ok: true, result: { content: [{ type: 'text', text: 'tool-ok' }] } })),
    sessionSubmit: vi.fn(async () => ({})),
    sessionSteer: vi.fn(async () => {}),
    ...over,
  } as unknown as Connection;
}

const baseProps = {
  server: 'srv',
  resourceUri: 'ui://demo/app.html',
  sessionId: 'sess-1',
  toolInput: { q: 'hello' },
  toolResult: { text: 'RESULT_TEXT', ok: true },
};

function viewMessages(fake: FakeFrameWindow): unknown[] {
  return fake.posted
    .map((p) => p.message as { __sx?: string; type?: string; message?: unknown })
    .filter((m) => m.__sx === 'mcp-proxy-host' && m.type === 'message')
    .map((m) => m.message);
}

function dispatchView(fake: FakeFrameWindow, nonce: string, message: unknown): void {
  window.dispatchEvent(new MessageEvent('message', {
    source: fake as unknown as Window,
    data: { __sx: 'mcp-proxy', nonce, message: { __sx: 'mcp-view', message } },
  }));
}

afterEach(() => {
  localStorage.removeItem('sunshinex.developer-mode');
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('McpAppHost', () => {
  it('renders sandboxed proxy iframe, injects CSP, performs handshake and proxies requests', async () => {
    const conn = makeConn();
    const onSubmitMessage = vi.fn(async () => {});
    const openSpy = vi.fn();
    vi.stubGlobal('open', openSpy);
    const { container } = render(<McpAppHost {...baseProps} conn={conn} onSubmitMessage={onSubmitMessage} />);
    await waitFor(() => expect(container.querySelector('iframe')).not.toBeNull());
    const iframe = container.querySelector('iframe') as HTMLIFrameElement;
    expect(iframe.getAttribute('sandbox')).toBe('allow-scripts');
    expect(iframe.getAttribute('referrerpolicy')).toBe('no-referrer');
    expect(iframe.src).toMatch(/^http:\/\/127\.0\.0\.1:45123\/sandbox-proxy\.html\?nonce=/);

    const fake = new FakeFrameWindow();
    Object.defineProperty(iframe, 'contentWindow', { value: fake, configurable: true });
    fireEvent.load(iframe);
    await waitFor(() => expect(fake.posted.length).toBeGreaterThan(0));
    const init = fake.posted[0]!.message as { __sx: string; type: string; nonce: string; html: string; csp: string };
    expect(init.__sx).toBe('mcp-proxy-host');
    expect(init.type).toBe('init');
    expect(fake.posted[0]!.targetOrigin).toBe('http://127.0.0.1:45123');
    expect(init.html).toContain('window.__app=1');
    expect(init.csp).toContain("default-src 'none'");
    expect(init.csp).toContain('https://cdn.example.com');
    expect(init.csp).toContain('https://api.example.com');
    const nonce = init.nonce;
    expect(nonce).not.toBe('');

    dispatchView(fake, nonce, { __sx: 'mcp-proxy-ready' });
    dispatchView(fake, nonce, { jsonrpc: '2.0', id: 1, method: 'ui/initialize', params: { protocolVersion: '2026-01-26' } });
    await waitFor(() => expect(viewMessages(fake).some((m) => (m as { id?: number }).id === 1)).toBe(true));
    const initResp = viewMessages(fake).find((m) => (m as { id?: number }).id === 1) as { result: { protocolVersion: string } };
    expect(initResp.result.protocolVersion).toBe('2026-01-26');

    dispatchView(fake, nonce, { jsonrpc: '2.0', method: 'ui/notifications/initialized' });
    await waitFor(() => expect(viewMessages(fake).some((m) => (m as { method?: string }).method === 'ui/notifications/tool-result')).toBe(true));
    const notes = viewMessages(fake).filter((m) => (m as { method?: string }).method?.startsWith('ui/notifications/')) as Array<{ method: string; params: Record<string, unknown> }>;
    expect(notes.find((n) => n.method === 'ui/notifications/tool-input')?.params).toEqual({ arguments: { q: 'hello' } });
    expect(notes.find((n) => n.method === 'ui/notifications/tool-result')?.params).toMatchObject({ content: [{ type: 'text', text: 'RESULT_TEXT' }] });

    dispatchView(fake, nonce, { jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'do', arguments: { x: 1 } } });
    await waitFor(() => expect(viewMessages(fake).some((m) => (m as { id?: number }).id === 2)).toBe(true));
    expect(conn.mcpUiToolCall).toHaveBeenCalledWith('sess-1', 'srv', 'do', { x: 1 });
    expect(viewMessages(fake).find((m) => (m as { id?: number }).id === 2)).toMatchObject({ result: { content: [{ type: 'text', text: 'tool-ok' }] } });

    dispatchView(fake, nonce, { jsonrpc: '2.0', id: 3, method: 'ui/message', params: { role: 'user', content: [{ type: 'text', text: 'send this' }] } });
    await waitFor(() => expect(onSubmitMessage).toHaveBeenCalledWith('send this'));
    expect(viewMessages(fake).find((m) => (m as { id?: number }).id === 3)).toMatchObject({ result: {} });

    dispatchView(fake, nonce, { jsonrpc: '2.0', id: 4, method: 'ui/open-link', params: { url: 'javascript:alert(1)' } });
    await waitFor(() => expect(viewMessages(fake).some((m) => (m as { id?: number }).id === 4)).toBe(true));
    expect(viewMessages(fake).find((m) => (m as { id?: number }).id === 4)).toMatchObject({ error: { code: -32602 } });
    expect(openSpy).not.toHaveBeenCalled();
    dispatchView(fake, nonce, { jsonrpc: '2.0', id: 5, method: 'ui/open-link', params: { url: 'https://example.com/a' } });
    await waitFor(() => expect(openSpy).toHaveBeenCalledWith('https://example.com/a', '_blank', 'noopener,noreferrer'));

    dispatchView(fake, nonce, { jsonrpc: '2.0', id: 6, method: 'ui/update-model-context', params: {} });
    await waitFor(() => expect(viewMessages(fake).some((m) => (m as { id?: number }).id === 6)).toBe(true));
    expect(viewMessages(fake).find((m) => (m as { id?: number }).id === 6)).toMatchObject({ error: { code: -32601 } });
    dispatchView(fake, nonce, { jsonrpc: '2.0', id: 7, method: 'no/such', params: {} });
    await waitFor(() => expect(viewMessages(fake).some((m) => (m as { id?: number }).id === 7)).toBe(true));
    expect(viewMessages(fake).find((m) => (m as { id?: number }).id === 7)).toMatchObject({ error: { code: -32601 } });

    dispatchView(fake, nonce, { jsonrpc: '2.0', id: 8, method: 'resources/read', params: { uri: 'ui://demo/other.html' } });
    await waitFor(() => expect(viewMessages(fake).some((m) => (m as { id?: number }).id === 8)).toBe(true));
    expect(conn.mcpUi).toHaveBeenCalledWith('sess-1', 'srv', 'ui://demo/other.html');
  });

  it('falls back to a text-error strip when resource loading fails or proxy is unavailable', async () => {
    const conn = makeConn({ mcpUi: vi.fn(async () => { throw new Error('resource unavailable'); }) });
    render(<McpAppHost {...baseProps} conn={conn} />);
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('Interactive app failed to load');
    expect(alert.textContent).toContain('resource unavailable');
    expect(alert.textContent).toContain('text result');
  });

  it('ToolEntryView mounts McpAppHost when tool entry carries ui metadata', async () => {
    localStorage.setItem('sunshinex.developer-mode', '1');
    const conn = makeConn({ mcpUi: vi.fn(async () => { throw new Error('no ui resource'); }) });
    const entry: ChatEntry = {
      key: 'k1',
      kind: 'tool',
      md: '',
      name: 'mcp__srv__open',
      input: {},
      result: { text: 'plain tool result', ok: true },
      ui: { server: 'srv', resourceUri: 'ui://demo/app.html' },
    };
    render(<ToolEntryView entry={entry} conn={conn} sessionId="s1" />);
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('Interactive app failed to load');
    expect(screen.getByText(/plain tool result/)).toBeDefined();
  });
});
