import { useCallback, useState } from 'react';
import { errText } from '../ui-util';
import { t } from '../i18n';
import { ModalField, ModalShell } from '../settings/components';

/**
 * 工作区重命名弹窗单点(公共项目组件·组件二 Task C2,2026-12-06)——「重命名」动作的同一弹窗
 * 两个消费方共用:①ProjectSelect 行 hover ⋯ 行菜单(项目选择下拉内);②侧栏 ProjectMenu 组头
 * ⋯ 菜单(ProjectsSection removeAsk 菜单新增项)。hook 持弹窗开合/草稿/在途/错误态,`beginRename`
 * 开窗(预填显示名=别名优先、无别名回 basename——调用方取数),`renameDialog` 交宿主渲染即可
 * (ModalShell portal 到 body,装配点随既有弹层惯例)。
 *
 * 提交链:conn.renameWorkspace(slug, name) → POST /workspaces/rename(Task A 端点:trim/60 码元
 * 限长/控制符 400 中文兜底,空串=清除别名)→ 成功关窗+onRenamed 回调(宿主重拉 /workspaces 清单,
 * 别名即时上屏;daemon afterRename 亦广播 workspaces 帧,双走幂等)→ 失败错误行可见+弹窗不关
 * (重按=重试,纪律同 ProjectCreateDialog 补链失败面)。conn 缺 renameWorkspace(旧桩/降级面)
 * =beginRename 不开窗+renameDialog 恒 null——行菜单/组头菜单项由调用方按 conn 在场性收放。
 *
 * 限长 60 = native maxLength(UTF-16 码元计数单位),与后端 WORKSPACE_NAME_MAX=60(name.length
 * 判)对齐(progress.md 携带项:勿用「码点」量纲)。
 */

/** 连接面(收窄子集):唯一写面 renameWorkspace;缺席=本 hook 全降级(弹窗不出) */
export interface RenameWorkspaceConn {
  renameWorkspace?(slug: string, name: string): Promise<{ ok: true }>;
}

/** 项目名称上限:60 UTF-16 码元(native maxLength 计数单位),与后端 WORKSPACE_NAME_MAX=60 对齐 */
const NAME_MAX = 60;

export function useRenameWorkspace(
  /** 连接面(可选:ProjectSelect 的 conn prop 本身可缺席=纯本地降级;缺 renameWorkspace 同效) */
  conn: RenameWorkspaceConn | undefined,
  /** 改名落档成功回调(宿主重拉清单;缺席=只关窗,清单回源交 daemon 广播链) */
  onRenamed?: () => void,
): {
  /** 开「重命名」弹窗:slug=落档寻址;name=预填显示名(别名优先,无别名回 basename——调用方算) */
  beginRename: (row: { slug: string; name: string }) => void;
  /** 弹窗 JSX(宿主只管渲染;conn 缺 renameWorkspace=恒 null=全降级) */
  renameDialog: JSX.Element | null;
} {
  /** 在座行(null=弹窗收);draft=名称草稿;busy/err=提交在途/失败行(失败不关窗可重试) */
  const [target, setTarget] = useState<{ slug: string; name: string } | null>(null);
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  /** useCallback 恒稳(memo 分区判等面,ProjectMenu ProjectsSection 消费同款纪律):conn 引用
   *  稳定(App 实传整只 Connection)——重渲不换身份,侧栏 memo 分区零击穿 */
  const beginRename = useCallback(
    (row: { slug: string; name: string }): void => {
      if (conn?.renameWorkspace === undefined) return; // 旧桩缺写面:全降级不开窗(调用方菜单项同拍收)
      setErr('');
      setDraft(row.name);
      setTarget(row);
    },
    [conn],
  );

  /** 提交(renameWorkspace 落档):成功=关窗+回调;失败=错误行可见+弹窗不关(重按重试) */
  const submit = (): void => {
    if (target === null || busy || conn?.renameWorkspace === undefined) return;
    setBusy(true);
    setErr('');
    conn.renameWorkspace(target.slug, draft).then(
      () => {
        setBusy(false);
        setTarget(null);
        onRenamed?.();
      },
      (e: unknown) => {
        setBusy(false);
        setErr(errText(e));
      },
    );
  };

  const renameDialog =
    target !== null && conn?.renameWorkspace !== undefined ? (
      <ModalShell
        title={t('Rename project', '重命名项目')}
        portal
        backdropClose={false}
        modifier="sx-pcd"
        onClose={() => {
          if (!busy) setTarget(null);
        }}
      >
        <div className="sx-pcd-body">
          <ModalField
            label={t('Project name', '项目名称')}
            hint={t('Up to 60 characters', '最多 60 个字符')}
          >
            <input
              className="sx-setting-input"
              aria-label={t('Project name', '项目名称')}
              value={draft}
              maxLength={NAME_MAX} // native maxLength=UTF-16 码元计数,与后端 name.length 判长对齐
              autoFocus
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
                  e.preventDefault();
                  submit();
                }
              }}
            />
          </ModalField>
          {err !== '' && (
            <p className="dirpicker-error" role="alert">
              {err}
            </p>
          )}
        </div>
        <footer className="dirpicker-foot sx-pcd-foot">
          <button type="button" disabled={busy} onClick={() => setTarget(null)}>
            {t('Cancel', '取消')}
          </button>
          <button type="button" className="primary" disabled={busy} onClick={submit}>
            {busy ? t('Saving…', '保存中…') : t('Save', '保存')}
          </button>
        </footer>
      </ModalShell>
    ) : null;

  return { beginRename, renameDialog };
}
