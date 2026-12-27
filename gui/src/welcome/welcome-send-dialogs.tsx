import { createPortal } from 'react-dom';
import { msg } from '../i18n';
import { BusyContent } from '../components/busy';

/** D62 批E 自 WelcomeComposer 平移的三个全局 portal 对话框:
 *  JSX 与宿主原段逐字等价,输入面全经 props 注入零闭包依赖;状态与发送编排仍宿主自持。 */

/** 发送前切换确认(全局 portal):branchDiffStat 代价面;脏树=提交信息框+±数量。
 *  统计中显式加载态(「加载期间没有禁用发送按钮/提示未提交却不显示提交
 *  并发送信息」):统计文案替代误导性未提交文案,确认钮待数禁用(盲确认禁令);拉取失败
 *  (missing)不示数仍可确认——「拉不到=不示数仍确认」契约不变 */
export function WelcomeSwitchDialog({
  pending,
  commitMsg,
  onMsg,
  busy,
  onSend,
  onClose,
}: {
  pending: { branch: string; stat: { files: number; added: number; deleted: number; dirty: number; dirtyAdded: number; dirtyDeleted: number; missing: boolean } | null };
  commitMsg: string;
  onMsg: (v: string) => void;
  busy: boolean;
  onSend: () => void;
  onClose: () => void;
}): JSX.Element {
  const switchPending = pending;
  const stat = pending.stat; // 局部 const:布尔别名窄化在此不适用,解构后 stat === null 即全程收窄
  const counting = stat === null;
  return createPortal(
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal-body sx-dirty-dialog" role="dialog" aria-label={msg('welcome.send.switch.title')} aria-busy={counting} onClick={(e) => e.stopPropagation()}>
        <p className="sx-dirty-target">
          {msg('welcome.send.switch.target')} <b>{switchPending.branch}</b>
        </p>
        <p className="sx-dirty-text">
          {counting
            ? msg('welcome.send.switch.counting')
            : stat.missing
              ? msg('welcome.send.switch.dirtyNote')
              : stat.dirty > 0
                ? msg('welcome.send.switch.dirtyDetail', { dirtyAdded: stat.dirtyAdded, dirtyDeleted: stat.dirtyDeleted })
                : stat.files === 0
                  ? msg('welcome.send.switch.noDiff')
                  : msg('welcome.send.switch.updateDetail', { files: stat.files, added: stat.added, deleted: stat.deleted })}
        </p>
        {!counting && !stat.missing && stat.dirty > 0 && (
          <input
            className="sx-dirty-msg"
            aria-label={msg('welcome.send.field.commitMessage')}
            placeholder={msg('welcome.send.field.commitMessageOptional')}
            value={commitMsg}
            maxLength={200}
            autoFocus
            onChange={(e) => onMsg(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') onSend();
              if (e.key === 'Escape') onClose();
            }}
          />
        )}
        <div className="sx-dirty-actions">
          <button type="button" disabled={busy} onClick={onClose}>
            {msg('common.action.cancel')}
          </button>
          <button type="button" className="primary" disabled={busy || counting} aria-busy={counting || busy} onClick={onSend}>
            <BusyContent busy={counting || busy}>
              {counting ? msg('welcome.send.switch.busy') : msg('welcome.send.switch.title')}
            </BusyContent>
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}

/** 隔离未选异于当前的分支(「发送后没有提示创建新的分支,直接自动创建了任意分支?应该又弹窗提示」):
 *  发送前确认建新分支——输入留空=自动随机命名(显式同意),填名=按名新建/签出;重选分支=重开分支菜单 */
export function WelcomeIsoBranchDialog({
  current,
  newBranch,
  onNewBranch,
  busy,
  onClose,
  onPickAnother,
  onCreate,
}: {
  current: string;
  newBranch: string;
  onNewBranch: (v: string) => void;
  busy: boolean;
  onClose: () => void;
  onPickAnother: () => void;
  onCreate: (name: string) => void;
}): JSX.Element {
  return createPortal(
    // 点外不关（「编辑性弹窗不点空白关闭」——带输入框的分支弹窗误触不丢草稿）
    <div className="modal-overlay">
      <div className="modal-body sx-dirty-dialog" role="dialog" aria-label={msg('welcome.send.isoBranch.title')}>
        <p className="sx-dirty-target">
          {msg('welcome.send.isoBranch.headline')}
        </p>
        <p className="sx-dirty-text">
          {msg('welcome.send.isoBranch.body', { current })}
        </p>
        <input
          className="sx-dirty-msg"
          aria-label={msg('welcome.send.branch.nameLabel')}
          placeholder={msg('welcome.send.branch.namePlaceholder')}
          value={newBranch}
          maxLength={80}
          autoFocus
          onChange={(e) => onNewBranch(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') onCreate(newBranch.trim());
            if (e.key === 'Escape') onClose();
          }}
        />
        <div className="sx-dirty-actions">
          <button type="button" disabled={busy} onClick={onClose}>
            {msg('common.action.cancel')}
          </button>
          <button type="button" disabled={busy} onClick={onPickAnother}>
            {msg('welcome.send.branch.pickAnother')}
          </button>
          <button type="button" className="primary" disabled={busy} aria-busy={busy} onClick={() => onCreate(newBranch.trim())}>
            <BusyContent busy={busy}>{msg('welcome.send.branch.createIsolate')}</BusyContent>
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}

/** 隔离分支被占(全局 portal):输入框空=随机新分支;重选分支=重开分支菜单 */
export function WelcomeHeldBranchDialog({
  branch,
  newBranch,
  onNewBranch,
  busy,
  onClose,
  onPickAnother,
  onCreate,
}: {
  branch: string;
  newBranch: string;
  onNewBranch: (v: string) => void;
  busy: boolean;
  onClose: () => void;
  onPickAnother: () => void;
  onCreate: (name: string) => void;
}): JSX.Element {
  const heldBranch = branch;
  return createPortal(
    // 点外不关（同上：带输入框的编辑性弹窗）
    <div className="modal-overlay">
      <div className="modal-body sx-dirty-dialog" role="dialog" aria-label={msg('welcome.send.heldBranch.title')}>
        <p className="sx-dirty-target">
          {msg('welcome.send.heldBranch.title')} <b>{heldBranch === '' ? '' : heldBranch}</b>
        </p>
        <p className="sx-dirty-text">
          {msg('welcome.send.heldBranch.body')}
        </p>
        <input
          className="sx-dirty-msg"
          aria-label={msg('welcome.send.branch.nameLabel')}
          placeholder={msg('welcome.send.branch.namePlaceholder')}
          value={newBranch}
          maxLength={80}
          autoFocus
          onChange={(e) => onNewBranch(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Escape') onClose();
          }}
        />
        <div className="sx-dirty-actions">
          <button type="button" disabled={busy} onClick={onClose}>
            {msg('common.action.cancel')}
          </button>
          <button type="button" disabled={busy} onClick={onPickAnother}>
            {msg('welcome.send.branch.pickAnother')}
          </button>
          <button
            type="button"
            className="primary"
            disabled={busy}
            aria-busy={busy}
            onClick={() => onCreate(newBranch.trim())}
          >
            <BusyContent busy={busy}>{msg('welcome.send.branch.createIsolate')}</BusyContent>
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}

/** 全局弹窗(「弹窗是全局的」):portal 到 body——composer 祖先带定位上下文,
 *  内联 modal-overlay 的 fixed 会被困住落底部 */
export function WelcomeIsoDialog({ onConfirm, onClose }: { onConfirm: () => void; onClose: () => void }): JSX.Element {
  return createPortal(
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal-body sx-iso-dialog" role="dialog" aria-label={msg('welcome.send.iso.title')} onClick={(e) => e.stopPropagation()}>
        <p className="sx-dirty-target">{msg('welcome.send.iso.headline')}</p>
        <p className="sx-dirty-text">
          {msg('welcome.send.iso.body')}
        </p>
        <div className="sx-dirty-actions">
          <button type="button" onClick={onClose}>
            {msg('common.action.cancel')}
          </button>
          <button type="button" className="primary" onClick={onConfirm}>
            {msg('welcome.send.iso.confirm')}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
