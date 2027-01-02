import { useContext, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, Code2, Copy, Eye, Loader2, Maximize2, Minus, Plus, RotateCw, Square } from 'lucide-react';
import { msg } from '../../i18n';
import { useCopyFeedback } from '../../use-copy-feedback';
import { TipButton } from '../../pages/chat/RunFooter';
import { CodeBlock } from '../../pages/chat/md-render';
import { MdBlockScopeContext, type MdBlockRenderProps } from '../../pages/chat/md-blocks';
import { HtmlAppHost } from './HtmlAppHost';
import { HTML_APP_DRAFT_THROTTLE_MS, HTML_APP_LANG } from './html-runtime';

const ZOOM_MIN = 0.25;
const ZOOM_MAX = 3;
const ZOOM_STEP = 1.2;

/** 放大预览灯箱（浏览器窗语义）：视口=全应用，iframe 恒铺满视口（100%×100%），页面按浏览器
 *  视口排版与滚动（超出时页面内部出项目同款纵/横滚动条）；缩放只改比例（0.25×–3×）不拖拽——
 *  宿主 CSS zoom（视口 CSS 尺寸随 zoom 反比变化=浏览器缩放；滚动与滚动条真实映射），
 *  Ctrl/⌘+滚轮=绕指针缩放（prelude 上报归一化指针坐标、缩放后按视口变化补页面滚动），
 *  无修饰滚轮=页面原生滚动。按钮=重新读取 / 缩小 / 比例 / 放大 / 复位 / 关闭。 */
function HtmlAppLightbox({ html, draft, conn, onSubmitMessage, onClose }: {
  html: string;
  draft: boolean;
  conn?: import('../../connection').Connection;
  onSubmitMessage?: (text: string) => Promise<void>;
  onClose: () => void;
}): JSX.Element {
  const [zoom, setZoom] = useState(1);
  const [zoomAnchor, setZoomAnchor] = useState<{ factor: number; fx: number; fy: number } | undefined>(undefined);
  const [reloadKey, setReloadKey] = useState(0);
  const zoomRef = useRef(zoom);
  zoomRef.current = zoom;
  // 关闭回调经 ref 进全局监听（父组件传内联箭头，流式期逐帧新身份——监听器挂 ref 上免每帧拆装）
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  const applyZoom = (next: number, fx: number, fy: number): void => {
    const clamped = Math.max(ZOOM_MIN, Math.min(ZOOM_MAX, next));
    const current = zoomRef.current;
    if (clamped === current) return;
    zoomRef.current = clamped;
    setZoom(clamped);
    setZoomAnchor({ factor: clamped / current, fx, fy });
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') onCloseRef.current();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const zoomAtCenter = (factor: number): void => {
    applyZoom(zoomRef.current * factor, 0.5, 0.5);
  };

  const resetZoom = (): void => {
    applyZoom(1, 0.5, 0.5);
  };

  const onZoomWheel = (deltaY: number, fx: number, fy: number): void => {
    applyZoom(zoomRef.current * (deltaY < 0 ? ZOOM_STEP : 1 / ZOOM_STEP), fx, fy);
  };

  const reload = (): void => {
    setZoomAnchor(undefined);
    setReloadKey((k) => k + 1);
  };

  return createPortal(
    <div className="sx-html-app-lightbox" onClick={onClose}>
      <div
        className="sx-html-app-lightbox-body"
        role="dialog"
        aria-modal="true"
        aria-label={msg('chat.htmlApp.zoom')}
        onClick={(e) => e.stopPropagation()}
      >
        <span className="sx-html-app-lightbox-actions">
          <TipButton
            tip={msg('common.action.reload')}
            label={msg('common.action.reload')}
            icon={<RotateCw size={16} strokeWidth={1.75} aria-hidden="true" />}
            onClick={reload}
          />
          <TipButton
            tip={msg('chat.render.zoomOut')}
            label={msg('chat.render.zoomOut')}
            icon={<Minus size={16} strokeWidth={1.75} aria-hidden="true" />}
            onClick={() => zoomAtCenter(1 / ZOOM_STEP)}
          />
          <span className="sx-html-app-lightbox-zoom">{Math.round(zoom * 100)}%</span>
          <TipButton
            tip={msg('chat.render.zoomIn')}
            label={msg('chat.render.zoomIn')}
            icon={<Plus size={16} strokeWidth={1.75} aria-hidden="true" />}
            onClick={() => zoomAtCenter(ZOOM_STEP)}
          />
          <TipButton
            tip={msg('chat.render.resetView')}
            label={msg('chat.render.resetView')}
            icon={<Square size={16} strokeWidth={1.75} aria-hidden="true" />}
            onClick={resetZoom}
          />
          <button type="button" className="sx-tip" aria-label={msg('common.action.close')} data-tip={msg('common.action.close')} onClick={onClose}>
            ✕
          </button>
        </span>
        <div className="sx-html-app-lightbox-content">
          <HtmlAppHost
            key={reloadKey}
            html={html}
            draft={draft}
            conn={conn}
            onSubmitMessage={onSubmitMessage}
            zoom={zoom}
            zoomAnchor={zoomAnchor}
            onZoomWheel={onZoomWheel}
            fill
          />
        </div>
      </div>
    </div>,
    document.body,
  );
}

/** 动态 HTML 围栏块：操作行外置于卡面上方（与 md 表格操作行同模式——图标钮、不占页面、
 *  不入卡面破坏内容整体性）：草稿 spinner + 放大预览 + 预览/源码切换 + 复制，全图标；
 *  源码视图走 CodeBlock bare（省略自带头栏——操作行已是唯一按钮面，不重复）。
 *  宿主回退态（超限/沙箱不可用/加载失败→错误条+源码）隐藏操作行——切源码/放大无对象，
 *  复制由回退源码自带的 chrome 承载，双排按钮冗余。 */
export function HtmlAppBlock({ info, draft, blockKey }: MdBlockRenderProps): JSX.Element {
  const scope = useContext(MdBlockScopeContext);
  const [view, setView] = useState<'preview' | 'source'>('preview');
  const [zoomOpen, setZoomOpen] = useState(false);
  const [hostFallback, setHostFallback] = useState(false);
  const { status, copy } = useCopyFeedback();
  // 草稿预览 trailing throttle：窗口 200ms 内至多刷新一次，触发时取 ref 里最新累计代码；
  // 窗口未决期间的代码变更只写 ref、不重排定时器——重排即退化为 debounce，32ms 流式下定时器永不触发、预览冻结
  const previewRef = useRef(info.code);
  const [previewHtml, setPreviewHtml] = useState(info.code);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // 终态：同步刷新，撤销未决草稿窗口
  useEffect(() => {
    if (draft) return;
    previewRef.current = info.code;
    if (timerRef.current !== null) { clearTimeout(timerRef.current); timerRef.current = null; }
    setPreviewHtml(info.code);
  }, [info.code, draft]);

  // 草稿：无未决窗口才排新窗；代码变更落在未决窗口内时只更新 ref
  useEffect(() => {
    if (!draft) return;
    previewRef.current = info.code;
    if (timerRef.current !== null) return;
    timerRef.current = setTimeout(() => {
      timerRef.current = null;
      setPreviewHtml(previewRef.current);
    }, HTML_APP_DRAFT_THROTTLE_MS);
  }, [info.code, draft]);

  // 窗口生命周期：撤销未决定时器只随 draft 翻转或卸载发生（代码变更不进本 effect，窗口得以存活）
  useEffect(() => {
    return () => {
      if (timerRef.current !== null) { clearTimeout(timerRef.current); timerRef.current = null; }
    };
  }, [draft]);

  return (
    <div className="sx-html-app" data-html-app-block-key={blockKey}>
      {!hostFallback && (
        <div className="table-actions">
          {draft && (
            <span
              className="sx-html-app-generating"
              role="status"
              aria-label={msg('chat.htmlApp.generating')}
              data-tip={msg('chat.htmlApp.generating')}
            >
              <Loader2 size={14} strokeWidth={1.75} style={{ animation: 'sx-spin 1s linear infinite' }} aria-hidden="true" />
            </span>
          )}
          {view === 'preview' && (
            <TipButton
              tip={msg('chat.htmlApp.zoom')}
              label={msg('chat.htmlApp.zoom')}
              icon={<Maximize2 size={14} strokeWidth={1.75} aria-hidden="true" />}
              onClick={() => setZoomOpen(true)}
            />
          )}
          <TipButton
            tip={view === 'preview' ? msg('chat.htmlApp.source') : msg('chat.htmlApp.preview')}
            label={view === 'preview' ? msg('chat.htmlApp.source') : msg('chat.htmlApp.preview')}
            icon={view === 'preview' ? <Code2 size={14} strokeWidth={1.75} aria-hidden="true" /> : <Eye size={14} strokeWidth={1.75} aria-hidden="true" />}
            onClick={() => setView((v) => (v === 'preview' ? 'source' : 'preview'))}
          />
          <TipButton
            tip={status === 'ok' ? msg('common.status.copied') : msg('common.action.copy')}
            label={status === 'ok' ? msg('common.status.copied') : msg('common.action.copy')}
            icon={status === 'ok' ? <Check size={14} strokeWidth={1.75} aria-hidden="true" /> : <Copy size={14} strokeWidth={1.75} aria-hidden="true" />}
            onClick={() => copy(info.code)}
          />
        </div>
      )}
      {view === 'source' ? (
        <CodeBlock code={info.code} lang={HTML_APP_LANG} bare />
      ) : (
        <HtmlAppHost
          html={previewHtml}
          draft={draft}
          conn={scope.conn}
          onSubmitMessage={scope.onSubmitPlain}
          onFallbackChange={setHostFallback}
        />
      )}
      {zoomOpen && view === 'preview' && (
        <HtmlAppLightbox
          html={previewHtml}
          draft={draft}
          conn={scope.conn}
          onSubmitMessage={scope.onSubmitPlain}
          onClose={() => setZoomOpen(false)}
        />
      )}
    </div>
  );
}
