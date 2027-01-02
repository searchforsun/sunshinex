import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { PointerEvent as ReactPointerEvent } from 'react';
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
  type HtmlAppScrollState,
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
  /** 填充模式（放大预览灯箱用）：浏览器窗语义——宿主恒铺满视口（100%×100%），页面在 iframe 内
   *  排版与纵/横滚动（视口尺寸固定=页自报高不参与布局）；缩放只改宿主 CSS zoom */
  readonly fill?: boolean;
  /** 灯箱缩放上报：Ctrl/⌘+滚轮事件落在 iframe 文档内（父层监听收不到），prelude 转发到此；
   *  (deltaY, fx, fy)=滚轮意图与指针在页面视口内的归一化坐标——灯箱换算缩放锚点 */
  readonly onZoomWheel?: (deltaY: number, fx: number, fy: number) => void;
  /** 灯箱缩放（CSS zoom，作用在宿主子树=浏览器式页面缩放，视口 CSS 尺寸随 zoom 反比变化；行内恒 1） */
  readonly zoom?: number;
  /** 灯箱缩放锚点补偿（每次缩放新对象）：zoom 提交后经代理下发 prelude，页面按视口变化补滚动 */
  readonly zoomAnchor?: { factor: number; fx: number; fy: number };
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

/** 宿主侧 overlay 滚动条（项目同款：5px 圆角 thumb、透明轨、无箭头、可拖拽）：沙箱内根滚动条已隐藏——
 *  分数 DPR 下 iframe 视口存在边缘像素裁切且滚动条槽是默认白底，overlay 在任意缩放下都保持项目几何与配色。 */
const SCROLLBAR_MIN_THUMB = 40;

function HtmlAppScrollbar({ axis, state, zoom, onScrollTo }: {
  axis: 'x' | 'y';
  state: HtmlAppScrollState;
  zoom: number;
  onScrollTo: (left: number, top: number) => void;
}): JSX.Element {
  const trackRef = useRef<HTMLDivElement | null>(null);
  const thumbRef = useRef<HTMLDivElement | null>(null);
  const dragRef = useRef<{ start: number; startPos: number; travel: number } | null>(null);
  const [trackLen, setTrackLen] = useState(0);
  const client = axis === 'y' ? state.clientHeight : state.clientWidth;
  const total = axis === 'y' ? state.scrollHeight : state.scrollWidth;
  const pos = axis === 'y' ? state.top : state.left;
  const max = Math.max(1, total - client);
  const thumbLen = trackLen > 0
    ? Math.min(trackLen, Math.max(SCROLLBAR_MIN_THUMB, Math.round((trackLen * client) / Math.max(1, total))))
    : 0;
  const offset = trackLen > 0
    ? Math.min(Math.max(0, (pos / max) * (trackLen - thumbLen)), Math.max(0, trackLen - thumbLen))
    : 0;
  // 原生 wheel 监听只挂一次，经 ref 取最新滚动状态与回调
  const latestRef = useRef({ state, pos, max, zoom });
  latestRef.current = { state, pos, max, zoom };
  const onScrollToRef = useRef(onScrollTo);
  onScrollToRef.current = onScrollTo;

  // 轨道长度按局部 CSS px 记（视觉 rect 除以宿主 zoom）；宿主缩放/容器尺寸变化即重测
  useLayoutEffect(() => {
    const track = trackRef.current;
    if (track === null) return;
    const measure = (): void => {
      const rect = track.getBoundingClientRect();
      setTrackLen((axis === 'y' ? rect.height : rect.width) / zoom);
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(measure);
    ro.observe(track);
    return () => ro.disconnect();
  }, [axis, zoom]);

  // 滚轮落在 thumb 上时转发为页面滚动（preventDefault 截断外层对话滚动）
  useEffect(() => {
    const thumb = thumbRef.current;
    if (thumb === null) return;
    const onWheel = (e: WheelEvent): void => {
      const cur = latestRef.current;
      const delta = axis === 'y' ? e.deltaY : (e.deltaX !== 0 ? e.deltaX : e.deltaY);
      if (delta === 0) return;
      e.preventDefault();
      e.stopPropagation();
      const next = Math.min(Math.max(0, cur.pos + delta / cur.zoom), cur.max);
      if (axis === 'y') onScrollToRef.current(cur.state.left, next);
      else onScrollToRef.current(next, cur.state.top);
    };
    thumb.addEventListener('wheel', onWheel, { passive: false });
    return () => thumb.removeEventListener('wheel', onWheel);
  }, [axis]);

  const onPointerDown = (e: ReactPointerEvent<HTMLDivElement>): void => {
    if (e.button !== 0) return;
    const track = trackRef.current;
    const thumb = thumbRef.current;
    if (track === null || thumb === null) return;
    const trackRect = track.getBoundingClientRect();
    const thumbRect = thumb.getBoundingClientRect();
    const trackLocal = (axis === 'y' ? trackRect.height : trackRect.width) / zoom;
    const thumbLocal = (axis === 'y' ? thumbRect.height : thumbRect.width) / zoom;
    dragRef.current = {
      start: axis === 'y' ? e.clientY : e.clientX,
      startPos: pos,
      travel: Math.max(1, trackLocal - thumbLocal),
    };
    e.currentTarget.setPointerCapture?.(e.pointerId);
    e.currentTarget.classList.add('is-drag');
    e.preventDefault();
  };
  const onPointerMove = (e: ReactPointerEvent<HTMLDivElement>): void => {
    const drag = dragRef.current;
    if (drag === null) return;
    const delta = ((axis === 'y' ? e.clientY : e.clientX) - drag.start) / zoom;
    const next = Math.min(Math.max(0, drag.startPos + (delta / drag.travel) * max), max);
    if (axis === 'y') onScrollTo(state.left, next);
    else onScrollTo(next, state.top);
  };
  const endDrag = (e: ReactPointerEvent<HTMLDivElement>): void => {
    if (dragRef.current === null) return;
    dragRef.current = null;
    e.currentTarget.classList.remove('is-drag');
    e.currentTarget.releasePointerCapture?.(e.pointerId);
  };

  return (
    <div ref={trackRef} className={`sx-html-app-scrollbar is-${axis}`} aria-hidden="true">
      <div
        ref={thumbRef}
        className="sx-html-app-scrollbar-thumb"
        style={axis === 'y'
          ? { height: `${thumbLen}px`, transform: `translateY(${offset}px)` }
          : { width: `${thumbLen}px`, transform: `translateX(${offset}px)` }}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
      />
    </div>
  );
}

/** 动态 HTML 沙箱宿主：外层跨源代理页 → 内层 opaque-origin iframe；仅开放 send-message/size-changed/report-error/zoom-wheel/scroll-state。 */
export function HtmlAppHost({ html, draft, conn, onSubmitMessage, sandboxOriginOverride, onFallbackChange, onZoomWheel, zoom: zoomProp = 1, zoomAnchor, fill = false }: HtmlAppHostProps): JSX.Element {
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
  const [scrollState, setScrollState] = useState<HtmlAppScrollState | null>(null);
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
  // 填充模式无视页面自报高度（视口恒=容器）：size-changed 不进布局（防高度回授抖动/假滚动条）
  const fillRef = useRef(fill);
  fillRef.current = fill;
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

  // 宿主 overlay 滚动条拖拽/滚轮 → 经代理下发 prelude 执行页面滚动
  const sendScrollTo = useCallback((left: number, top: number): void => {
    const frame = outerRef.current;
    if (frame === null || origin === undefined) return;
    frame.contentWindow?.postMessage({
      __sx: 'mcp-proxy-host',
      type: 'message',
      message: { __sx: 'sx-html-app-host', method: 'scroll-to', left, top },
    }, origin);
  }, [origin]);

  // 缩放锚点补偿：zoom 已随本次提交落到宿主样式（iframe 视口 CSS 尺寸已变），再让 prelude 按
  // 视口尺寸变化补偿页面滚动，保持指针/中心下的页面点不动
  useEffect(() => {
    if (!fill || zoomAnchor === undefined || !outerReady || origin === undefined) return;
    const frame = outerRef.current;
    if (frame === null) return;
    frame.contentWindow?.postMessage({
      __sx: 'mcp-proxy-host',
      type: 'message',
      message: {
        __sx: 'sx-html-app-host',
        method: 'zoom-anchor',
        factor: zoomAnchor.factor,
        fx: zoomAnchor.fx,
        fy: zoomAnchor.fy,
      },
    }, origin);
  }, [fill, origin, outerReady, zoomAnchor]);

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
        if (!fillRef.current) setRawHeight(parsed.height);
        return;
      }
      if (parsed.kind === 'scroll-state') {
        setScrollState(parsed);
        return;
      }
      if (parsed.kind === 'zoom-wheel') {
        onZoomWheelRef.current?.(parsed.deltaY, parsed.fx, parsed.fy);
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
  const inlineHeight = `${Math.min(Math.max(rawHeight, 120), HTML_APP_HEIGHT_MAX)}px`;
  const overlayZoom = fill ? zoomProp : 1;
  const vScroll = scrollState !== null && scrollState.scrollHeight > scrollState.clientHeight + 1;
  const hScroll = scrollState !== null && scrollState.scrollWidth > scrollState.clientWidth + 1;
  return (
    <div
      className="sx-html-app-host"
      data-html-app-draft={draft ? '1' : '0'}
      data-page-theme={scrollState !== null && scrollState.dark ? 'dark' : 'light'}
      style={fill
        ? { width: '100%', height: '100%', zoom: zoomProp, display: 'flex', flexDirection: 'column' }
        : { height: inlineHeight }}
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
          ? { width: '100%', height: '100%', flex: '1 1 auto', minHeight: 0 }
          : { height: inlineHeight }}
        onLoad={onOuterLoad}
      />
      {scrollState !== null && vScroll && (
        <HtmlAppScrollbar axis="y" state={scrollState} zoom={overlayZoom} onScrollTo={sendScrollTo} />
      )}
      {scrollState !== null && hScroll && (
        <HtmlAppScrollbar axis="x" state={scrollState} zoom={overlayZoom} onScrollTo={sendScrollTo} />
      )}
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
