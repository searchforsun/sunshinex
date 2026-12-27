import { Pencil, PlugZap, ShieldCheck, Trash2 } from 'lucide-react';
import { msg } from '../i18n';
import { platformMeta, supportsPermissionCheck } from '../channel-platforms';
import { Switch } from './components';
import { BusyContent } from '../components/busy';
import { allowLabel, displayNameOf, modeLabel, platformLabel } from './channel-drafts';
import type { ChannelDraft } from './channel-drafts';
import type { ChannelHealthRowMsg } from '../connection-api';

/**
 * 通道卡片件（D112 拆分件三，自 ChannelsPane 平迁）：ProvidersPane sx-rc 克隆形——
 * 状态点(健康轮询 connected)+应用名称(显示名单点)+平台副标+操作簇(删除/试连/编辑/
 * 启用 Switch)+信息体(App ID/工作区/权限模式/准入)。
 * 删除=单击开**确认弹窗**（「删除增加弹窗确认,不是原地二次确认」——
 * 真删除该应用+相关会话记录+数据目录,弹窗文案明示不可恢复）。
 */
export function ChannelCard({ d, healthRow, busy, pendingAction, onDelete, onTest, onEdit, onToggle, onCheckPermissions }: {
  readonly d: ChannelDraft;
  /** 健康轮询行(状态点数据源;缺行=未连接态) */
  readonly healthRow: ChannelHealthRowMsg | undefined;
  /** 写面在途门(单通道在途:保存/删除/试连/Switch 共用——禁再发) */
  readonly busy: boolean;
  /** 当前卡片在途动作（仅该图标钮原地 loading，其余仅禁用） */
  readonly pendingAction?: 'test' | 'permissions' | null;
  /** 删除钮(单击=宿主开确认弹窗,非原地确认) */
  readonly onDelete: () => void;
  readonly onTest: () => void;
  readonly onEdit: () => void;
  readonly onToggle: () => void;
  /** 权限自检（「卡片一个按钮,弹窗说明缺哪些权限/必须/可选/兜底」） */
  readonly onCheckPermissions: () => void;
}): JSX.Element {
  return (
    <li className="sx-rc">
      <div className="sx-rc-head">
        <span className={`sx-api-dot ${healthRow?.connected ? 'present' : 'missing'}`} data-tip={healthRow?.detail ?? ''} aria-hidden="true" />
        {/* 平台图标(「卡片显示对应平台的图标」):侧栏通道组同源 platformMeta */}
        {(() => {
          const PlatformIcon = platformMeta(d.platform).Icon;
          return <PlatformIcon size={14} strokeWidth={1.75} aria-hidden="true" className="sx-rc-icon" />;
        })()}
        <span className="sx-rc-title">{displayNameOf(d)}</span>
        <span className="sx-rc-subtitle">{platformLabel(d.platform)}</span>
        <span className="sx-rc-head-acts">
          {/* 裸图标按钮必带 hover 提示(全局规范);单击开删除确认弹窗 */}
          <button
            type="button"
            className="sx-iconbtn sx-del-iconbtn"
            aria-label={msg('agent.aria.delete', { name: d.id })}
            data-tip={msg('common.action.delete')}
            disabled={busy}
            onClick={onDelete}
          >
            <Trash2 size={14} strokeWidth={1.75} />
          </button>
          <button
            type="button"
            className="sx-iconbtn"
            aria-label={msg('common.aria.testConnection', { name: d.id })}
            aria-busy={pendingAction === 'test'}
            data-tip={msg('common.action.testConnection')}
            disabled={busy || pendingAction === 'test'}
            onClick={onTest}
          >
            <BusyContent busy={pendingAction === 'test'}>
              <PlugZap size={14} strokeWidth={1.75} aria-hidden="true" />
            </BusyContent>
          </button>
          {/* 权限自检钮（「卡片一个按钮,弹窗说明」）:裸图标必带 hover 提示 */}
          <button
            type="button"
            className="sx-iconbtn"
            aria-label={msg('channel.aria.checkPermissions', { name: d.id })}
            aria-busy={pendingAction === 'permissions'}
            data-tip={msg('channel.tip.checkPermissions')}
            disabled={busy || pendingAction === 'permissions' || !supportsPermissionCheck(d.platform)}
            onClick={onCheckPermissions}
          >
            <BusyContent busy={pendingAction === 'permissions'}>
              <ShieldCheck size={14} strokeWidth={1.75} aria-hidden="true" />
            </BusyContent>
          </button>
          <button
            type="button"
            className="sx-iconbtn"
            aria-label={msg('agent.aria.edit', { name: d.id })}
            data-tip={msg('common.action.edit')}
            disabled={busy}
            onClick={onEdit}
          >
            <Pencil size={14} strokeWidth={1.75} aria-hidden="true" />
          </button>
          <Switch on={d.enabled} onToggle={onToggle} ariaLabel={msg('agent.aria.enable', { name: d.id })} disabled={busy} />
        </span>
      </div>
      {/* 卡片信息体(创建后显示较大的信息卡,非单独一行) */}
      <div className="sx-rc-info">
        {supportsPermissionCheck(d.platform) && d.appId !== '' && (
          <div className="sx-rc-info-row"><span>{msg('channel.field.appId')}</span><span>{d.appId}</span></div>
        )}
        <div className="sx-rc-info-row">
          <span>{msg('channel.field.workspace')}</span>
          <span>{d.rootText === '' ? msg('common.field.defaultWorkspace') : d.rootText}</span>
        </div>
        <div className="sx-rc-info-row"><span>{msg('channel.field.accessMode')}</span><span>{modeLabel(d.mode)}</span></div>
        <div className="sx-rc-info-row"><span>{msg('channel.field.admission')}</span><span>{allowLabel(d)}</span></div>
      </div>
    </li>
  );
}
