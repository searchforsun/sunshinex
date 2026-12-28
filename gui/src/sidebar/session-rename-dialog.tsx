import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { msg } from '../i18n';
import { BusyContent } from '../components/busy';

/**
 * 会话改名弹窗(侧栏双击/顶栏菜单共用形态):标题输入 + 取消/确认;Enter 提交、Esc 取消。
 * portal 到 body 避免侧栏浮窗/滚动容器叠层压住弹窗;busy 锁禁双发。
 */
export function SessionRenameDialog(props: {
  readonly initialTitle: string;
  readonly busy?: boolean;
  readonly onCancel: () => void;
  readonly onConfirm: (title: string) => void;
}): JSX.Element {
  const [draft, setDraft] = useState(props.initialTitle);
  const busy = props.busy === true;
  const submit = (): void => {
    if (busy || draft.trim() === '') return;
    props.onConfirm(draft);
  };
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      e.stopPropagation();
      if (!busy) props.onCancel();
    };
    document.addEventListener('keydown', onKey, true);
    return () => document.removeEventListener('keydown', onKey, true);
  }, [busy, props.onCancel]);
  return createPortal(
    <div className="modal-overlay">
      <div className="modal-body rename-dialog" role="dialog" aria-modal="true" aria-label={msg('chat.topbar.menu.rename')}>
        <div className="dirpicker-head">{msg('chat.topbar.menu.rename')}</div>
        <input
          className="chat-title-input"
          value={draft}
          maxLength={40}
          autoFocus
          aria-label={msg('chat.topbar.rename.titleLabel')}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              submit();
            }
            if (e.key === 'Escape') {
              e.stopPropagation();
              if (!busy) props.onCancel();
            }
          }}
        />
        <div className="dirpicker-foot">
          <button type="button" disabled={busy} onClick={props.onCancel}>
            {msg('common.action.cancel')}
          </button>
          <button type="button" className="primary" disabled={busy || draft.trim() === ''} aria-busy={busy} onClick={submit}>
            <BusyContent busy={busy}>{msg('common.action.confirm')}</BusyContent>
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
