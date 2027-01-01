import { useContext, useEffect, useRef, useState } from 'react';
import { Check, Code2, Copy, Eye, Loader2, Maximize2 } from 'lucide-react';
import { msg } from '../../i18n';
import { useCopyFeedback } from '../../use-copy-feedback';
import { TipButton } from '../../pages/chat/RunFooter';
import { CodeBlock, PreviewModal } from '../../pages/chat/md-render';
import { MdBlockScopeContext, type MdBlockRenderProps } from '../../pages/chat/md-blocks';
import { HtmlAppHost } from './HtmlAppHost';
import { HTML_APP_DRAFT_THROTTLE_MS, HTML_APP_LANG } from './html-runtime';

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
          {view === 'preview' && (
            <TipButton
              tip={msg('chat.htmlApp.zoom')}
              label={msg('chat.htmlApp.zoom')}
              icon={<Maximize2 size={14} strokeWidth={1.75} aria-hidden="true" />}
              onClick={() => setZoomOpen(true)}
            />
          )}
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
        <PreviewModal title={msg('chat.htmlApp.zoom')} onClose={() => setZoomOpen(false)}>
          <div className="sx-html-app-zoom" style={{ width: 'min(1080px, calc(100vw - 96px))' }}>
            <HtmlAppHost
              html={previewHtml}
              draft={draft}
              conn={scope.conn}
              onSubmitMessage={scope.onSubmitPlain}
            />
          </div>
        </PreviewModal>
      )}
    </div>
  );
}
