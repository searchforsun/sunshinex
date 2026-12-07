import { useCallback, useState } from 'react';
import { errText, pathBasename } from '../ui-util';
import { t } from '../i18n';
import { ModalField, ModalShell } from '../settings/components';
import { parseRemoteRoot } from '../root-scheme';
import { Cloud, FolderOpen, Monitor } from 'lucide-react';

/**
 * 工作区项目编辑弹窗单点(公共项目组件;2026-12-06 用户裁定「重命名项目→编辑工作区项目」+同日
 * 追加「入口处是工作区项目,内部弹窗还是使用项目」:弹窗标题=「编辑项目」,入口菜单项保留全名;
 * 回显与创建弹窗同款三段结构,仅项目名称可编辑,设备/源文件夹禁用展示但可见——编辑者能看到
 * 项目归属,不只改个名)——同一弹窗两个消费方共用:①ProjectSelect 行 hover ⋯ 行菜单(项目选择
 * 下拉内);②侧栏 ProjectMenu 组头 ⋯ 菜单。hook 持弹窗开合/草稿/在途/错误态,`beginRename`
 * 开窗(快照=row 全形:slug/root/kind/hostId/hostName/name——设备与文件夹标签由快照合成),
 * `renameDialog` 交宿主渲染即可(ModalShell portal 到 body,装配点随既有弹层惯例)。
 *
 * 提交链:conn.renameWorkspace(slug, name) → POST /workspaces/rename(Task A 端点:trim/60 UTF-16
 * 码元限长/控制符 400 中文兜底,空串=清除别名)→ 成功关窗+onRenamed 回调(宿主重拉 /workspaces 清单,
 * 别名即时上屏;daemon afterRename 亦广播 workspaces 帧,双走幂等)→ 失败错误行可见+弹窗不关
 * (重按=重试,纪律同 ProjectCreateDialog 补链失败面)。conn 缺 renameWorkspace(旧桩/降级面)
 * =beginRename 不开窗+renameDialog 恒 null——行菜单/组头菜单项由调用方按 conn 在场性收放。
 *
 * 设备标签合成:远程=hostName 优先回 hostId(用户段需 remoteHosts join,组头面无清单故不拆);
 * 本地=「此电脑」。文件夹标签:远程=parseRemoteRoot 拆 path 段;本地=root 原样。
 *
 * 限长 60 = native maxLength(UTF-16 码元计数单位),与后端 WORKSPACE_NAME_MAX=60(name.length
 * 判)对齐(progress.md 携带项:勿用「码点」量纲)。
 */

/** 连接面(收窄子集):唯一写面 renameWorkspace;缺席=本 hook 全降级(弹窗不出) */
export interface RenameWorkspaceConn {
  renameWorkspace?(slug: string, name: string): Promise<{ ok: true }>;
}

/** 编辑快照(行全形;设备/文件夹禁用展示的标签合成源)。addr=主机地址串(user@ip,2026-12-07
 *  用户裁定「详情在编辑时露」——设备行=别名 · 地址;别名缺省回 hostId) */
export interface WorkspaceEditSnapshot {
  slug: string;
  root: string;
  name: string;
  kind?: 'local' | 'remote';
  hostId?: string;
  hostName?: string;
  addr?: string;
}

/** 项目名称上限:60 UTF-16 码元(native maxLength 计数单位),与后端 WORKSPACE_NAME_MAX=60 对齐 */
const NAME_MAX = 60;

export function useRenameWorkspace(
  /** 连接面(可选:ProjectSelect 的 conn prop 本身可缺席=纯本地降级;缺 renameWorkspace 同效) */
  conn: RenameWorkspaceConn | undefined,
  /** 改名落档成功回调(宿主重拉清单;缺席=只关窗,清单回源交 daemon 广播链) */
  onRenamed?: () => void,
): {
  /** 开「编辑项目」弹窗:快照=row 全形(设备/文件夹标签合成源) */
  beginRename: (row: WorkspaceEditSnapshot) => void;
  /** 弹窗 JSX(宿主只管渲染;conn 缺 renameWorkspace=恒 null=全降级) */
  renameDialog: JSX.Element | null;
} {
  /** 在座行(null=弹窗收);draft=名称草稿;busy/err=提交在途/失败行(失败不关窗可重试) */
  const [target, setTarget] = useState<WorkspaceEditSnapshot | null>(null);
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  /** useCallback 恒稳(memo 分区判等面,ProjectMenu ProjectsSection 消费同款纪律):conn 引用
   *  稳定(App 实传整只 Connection)——重渲不换身份,侧栏 memo 分区零击穿 */
  const beginRename = useCallback(
    (row: WorkspaceEditSnapshot): void => {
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
        title={t('Edit project', '编辑项目')}
        portal
        backdropClose={false}
        modifier="sx-pcd"
        onClose={() => {
          if (!busy) setTarget(null);
        }}
      >
        <div className="sx-pcd-body">
          {/* ---- 项目名称(唯一可编辑面;60 码元限长。「最多 60 个字符」hint 退役:2026-12-07
                  用户裁定「不要显示字数限制」——native maxLength 静默兜底) ---- */}
          <ModalField label={t('Project name', '项目名称')}>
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
          {/* ---- 设备(禁用展示:归属可见不可改——编辑不改执行位置,迁移=删除重建;图标分流
                  远程 Cloud/本地 Monitor。2026-12-07 用户裁定「详情在编辑时露」:远程行=
                  别名 · 地址(别名缺省回 hostId,地址随快照在场才显) ---- */}
          <ModalField label={t('Device', '设备')}>
            <div className="sx-pcd-picked sx-pcd-locked">
              {target.kind === 'remote' ? <Cloud size={14} strokeWidth={1.75} aria-hidden="true" /> : <Monitor size={14} strokeWidth={1.75} aria-hidden="true" />}
              <span className="dirpicker-path">
                {(() => {
                  if (target.kind !== 'remote') return t('This PC', '此电脑');
                  const alias = (target.hostName ?? '').trim() !== '' ? (target.hostName ?? '').trim() : (target.hostId ?? '');
                  return target.addr !== undefined && target.addr !== '' ? `${alias} · ${target.addr}` : alias;
                })()}
              </span>
            </div>
          </ModalField>
          {/* ---- 源文件夹(禁用展示:远程拆 path 段,本地原样) ---- */}
          <ModalField label={t('Source folder', '源文件夹')}>
            <div className="sx-pcd-picked sx-pcd-locked">
              <FolderOpen size={14} strokeWidth={1.75} aria-hidden="true" />
              <span className="dirpicker-path">
                {(() => {
                  if (target.kind !== 'remote') return target.root;
                  try {
                    return parseRemoteRoot(target.root).path;
                  } catch {
                    return target.root; // 畸形 URI 兜底原样(注册面严格门本应拦)
                  }
                })()}
              </span>
            </div>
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

/** 供调用方合成快照的便利函数(slug 必带;name 缺省回 basename——别名优先由调用方先行;
 *  addr 可选透传=编辑弹窗设备行详情段数据源) */
export function workspaceEditSnapshot(row: {
  slug: string;
  root?: string;
  name?: string;
  kind?: 'local' | 'remote';
  hostId?: string;
  hostName?: string;
  addr?: string;
}): WorkspaceEditSnapshot {
  const alias = (row.name ?? '').trim();
  return {
    slug: row.slug,
    root: row.root ?? '',
    name: alias !== '' ? alias : pathBasename(row.root ?? row.slug),
    ...(row.kind !== undefined ? { kind: row.kind } : {}),
    ...(row.hostId !== undefined ? { hostId: row.hostId } : {}),
    ...(row.hostName !== undefined ? { hostName: row.hostName } : {}),
    ...(row.addr !== undefined ? { addr: row.addr } : {}),
  };
}
