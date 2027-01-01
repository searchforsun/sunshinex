import { createPortal } from 'react-dom';
import { AlertTriangle, Clock, Cloud, Folder, GitBranch, Layers, MessagesSquare, Server } from 'lucide-react';
import { msg } from '../../i18n';
import { shortLocalTime } from '../../ui-util';
import { isRemoteRoot } from '../../root-scheme';
import { CardCopy, RemoteStatusBadge } from '../../components/project-row-ui';
import type { RemoteHostState } from '../../connection-types';
import { readUsageStats } from '../../usage-stats';
import { zoomScale } from '../../ui-zoom';

export function TitleMetaCard(props: {
  readonly pos: { x: number; y: number };
  readonly label: string;
  readonly meta: {
    rootPath?: string;
    remotePath?: string;
    branch?: string;
    runs?: number;
    steps?: number;
    createdAt?: string;
    group?: string;
    hostName?: string;
    deviceAddr?: string;
    deviceState?: RemoteHostState;
    chatTitle?: string;
    /** 远程配置镜像新鲜度劣态（D135⑥ staleness 徽标,仅 incomplete/unavailable 在场） */
    mirrorState?: 'incomplete' | 'unavailable';
    mirrorDetail?: string;
  } | null;
  readonly isChannelChat: boolean;
  readonly chatId?: string;
  readonly onEnter: () => void;
  readonly onLeave: () => void;
}): JSX.Element {
  const m = props.meta;
  // 固定宽 280(「应该固定宽度,应用放不下时才缩窄」——侧栏悬浮卡同口径
  // Math.max(120, min(280, 可用宽))):锚在标题左缘、向右铺,可用宽=视口−锚 x 坐标−右留白;
  // 窗口窄到放不下才等比缩,下限 120
  const z = zoomScale();
  const avail = (window.innerWidth - props.pos.x - 12) / z;
  const width = Math.max(120, Math.min(280, avail));
  const remote = m?.rootPath !== undefined && m.rootPath !== '' && isRemoteRoot(m.rootPath);
  const hostLabel = m?.hostName !== undefined && m.hostName !== '' ? m.hostName : msg('project.select.deviceFallback');
  const usageOn = readUsageStats();
  const stats: string[] = [];
  if (usageOn && m?.runs !== undefined) stats.push(msg('sidebar.session.runs', { runs: m.runs }));
  if (usageOn && m?.steps !== undefined) stats.push(msg('sidebar.session.steps', { steps: m.steps }));
  // 远程配置镜像新鲜度徽标（D135⑥ staleness 上屏,推荐案=会话信息卡徽标+检出一次性 notice）：
  // 仅劣态在场;标签先取（msg 直邻字面量,i18n 构建器活键扫描形态）,明细=原生 title 动态原文透传
  const mirrorBadge = m?.mirrorState === 'incomplete' || m?.mirrorState === 'unavailable'
    ? { label: m.mirrorState === 'incomplete' ? msg('sidebar.card.mirror.incomplete') : msg('sidebar.card.mirror.unavailable'), detail: m.mirrorDetail }
    : null;
  const chatId = props.chatId;
  return createPortal(
    <div className="sx-sess-card sx-title-meta-pop" style={{ left: props.pos.x / z, top: props.pos.y / z, width }} onMouseEnter={props.onEnter} onMouseLeave={props.onLeave}>
      <div className="sx-sess-card-name">
        {props.label}
        <CardCopy text={props.label} label={msg('sidebar.card.copyName')} />
      </div>
      {m?.group !== undefined && m.group !== '' && (
        <>
          <div className="sx-sess-card-divider" role="separator" />
          <div className="sx-sess-card-path">
            <MessagesSquare size={14} strokeWidth={1.75} aria-hidden="true" />
            <span>{m.group}</span>
          </div>
        </>
      )}
      {props.isChannelChat && (m?.chatTitle ?? chatId) !== undefined && (m?.chatTitle ?? chatId) !== '' && (
        <>
          <div className="sx-sess-card-divider" role="separator" />
          <div className="sx-sess-card-path" data-tip={m?.chatTitle ?? chatId}>
            <MessagesSquare size={14} strokeWidth={1.75} aria-hidden="true" />
            <span>{m?.chatTitle ?? chatId}</span>
            {/* 聊天名缺席只剩 id 时才出复制钮(侧栏卡同口径:有名字时复制在会话名/菜单) */}
            {m?.chatTitle === undefined && chatId !== undefined && chatId !== '' && (
              <CardCopy text={chatId} label={msg('sidebar.card.copyChatId')} />
            )}
          </div>
        </>
      )}
      {remote && (
        <>
          <div className="sx-sess-card-divider" role="separator" />
          <div className="sx-sess-card-row">
            <Cloud size={14} strokeWidth={1.75} aria-hidden="true" />
            <span>{hostLabel}</span>
            {m?.deviceState !== undefined && <RemoteStatusBadge state={m.deviceState} title={m.deviceAddr} />}
          </div>
          {m?.deviceAddr !== undefined && m.deviceAddr !== '' && (
            <div className="sx-sess-card-row">
              <Server size={14} strokeWidth={1.75} aria-hidden="true" />
              <span>{m.deviceAddr}</span>
            </div>
          )}
          {mirrorBadge !== null && (
            <div
              className="sx-sess-card-row"
              title={mirrorBadge.detail !== undefined && mirrorBadge.detail !== '' ? mirrorBadge.detail : undefined}
            >
              <AlertTriangle size={14} strokeWidth={1.75} aria-hidden="true" />
              <span>{mirrorBadge.label}</span>
            </div>
          )}
        </>
      )}
      {m?.rootPath !== undefined && m.rootPath !== '' && (
        <>
          <div className="sx-sess-card-divider" role="separator" />
          <div className="sx-sess-card-path">
            <Folder size={14} strokeWidth={1.75} aria-hidden="true" />
            <span>{remote ? (m.remotePath ?? m.rootPath) : m.rootPath}</span>
            <CardCopy text={m.rootPath} label={props.isChannelChat ? msg('sidebar.card.copyWorkspacePath') : msg('sidebar.card.copyProjectPath')} />
          </div>
        </>
      )}
      {m?.branch !== undefined && m.branch !== '' && (
        <div className="sx-sess-card-row">
          <GitBranch size={14} strokeWidth={1.75} />
          <span>{m.branch}</span>
          <CardCopy text={m.branch} label={msg('sidebar.card.copyBranch')} />
        </div>
      )}
      {stats.length > 0 && (
        <div className="sx-sess-card-row">
          <Layers size={14} strokeWidth={1.75} />
          <span>{stats.join(' · ')}</span>
        </div>
      )}
      {m?.createdAt !== undefined && (
        <div className="sx-sess-card-row">
          <Clock size={14} strokeWidth={1.75} />
          <span>{msg('sidebar.session.createdAt', { time: shortLocalTime(m.createdAt) })}</span>
        </div>
      )}
    </div>,
    document.body,
  );
}
