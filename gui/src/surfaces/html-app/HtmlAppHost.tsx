import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { randomUuid } from '../../../../src/ids';
import { msg } from '../../i18n';
import { ModalShell } from '../../components/modal-shell';
import { CodeBlock } from '../../pages/chat/md-render';
import type { Connection } from '../../connection-api';
import {
  HTML_APP_HEIGHT_MAX,
  HTML_APP_MAX_BYTES,
  HTML_APP_MAX_MESSAGE,
  buildHtmlAppDocument,
  isHtmlAppTooLarge,
  parseHtmlAppMessage,
} from './html-runtime';

interface HtmlAppHostProps {
  readonly html: string;
  readonly draft: boolean;
  readonly conn?: Connection;
  readonly onSubmitMessage?: (text: string) => Promise<void>;
  /** 测试注入：覆盖沙箱代理 origin（生产路径走 conn.mcpSandboxConfig） */
  readonly sandboxOriginOverride?: string;
  /** 回退态上报（超限/沙箱不可用/加载失败→错误条+源码）：宿主据此隐藏外置操作行（切源码/复制/放大在回退态无意义且与回退源码 chrome 重复） */
  readonly onFallbackChange?: (fallback: boolean) => void;
  /** 填充模式（放大预览灯箱用）：iframe 撑满容器 100%×100%，忽略页面自报高度——灯箱内自由缩放 */
  readonly fill?: boolean;
  /** 灯箱缩放上报：Ctrl/⌘+滚轮事件落在 iframe 文档内（父层监听收不到），prelude 转发到此；
   *  (deltaY, x, y)=iframe 客户端坐标——灯箱换算视口锚点 */
  readonly onZoomWheel?: (deltaY: number, x: number, y: number) => void;
  /** 渲染宽度（灯箱用）：与行内卡片同宽，保证两处排版一致；缺省 728 */
  readonly renderWidth?: number;
  /** 灯箱缩放（CSS zoom，作用在宿主子树=浏览器式页面缩放；行内恒 1） */
  readonly zoom?: number;
}

function clampMessageError(reason: 'empty' | 'too-long'): string {
  return reason === 'too-long'
    ? msg('chat.htmlApp.messageTooLong', { max: HTML_APP_MAX_MESSAGE })
    : msg('chat.htmlApp.messageEmpty');
}

function FallbackCode({ detail, html, tooLarge = false }: { detail?: string; html: string; tooLarge?: boolean }): JSX.Element {
  return (
    <div className="sx-html-app-fallback">
      <div className="sx-html-app-error" role="alert">
        {tooLarge
          ? msg('chat.htmlApp.tooLarge', { max: Math.floor(HTML_APP_MAX_BYTES / 1024) })
          : msg('chat.htmlApp.renderError', { detail: detail ?? msg('chat.htmlApp.sandboxUnavailable') })}
      </div>
      <CodeBlock code={html} lang="html" />
    </div>
  );
}

/** 动态 HTML 沙箱宿主：外层跨源代理页 → 内层 opaque-origin iframe；仅开放 send-message/size-changed/report-error。 */
export function HtmlAppHost({ html, draft, conn, onSubmitMessage, sandboxOriginOverride, onFallbackChange, onZoomWheel, renderWidth = 728, zoom: zoomProp = 1, fill = false }: HtmlAppHostProps): JSX.Element {
  const [origin, setOrigin] = useState<string | undefined>(undefined);
  const [phase, setPhase] = useState<'loading' | 'ready' | 'error'>('loading');
  const [errorText, setErrorText] = useState('');
  const [outerReady, setOuterReady] = useState(false);
  const [rawHeight, setRawHeight] = useState(0);
  const [confirmText, setConfirmText] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [confirmError, setConfirmError] = useState('');
  const [hostError, setHostError] = useState('');
  const [runtimeError, setRuntimeError] = useState('');
  const outerRef = useRef<HTMLIFrameElement | null>(null);
  const nonce = useMemo(() => randomUuid(), [origin]);
  const nonceRef = useRef(nonce);
  nonceRef.current = nonce;
  const htmlRef = useRef(html);
  htmlRef.current = html;
  const draftRef = useRef(draft);
  draftRef.current = draft;
  const confirmRef = useRef<string | null>(null);
  confirmRef.current = confirmText;
  const sendingRef = useRef(false);
  sendingRef.current = sending;
  const onSubmitRef = useRef(onSubmitMessage);
  onSubmitRef.current = onSubmitMessage;
  const onZoomWheelRef = useRef(onZoomWheel);
  onZoomWheelRef.current = onZoomWheel;
  // 回退态单点（超限/沙箱不可用/加载失败）：上报宿主块隐藏外置操作行
  const fallback = isHtmlAppTooLarge(html) || phase === 'error';
  const onFallbackRef = useRef(onFallbackChange);
  onFallbackRef.current = onFallbackChange;
  useEffect(() => {
    onFallbackRef.current?.(fallback);
  }, [fallback]);

  useEffect(() => {
    let cancelled = false;
    setOrigin(undefined);
    setOuterReady(false);
    setPhase('loading');
    setErrorText('');
    setRawHeight(0);
    const load = async (): Promise<void> => {
      try {
        const value = sandboxOriginOverride
          ?? (conn !== undefined && typeof conn.mcpSandboxConfig === 'function' ? (await conn.mcpSandboxConfig()).origin : '');
        if (cancelled) return;
        if (value === '') throw new Error(msg('chat.htmlApp.sandboxUnavailable'));
        setOrigin(value);
        setPhase('ready');
      } catch (err) {
        if (cancelled) return;
        setErrorText(err instanceof Error ? err.message : String(err));
        setPhase('error');
      }
    };
    void load();
    return () => { cancelled = true; };
  }, [conn, sandboxOriginOverride]);

  useEffect(() => {
    if (origin === undefined || outerReady) return;
    const timer = setTimeout(() => {
      setErrorText(msg('chat.htmlApp.sandboxUnavailable'));
      setPhase('error');
    }, 10_000);
    return () => clearTimeout(timer);
  }, [origin, outerReady]);

  useEffect(() => {
    setHostError('');
    setRuntimeError('');
  }, [html, draft]);

  useEffect(() => {
    if (!outerReady || origin === undefined) return;
    const frame = outerRef.current;
    if (frame === null) return;
    frame.contentWindow?.postMessage({
      __sx: 'mcp-proxy-host',
      type: 'init',
      nonce: nonceRef.current,
      html: buildHtmlAppDocument(htmlRef.current),
      csp: '',
    }, origin);
  }, [html, outerReady, origin, nonce]);

  const onOuterLoad = useCallback((): void => {
    setOuterReady(true);
    setPhase('ready');
  }, []);

  useEffect(() => {
    const onMessage = (ev: MessageEvent): void => {
      const frame = outerRef.current;
      if (frame === null || ev.source !== frame.contentWindow) return;
      const data = ev.data as { __sx?: unknown; nonce?: unknown; message?: unknown } | null;
      if (data === null || typeof data !== 'object' || data.__sx !== 'mcp-proxy' || data.nonce !== nonceRef.current) return;
      const wrapper = data.message as { __sx?: unknown; message?: unknown } | null;
      if (wrapper === null || typeof wrapper !== 'object' || wrapper.__sx !== 'mcp-view') return;
      const parsed = parseHtmlAppMessage(wrapper.message);
      if (parsed === undefined) return;
      if (parsed.kind === 'size-changed') {
        setRawHeight(parsed.height);
        return;
      }
      if (parsed.kind === 'zoom-wheel') {
        onZoomWheelRef.current?.(parsed.deltaY, parsed.x, parsed.y);
        return;
      }
      if (draftRef.current) return;
      if (parsed.kind === 'send-rejected') {
        setHostError(clampMessageError(parsed.reason));
        return;
      }
      if (parsed.kind === 'send-message') {
        if (confirmRef.current !== null || sendingRef.current) return;
        setConfirmError('');
        setHostError('');
        setConfirmText(parsed.text);
        return;
      }
      if (parsed.kind === 'report-error') {
        setRuntimeError(parsed.message);
      }
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, []);

  const closeConfirm = useCallback((): void => {
    if (sendingRef.current) return;
    setConfirmText(null);
    setConfirmError('');
  }, []);

  const handleSend = useCallback(async (): Promise<void> => {
    const text = confirmRef.current;
    if (text === null || sendingRef.current) return;
    const submit = onSubmitRef.current;
    if (submit === undefined) {
      setConfirmError(msg('chat.htmlApp.sendUnavailable'));
      return;
    }
    sendingRef.current = true;
    setSending(true);
    setConfirmError('');
    try {
      await submit(text);
      sendingRef.current = false;
      setSending(false);
      setConfirmText(null);
    } catch (err) {
      sendingRef.current = false;
      setSending(false);
      setConfirmError(msg('chat.htmlApp.sendFailed', {
        detail: err instanceof Error ? err.message : String(err),
      }));
    }
  }, []);

  if (isHtmlAppTooLarge(html)) return <FallbackCode html={html} tooLarge />;
  if (phase === 'error') return <FallbackCode detail={errorText} html={html} />;
  if (origin === undefined) {
    return <div className="sx-html-app-loading" role="status">{msg('chat.htmlApp.generating')}</div>;
  }
  return (
    <div
      className="sx-html-app-host"
      data-html-app-draft={draft ? '1' : '0'}
      style={fill
        ? { width: `${renderWidth}px`, height: `${Math.max(rawHeight, 120)}px`, zoom: zoomProp }
        : { height: `${Math.min(Math.max(rawHeight, 120), HTML_APP_HEIGHT_MAX)}px` }}
    >
      {hostError !== '' && <div className="sx-html-app-error sx-html-app-inline-error" role="alert">{hostError}</div>}
      {runtimeError !== '' && !draft && (
        <div className="sx-html-app-error sx-html-app-inline-error" role="alert">
          {msg('chat.htmlApp.runtimeError', { detail: runtimeError })}
        </div>
      )}
      <iframe
        ref={outerRef}
        className="sx-html-app-frame"
        title={msg('chat.htmlApp.iframeTitle')}
        sandbox="allow-scripts allow-same-origin"
        referrerPolicy="no-referrer"
        src={`${origin}/sandbox-proxy.html`}
        style={fill
          ? { height: `${Math.max(rawHeight, 120)}px` }
          : { height: `${Math.min(Math.max(rawHeight, 120), HTML_APP_HEIGHT_MAX)}px` }}
        onLoad={onOuterLoad}
      />
      {confirmText !== null && (
        <ModalShell
          title={msg('chat.htmlApp.dialog.title')}
          onClose={closeConfirm}
          backdropClose={false}
          portal
          modifier="sx-html-app-confirm"
        >
          <div className="sx-html-app-confirm-body">
            <p className="sx-html-app-confirm-desc">{msg('chat.htmlApp.dialog.body')}</p>
            <pre className="sx-html-app-confirm-text">{confirmText}</pre>
            {confirmError !== '' && <div className="sx-html-app-error" role="alert">{confirmError}</div>}
            <div className="sx-html-app-confirm-actions">
              <button type="button" disabled={sending} onClick={closeConfirm}>{msg('common.action.cancel')}</button>
              <button type="button" className="primary" disabled={sending} onClick={() => void handleSend()}>
                {sending ? msg('chat.htmlApp.dialog.sending') : msg('chat.htmlApp.dialog.send')}
              </button>
            </div>
          </div>
        </ModalShell>
      )}
    </div>
  );
}
