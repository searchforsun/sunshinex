import { useCallback, useEffect, useState } from 'react';
import { Pencil, PlugZap } from 'lucide-react';
import { RemoteStatusBadge } from '../sidebar/project-menu-util';
import { t } from '../i18n';
import { errText, isRemoteExpose } from '../ui-util';
import { ConfirmDeleteButton, EmptyState, ErrorBanner, ModalShell } from './components';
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


/** 弹窗态:add=创建表单;edit=编辑表单(携投影行预填) */
type PaneModal = { readonly mode: 'add' } | { readonly mode: 'edit'; readonly host: RemoteHost };

interface RemoteHostsPaneProps {
  readonly conn: RemoteHostsPaneConn;
  /** config-changed 'remote-hosts' tick(壳层 useConfigChanged 下发):变化即重拉(外部改动/
   *  他窗改档信号;0=初值,挂载首拉同拍) */
  readonly refreshTick?: number;
}

export function RemoteHostsPane({ conn, refreshTick = 0 }: RemoteHostsPaneProps): JSX.Element {
  /** 主机清单(null=首拉中);loadError=清单拉取失败;delError=删除失败行内提示(2026-12-07
   *  用户裁定「只显示状态标」:连接态错误一律只落状态点(⨯+hover 原因),卡内不铺错误文案;
   *  删除 409(带引用)是操作反馈非状态,保留单行瞬态提示) */
  const [hosts, setHosts] = useState<RemoteHost[] | null>(null);
  const [loadError, setLoadError] = useState('');
  const [delError, setDelError] = useState<{ id: string; text: string } | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null); // 行级操作在途(测试/删除共用单门——单行在途即全列禁再发,防并发写竞态)
  const [modal, setModal] = useState<PaneModal | null>(null);
  /** 删除阻断弹窗(2026-12-08 用户裁定「删除主机弹窗显示关联项目名称,否则阻断」):409 refs
   *  名单在座=列项目名+阻断(无删除钮),先删关联项目再删主机 */
  const [refsDlg, setRefsDlg] = useState<{ name: string; refs: string[] } | null>(null);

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

  /** 连接测试:行级在途禁再发;成败都只落状态点(池观测投影经重拉刷新,⨯ 时 hover 状态点见
   *  最近原因)——卡内不再铺错误文案(2026-12-07 用户裁定) */
  const testHost = (h: RemoteHost): void => {
    if (busyId !== null) return;
    setBusyId(h.id);
    conn.remoteHostTest(h.id).then(
      () => {
        setBusyId(null);
        load();
      },
      () => {
        setBusyId(null);
        load(); // 池 error 态投影(dot ⨯)即时上卡
      },
    );
  };

  /** 删除:二次确认=ConfirmDeleteButton 单点(两段武装,ProvidersPane 同件);失败=行内瞬态提示
   *  (带引用服务端 409 拒链文案原样——操作反馈面,非状态显示)。2026-12-08 用户裁定「删除主机
   *  弹窗显示关联项目名称,否则阻断」:409 refs 名单在座=阻断弹窗(逐行项目名,无删除钮) */
  const deleteHost = (h: RemoteHost): void => {
    if (busyId !== null) return;
    setBusyId(h.id);
    setDelError(null);
    conn.remoteHostDelete(h.id).then(
      () => {
        setBusyId(null);
        load();
      },
      (err: unknown) => {
        setBusyId(null);
        const refs = (err as Error & { refs?: unknown }).refs;
        if (Array.isArray(refs) && refs.length > 0 && refs.every((r) => typeof r === 'string')) {
          setRefsDlg({ name: h.name, refs });
          return;
        }
        setDelError({ id: h.id, text: errText(err) });
      },
    );
  };

  const loading = hosts === null && loadError === '';
  const editing = modal !== null && modal.mode === 'edit' ? modal.host : null;
  // 远程暴露面(①手机控制,2026-12-08 用户裁定「远程控制时同样不显示远程主机设置页」):
  // 主机档案管理属桌面本机面,手机控制态整页收起(钩子已全部在场,门放 hooks 后合法)
  if (isRemoteExpose()) {
    return (
      <section className="sx-settings-form" aria-label="settings pane remote">
        <h2>{t('Remote hosts', '远程主机')}</h2>
        <EmptyState text={t('Manage remote hosts on the desktop app.', '请在桌面端管理远程主机。')} />
      </section>
    );
  }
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
          onClick={() => setModal({ mode: 'add' })}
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
      {loading && <EmptyState text={t('Loading…', '加载中…')} />}
      {!loading && hosts !== null && hosts.length === 0 && <EmptyState text={t('No hosts yet.', '暂无主机。')} />}
      {/* 主机行卡:头行(状态点+别名+图标操作簇:测试 PlugZap/编辑 Pencil/删除 ConfirmDeleteButton
          icon——2026-12-07 用户裁定「按钮应该是三个图标,参考模型配置」)+信息竖排块(2026-12-07
          用户裁定「主机信息美化,系统版本/用户和 ip 等竖着展示」:连接目标/认证形态/系统/密钥路径) */}
      <ul className="sx-rc-list">
        {(hosts ?? []).map((h) => {
          const authLabel = h.auth === 'password' ? t('Password', '密码') : h.auth === 'key' ? t('Key file', '密钥文件') : t('Agent', '代理');
          return (
            <li key={h.id} className="sx-rc">
              <div className="sx-rc-head">
                {/* 状态标领起卡前侧(2026-12-07 用户裁定「状态图标+文字,设置页卡片前侧」;统一
                    RemoteStatusBadge——hover 状态标可见最近原因) */}
                <RemoteStatusBadge state={h.state} title={h.lastError} />
                <span className="sx-rc-title">{h.name}</span>
                {!h.enabled && <span className="sx-rc-subtitle">{t('Disabled', '已停用')}</span>}
                <span className="sx-rc-head-acts">
                  <button
                    type="button"
                    className="sx-iconbtn"
                    aria-label={`${t('Test connection', '测试连接')} ${h.name}`}
                    data-tip={t('Test connection', '测试连接')}
                    disabled={busyId !== null}
                    onClick={() => testHost(h)}
                  >
                    <PlugZap size={14} strokeWidth={1.75} aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    className="sx-iconbtn"
                    aria-label={`${t('Edit', '编辑')} ${h.name}`}
                    data-tip={t('Edit', '编辑')}
                    disabled={busyId !== null}
                    onClick={() => setModal({ mode: 'edit', host: h })}
                  >
                    <Pencil size={14} strokeWidth={1.75} aria-hidden="true" />
                  </button>
                  <ConfirmDeleteButton
                    icon
                    ariaLabel={`${t('Delete', '删除')} ${h.name}`}
                    dataTip={t('Delete', '删除')}
                    disabled={busyId !== null}
                    onConfirm={() => deleteHost(h)}
                  />
                </span>
              </div>
              {/* 信息竖排块:连接目标(用户@主机:端口,mono)/认证形态/远端系统(test 面 uname 探测
                  回填,缺省不显)/密钥路径(auth=key 且设了路径) */}
              <div className="sx-remote-host-info">
                <div className="sx-remote-host-info-row">
                  <span className="sx-remote-host-info-label">{t('Address', '连接目标')}</span>
                  <span className="sx-remote-host-info-value">{`${h.host}${h.port !== undefined ? `:${h.port}` : ''}`}</span>
                </div>
                <div className="sx-remote-host-info-row">
                  <span className="sx-remote-host-info-label">{t('Auth', '认证')}</span>
                  <span className="sx-remote-host-info-value">{authLabel}</span>
                </div>
                {h.os !== undefined && h.os !== '' && (
                  <div className="sx-remote-host-info-row">
                    <span className="sx-remote-host-info-label">{t('System', '系统')}</span>
                    <span className="sx-remote-host-info-value">{h.os}</span>
                  </div>
                )}
                {h.auth === 'key' && h.keyPath !== undefined && h.keyPath !== '' && (
                  <div className="sx-remote-host-info-row">
                    <span className="sx-remote-host-info-label">{t('Key', '密钥')}</span>
                    <span className="sx-remote-host-info-value">{h.keyPath}</span>
                  </div>
                )}
              </div>
              {/* 删除失败瞬态提示(2026-12-07 用户裁定「只显示状态标」:连接态错误一律只落状态点
                  ⨯,hover 状态点见最近原因;此行仅删除 409 等操作反馈,随下次操作清除) */}
              {delError !== null && delError.id === h.id && delError.text !== '' && (
                <div className="sx-provider-warn sx-remote-host-row-error" role="alert">{delError.text}</div>
              )}
              {/* 测试/初始化阶段台账(2026-12-08 用户裁定「点击测试连接有一个过程显示各个阶段
                  测试结果,从上到下显示;报错信息不一直显示」):最近一次尝试逐行 ✓/•/✗,随阶段
                  帧流式补行;level=ok 完成/run 进行中/err 失败(错误归属所在阶段,不再铺整卡) */}
              {(h.stages ?? []).length > 0 && (
                <ol className="sx-remote-stages" aria-label={`${t('Test stages', '测试阶段')} ${h.name}`}>
                  {(h.stages ?? []).map((s, i) => (
                    <li key={i} className={`sx-remote-stage is-${s.level}`}>
                      <span className="sx-remote-stage-mark" aria-hidden="true">{s.level === 'ok' ? '✓' : s.level === 'err' ? '✗' : '•'}</span>
                      <span className="sx-remote-stage-msg">{s.msg}</span>
                    </li>
                  ))}
                </ol>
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
            /* 添加流程(2026-12-08 用户裁定「添加配置先保存,关闭弹窗再进行初始化过程」):
               落档即收弹窗,初始化(分阶段测试)在卡片上流式进行——不在表单里等测试结果 */
            <RemoteHostForm
              onCreate={conn.remoteHostCreate}
              onCreated={(created) => {
                setModal(null);
                load();
                testHost(created);
              }}
              onCancel={() => setModal(null)}
            />
          )}
        </ModalShell>
      )}
      {/* 删除阻断弹窗(2026-12-08 用户裁定「弹窗内显示项目名称,否则阻断禁用删除」):409 refs
          在座=逐行项目名+仅「知道了」关闭(无删除路径——先删关联项目再删主机) */}
      {refsDlg !== null && (
        <ModalShell
          title={t(`Delete host · ${refsDlg.name}`, `删除主机 · ${refsDlg.name}`)}
          onClose={() => setRefsDlg(null)}
          modifier="sx-turn-confirm"
          portal
          closeButton={false}
        >
          <div className="sx-turn-confirm-body">
            <p>{t('This host is referenced by the following projects — remove them first, then delete the host:', '以下项目仍引用该主机——请先移除/切换这些项目的工作区,再删除主机:')}</p>
            <ul className="sx-turn-confirm-files">
              {refsDlg.refs.map((r) => (
                <li key={r}>
                  <span>{r}</span>
                </li>
              ))}
            </ul>
          </div>
          <div className="sx-turn-confirm-actions">
            <button type="button" onClick={() => setRefsDlg(null)}>
              {t('Got it', '知道了')}
            </button>
          </div>
        </ModalShell>
      )}
    </section>
  );
}
