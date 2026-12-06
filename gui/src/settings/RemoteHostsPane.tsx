import { useCallback, useEffect, useRef, useState } from 'react';
import { t } from '../i18n';
import { errText } from '../ui-util';
import { EmptyState, ErrorBanner, ModalShell } from './components';
import { RemoteHostForm } from './RemoteHostForm';
import type { RemoteHost, RemoteHostInput } from '../connection-types';

/**
 * RemoteHostsPane(remote-workspace-ssh Task 13,spec §9;Codex Settings → Connections 同位):
 * 设置页「远程主机」管理面——主机档案列表/添加/编辑/删除/连接测试。
 *
 * 页面结构:节头「远程主机」+ 一句简介 + 「+ 添加主机」工具栏(搜索锚 remote.add)+ 每主机一行卡
 * (状态点+name 主行/host:port 副行+操作簇:连接测试/编辑/删除,ProvidersPane sx-rc 卡形克隆;
 * 状态点=●ready ○idle/connecting ⨯error 同 T12 DirPicker 形态,lastError 随点 title 悬浮、
 * error 行下随一行服务端最近错误)。停用行(enabled=false)照列出并带「已停用」标(DirPicker
 * 源选择屏过滤 enabled,管理面如实全列——档案可见才可改可删)。
 *
 * 添加/编辑都走弹窗(ModalShell+RemoteHostForm 单点表单件,T12 落):添加=create+test 调用序
 * (表单内建);编辑=initial 预填+onUpdate PATCH(口令不回显,「已设置,留空保持」占位,留空=
 * 省参不改)。删除单击即删(未引用直接移除;409 带引用=错误行透服务端中文「仍有工作区引用…」
 * ——opError 纪律,errText 原文呈现)。连接测试钮行级 loading 态(测试中…),成功重拉刷状态点、
 * 失败错误行透归一化中文。
 *
 * 全局面(channels pane 即全局先例——主机档案是机器级 HostStore 档,不随项目作用域):壳层不下发
 * root/scope;config-changed 'remote-hosts' 帧(T10 handlers CRUD 直发)经 refreshTick 收帧重拉
 * (useConfigChanged 合并 200ms,零轮询)。
 */

/** 远程主机面连接面(Task 11 六方法中 CRUD+test 五方法;结构满足即收,App 传整只 Connection;
 *  dirpicker 浏览面不归本 pane) */
export interface RemoteHostsPaneConn {
  remoteHosts(): Promise<RemoteHost[]>;
  remoteHostCreate(input: RemoteHostInput): Promise<{ ok: true; host: RemoteHost }>;
  remoteHostUpdate(id: string, patch: Partial<RemoteHostInput>): Promise<{ ok: true; host: RemoteHost }>;
  remoteHostDelete(id: string): Promise<{ ok: true }>;
  remoteHostTest(id: string): Promise<{ ok: true; state: 'ready' }>;
}

/** 行级操作在途(测试/删除共用单门——单行在途即全列禁再发,防并发写竞态) */
interface RowBusy {
  readonly id: string;
  readonly kind: 'test' | 'delete';
}

/** 弹窗态:add=创建表单;edit=编辑表单(携投影行预填) */
type PaneModal = { readonly mode: 'add' } | { readonly mode: 'edit'; readonly host: RemoteHost };

interface RemoteHostsPaneProps {
  readonly conn: RemoteHostsPaneConn;
  /** config-changed 'remote-hosts' tick(壳层 useConfigChanged 下发):变化即重拉(外部改动/
   *  他窗改档信号;0=初值,挂载首拉同拍) */
  readonly refreshTick?: number;
}

export function RemoteHostsPane({ conn, refreshTick = 0 }: RemoteHostsPaneProps): JSX.Element {
  /** 主机清单(null=首拉中);loadError=清单拉取失败;actionError=测试/删除写面错误行 */
  const [hosts, setHosts] = useState<RemoteHost[] | null>(null);
  const [loadError, setLoadError] = useState('');
  const [actionError, setActionError] = useState('');
  const [busy, setBusy] = useState<RowBusy | null>(null);
  const [modal, setModal] = useState<PaneModal | null>(null);

  /** 读面单拉(重试钮/tick 重拉/写面成功后回源共用单点;失败落 loadError 错误条) */
  const load = useCallback((): void => {
    conn.remoteHosts().then(
      (list) => {
        setHosts(list);
        setLoadError('');
      },
      (err: unknown) => setLoadError(errText(err)),
    );
  }, [conn]);

  // 挂载首拉 + config-changed 收帧重拉(refreshTick 变化=外部改动信号,零轮询)
  useEffect(() => {
    load();
  }, [load, refreshTick]);

  /** 连接测试:行级 loading(测试中…);成功重拉(池观测 state 投影刷新),失败错误行透服务端
   *  归一化中文(400 连接失败文案直达,不裸显 status) */
  const testHost = (h: RemoteHost): void => {
    if (busy !== null) return;
    setBusy({ id: h.id, kind: 'test' });
    setActionError('');
    conn.remoteHostTest(h.id).then(
      () => {
        setBusy(null);
        load();
      },
      (err: unknown) => {
        setBusy(null);
        setActionError(errText(err));
      },
    );
  };

  /** 删除:二次确认翻转态(Task 14 携带;T13 原单击即删翻案——未引用主机单击即删不可恢复):
   *  「删除」一击翻「确认删除?」(红底钮),3s 内再点才真删;失焦/3s 超时/点他行删除复位。
   *  行级单份状态(confirmDelId 存主机 id,''=无),不引入弹窗组件;带引用服务端 409 拒链不变 */
  const [confirmDelId, setConfirmDelId] = useState('');
  const confirmDelTimer = useRef<number | undefined>(undefined);
  const armDelete = (id: string): void => {
    window.clearTimeout(confirmDelTimer.current);
    setConfirmDelId(id);
    setActionError('');
    confirmDelTimer.current = window.setTimeout(() => setConfirmDelId(''), 3000);
  };
  const disarmDelete = (): void => {
    window.clearTimeout(confirmDelTimer.current);
    setConfirmDelId('');
  };
  useEffect(() => () => window.clearTimeout(confirmDelTimer.current), []); // 卸载清计时器
  const deleteHost = (h: RemoteHost): void => {
    if (busy !== null) return;
    disarmDelete();
    setBusy({ id: h.id, kind: 'delete' });
    setActionError('');
    conn.remoteHostDelete(h.id).then(
      () => {
        setBusy(null);
        load();
      },
      (err: unknown) => {
        setBusy(null);
        setActionError(errText(err));
      },
    );
  };

  const loading = hosts === null && loadError === '';
  const editing = modal !== null && modal.mode === 'edit' ? modal.host : null;
  return (
    <section className="sx-settings-form" aria-label="settings pane remote">
      <h2>{t('Remote hosts', '远程主机')}</h2>
      <p className="sx-provider-hint">
        {t('Manage SSH hosts for remote workspaces.', '管理远程工作区可连接的 SSH 主机。')}
      </p>
      <div className="sx-res-toolbar" data-setting-key="remote.add">
        <button
          type="button"
          className="sx-add-button"
          onClick={() => {
            setActionError('');
            setModal({ mode: 'add' });
          }}
        >
          {t('+ New host', '+ 添加主机')}
        </button>
      </div>
      {loadError !== '' && (
        <>
          <ErrorBanner text={loadError} />
          {hosts === null && (
            <div className="sx-card-actions">
              <button
                type="button"
                onClick={() => {
                  setLoadError('');
                  load();
                }}
              >
                {t('Retry', '重试')}
              </button>
            </div>
          )}
        </>
      )}
      {actionError !== '' && <ErrorBanner text={actionError} />}
      {loading && <EmptyState text={t('Loading…', '加载中…')} />}
      {!loading && hosts !== null && hosts.length === 0 && <EmptyState text={t('No hosts yet.', '暂无主机。')} />}
      {/* 主机行卡(sx-rc 克隆形):状态点(●○⨯ 同 DirPicker)+name 主行/host:port 副行+操作簇 */}
      <ul className="sx-rc-list">
        {(hosts ?? []).map((h) => {
          const dot = h.state === 'ready' ? '●' : h.state === 'error' ? '⨯' : '○';
          const dotCls = h.state === 'ready' ? 'is-ready' : h.state === 'error' ? 'is-error' : 'is-idle';
          const busyHere = busy !== null && busy.id === h.id;
          return (
            <li key={h.id} className="sx-rc">
              <div className="sx-rc-head">
                {/* 状态点:池最近观测投影;lastError 悬浮(title)——错误主因一瞥可达 */}
                <span className={`dp-src-dot ${dotCls}`} title={h.lastError} aria-hidden="true">
                  {dot}
                </span>
                <span className="sx-rc-title">{h.name}</span>
                <span className="sx-rc-subtitle">{`${h.host}${h.port !== undefined ? `:${h.port}` : ''}`}</span>
                {!h.enabled && <span className="sx-rc-subtitle">{t('Disabled', '已停用')}</span>}
                <span className="sx-rc-head-acts">
                  <button type="button" disabled={busy !== null} onClick={() => testHost(h)}>
                    {busyHere && busy.kind === 'test' ? t('Testing…', '测试中…') : t('Test', '测试')}
                  </button>
                  <button
                    type="button"
                    disabled={busy !== null}
                    onClick={() => {
                      setActionError('');
                      setModal({ mode: 'edit', host: h });
                    }}
                  >
                    {t('Edit', '编辑')}
                  </button>
                  <button
                    type="button"
                    disabled={busy !== null}
                    className={confirmDelId === h.id ? 'sx-del-arm' : undefined}
                    onBlur={confirmDelId === h.id ? disarmDelete : undefined}
                    onClick={() => {
                      if (confirmDelId === h.id) deleteHost(h);
                      else armDelete(h.id);
                    }}
                  >
                    {busyHere && busy.kind === 'delete'
                      ? t('Deleting…', '删除中…')
                      : confirmDelId === h.id
                        ? t('Confirm delete?', '确认删除?')
                        : t('Delete', '删除')}
                  </button>
                </span>
              </div>
              {/* error 行最近错误随列(服务端归一化中文,池观测投影) */}
              {h.state === 'error' && h.lastError !== undefined && h.lastError !== '' && (
                <div className="sx-provider-warn sx-remote-host-row-error">{h.lastError}</div>
              )}
            </li>
          );
        })}
      </ul>
      {/* 添加/编辑弹窗:ModalShell+RemoteHostForm 单点表单件(表单自带按钮簇/错误行/勾态)。
          编辑以主机 id 为 key——换行编辑强制重挂,预填态零残留;弹窗持快照行(open 期外部 tick
          重拉不扰动表单,落定 404=档案已删,错误行如实透出) */}
      {modal !== null && (
        <ModalShell
          title={editing !== null ? t(`Edit host · ${editing.name}`, `编辑主机 · ${editing.name}`) : t('Add SSH connection', '添加 SSH 连接')}
          onClose={() => setModal(null)}
          backdropClose={false}
        >
          {editing !== null ? (
            <RemoteHostForm
              key={editing.id}
              initial={editing}
              onUpdate={(patch) => conn.remoteHostUpdate(editing.id, patch)}
              onCreated={() => {
                setModal(null);
                load();
              }}
              onCancel={() => setModal(null)}
            />
          ) : (
            <RemoteHostForm
              onCreate={conn.remoteHostCreate}
              onTest={conn.remoteHostTest}
              onCreated={() => {
                setModal(null);
                load();
              }}
              onCancel={() => setModal(null)}
            />
          )}
        </ModalShell>
      )}
    </section>
  );
}
