import { useState } from 'react';
import { msg } from '../i18n';
import { ModalShell } from '../components/modal-shell';
import { BusyContent } from '../components/busy';
import { withMinSpin } from '../ui-util';

/** full-access 升档确认弹窗（隔离路线 5 单一组件）：全部选档入口共用——会话内 pill/欢迎页/辅助对话/
 *  定时任务/群聊/通道配置/计划卡完全访问实施。正文警示黄（`sx-fa-confirm-body`），取消左、开启右。
 *  权威门在 daemon 409 needsConfirm；弹窗只做客户端意愿收集，取消/Esc/遮罩都只关门零副作用
 *  （onConfirm 返回 Promise 时弹窗在途原地 loading 并禁关闭）。 */
export function FullAccessConfirmDialog({ onCancel, onConfirm }: { onCancel: () => void; onConfirm: () => void | Promise<unknown> }): JSX.Element {
  const [pending, setPending] = useState(false);
  const confirm = (): void => {
    if (pending) return;
    const result = onConfirm();
    if (result !== undefined && typeof (result as PromiseLike<unknown>).then === 'function') {
      setPending(true);
      void withMinSpin(Promise.resolve(result)).catch(() => undefined).finally(() => setPending(false));
    }
  };
  return (
    <ModalShell
      title={msg('chat.mode.faConfirm.title')}
      onClose={() => { if (!pending) onCancel(); }}
      modifier="sx-turn-confirm"
      portal
      closeButton={false}
    >
      <div className="sx-turn-confirm-body sx-fa-confirm-body">
        <p>{msg('chat.mode.faConfirm.bodyAccount')}</p>
        <p>{msg('chat.mode.faConfirm.bodyCredentials')}</p>
      </div>
      <div className="sx-turn-confirm-actions">
        <button type="button" disabled={pending} onClick={onCancel}>{msg('common.action.cancel')}</button>
        <button type="button" className="primary" disabled={pending} aria-busy={pending} onClick={confirm}>
          <BusyContent busy={pending}>{msg('chat.mode.faConfirm.confirm')}</BusyContent>
        </button>
      </div>
    </ModalShell>
  );
}
