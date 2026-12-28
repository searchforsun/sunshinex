import { useEffect, useRef, useState } from 'react';
import type { RestorePlan } from '../../connection';
import { msg } from '../../i18n';
import { ModalShell } from '../../components/modal-shell';
import { BusyContent } from '../../components/busy';

/** 回退二次确认弹窗:取消 / 回退会话 / 回退会话和文件。挂 body——转录行在 content-visibility
 *  容器内,fixed 遮罩会被裁。文件清单为空或拉取失败时「和文件」置灰(没有可回退的记录) */
export function TurnConfirmDialog({ resend, loadPlan, onCancel, onConfirm }: {
  /** true=编辑重发(回退后发送编辑文本);false=回到此轮(纯回退) */
  resend: boolean;
  loadPlan: () => Promise<RestorePlan>;
  onCancel: () => void;
  onConfirm: (restoreFiles: boolean) => Promise<void>;
}): JSX.Element {
  const [files, setFiles] = useState<RestorePlan['files'] | null>(null);
  const [busy, setBusy] = useState(false);
  const [acting, setActing] = useState<'session' | 'files' | null>(null);
  const busyRef = useRef(false);
  const loadPlanRef = useRef(loadPlan);
  useEffect(() => {
    let alive = true;
    loadPlanRef.current().then(
      (p) => {
        if (alive) setFiles(p.files);
      },
      () => {
        if (alive) setFiles([]);
      },
    );
    return () => {
      alive = false;
    };
  }, []);
  // Esc/遮罩点击走守卫过的 cancel（busy 中不退）——ModalShell 壳面注入即原语义（D96）
  const cancel = (): void => {
    if (!busyRef.current) onCancel();
  };
  const confirm = (restoreFiles: boolean): void => {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setActing(restoreFiles ? 'files' : 'session');
    void onConfirm(restoreFiles).finally(() => {
      busyRef.current = false;
      setBusy(false);
      setActing(null);
    });
  };
  const title = resend ? msg('chat.rewind.titleResend') : msg('chat.rewind.titleTurn');
  return (
    <ModalShell title={title} onClose={cancel} modifier="sx-turn-confirm" portal closeButton={false}>
      <div className="sx-turn-confirm-body">
        <p>
          {resend
            ? msg('chat.rewind.bodyResend')
            : msg('chat.rewind.bodyTurn')}
        </p>
        {files === null && <p className="sx-turn-confirm-note">{msg('chat.rewind.checking')}</p>}
        {files !== null && files.length === 0 && <p className="sx-turn-confirm-note">{msg('chat.rewind.noChanges')}</p>}
        {files !== null && files.length > 0 && (
          <>
            <p className="sx-turn-confirm-note">{msg('chat.rewind.filesAffected', { count: files.length })}</p>
            <ul className="sx-turn-confirm-files">
              {files.map((f) => (
                <li key={f.path}>
                  <span>{f.path}</span>
                  {f.deleted && <span className="sx-turn-confirm-tag">{msg('chat.rewind.willBeDeleted')}</span>}
                </li>
              ))}
            </ul>
            <p className="sx-turn-confirm-note">{msg('chat.rewind.fileToolsNote')}</p>
          </>
        )}
      </div>
      <div className="sx-turn-confirm-actions">
        <button type="button" disabled={busy} onClick={cancel}>{msg('common.action.cancel')}</button>
        {/* 确认/继续钮=反色实心(.primary),取消=同色系 ghost */}
        <button type="button" className="primary" disabled={busy} aria-busy={busy && acting === 'session'} onClick={() => confirm(false)}>
          <BusyContent busy={busy && acting === 'session'}>{msg('chat.rewind.confirmSession')}</BusyContent>
        </button>
        <button type="button" className="primary" disabled={busy || files === null || files.length === 0} aria-busy={busy && acting === 'files'} onClick={() => confirm(true)}>
          <BusyContent busy={busy && acting === 'files'}>{msg('chat.rewind.confirmFiles')}</BusyContent>
        </button>
      </div>
    </ModalShell>
  );
}
