import { useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { msg } from './i18n';
import { BusyContent } from './components/busy';

/** 分支切换单点(「每次切换都弹确认,说明代价」):
 *  选中分支(切换/新建)即拉代价面(branchDiffStat:numstat 汇总+未提交改动数/±行数)弹确认框——
 *  干净树=「切换到 <b>:工作区 N 个文件将被更新(+X −Y)」,取消/切换双钮;
 *  有未提交改动=提交信息输入框(可留空走缺省文案)+「+A −D」数量面,取消/提交并切换;
 *  代价面拉取失败仍确认(文案不示数,不静默切换)。其他失败经 onError 回显。
 *  统计中显式加载态(「加载期间没有禁用发送按钮」):统计文案+确认钮待数
 *  禁用(盲切禁令);拉取失败(missing)不示数仍可确认——原契约不变 */
export function useBranchSwitch(opts: {
  conn: {
    gitCheckout(root: string, branch: string, create?: boolean): Promise<void>;
    gitCommitCheckout?(root: string, branch: string, create?: boolean, message?: string): Promise<void>;
    branchDiffStat?(root: string, branch: string): Promise<{ files: number; added: number; deleted: number; dirty: number; dirtyAdded: number; dirtyDeleted: number; missing: boolean }>;
  };
  root: string;
  onSwitched: () => void;
  onError: (msg: string) => void;
}): { switchTo: (branch: string, create?: boolean) => void; dialog: JSX.Element | null } {
  const { conn, root, onSwitched, onError } = opts;
  const [pending, setPending] = useState<{ branch: string; create: boolean; stat: { files: number; added: number; deleted: number; dirty: number; dirtyAdded: number; dirtyDeleted: number; missing: boolean } | null } | null>(null);
  const [commitMsg, setCommitMsg] = useState('');
  const [busy, setBusy] = useState(false);
  const msgInputRef = useRef<HTMLInputElement | null>(null);
  const msgOf = (err: unknown): string => (err instanceof Error ? err.message : String(err));
  const switchTo = (branch: string, create = false): void => {
    // 每次都确认:先弹(无数字),代价面异步到齐即补——选分支到弹窗零延迟,数字慢于首帧可接受
    setCommitMsg('');
    setPending({ branch, create, stat: null });
    conn.branchDiffStat?.(root, branch).then(
      (stat) => {
        setPending((p) => (p !== null && p.branch === branch ? { ...p, stat } : p));
        if (stat.dirty > 0) setTimeout(() => msgInputRef.current?.focus(), 50); // 脏树面:提交信息框 autoFocus
      },
      () => setPending((p) => (p !== null && p.branch === branch ? { ...p, stat: { files: 0, added: 0, deleted: 0, dirty: 0, dirtyAdded: 0, dirtyDeleted: 0, missing: true } } : p)), // 拉不到=不示数仍确认
    );
  };
  const run = (dirty: boolean): void => {
    if (pending === null) return;
    const op =
      dirty && typeof conn.gitCommitCheckout === 'function'
        ? conn.gitCommitCheckout(root, pending.branch, pending.create, commitMsg)
        : conn.gitCheckout(root, pending.branch, pending.create);
    setBusy(true);
    op.then(onSwitched, (err: unknown) => onError(msgOf(err))).finally(() => {
      setBusy(false);
      setPending(null);
      setCommitMsg('');
    });
  };
  const dirty = (pending?.stat?.dirty ?? 0) > 0;
  const counting = pending !== null && pending.stat === null;
  const hasStat = pending !== null && pending.stat !== null && !pending.stat.missing;
  const dialog =
    pending === null
      ? null
      : createPortal(
          <div className="modal-overlay" onClick={() => !busy && setPending(null)}>
            <div className="modal-body sx-dirty-dialog" role="dialog" aria-label={msg('sidebar.branch.switchAria')} aria-busy={counting} onClick={(e) => e.stopPropagation()}>
              <p className="sx-dirty-target">
                {pending.create ? msg('sidebar.branch.createSwitchTo') : msg('sidebar.branch.switchTo')} <b>{pending.branch}</b>
              </p>
              <p className="sx-dirty-text">
                {counting
                  ? msg('sidebar.branch.counting')
                  : hasStat
                  ? dirty
                    ? msg('sidebar.branch.dirtyCommit', { added: pending.stat!.dirtyAdded, deleted: pending.stat!.dirtyDeleted })
                    : pending.stat!.files === 0
                      ? msg('sidebar.branch.noDiff')
                      : msg('sidebar.branch.willUpdate', { files: pending.stat!.files, added: pending.stat!.added, deleted: pending.stat!.deleted })
                  : msg('sidebar.branch.mayBlock')}
              </p>
              {dirty && (
                <input
                  ref={msgInputRef}
                  className="sx-dirty-msg"
                  aria-label={msg('sidebar.branch.commitLabel')}
                  placeholder={msg('sidebar.branch.commitPlaceholder')}
                  value={commitMsg}
                  maxLength={200}
                  onChange={(e) => setCommitMsg(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') run(true);
                    if (e.key === 'Escape') setPending(null);
                  }}
                />
              )}
              <div className="sx-dirty-actions">
                <button type="button" disabled={busy} onClick={() => setPending(null)}>
                  {msg('common.action.cancel')}
                </button>
                {dirty && typeof conn.gitCommitCheckout === 'function' ? (
                  <button type="button" className="primary" disabled={busy || counting} aria-busy={counting || busy} onClick={() => run(true)}>
                    <BusyContent busy={counting || busy}>
                      {counting ? msg('sidebar.branch.countingShort') : busy ? msg('sidebar.branch.committing') : msg('sidebar.branch.commitAndSwitch')}
                    </BusyContent>
                  </button>
                ) : (
                  <button type="button" className="primary" disabled={busy || counting} aria-busy={counting || busy} onClick={() => run(false)}>
                    <BusyContent busy={counting || busy}>
                      {counting ? msg('sidebar.branch.countingShort') : busy ? msg('sidebar.branch.switching') : msg('sidebar.branch.switchBtn')}
                    </BusyContent>
                  </button>
                )}
              </div>
            </div>
          </div>,
          document.body,
        );
  return { switchTo, dialog };
}
