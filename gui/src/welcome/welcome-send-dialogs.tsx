import { createPortal } from 'react-dom';
import { t } from '../i18n';
import { BusyContent } from '../components/busy';

/** D62 批E 自 WelcomeComposer 平移的三个全局 portal 对话框:
 *  JSX 与宿主原段逐字等价,输入面全经 props 注入零闭包依赖;状态与发送编排仍宿主自持。 */

/** 发送前切换确认(全局 portal):branchDiffStat 代价面;脏树=提交信息框+±数量。
 *  统计中显式加载态(「加载期间没有禁用发送按钮/提示未提交却不显示提交
 *  并发送信息」):统计文案替代误导性未提交文案,确认钮待数禁用(盲确认禁令);拉取失败
 *  (missing)不示数仍可确认——「拉不到=不示数仍确认」契约不变 */
export function WelcomeSwitchDialog({
  pending,
  msg,
  onMsg,
  busy,
  onSend,
  onClose,
}: {
  pending: { branch: string; stat: { files: number; added: number; deleted: number; dirty: number; dirtyAdded: number; dirtyDeleted: number; missing: boolean } | null };
  msg: string;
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
      <div className="modal-body sx-dirty-dialog" role="dialog" aria-label={t('Switch and send', '切换并发送')} aria-busy={counting} onClick={(e) => e.stopPropagation()}>
        <p className="sx-dirty-target">
          {t('Send after switching to', '发送后切换到')} <b>{switchPending.branch}</b>
        </p>
        <p className="sx-dirty-text">
          {counting
            ? t('Counting branch differences...', '正在统计分支差异...')
            : stat.missing
              ? t('Uncommitted changes may block the switch; committed history is unaffected.', '未提交改动可能阻断切换；已提交历史不受影响')
              : stat.dirty > 0
                ? t(`Uncommitted changes (+${stat.dirtyAdded} −${stat.dirtyDeleted}) will be committed first; type a message or leave empty for the default.`, `有未提交改动（+${stat.dirtyAdded} −${stat.dirtyDeleted}），将先提交；可输入提交信息，留空用缺省`)
                : stat.files === 0
                  ? t('No file differences between the branches.', '目标分支与当前无文件差异')
                  : t(`The workspace will update ${stat.files} files (+${stat.added} −${stat.deleted}).`, `工作区 ${stat.files} 个文件将被更新（+${stat.added} −${stat.deleted}）`)}
        </p>
        {!counting && !stat.missing && stat.dirty > 0 && (
          <input
            className="sx-dirty-msg"
            aria-label={t('Commit message', '提交信息')}
            placeholder={t('Commit message (optional)', '提交信息（可留空）')}
            value={msg}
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
            {t('Cancel', '取消')}
          </button>
          <button type="button" className="primary" disabled={busy || counting} aria-busy={counting || busy} onClick={onSend}>
            <BusyContent busy={counting || busy}>
              {counting ? t('Counting...', '统计中...') : t('Switch and send', '切换并发送')}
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
      <div className="modal-body sx-dirty-dialog" role="dialog" aria-label={t('Isolated workspace needs a new branch', '隔离工作区将创建新分支')}>
        <p className="sx-dirty-target">
          {t('The isolated workspace will create a new branch', '隔离工作区将创建新分支')}
        </p>
        <p className="sx-dirty-text">
          {t(`The current branch ${current} is checked out by the main workspace, so isolation needs its own branch. Leave empty for an auto-generated name.`, `当前分支 ${current} 已被主工作区签出，隔离工作区需在新分支上工作；留空将自动随机命名`)}
        </p>
        <input
          className="sx-dirty-msg"
          aria-label={t('New branch name', '新分支名')}
          placeholder={t('New branch name (empty = auto)', '新分支名（留空自动命名）')}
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
            {t('Cancel', '取消')}
          </button>
          <button type="button" disabled={busy} onClick={onPickAnother}>
            {t('Pick another branch', '重选分支')}
          </button>
          <button type="button" className="primary" disabled={busy} aria-busy={busy} onClick={() => onCreate(newBranch.trim())}>
            <BusyContent busy={busy}>{t('Create branch and isolate', '创建分支并隔离')}</BusyContent>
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
      <div className="modal-body sx-dirty-dialog" role="dialog" aria-label={t('Branch already checked out', '分支已被签出')}>
        <p className="sx-dirty-target">
          {t('Branch already checked out', '分支已被签出')} <b>{heldBranch === '' ? '' : heldBranch}</b>
        </p>
        <p className="sx-dirty-text">
          {t('Pick another branch, or create a new one (empty = auto name).', '请选择其他分支，或新建一个（留空自动命名）')}
        </p>
        <input
          className="sx-dirty-msg"
          aria-label={t('New branch name', '新分支名')}
          placeholder={t('New branch name (empty = auto)', '新分支名（留空自动命名）')}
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
            {t('Cancel', '取消')}
          </button>
          <button type="button" disabled={busy} onClick={onPickAnother}>
            {t('Pick another branch', '重选分支')}
          </button>
          <button
            type="button"
            className="primary"
            disabled={busy}
            aria-busy={busy}
            onClick={() => onCreate(newBranch.trim())}
          >
            <BusyContent busy={busy}>{t('Create branch and isolate', '创建分支并隔离')}</BusyContent>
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
      <div className="modal-body sx-iso-dialog" role="dialog" aria-label={t('Isolated workspace', '隔离工作区')} onClick={(e) => e.stopPropagation()}>
        <p className="sx-dirty-target">{t('Isolated workspace (git worktree)', '隔离工作区（git worktree）')}</p>
        <p className="sx-dirty-text">
          {t('Works in a dedicated branch copy; the main workspace stays clean.', '在独立分支的副本中工作，主工作区不受影响')}
        </p>
        <div className="sx-dirty-actions">
          <button type="button" onClick={onClose}>
            {t('Cancel', '取消')}
          </button>
          <button type="button" className="primary" onClick={onConfirm}>
            {t('Turn on isolation', '开启隔离')}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
