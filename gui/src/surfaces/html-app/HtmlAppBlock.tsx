import { useContext, useEffect, useRef, useState } from 'react';
import { Check, Copy, Eye, Code2 } from 'lucide-react';
import { msg } from '../../i18n';
import { useCopyFeedback } from '../../use-copy-feedback';
import { CodeBlock } from '../../pages/chat/md-render';
import { MdBlockScopeContext, type MdBlockRenderProps } from '../../pages/chat/md-blocks';
import { HtmlAppHost } from './HtmlAppHost';
import { HTML_APP_DRAFT_THROTTLE_MS, HTML_APP_LANG } from './html-runtime';

/** 动态 HTML 围栏块：GPT 风格头栏（HTML 标签 / 预览-源码切换 / 复制）+ 流式节流预览。 */
export function HtmlAppBlock({ info, draft, blockKey }: MdBlockRenderProps): JSX.Element {
  const scope = useContext(MdBlockScopeContext);
  const [view, setView] = useState<'preview' | 'source'>('preview');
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
      <div className="sx-html-app-head">
        <span className="sx-html-app-tag">{msg('chat.htmlApp.label')}</span>
        {draft && (
          <span className="sx-html-app-generating" role="status">
            {msg('chat.htmlApp.generating')}
          </span>
        )}
        <span className="sx-html-app-head-actions">
          <button
            type="button"
            className={view === 'preview' ? 'active' : undefined}
            aria-pressed={view === 'preview'}
            onClick={() => setView('preview')}
          >
            <Eye size={13} strokeWidth={1.75} aria-hidden="true" />
            {msg('chat.htmlApp.preview')}
          </button>
          <button
            type="button"
            className={view === 'source' ? 'active' : undefined}
            aria-pressed={view === 'source'}
            onClick={() => setView('source')}
          >
            <Code2 size={13} strokeWidth={1.75} aria-hidden="true" />
            {msg('chat.htmlApp.source')}
          </button>
          <button
            type="button"
            aria-label={status === 'ok' ? msg('common.status.copied') : msg('common.action.copy')}
            data-tip={status === 'ok' ? msg('common.status.copied') : msg('common.action.copy')}
            onClick={() => copy(info.code)}
          >
            {status === 'ok'
              ? <Check size={13} strokeWidth={1.75} aria-hidden="true" />
              : <Copy size={13} strokeWidth={1.75} aria-hidden="true" />}
          </button>
        </span>
      </div>
      <div className="sx-html-app-body">
        {view === 'source' ? (
          <CodeBlock code={info.code} lang={HTML_APP_LANG} />
        ) : (
          <HtmlAppHost
            html={previewHtml}
            draft={draft}
            conn={scope.conn}
            onSubmitMessage={scope.onSubmitPlain}
          />
        )}
      </div>
    </div>
  );
}
