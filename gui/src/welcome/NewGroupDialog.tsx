/**
 * 「新建群组」弹窗（群组规格 §6.4）：SUNX 组头入口；名称 1–60 字符、重名 409。
 * 门户到 body；表单结构复用 NewSunxDialog/DirPicker（modal-body sx-sunx-dialog + dirpicker-head +
 * sx-sunx-field + dirpicker-foot），不再自建群名输入框/按钮样式。
 */
import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { MessagesSquare, SquarePen } from 'lucide-react';
import { msg } from '../i18n';
import { BusyContent } from '../components/busy';

export interface NewGroupConn {
  createSunxGroup?(name: string): Promise<{ ok: true; group: { id: string; name: string } }>;
}

export function NewGroupDialog(props: {
  open: boolean;
  conn: NewGroupConn;
  onClose: () => void;
  onCreated: (group: { id: string; name: string }) => void;
  /** 「在会话中创建」入口(可选):传入即渲染按钮,点击先关弹窗再上抛 */
  onCreateInChat?: () => void;
}): JSX.Element | null {
  const { open, conn, onClose, onCreated, onCreateInChat } = props;
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const inputRef = useRef<HTMLInputElement | null>(null);

  const focusTimer = useRef<number | undefined>(undefined);
  useEffect(() => {
    if (!open) return;
    setName('');
    setBusy(false);
    setError('');
    focusTimer.current = window.setTimeout(() => inputRef.current?.focus(), 30);
    return () => window.clearTimeout(focusTimer.current); // 卸载清聚焦定时器（快关后不空转）
  }, [open]);

  // Esc 层级（ScheduleConfig 内层先收先例同款）：本弹窗=NewSunxDialog 的子层——capture 先捕+
  // stopPropagation，父弹窗（document 冒泡监听）不再连带整体关闭丢表单
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent): void => {
      if (e.key !== 'Escape') return;
      e.stopPropagation();
      if (!busy) onClose();
    };
    document.addEventListener('keydown', onKey, true);
    return () => document.removeEventListener('keydown', onKey, true);
  }, [busy, onClose, open]);

  if (!open) return null;

  const submit = async (): Promise<void> => {
    const n = name.trim();
    if (n === '' || busy || conn.createSunxGroup === undefined) return;
    setBusy(true);
    setError('');
    try {
      const r = await conn.createSunxGroup(n);
      setBusy(false);
      onCreated(r.group);
    } catch (e) {
      setBusy(false);
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  return createPortal(
    // 点外不关（与新建 Sunx 同口径：编辑性弹窗误触空白不丢表单；关闭走 ×/取消/Esc）
    <div className="modal-overlay">
      <div className="modal-body rename-dialog" role="dialog" aria-label={msg('sidebar.sunx.newGroup')}>
        <header className="dirpicker-head">
          <MessagesSquare size={24} strokeWidth={1.75} className="sx-sunx-dialog-mark" aria-hidden="true" />
          <span>{msg('sidebar.sunx.newGroup')}</span>
          <button type="button" aria-label="close group dialog" disabled={busy} onClick={onClose}>
            ✕
          </button>
        </header>
        <label className="sx-sunx-field">
          <span>{msg('common.field.name')}</span>
          <input
            ref={inputRef}
            aria-label={msg('group.new.nameLabel')}
            value={name}
            maxLength={60}
            placeholder={msg('group.new.namePlaceholder')}
            onChange={(e) => setName(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter') void submit(); }}
          />
        </label>
        {error !== '' && <p className="dirpicker-error" role="alert">{error}</p>}
        <footer className="dirpicker-foot">
          {onCreateInChat !== undefined && (
            <button
              type="button"
              className="sx-add-button sx-create-in-chat"
              aria-label={msg('common.action.createInChat')}
              disabled={busy}
              onClick={() => {
                onClose();
                onCreateInChat();
              }}
            >
              <SquarePen size={14} strokeWidth={1.75} aria-hidden="true" />
              {msg('common.action.createInChat')}
            </button>
          )}
          <button type="button" disabled={busy} onClick={onClose}>{msg('common.action.cancel')}</button>
          <button
            type="button"
            className="primary"
            disabled={busy || name.trim() === '' || conn.createSunxGroup === undefined}
            aria-busy={busy}
            onClick={() => { void submit(); }}
          >
            <BusyContent busy={busy}>{busy ? msg('common.status.creating') : msg('common.action.create')}</BusyContent>
          </button>
        </footer>
      </div>
    </div>,
    document.body,
  );
}
