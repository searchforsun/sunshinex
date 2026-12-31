import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { randomUuid } from '../../../../src/ids';
import { buildMcpAppCsp, MCP_APP_PROTOCOL_VERSION } from '../../../../src/serve/mcp-ui';
import { t } from '../../i18n';
import { openExternalUrl } from '../../ui-util';
import type { Connection } from '../../connection-api';
import type { McpUiPayload, McpUiToolCallResponse } from '../../connection-types';

interface JsonRpcRequest {
  jsonrpc?: unknown;
  id?: unknown;
  method?: unknown;
  params?: unknown;
  result?: unknown;
  error?: unknown;
}

export interface McpAppHostProps {
  server: string;
  resourceUri: string;
  conn: Connection;
  sessionId: string;
  toolInput?: Record<string, unknown>;
  toolResult?: { text: string; ok: boolean };
  /** ui/message 提交普通用户轮次（Chat submitPlainText 同源；缺省回落 sessionSubmit） */
  onSubmitMessage?: (text: string) => Promise<void>;
  /** 测试注入：覆盖沙箱代理 origin（缺省走 daemon /mcp-ui/sandbox 与 mcp-ui 应答） */
  sandboxOriginOverride?: string;
}

function clampHeight(h: number | undefined): number {
  if (h === undefined || !Number.isFinite(h) || h <= 0) return 360;
  return Math.max(160, Math.min(600, Math.round(h)));
}

function messageTextOf(content: unknown): string {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content
      .map((c) => (typeof c === 'object' && c !== null && typeof (c as { text?: unknown }).text === 'string' ? (c as { text: string }).text : ''))
      .filter((x) => x !== '')
      .join('\n');
  }
  if (typeof content === 'object' && content !== null && typeof (content as { text?: unknown }).text === 'string') {
    return (content as { text: string }).text;
  }
  return '';
}

/** MCP Apps HTML 沙箱宿主：外层 iframe（不同源代理页）→ 内层 srcdoc sandbox=allow-scripts；JSON-RPC 2.0 桥。 */
export function McpAppHost({ server, resourceUri, conn, sessionId, toolInput, toolResult, onSubmitMessage, sandboxOriginOverride }: McpAppHostProps): JSX.Element {
  const [payload, setPayload] = useState<McpUiPayload | undefined>(undefined);
  const [origin, setOrigin] = useState<string | undefined>(undefined);
  const [phase, setPhase] = useState<'loading' | 'ready' | 'error'>('loading');
  const [errorText, setErrorText] = useState('');
  const [height, setHeight] = useState(360);
  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const nonce = useMemo(() => randomUuid(), [payload, origin]);
  const nonceRef = useRef('');
  nonceRef.current = nonce;
  const initializedRef = useRef(false);
  const submittedRef = useRef(false);
  const payloadRef = useRef<McpUiPayload | undefined>(undefined);
  const toolInputRef = useRef(toolInput);
  const toolResultRef = useRef(toolResult);
  const onSubmitRef = useRef(onSubmitMessage);
  const connRef = useRef(conn);
  const sessionIdRef = useRef(sessionId);
  payloadRef.current = payload;
  toolInputRef.current = toolInput;
  toolResultRef.current = toolResult;
  onSubmitRef.current = onSubmitMessage;
  connRef.current = conn;
  sessionIdRef.current = sessionId;

  useEffect(() => {
    let cancelled = false;
    setPhase('loading');
    setErrorText('');
    setPayload(undefined);
    setOrigin(undefined);
    initializedRef.current = false;
    submittedRef.current = false;
    const load = async (): Promise<void> => {
      try {
        if (typeof conn.mcpUi !== 'function') throw new Error('MCP UI is not available in this host');
        const [resource, config] = await Promise.all([
          conn.mcpUi(sessionId, server, resourceUri),
          typeof conn.mcpSandboxConfig === 'function' ? conn.mcpSandboxConfig().catch(() => ({ origin: '' })) : Promise.resolve({ origin: '' }),
        ]);
        if (cancelled) return;
        const sandboxOrigin = sandboxOriginOverride ?? resource.sandboxOrigin ?? config.origin;
        if (sandboxOrigin === '') throw new Error('MCP sandbox origin is unavailable');
        setPayload(resource);
        setOrigin(sandboxOrigin);
        setHeight(clampHeight(resource.preferredSize?.height));
      } catch (err) {
        if (cancelled) return;
        setErrorText(err instanceof Error ? err.message : String(err));
        setPhase('error');
      }
    };
    void load();
    return () => {
      cancelled = true;
    };
  }, [conn, sessionId, server, resourceUri, sandboxOriginOverride]);

  const postViewMessage = useCallback((message: unknown): void => {
    const win = iframeRef.current?.contentWindow;
    if (win === null || win === undefined) return;
    win.postMessage({ __sx: 'mcp-proxy-host', type: 'message', message }, origin ?? '*');
  }, [origin]);

  const reply = useCallback((id: unknown, result: unknown): void => {
    if (id === undefined || id === null) return;
    postViewMessage({ jsonrpc: '2.0', id, result });
  }, [postViewMessage]);

  const replyError = useCallback((id: unknown, code: number, message: string): void => {
    if (id === undefined || id === null) return;
    postViewMessage({ jsonrpc: '2.0', id, error: { code, message } });
  }, [postViewMessage]);

  const handleRequest = useCallback(async (msg: JsonRpcRequest): Promise<void> => {
    const id = msg.id;
    const method = typeof msg.method === 'string' ? msg.method : '';
    const params = typeof msg.params === 'object' && msg.params !== null ? (msg.params as Record<string, unknown>) : {};
    switch (method) {
      case 'ui/initialize':
        reply(id, {
          protocolVersion: MCP_APP_PROTOCOL_VERSION,
          hostInfo: { name: 'Sunshinex', version: '1.0.0' },
          hostCapabilities: {
            tools: {},
            resources: {},
            openLinks: {},
            downloads: {},
            message: {},
          },
          capabilities: { tools: {}, resources: {} },
        });
        return;
      case 'ui/notifications/initialized':
        initializedRef.current = true;
        if (!submittedRef.current && phase !== 'error') {
          submittedRef.current = true;
          postViewMessage({ jsonrpc: '2.0', method: 'ui/notifications/tool-input', params: { arguments: toolInputRef.current ?? {} } });
          postViewMessage({
            jsonrpc: '2.0',
            method: 'ui/notifications/tool-result',
            params: {
              content: [{ type: 'text', text: toolResultRef.current?.text ?? '' }],
              ...(toolResultRef.current?.ok === false ? { isError: true } : {}),
            },
          });
        }
        return;
      case 'tools/call': {
        const name = typeof params.name === 'string' ? params.name : '';
        const args = typeof params.arguments === 'object' && params.arguments !== null && !Array.isArray(params.arguments) ? (params.arguments as Record<string, unknown>) : {};
        if (name === '' || typeof connRef.current.mcpUiToolCall !== 'function') {
          replyError(id, -32602, 'Invalid tools/call params or MCP UI tool proxy unavailable');
          return;
        }
        try {
          const res: McpUiToolCallResponse = await connRef.current.mcpUiToolCall(sessionIdRef.current, server, name, args);
          if (res.ok) reply(id, res.result);
          else replyError(id, -32000, `${res.error.code}: ${res.error.message}`);
        } catch (err) {
          replyError(id, -32000, err instanceof Error ? err.message : String(err));
        }
        return;
      }
      case 'resources/read': {
        const uri = typeof params.uri === 'string' ? params.uri : '';
        if (!uri.startsWith('ui://') || typeof connRef.current.mcpUi !== 'function') {
          replyError(id, -32602, 'Invalid resources/read uri');
          return;
        }
        try {
          const res = await connRef.current.mcpUi(sessionIdRef.current, server, uri);
          reply(id, { contents: [{ uri: res.uri, mimeType: res.mimeType, text: res.html }] });
        } catch (err) {
          replyError(id, -32000, err instanceof Error ? err.message : String(err));
        }
        return;
      }
      case 'ui/message': {
        const text = messageTextOf(params.content ?? params.message ?? params.text ?? params).trim();
        if (text === '') {
          replyError(id, -32602, 'ui/message requires non-empty text content');
          return;
        }
        try {
          if (onSubmitRef.current !== undefined) await onSubmitRef.current(text);
          else {
            try {
              await connRef.current.sessionSubmit(sessionIdRef.current, text);
            } catch (err) {
              if (/409/.test(err instanceof Error ? err.message : String(err))) await connRef.current.sessionSteer(sessionIdRef.current, text);
              else throw err;
            }
          }
          reply(id, {});
        } catch (err) {
          replyError(id, -32000, err instanceof Error ? err.message : String(err));
        }
        return;
      }
      case 'ui/open-link': {
        const url = typeof params.url === 'string' ? params.url : '';
        if (!/^https?:\/\//i.test(url)) {
          replyError(id, -32602, 'ui/open-link only allows http/https URLs');
          return;
        }
        openExternalUrl(url);
        reply(id, {});
        return;
      }
      case 'ui/download-file': {
        const url = typeof params.url === 'string' ? params.url : '';
        const filename = typeof params.filename === 'string' && params.filename !== '' ? params.filename : undefined;
        if (!/^(https?:\/\/|data:|blob:)/i.test(url)) {
          replyError(id, -32602, 'ui/download-file requires an http(s), data or blob URL');
          return;
        }
        const allowed = typeof window.confirm === 'function'
          ? window.confirm(t('Allow this app to download a file?', '允许此应用下载文件吗？'))
          : false;
        if (!allowed) {
          replyError(id, -32000, 'Download denied by user');
          return;
        }
        const a = document.createElement('a');
        a.href = url;
        if (filename !== undefined) a.download = filename;
        a.rel = 'noopener noreferrer';
        document.body.appendChild(a);
        a.click();
        a.remove();
        reply(id, {});
        return;
      }
      case 'ui/request-display-mode': {
        const mode = typeof params.mode === 'string' ? params.mode : 'inline';
        if (mode === 'inline') reply(id, { mode: 'inline' });
        else replyError(id, -32602, `Display mode not allowed: ${mode}`);
        return;
      }
      case 'ping':
        reply(id, {});
        return;
      case 'ui/update-model-context':
        replyError(id, -32601, 'Method not supported: ui/update-model-context');
        return;
      case 'ui/notifications/size-changed': {
        const h = typeof params.height === 'number' ? params.height : 360;
        setHeight(clampHeight(h));
        return;
      }
      default:
        if (id !== undefined && id !== null) replyError(id, -32601, `Method not found: ${method}`);
    }
  }, [phase, postViewMessage, reply, replyError, server]);

  useEffect(() => {
    const onMessage = (ev: MessageEvent): void => {
      const frame = iframeRef.current;
      if (frame === null || ev.source !== frame.contentWindow) return;
      const data = ev.data as { __sx?: unknown; nonce?: unknown; message?: unknown } | null;
      if (data === null || typeof data !== 'object' || data.__sx !== 'mcp-proxy' || data.nonce !== nonceRef.current) return;
      const msg = data.message as { __sx?: unknown } | null;
      if (msg === null || typeof msg !== 'object') return;
      if (msg.__sx === 'mcp-proxy-ready') {
        setPhase('ready');
        return;
      }
      if (msg.__sx !== 'mcp-view') return;
      const rpc = (msg as { message?: unknown }).message as JsonRpcRequest | null;
      if (rpc === null || typeof rpc !== 'object' || rpc.jsonrpc !== '2.0' || typeof rpc.method !== 'string') return;
      void handleRequest(rpc);
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [handleRequest]);

  useEffect(() => {
    if (payload === undefined || origin === undefined) return;
    const timer = setTimeout(() => {
      if (!initializedRef.current) {
        setErrorText(t('The interactive app did not respond in time.', '交互应用响应超时。'));
        setPhase('error');
      }
    }, 10_000);
    return () => clearTimeout(timer);
  }, [payload, origin, nonce]);

  const onFrameLoad = useCallback((): void => {
    if (iframeRef.current === null || payload === undefined || origin === undefined) return;
    const csp = buildMcpAppCsp(payload.csp);
    iframeRef.current.contentWindow?.postMessage({
      __sx: 'mcp-proxy-host',
      type: 'init',
      nonce: nonceRef.current,
      html: payload.html,
      csp,
    }, origin);
  }, [payload, origin, nonce]);

  if (phase === 'error') {
    return (
      <div className="sx-mcp-app-error" role="alert">
        {t('Interactive app failed to load; showing the text result.', '交互应用加载失败，已回退文本结果。')}
        {errorText !== '' ? ` (${errorText})` : ''}
      </div>
    );
  }
  if (payload === undefined || origin === undefined) {
    return <div className="sx-mcp-app-loading" role="status">{t('Loading interactive app...', '正在加载交互应用...')}</div>;
  }
  return (
    <div className="sx-mcp-app" data-mcp-server={server} data-mcp-uri={resourceUri}>
      <iframe
        ref={iframeRef}
        className="sx-mcp-app-frame"
        title={t('MCP App', 'MCP 应用')}
        /* 外层仅静态代理页，需真实沙箱端口 origin 才能接收 origin 锁定的 postMessage；
         * 第三方 HTML 在内层 srcdoc iframe（allow-scripts，无 allow-same-origin）保持 opaque origin */
        sandbox="allow-scripts allow-same-origin"
        referrerPolicy="no-referrer"
        src={`${origin}/sandbox-proxy.html?nonce=${encodeURIComponent(nonce)}`}
        style={{ height }}
        onLoad={onFrameLoad}
      />
    </div>
  );
}
