import { useCallback, useEffect, useRef, useState } from 'react';
import { Folder } from 'lucide-react';
import { t } from '../i18n';
import { SunxIcon } from '../sunx-icon';
import { platformMeta } from '../channel-platforms';
import { CardCopy } from '../components/project-row-ui';
import { ModalShell } from '../components/modal-shell';
import { BusyContent } from '../components/busy';

export interface WorkspaceDeleteRefs {
  sessions: { count: number; items: Array<{ title: string; kind: string; parent: string; platform: string }> };
  channels: Array<{ name: string; platform: string }>;
}

/** 删除工作区项目连接面（ProjectSelect 下拉行菜单与侧栏项目组头 ⋯ 菜单共用单点） */
export interface DeleteWorkspaceConn {
  workspaceRefs?(slug: string): Promise<WorkspaceDeleteRefs>;
  deleteWorkspace?(slug: string): Promise<{ ok: true }>;
}

/**
 * 删除工作区项目弹窗单点(投影自 ProjectSelect 既有实现，侧栏项目组头菜单复用):
 * beginDelete 开确认窗 → 拉 /workspace/refs 展示仍绑定的会话/通道 → 承载未清(会话>0 或
 * 通道引用)=只显「知道了」禁用删除；全清后确认 → deleteWorkspace(整删 projectsRoot/<slug>
 * 应用持久化夹并注销工作区) → onRemoved 回源清单。conn 缺 refs/注销面=菜单项不渲染。
 */
export function useDeleteWorkspace(
  conn: DeleteWorkspaceConn | undefined,
  onRemoved?: () => void,
): {
  beginDelete: (row: { slug: string; name: string }) => void;
  deleteDialog: JSX.Element | null;
} {
  const onRemovedRef = useRef(onRemoved);
  onRemovedRef.current = onRemoved;
  const [deleteDlg, setDeleteDlg] = useState<{
    slug: string;
    name: string;
    refs: WorkspaceDeleteRefs | null;
    error: string;
    deleting?: boolean;
  } | null>(null);
  useEffect(() => {
    if (deleteDlg === null || deleteDlg.refs !== null || conn?.workspaceRefs === undefined) return;
    let alive = true;
    conn.workspaceRefs(deleteDlg.slug).then(
      (refs) => {
        if (alive) setDeleteDlg((v) => (v !== null && v.slug === deleteDlg.slug ? { ...v, refs } : v));
      },
      (e: unknown) => {
        if (alive) setDeleteDlg((v) => (v !== null && v.slug === deleteDlg.slug ? { ...v, refs: { sessions: { count: 0, items: [] }, channels: [] }, error: e instanceof Error ? e.message : String(e) } : v));
      },
    );
    return () => {
      alive = false;
    };
  }, [deleteDlg, conn]);

  const beginDelete = useCallback((row: { slug: string; name: string }): void => {
    setDeleteDlg({ slug: row.slug, name: row.name, refs: null, error: '' });
  }, []);

  const deleteDialog = deleteDlg === null ? null : (
    <ModalShell
      title={t('Delete workspace project', '删除工作区项目')}
      onClose={() => { if (deleteDlg.deleting !== true) setDeleteDlg(null); }}
      modifier="sx-turn-confirm"
      portal
      closeButton={false}
    >
      <div className="sx-turn-confirm-body">
        <p>{t(`Delete project "${deleteDlg.name}"?`, `删除项目「${deleteDlg.name}」?`)}</p>
        {deleteDlg.refs === null ? (
          <p className="sx-turn-confirm-note">{t('Checking references...', '正在检查引用...')}</p>
        ) : (
          <>
            {deleteDlg.refs.channels.length > 0 && (
              <>
                <p className="sx-turn-confirm-note" style={{ color: 'var(--err)' }}>
                  {t('Channels still bound to this project. Delete them or switch their workspace first:', '以下通道仍绑定该项目,请先删除通道或在设置中更换其工作区绑定:')}
                </p>
                <ul className="sx-turn-confirm-files">
                  {deleteDlg.refs.channels.map((c) => (
                    <li key={c.name}>
                      <span>{c.name}</span>
                      <span className="sx-turn-confirm-tag">{c.platform}</span>
                      <CardCopy text={c.name} label={t('Copy channel name', '复制通道名')} />
                    </li>
                  ))}
                </ul>
              </>
            )}
            {deleteDlg.refs.sessions.count > 0 ? (
              <>
                <p className="sx-turn-confirm-note" style={{ color: deleteDlg.refs.channels.length > 0 ? undefined : 'var(--err)' }}>
                  {t(`This project still has ${deleteDlg.refs.sessions.count} sessions. Delete them in the sidebar first:`, `该项目仍有 ${deleteDlg.refs.sessions.count} 个会话,请先在侧栏项目组中删除这些会话:`)}
                </p>
                <ul className="sx-turn-confirm-files">
                  {deleteDlg.refs.sessions.items.map((s, i) => {
                    // 副标题后缀(「不是单纯类别名,是对应的项目名称/sunx
                    // 群聊名称/通道名称,前置对应图标区分」):承载图标+承载实名随行
                    const ParentIcon = s.kind === 'sunx' ? SunxIcon : s.kind === 'channel' && s.platform !== '' ? platformMeta(s.platform).Icon : Folder;
                    return (
                    <li key={i}>
                      <span>
                        {s.title}
                        <span className="sx-turn-confirm-tag" style={{ marginLeft: 8, display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                          <ParentIcon size={14} strokeWidth={1.75} aria-hidden="true" />
                          {s.parent}
                        </span>
                      </span>
                      <CardCopy text={s.title} label={t('Copy session title', '复制会话标题')} />
                    </li>
                    );
                  })}
                </ul>
              </>
            ) : (
              <p className="sx-turn-confirm-note">{t('No sessions in this project.', '该项目暂无会话。')}</p>
            )}
            {deleteDlg.refs.sessions.count === 0 && deleteDlg.refs.channels.length === 0 && (
              <p className="sx-turn-confirm-note">
                {t('Deleting removes the project from the picker and clears its saved app data. Your project source folder is not touched.', '删除将移除工作区项目并清理其应用持久化数据（注册档/会话/记忆/任务账本），不会删除项目源文件夹中的文件。')}
              </p>
            )}
          </>
        )}
        {deleteDlg.error !== '' && <p className="sx-turn-confirm-note" style={{ color: 'var(--err)' }}>{deleteDlg.error}</p>}
      </div>
      <div className="sx-turn-confirm-actions">
        {(() => {
          const blocked = deleteDlg.refs !== null && (deleteDlg.refs.channels.length > 0 || deleteDlg.refs.sessions.count > 0);
          if (blocked) {
            return (
              <button type="button" onClick={() => setDeleteDlg(null)}>
                {t('Got it', '知道了')}
              </button>
            );
          }
          return (
            <>
              <button type="button" disabled={deleteDlg.deleting === true} onClick={() => setDeleteDlg(null)}>
                {t('Cancel', '取消')}
              </button>
              <button
                type="button"
                className="sx-danger-solid"
                disabled={deleteDlg.refs === null || deleteDlg.deleting === true}
                aria-busy={deleteDlg.deleting === true}
                onClick={() => {
                  if (deleteDlg.refs === null || deleteDlg.deleting === true) return;
                  setDeleteDlg({ ...deleteDlg, deleting: true, error: '' });
                  conn?.deleteWorkspace?.(deleteDlg.slug).then(
                    () => {
                      setDeleteDlg(null);
                      onRemovedRef.current?.();
                    },
                    (e: unknown) => setDeleteDlg({ ...deleteDlg, deleting: false, error: e instanceof Error ? e.message : String(e) }),
                  );
                }}
              >
                <BusyContent busy={deleteDlg.deleting === true}>{t('Delete workspace project', '删除工作区项目')}</BusyContent>
              </button>
            </>
          );
        })()}
      </div>
    </ModalShell>
  );

  return { beginDelete, deleteDialog };
}
