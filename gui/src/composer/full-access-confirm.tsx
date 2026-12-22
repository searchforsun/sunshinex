import { t } from '../i18n';
import { ModalShell } from '../components/modal-shell';

/** full-access 升档确认弹窗（隔离路线 5 单一组件）：全部选档入口共用——会话内 pill/欢迎页/辅助对话/
 *  定时任务/群聊/通道配置/计划卡完全访问实施。正文警示黄（`sx-fa-confirm-body`），取消左、开启右。
 *  权威门在 daemon 409 needsConfirm；弹窗只做客户端意愿收集，取消/Esc/遮罩都只关门零副作用。 */
export function FullAccessConfirmDialog({ onCancel, onConfirm }: { onCancel: () => void; onConfirm: () => void }): JSX.Element {
  return (
    <ModalShell
      title={t('Enable full access?', '开启完全访问？')}
      onClose={onCancel}
      modifier="sx-turn-confirm"
      portal
      closeButton={false}
    >
      <div className="sx-turn-confirm-body sx-fa-confirm-body">
        <p>{t("The agent will run any command with your account's permissions, without asking.", 'AI 将以你的账户权限执行任意命令，不再逐条确认。')}</p>
        <p>{t('Local files and credentials can be read and sent out; some actions cannot be undone.', '本机文件与凭据可被读取并外发，部分操作无法撤销。')}</p>
      </div>
      <div className="sx-turn-confirm-actions">
        <button type="button" onClick={onCancel}>{t('Cancel', '取消')}</button>
        <button type="button" className="primary" onClick={onConfirm}>{t('Enable full access', '开启完全访问')}</button>
      </div>
    </ModalShell>
  );
}
