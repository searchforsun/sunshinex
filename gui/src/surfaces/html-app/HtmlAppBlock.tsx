import { useContext, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, Code2, Copy, Eye, Loader2, Maximize2, Minus, Plus, RotateCw, Square } from 'lucide-react';
import { msg } from '../../i18n';
import { useCopyFeedback } from '../../use-copy-feedback';
import { TipButton } from '../../pages/chat/RunFooter';
import { CodeBlock } from '../../pages/chat/md-render';
import { MdBlockScopeContext, type MdBlockRenderProps } from '../../pages/chat/md-blocks';
import { HtmlAppHost } from './HtmlAppHost';
import { HTML_APP_DRAFT_THROTTLE_MS, HTML_APP_LANG, HTML_APP_VIRTUAL_WIDTH } from './html-runtime';

const ZOOM_MIN = 0.25;
const ZOOM_MAX = 3;
const ZOOM_STEP = 1.2;

/** 放大预览灯箱（浏览器窗语义）：显示区域=全应用；缩放只改比例（0.25×–3×），不拖拽——
 *  放大后由视口原生纵/横滚动条浏览，Ctrl/⌘+滚轮=浏览器默认缩放（绕指针锚定），无修饰滚轮=
 *  原生滚动。缩放实现=pan 布局尺寸×s + 内容 1/s×transform（0 0 原点）：滚动范围恒等于
 *  视觉尺寸，滚动条真实映射。按钮=重新读取 / 缩小 / 比例 / 放大 / 复位 / 关闭。 */
function HtmlAppLightbox({ html, draft, conn, onSubmitMessage, onClose }: {
  html: string;
  draft: boolean;
  conn?: import('../../connection').Connection;
  onSubmitMessage?: (text: string) => Promise<void>;
  onClose: () => void;
}): JSX.Element {
  const [zoom, setZoom] = useState(1);
  const [reloadKey, setReloadKey] = useState(0);
  const [pageHeight, setPageHeight] = useState(0);
  const zoomRef = useRef(zoom);
  zoomRef.current = zoom;
  // 关闭回调经 ref 进全局监听（父组件传内联箭头，流式期逐帧新身份——监听器挂 ref 上免每帧拆装）
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const contentRef = useRef<HTMLDivElement | null>(null);
  // 缩放锚点（指针/视口中心在视口坐标系的落点）：DOM 提交新 pan 尺寸后按「同页面点回锚」修滚动
  const pendingAnchorRef = useRef<{ px: number; py: number; oldS: number } | null>(null);

  const applyZoom = (next: number, anchor: { px: number; py: number }): void => {
    const clamped = Math.max(ZOOM_MIN, Math.min(ZOOM_MAX, next));
    if (clamped === zoomRef.current) return;
    pendingAnchorRef.current = { ...anchor, oldS: zoomRef.current };
    zoomRef.current = clamped;
    setZoom(clamped);
  };

  useLayoutEffect(() => {
    const pending = pendingAnchorRef.current;
    const content = contentRef.current;
    if (pending === null || content === null) return;
    pendingAnchorRef.current = null;
    const pageX = (content.scrollLeft + pending.px) / pending.oldS;
    const pageY = (content.scrollTop + pending.py) / pending.oldS;
    content.scrollLeft = Math.max(0, pageX * zoomRef.current - pending.px);
    content.scrollTop = Math.max(0, pageY * zoomRef.current - pending.py);
  }, [zoom]);

  // Esc 关闭；Ctrl/⌘+滚轮=浏览器默认缩放（绕指针，非被动监听才可 preventDefault）；
  // 无修饰滚轮不拦截=视口原生滚动
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') onCloseRef.current();
    };
    const onWheel = (e: WheelEvent): void => {
      const content = contentRef.current;
      if (content === null || !content.contains(e.target as Node)) return;
      if (!(e.ctrlKey || e.metaKey)) return;
      e.preventDefault();
      const rect = content.getBoundingClientRect();
      applyZoom(zoomRef.current * (e.deltaY < 0 ? ZOOM_STEP : 1 / ZOOM_STEP), {
        px: e.clientX - rect.left,
        py: e.clientY - rect.top,
      });
    };
    window.addEventListener('keydown', onKey);
    window.addEventListener('wheel', onWheel, { passive: false });
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('wheel', onWheel);
    };
  }, []);

  const zoomAtCenter = (factor: number): void => {
    const rect = contentRef.current?.getBoundingClientRect();
    applyZoom(zoomRef.current * factor, {
      px: rect !== undefined ? rect.width / 2 : 0,
      py: rect !== undefined ? rect.height / 2 : 0,
    });
  };

  const resetZoom = (): void => {
    const rect = contentRef.current?.getBoundingClientRect();
    applyZoom(1, {
      px: rect !== undefined ? rect.width / 2 : 0,
      py: rect !== undefined ? rect.height / 2 : 0,
    });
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
            onClick={() => setReloadKey((k) => k + 1)}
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
        <div className="sx-html-app-lightbox-content" ref={contentRef}>
          <div
            className="sx-html-app-lightbox-pan"
            style={{ width: `${HTML_APP_VIRTUAL_WIDTH * zoom}px`, height: `${Math.max(pageHeight, 120) * zoom}px` }}
          >
            <div
              className="sx-html-app-lightbox-inner"
              style={{ width: `${HTML_APP_VIRTUAL_WIDTH}px`, height: `${Math.max(pageHeight, 120)}px`, transform: `scale(${zoom})` }}
            >
              <HtmlAppHost
                key={reloadKey}
                html={html}
                draft={draft}
                conn={conn}
                onSubmitMessage={onSubmitMessage}
                fill
                onHeightReport={setPageHeight}
              onZoomWheel={(deltaY, x, y) => {
                const content = contentRef.current;
                if (content === null) return;
                // iframe 客户端坐标 → 视口坐标（iframe 随滚动偏移 content.scrollLeft/Top）：
                // 同页面点回锚=绕指针缩放（浏览器 Ctrl+滚轮语义）
                applyZoom(zoomRef.current * (deltaY < 0 ? ZOOM_STEP : 1 / ZOOM_STEP), {
                  px: content.scrollLeft + x,
                  py: content.scrollTop + y,
                });
              }}
            />
            </div>
          </div>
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
