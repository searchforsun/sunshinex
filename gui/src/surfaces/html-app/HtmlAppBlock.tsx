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

interface ZoomView { x: number; y: number; s: number }
const ZOOM_RESET: ZoomView = { x: 0, y: 0, s: 1 };

/** 放大预览灯箱（对齐 mermaid lightbox 交互面）：显示区域=全应用，内容绕指针滚轮缩放（0.25×–3×）、
 *  拖拽平移；浏览器式按钮=重新加载 / 缩小 / 比例 / 放大 / 复位 / 关闭。页面为独立宿主实例
 *  （fill 模式撑满灯箱，忽略行内自报高度），确认弹窗与发消息回对话在灯箱内照常工作。 */
function HtmlAppLightbox({ html, draft, conn, onSubmitMessage, onClose }: {
  html: string;
  draft: boolean;
  conn?: import('../../connection').Connection;
  onSubmitMessage?: (text: string) => Promise<void>;
  onClose: () => void;
}): JSX.Element {
  const [view, setView] = useState<ZoomView>(ZOOM_RESET);
  const [reloadKey, setReloadKey] = useState(0);
  const viewRef = useRef(view);
  viewRef.current = view;
  const bodyRef = useRef<HTMLDivElement | null>(null);
  const dragRef = useRef<{ px: number; py: number; vx: number; vy: number } | null>(null);

  // Esc 关闭；滚轮缩放绕指针（非被动监听——preventDefault 阻止页面滚动）
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') onClose();
    };
    const onWheel = (e: WheelEvent): void => {
      const body = bodyRef.current;
      if (body === null || !body.contains(e.target as Node)) return;
      e.preventDefault();
      const rect = body.getBoundingClientRect();
      const px = e.clientX - rect.left;
      const py = e.clientY - rect.top;
      const cur = viewRef.current;
      const next = Math.max(ZOOM_MIN, Math.min(ZOOM_MAX, cur.s * (e.deltaY < 0 ? ZOOM_STEP : 1 / ZOOM_STEP)));
      if (next === cur.s) return;
      setView({ x: px - (px - cur.x) * (next / cur.s), y: py - (py - cur.y) * (next / cur.s), s: next });
    };
    const onMove = (e: MouseEvent): void => {
      const drag = dragRef.current;
      if (drag === null) return;
      setView((v) => ({ ...v, x: drag.vx + (e.clientX - drag.px), y: drag.vy + (e.clientY - drag.py) }));
    };
    const onUp = (): void => {
      dragRef.current = null;
    };
    window.addEventListener('keydown', onKey);
    window.addEventListener('wheel', onWheel, { passive: false });
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('wheel', onWheel);
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
  }, [onClose]);

  const zoomAt = (factor: number): void => {
    const body = bodyRef.current;
    const rect = body?.getBoundingClientRect();
    const cx = rect !== undefined ? rect.width / 2 : 0;
    const cy = rect !== undefined ? rect.height / 2 : 0;
    const cur = viewRef.current;
    const next = Math.max(ZOOM_MIN, Math.min(ZOOM_MAX, cur.s * factor));
    if (next === cur.s) return;
    setView({ x: cx - (cx - cur.x) * (next / cur.s), y: cy - (cy - cur.y) * (next / cur.s), s: next });
  };

  const startDrag = (e: React.MouseEvent): void => {
    if ((e.target as HTMLElement).closest('iframe') !== null) return; // iframe 内交互留给页面
    dragRef.current = { px: e.clientX, py: e.clientY, vx: viewRef.current.x, vy: viewRef.current.y };
  };

  return createPortal(
    <div className="sx-html-app-lightbox" onClick={onClose}>
      <div
        className="sx-html-app-lightbox-body"
        role="dialog"
        aria-modal="true"
        aria-label={msg('chat.htmlApp.zoom')}
        onClick={(e) => e.stopPropagation()}
        onMouseDown={startDrag}
      >
        <span className="sx-html-app-lightbox-actions">
          <TipButton
            tip={msg('common.action.reload')}
            label={msg('common.action.reload')}
            icon={<RotateCw size={16} strokeWidth={1.75} aria-hidden="true" />}
            onClick={() => setReloadKey((k) => k + 1)}
          />
          <TipButton
            tip={msg('chat.render.zoomOut')}
            label={msg('chat.render.zoomOut')}
            icon={<Minus size={16} strokeWidth={1.75} aria-hidden="true" />}
            onClick={() => zoomAt(1 / ZOOM_STEP)}
          />
          <span className="sx-html-app-lightbox-zoom">{Math.round(view.s * 100)}%</span>
          <TipButton
            tip={msg('chat.render.zoomIn')}
            label={msg('chat.render.zoomIn')}
            icon={<Plus size={16} strokeWidth={1.75} aria-hidden="true" />}
            onClick={() => zoomAt(ZOOM_STEP)}
          />
          <TipButton
            tip={msg('chat.render.resetView')}
            label={msg('chat.render.resetView')}
            icon={<Square size={16} strokeWidth={1.75} aria-hidden="true" />}
            onClick={() => setView(ZOOM_RESET)}
          />
          <button type="button" className="sx-tip" aria-label={msg('common.action.close')} data-tip={msg('common.action.close')} onClick={onClose}>
            ✕
          </button>
        </span>
        <div className="sx-html-app-lightbox-content">
          <div
            className="sx-html-app-lightbox-pan"
            style={{ transform: `translate(${view.x}px, ${view.y}px) scale(${view.s})` }}
          >
            <HtmlAppHost
              key={reloadKey}
              html={html}
              draft={draft}
              conn={conn}
              onSubmitMessage={onSubmitMessage}
              fill
            />
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
}

/** 动态 HTML 围栏块：操作行外置于卡面上方（与 md 表格操作行同模式——图标钮、不占页面、
 *  不入卡面破坏内容整体性）：草稿 spinner + 预览/源码切换 + 复制 + 放大预览，全图标；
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
