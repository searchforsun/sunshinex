import { useState } from 'react';
import { Check, Copy, Eye, Maximize2, Pencil, X } from 'lucide-react';
import { msg } from '../i18n';
import { useCopyFeedback } from '../use-copy-feedback';
import { MarkdownCached, mdComponentsPlain } from '../pages/chat/md-render';
import { ModalShell } from './modal-shell';

export interface ExpandableTextareaProps {
  readonly value: string;
  readonly onChange: (value: string) => void;
  /** 行内 textarea 的 aria-label（沿用既有可寻址名，零测试/读屏漂移） */
  readonly ariaLabel: string;
  /** 弹窗标题（如：品性 / 指令正文 / 章程） */
  readonly modalTitle: string;
  readonly placeholder?: string;
  readonly rows?: number;
  readonly disabled?: boolean;
  readonly className?: string;
  readonly spellCheck?: boolean;
}

/** 大文本域 + hover 右上角展开钮：点击开加宽编辑/MD 预览弹窗（复制/编辑/预览/退出四图标在右上角）。
 *  弹窗与行内共用同一 value/onChange（实时回写父表单，退出不丢）；预览复用聊天 md 渲染管线。 */
export function ExpandableTextarea({
  value,
  onChange,
  ariaLabel,
  modalTitle,
  placeholder,
  rows,
  disabled = false,
  className,
  spellCheck,
}: ExpandableTextareaProps): JSX.Element {
  const [open, setOpen] = useState(false);
  const [mode, setMode] = useState<'edit' | 'preview'>('edit');
  const { status: copied, copy } = useCopyFeedback();

  const openModal = (): void => {
    if (disabled) return;
    setMode('edit');
    setOpen(true);
  };
  const closeModal = (): void => setOpen(false);

  return (
    <div className="sx-expandable-textarea">
      <textarea
        aria-label={ariaLabel}
        value={value}
        rows={rows}
        className={className}
        placeholder={placeholder}
        disabled={disabled}
        spellCheck={spellCheck}
        onChange={(e) => onChange(e.target.value)}
      />
      <button
        type="button"
        className="sx-expandable-btn"
        aria-label={msg('app.editor.expandAria', { title: modalTitle })}
        data-tip={msg('app.editor.openLarger')}
        disabled={disabled}
        onClick={openModal}
      >
        <Maximize2 size={14} strokeWidth={1.75} aria-hidden="true" />
      </button>
      {open && (
        <ModalShell
          title={modalTitle}
          onClose={closeModal}
          modifier="sx-textarea-expand-modal"
          backdropModifier="sx-textarea-expand-backdrop"
          portal
          backdropClose={false}
          closeButton={false}
          headerActions={
            <span className="sx-textarea-expand-acts">
              <button
                type="button"
                className="sx-iconbtn sx-textarea-expand-act"
                aria-label={copied === 'ok' ? msg('common.status.copied') : msg('common.action.copy')}
                data-tip={copied === 'ok' ? msg('common.status.copied') : msg('common.action.copy')}
                onClick={() => copy(value)}
              >
                {copied === 'ok' ? <Check size={14} strokeWidth={2} aria-hidden="true" /> : <Copy size={14} strokeWidth={1.75} aria-hidden="true" />}
              </button>
              <button
                type="button"
                className={`sx-iconbtn sx-textarea-expand-act${mode === 'edit' ? ' active' : ''}`}
                aria-label={msg('common.action.edit')}
                aria-pressed={mode === 'edit'}
                data-tip={msg('common.action.edit')}
                onClick={() => setMode('edit')}
              >
                <Pencil size={14} strokeWidth={1.75} aria-hidden="true" />
              </button>
              <button
                type="button"
                className={`sx-iconbtn sx-textarea-expand-act${mode === 'preview' ? ' active' : ''}`}
                aria-label={msg('app.editor.mdPreview')}
                aria-pressed={mode === 'preview'}
                data-tip={msg('app.editor.mdPreview')}
                onClick={() => setMode('preview')}
              >
                <Eye size={14} strokeWidth={1.75} aria-hidden="true" />
              </button>
              <button
                type="button"
                className="sx-editor-modal-close"
                aria-label={msg('common.action.close')}
                data-tip={msg('common.action.close')}
                onClick={closeModal}
              >
                <X size={16} strokeWidth={1.75} aria-hidden="true" />
              </button>
            </span>
          }
        >
          {mode === 'edit' ? (
            <div className="sx-textarea-expand-body">
              <textarea
                aria-label={msg('app.editor.modalAria', { title: modalTitle })}
                value={value}
                placeholder={placeholder}
                disabled={disabled}
                spellCheck={spellCheck}
                onChange={(e) => onChange(e.target.value)}
                autoFocus
              />
            </div>
          ) : (
            <div className="sx-textarea-expand-preview files-md" aria-label={msg('app.editor.previewAria', { title: modalTitle })}>
              {value.trim() === '' ? (
                <p className="sx-textarea-expand-empty">{msg('app.editor.nothingToPreview')}</p>
              ) : (
                <MarkdownCached md={value} components={mdComponentsPlain} />
              )}
            </div>
          )}
        </ModalShell>
      )}
    </div>
  );
}
