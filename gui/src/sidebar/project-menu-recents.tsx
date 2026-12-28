import { memo, useState } from 'react';
import type { SessionRow } from '../connection';
import { msg, useLanguage } from '../i18n';
import { ChevronRight, SquarePen } from 'lucide-react';
import { isRemoteRoot, parseRemoteRoot } from '../root-scheme';
import { RECENT_VISIBLE_DEFAULT, SessionRow as SessionRowView, useConfirmOutsideCancel } from './project-menu-util';
import type { SessionEditTarget } from './project-menu-util';
import { sortSidebarSessions } from './sidebar-session-sort';

/** RECENTS 区(D32 批PM-4 自 ProjectMenu 平移,行为零变化):分区头(折叠 + 默认工作区✎)
 *  + 最近会话行(G14.52 运行圆点/未读点)+ G14.115 尾行分页(显示更多/收起)。纯渲染件,
 *  数据/动作 props 注入——折叠复位与分页窗留宿主(onToggleRecents/onShowMore/onCollapse)。 */
interface RecentsSectionProps {
  readonly recentsOpen: boolean;
  readonly onToggleRecents: () => void;
  /** 头部「新对话」钮:常驻右侧,点击开默认工作区欢迎页 */
  readonly onNewChat: () => void;
  /** (sunx P2 用户实测反馈:RECENTS 头簇小钮撤除——入口提为顶部快捷区行,与「新对话」主钮真同级;
   *  ——宿主开 NewSunxDialog;欢迎页 composer 零改动) */
  /** 头部「Sunx 看板」钮(sunx P2 Task 8,spec §17.3):「新建 Sunx」旁开 SUNX 总览页签——
   *  与 SUNX 组头看板钮同动作(可选 guard:未接线不渲染,不产死钮;SUNX 组空块不显时本钮=常驻入口) */
  readonly recents: Array<SessionRow & { root: string; slug: string }> | null;
  readonly recentLimit: number;
  readonly onShowMore: () => void;
  readonly onCollapse: () => void;
  readonly activeSessionId: string;
  readonly runningIds: ReadonlySet<string>;
  readonly journalOfSession: ReadonlyMap<string, string>;
  readonly isUnseen: (id: string, updatedAt: number) => boolean;
  readonly busy: boolean;
  readonly onAttach: (root: string, journalId: string, journalUpdatedAt?: number) => void;
  /** 双击会话行打开编辑弹窗(普通会话改名 / Sunx 编辑 Sunx) */
  readonly onEditRow?: (row: SessionEditTarget) => void;
  /** T6 行内归档(落库 + 宿主重拉;确认 morph 由本组件行级 confirmId 承载) */
  readonly onArchiveRow: (id: string, archived: boolean) => void | Promise<unknown>;
  /** 置顶(GUI 专属):已钉 journalId 集(列表滤除)+ 行 hover 状态点位置顶钮。
   *  onPinRow 载荷携 kind 快照(PinEntry 形态字段,菜单分支消费) */
  readonly pinnedIds: ReadonlySet<string>;
  readonly onPinRow: (row: { id: string; root: string; title?: string; updatedAt: number; kind?: string }) => void;
  /** 远程设备地址映射(hostId→档案 host 串;C3 hover 设备行数据源,ProjectMenu join 透传;
   *  可选——缺席设备行只显「远程工作区」通用标) */
  readonly hostAddrById?: Record<string, string>;
  /** 主机连接状态 join 表(「hover 信息也显示连接状态」) */
  readonly hostStateById?: Record<string, 'ready' | 'idle' | 'connecting' | 'error'>;
}

export const RecentsSection = memo(function RecentsSection(props: RecentsSectionProps): JSX.Element {
  useLanguage(); // memo 响应面:语言同步强制重渲染(memo bail 否则永钉启动期语言,混排根修)
  const { recentsOpen, onToggleRecents, onNewChat, recents, recentLimit, onShowMore, onCollapse, activeSessionId, runningIds, journalOfSession, isUnseen, busy, onAttach, onArchiveRow, pinnedIds, onPinRow, onEditRow } = props;
  /** T6 行内归档确认 morph:存确认中的行 id('' = 无;行级单份,他行点击即换位) */
  const [confirmId, setConfirmId] = useState('');
  useConfirmOutsideCancel(confirmId, () => setConfirmId('')); // 点外部取消归档确认(用户裁定)
  /** 最近会话沿用侧栏统一会话序:24h 活跃按首次活跃时间定位,不随最新活动时间跳序 */
  const orderedRecents = sortSidebarSessions(recents ?? []);
  return (
    <>
        {/* RECENTS 在 PROJECTS 下侧(用户裁定);空态「暂无最近会话」占位 */}
        {/* G14.42:RECENTS 头同 PROJECTS 款——chevron 紧跟标题(hover 显形/点击折叠),✎ 新建默认会话 */}
        <div
          className="sx-side-head sx-side-head-row sx-side-head-btn"
          role="button"
          aria-expanded={recentsOpen}
          tabIndex={0}
          onClick={onToggleRecents}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              onToggleRecents();
            }
          }}
        >
          <span>{msg('sidebar.section.recents')}</span>
          <ChevronRight size={14}
            strokeWidth={2}
            aria-hidden="true"
            className={`sx-side-chev${recentsOpen ? ' open' : ''}`}
          />
          {/* 头部动作簇(sunx P1 Task 6):「新建 Sunx」与「新对话」同级同槽(PROJECTS 组头
              .sx-side-head-actions 右贴容器同款——space-between 会把裸子元素撑散,projects 行同证)。
              aria 用「new sunx」——与「new default chat」判重(测试按名定位)。
              「Sunx 看板」钮退役(「最近怎么多了给 sunx 看板按钮」):SUNX 组
              常驻后组头自带看板钮,本钮=重复入口;看板唯一入口=SUNX 组头 */}
          <span className="sx-side-head-actions">
            {/* 头部「新对话」钮:常驻右侧;点击开默认工作区欢迎页。
                aria 用旧名「new default chat」——与左上 sx-new-chat 主钮区分(测试 /new chat/i 判重) */}
            <button
              type="button"
              className="sx-iconbtn"
              aria-label="new default chat"
              data-tip={msg('shell.tray.newChat')}
              onMouseDown={(e) => e.stopPropagation()}
              onClick={(e) => {
                e.stopPropagation();
                onNewChat();
              }}
            >
              <SquarePen size={14} strokeWidth={1.75} />
            </button>
          </span>
        </div>
        <div className={`sx-collapse sx-collapse-recents${recentsOpen ? ' open' : ''}`}>
        <ul className="recent-list" aria-label="recent sessions">
          {recents !== null && recents.length === 0 && <li className="no-sessions">{msg('sidebar.recents.empty')}</li>}
          {orderedRecents.filter((r) => !pinnedIds.has(r.id)).slice(0, recentLimit).map((r) => {
            // G14.2xx running 身份按会话记(runningIds 含本行映射会话);他会话看 daemon 标注
            const active =
              activeSessionId !== '' &&
              (r.liveSessionId === activeSessionId || journalOfSession.get(activeSessionId) === r.id);
            const running = active
              ? runningIds.has(activeSessionId)
              : r.liveSessionId !== undefined && r.liveSessionId !== activeSessionId;
            const label = r.title ?? r.firstUser ?? msg('shell.session.untitled');
            return (
              <SessionRowView
                key={`${r.root}/${r.id}`}
                rowId={r.id}
                label={label}
                info={{ runs: r.runs, steps: r.steps, createdAt: r.createdAt, rootPath: r.root,
                  // 设备地址(C3,「hover 加所属设备 ip 用户」):远程 root 拆 hostId 查映射
                  ...(isRemoteRoot(r.root ?? '') && (() => {
                    try {
                      const hid = parseRemoteRoot(r.root ?? '').hostId;
                      const st = props.hostStateById?.[hid];
                      return hid !== undefined && props.hostAddrById?.[hid] !== undefined ? { deviceAddr: props.hostAddrById[hid], ...(st !== undefined ? { deviceState: st } : {}) } : {};
                    } catch { return {}; }
                  })()) }}
                updatedAt={r.updatedAt}
                active={active}
                running={running}
                awaiting={r.awaiting === true}
                scheduled={r.scheduled === true}
                unseen={isUnseen(r.id, r.updatedAt)}
                busy={busy}
                onOpen={() => onAttach(r.root, r.id)}
                onEdit={onEditRow !== undefined ? () => onEditRow({
                  id: r.id, label, root: r.root,
                  ...(r.kind !== undefined ? { kind: r.kind } : {}),
                  ...(r.groupId !== undefined ? { groupId: r.groupId } : {}),
                  ...(r.liveSessionId !== undefined ? { liveSessionId: r.liveSessionId } : {}),
                }) : undefined}
                pin={{ onPin: () => onPinRow({ id: r.id, root: r.root, title: r.title ?? r.firstUser ?? '', updatedAt: r.updatedAt, ...(r.kind !== undefined ? { kind: r.kind } : {}) }) }}
                confirmId={confirmId}
                onArm={() => setConfirmId(r.id)}
                onConfirm={() => { setConfirmId(''); return onArchiveRow(r.id, true); }}
                dragEntity={{
                  kind: r.kind === 'sunx' ? 'sunx' : r.kind === 'channel' ? 'channel' : isRemoteRoot(r.root ?? '') ? 'remote' : 'session',
                  id: r.id,
                  label,
                  ...(r.file !== undefined && r.file !== '' ? { file: r.file } : {}),
                  ...(r.root !== undefined && r.root !== '' ? { root: r.root } : {}),
                }}
              />
            );
          })}
          {/* G14.115 尾行分页控件:有藏 >「显示更多」(步进 10);已全放且曾展开 >「收起」复位 */}
          {recents !== null && recents.length > RECENT_VISIBLE_DEFAULT && (
            recents.length > recentLimit ? (
              <li
                key="recent-more"
                className="recent-more"
                role="button"
                tabIndex={0}
                onClick={onShowMore}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    onShowMore();
                  }
                }}
              >
                {msg('sidebar.group.showMore')}
              </li>
            ) : recentLimit > RECENT_VISIBLE_DEFAULT ? (
              <li
                key="recent-less"
                className="recent-more"
                role="button"
                tabIndex={0}
                onClick={onCollapse}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    onCollapse();
                  }
                }}
              >
                {msg('sidebar.group.collapse')}
              </li>
            ) : null
          )}
        </ul>
        </div>
    </>
  );
});
