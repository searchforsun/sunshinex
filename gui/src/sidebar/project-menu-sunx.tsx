/**
 * SUNX 过滤组（群组规格 §6）：SUNX 组头 → 群组行（二级）→ 实例行（三级）。
 * 群行右侧「进入群聊」「在本群新建」；SUNX 组头「新建群组」（新建 Sunx 入口在顶部快捷区/群行）。
 * 纯渲染件：群/行/动作全部 props 注入；折叠态本组件自持并持久化。
 */
import { memo, useMemo, useState } from 'react';
import type { SessionRow, SunxGroupRow } from '../connection';
import { t, useLanguage } from '../i18n';
import { Archive, ChevronRight, FolderPlus, MessagesSquare } from 'lucide-react';
import { isRemoteRoot, parseRemoteRoot } from '../root-scheme';
import { SunxIcon } from '../sunx-icon';
import { SessionRow as SessionRowView, SortPop, useConfirmOutsideCancel } from './project-menu-util';
import type { SessionEditTarget } from './project-menu-util';
import { sortSidebarSessions } from './sidebar-session-sort';
import { DEFAULT_GROUP_ID } from '../group-contract';
import {
  ENTITY_DRAG_MIME,
  formatEntityMdLink,
  serializeEntityDrag,
  type EntityRef,
} from '../components/entity-ref';

const COLLAPSED_KEY = 'sunshinex.sunx-groups.collapsed';

function readCollapsed(): Set<string> {
  try {
    const raw = JSON.parse(localStorage.getItem(COLLAPSED_KEY) ?? '[]') as unknown;
    return new Set(Array.isArray(raw) ? raw.filter((x): x is string => typeof x === 'string') : []);
  } catch {
    return new Set();
  }
}

function writeCollapsed(set: Set<string>): void {
  try {
    localStorage.setItem(COLLAPSED_KEY, JSON.stringify([...set]));
  } catch {
    // 本地持久化失败只影响下次默认展开
  }
}

interface SunxSectionProps {
  readonly rows: Array<SessionRow & { root: string; slug: string }> | null;
  /** 群列表（null=装载中/旧 daemon 降级：合成默认群）；空数组=旧 daemon，仅一个默认群 */
  readonly groups?: SunxGroupRow[] | null;
  readonly activeSessionId: string;
  readonly runningIds: ReadonlySet<string>;
  readonly journalOfSession: ReadonlyMap<string, string>;
  readonly isUnseen: (id: string, updatedAt: number) => boolean;
  readonly busy: boolean;
  readonly onAttach: (root: string, journalId: string, journalUpdatedAt?: number) => void;
  /** 双击 Sunx 行打开「编辑 Sunx」弹窗 */
  readonly onEditRow?: (row: SessionEditTarget) => void;
  readonly onArchiveRow: (id: string, archived: boolean) => void | Promise<unknown>;
  readonly onNewGroup?: () => void;
  readonly onNewSunxInGroup?: (groupId: string) => void;
  readonly onOpenGroupChat?: (groupId: string) => void;
  readonly activeSunxGroupId?: string;
  readonly onOpenArchive?: () => void;
  /** 远程设备地址映射(hostId→档案 host 串;C3 hover 设备行数据源,ProjectMenu join 透传;
   *  可选——缺席设备行只显「远程工作区」通用标) */
  readonly hostAddrById?: Record<string, string>;
  /** 主机连接状态 join 表(「hover 信息也显示连接状态」) */
  readonly hostStateById?: Record<string, 'ready' | 'idle' | 'connecting' | 'error'>;
}

interface GroupView {
  id: string;
  name: string;
  file?: string;
  isDefault: boolean;
  members: Array<SessionRow & { root: string; slug: string }>;
}

export const SunxSection = memo(function SunxSection(props: SunxSectionProps): JSX.Element | null {
  useLanguage();
  const {
    rows, groups = null, activeSessionId, runningIds, journalOfSession, isUnseen, busy,
    onAttach, onArchiveRow, onNewGroup, onNewSunxInGroup, onOpenGroupChat, activeSunxGroupId, onOpenArchive, onEditRow,
  } = props;
  const [sortMode, setSortMode] = useState<'updated' | 'name'>('updated');
  const [sortOpen, setSortOpen] = useState(false);
  const [open, setOpen] = useState(true);
  const [collapsed, setCollapsed] = useState<Set<string>>(readCollapsed);
  const [confirmId, setConfirmId] = useState('');
  useConfirmOutsideCancel(confirmId, () => setConfirmId(''));

  const visibleRows = useMemo(() => (rows === null ? null : rows.filter((r) => r.archived !== true)), [rows]);

  const groupViews = useMemo<GroupView[]>(() => {
    const base: GroupView[] = [];
    const seen = new Set<string>();
    const add = (id: string, name: string, isDefault: boolean, file?: string): void => {
      if (seen.has(id)) return;
      seen.add(id);
      base.push({ id, name, ...(file !== undefined && file !== '' ? { file } : {}), isDefault, members: [] });
    };
    if (groups !== null && groups.length > 0) {
      // 默认群名显示层中文化（「每次重启后群聊名称怎么回到英文了」）：daemon
      // 存档名为英文 'Default group',显示层按 isDefault 直接本地化（用户自定义改名不在此列）
      for (const g of groups) add(g.id, g.isDefault === true && (g.name === '默认群组' || g.name === 'Default group') ? t('Default group', '默认群组') : g.name, g.isDefault === true, g.file);
    } else {
      add(DEFAULT_GROUP_ID, t('Default group', '默认群组'), true);
    }
    for (const r of visibleRows ?? []) {
      const gid = r.groupId !== undefined && r.groupId !== '' ? r.groupId : DEFAULT_GROUP_ID;
      if (!seen.has(gid)) add(gid, gid, false);
    }
    const byId = new Map(base.map((g) => [g.id, g]));
    for (const r of visibleRows ?? []) {
      const gid = r.groupId !== undefined && r.groupId !== '' ? r.groupId : DEFAULT_GROUP_ID;
      byId.get(gid)?.members.push(r);
    }
    for (const g of base) {
      if (sortMode === 'name') g.members.sort((a, b) => (a.title ?? a.id).localeCompare(b.title ?? b.id));
      else g.members = sortSidebarSessions(g.members);
    }
    // 默认群组零成员即不渲染（「不要有默认群组的占位，不要有就兼容」）：
    // 默认群是虚拟桶（行 groupId 缺失=默认群），非用户新建的实体——空桶不再出组头+「暂无Sunx」
    // 占位；真实群组空态仍常驻。id 同判兜底合成路径（未知 gid 合成行 isDefault 未标记）。
    return base.filter((g) => !((g.isDefault === true || g.id === DEFAULT_GROUP_ID) && g.members.length === 0));
  }, [groups, sortMode, t, visibleRows]);

  const total = visibleRows?.length ?? 0;

  const toggleGroup = (gid: string): void => {
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (next.has(gid)) next.delete(gid);
      else next.add(gid);
      writeCollapsed(next);
      return next;
    });
  };

  return (
    <>
      <div
        className="sx-side-head sx-side-head-row sx-side-head-btn"
        role="button"
        aria-expanded={open}
        tabIndex={0}
        onClick={() => setOpen((v) => !v)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            setOpen((v) => !v);
          }
        }}
      >
        <span>{t('SUNX', 'SUNX')}</span>
        <ChevronRight size={14} strokeWidth={2} aria-hidden="true" className={`sx-side-chev${open ? ' open' : ''}`} />
        <span className="sx-side-head-actions">
          {visibleRows !== null && <span className="sx-sunx-count" aria-label="sunx count">{total}</span>}
          <SortPop
            open={sortOpen}
            ariaLabel={t('Sort Sunx', 'Sunx 排序')}
            buttonLabel="sort sunx"
            items={[
              { mode: 'updated', label: t('By recent activity', '按最近活动') },
              { mode: 'name', label: t('By name', '按名称') },
            ]}
            mode={sortMode}
            onPick={(m) => { setSortMode(m); setSortOpen(false); }}
            onClose={() => setSortOpen(false)}
            onToggle={() => setSortOpen((v) => !v)}
            buttonMouseDown={(e) => e.stopPropagation()}
          />
          {onOpenArchive !== undefined && (
            <button
              type="button"
              className="sx-iconbtn"
              aria-label="archive sunx"
              data-tip={t('Archive Sunx', '归档 Sunx')}
              onMouseDown={(e) => e.stopPropagation()}
              onClick={(e) => { e.stopPropagation(); onOpenArchive(); }}
            >
              <Archive size={14} strokeWidth={1.75} />
            </button>
          )}
          {onNewGroup !== undefined && (
            <button
              type="button"
              className="sx-iconbtn"
              aria-label="new group"
              data-tip={t('New group', '新建群组')}
              onMouseDown={(e) => e.stopPropagation()}
              onClick={(e) => { e.stopPropagation(); onNewGroup(); }}
            >
              <FolderPlus size={14} strokeWidth={1.75} />
            </button>
          )}
        </span>
      </div>
      <div className={`sx-collapse sx-collapse-sunx${open ? ' open' : ''}`}>
        {rows !== null && (
        <ul className="workspace-list sx-groups" aria-label="sunx sessions">
        {rows !== null && groupViews.length === 0 && (
          <li className="no-sessions">{t('No groups yet', '暂无群组')}</li>
        )}
        {groupViews.map((g) => {
          const groupOpen = !collapsed.has(g.id);
          return (
            <li className="workspace-item" key={g.id} style={{ position: 'relative' }}>
              <div className="workspace-row" style={{ display: 'flex', alignItems: 'center' }}>
                <button
                  type="button"
                  className={`workspace-toggle sx-group-head sx-sunx-group-head${activeSunxGroupId === g.id ? ' active' : ''}`}
                  aria-expanded={groupOpen}
                  draggable
                  onDragStart={(e) => {
                    const grpRef: EntityRef = {
                      kind: 'group',
                      id: g.id,
                      label: g.name,
                      ...(g.file !== undefined ? { file: g.file } : {}),
                    };
                    e.dataTransfer.setData(ENTITY_DRAG_MIME, serializeEntityDrag(grpRef));
                    e.dataTransfer.setData('text/plain', formatEntityMdLink(grpRef));
                    e.dataTransfer.effectAllowed = 'copy';
                  }}
                  onClick={() => toggleGroup(g.id)}
                >
                  {/* 群组图标占项目文件夹位（「群组名称左侧加上群组图标」「和其他分图标对齐」）:
                      16px 与项目/通道组同尺寸，群名与项目名同左缘 */}
                  <span className="sx-ws-folder" aria-hidden="true">
                    <MessagesSquare size={16} strokeWidth={1.75} />
                  </span>
                  <span className="ws-slug sx-ws-name">{g.name}</span>
                  {/* 展开指示贴群名右侧（「> 放在群组名称右侧，参考通道的显示」）:
                      与通道组头同款 hover 显形、随开合旋转 */}
                  <ChevronRight size={14} strokeWidth={2} aria-hidden="true" className={`sx-side-chev${groupOpen ? ' open' : ''}`} />
                </button>
                {/* 行尾动作簇与通道组同款：计数 + 本群新建 Sunx + 进入群聊（hover 显形）。
                    两图标对调，最右侧群图标=永远打开群聊（不再 toggle 关闭）。 */}
                <span className="ws-row-actions">
                  <button
                    type="button"
                    className="ws-count sx-count"
                    aria-label={`${t('Members', '成员数')} ${g.members.length}`}
                    onClick={() => toggleGroup(g.id)}
                  >
                    {g.members.length}
                  </button>
                  {onNewSunxInGroup !== undefined && (
                    <button
                      type="button"
                      aria-label="new sunx in group"
                      className="sx-iconbtn"
                      data-tip={t('New Sunx in this group', '在本群新建 Sunx')}
                      onMouseDown={(e) => e.stopPropagation()}
                      onClick={(e) => { e.stopPropagation(); onNewSunxInGroup(g.id); }}
                    >
                      <SunxIcon size={14} strokeWidth={1.75} />
                    </button>
                  )}
                  {onOpenGroupChat !== undefined && (
                    <button
                      type="button"
                      aria-label="open group chat"
                      className="sx-iconbtn"
                      data-tip={t('Open group chat', '进入群聊')}
                      onMouseDown={(e) => e.stopPropagation()}
                      onClick={(e) => { e.stopPropagation(); onOpenGroupChat(g.id); }}
                    >
                      <MessagesSquare size={14} strokeWidth={1.75} />
                    </button>
                  )}
                </span>
              </div>
              <div className={`sx-collapse${groupOpen ? ' open' : ''}`}>
                <ul className="session-list" aria-label={`sunx group ${g.name}`}>
                  {g.members.length === 0 && <li className="no-sessions">{t('No Sunx yet', '暂无Sunx')}</li>}
                  {g.members.map((sr) => {
                    const active =
                      activeSessionId !== '' &&
                      (sr.liveSessionId === activeSessionId || journalOfSession.get(activeSessionId) === sr.id);
                    const running = active
                      ? runningIds.has(activeSessionId)
                      : sr.liveSessionId !== undefined && sr.liveSessionId !== activeSessionId;
                    const label = sr.title ?? sr.firstUser ?? t('New session', '新会话');
                    return (
                      <SessionRowView
                        key={sr.id}
                        rowId={sr.id}
                        label={label}
                        {...(sr.goal !== undefined ? { goal: sr.goal } : {})}
                        /* 群组随卡（「sunx hover 信息增加群组信息,群组图标+名称」） */
                        info={{ runs: sr.runs, steps: sr.steps, createdAt: sr.createdAt, rootPath: sr.root, group: g.name,
                          // 设备地址(C3,「hover 加所属设备 ip 用户」):远程 root 拆 hostId
                          // 查映射,缺席=设备行「远程工作区」通用标
                          ...(isRemoteRoot(sr.root ?? '') && (() => {
                            try {
                              const hid = parseRemoteRoot(sr.root ?? '').hostId;
                              const st = props.hostStateById?.[hid];
                              return hid !== undefined && props.hostAddrById?.[hid] !== undefined ? { deviceAddr: props.hostAddrById[hid], ...(st !== undefined ? { deviceState: st } : {}) } : {};
                            } catch { return {}; }
                          })()) }}
                        updatedAt={sr.updatedAt}
                        {...(sr.runStartedAt !== undefined ? { runStartedAt: sr.runStartedAt } : {})}
                        active={active}
                        running={running}
                        awaiting={sr.awaiting === true}
                        unseen={isUnseen(sr.id, sr.updatedAt)}
                        busy={busy}
                        onOpen={() => onAttach(sr.root, sr.id, sr.updatedAt)}
                        onEdit={onEditRow !== undefined ? () => onEditRow({
                          id: sr.id, label, root: sr.root, kind: 'sunx', groupId: g.id,
                          ...(sr.liveSessionId !== undefined ? { liveSessionId: sr.liveSessionId } : {}),
                        }) : undefined}
                        confirmId={confirmId}
                        onArm={() => setConfirmId(sr.id)}
                        onConfirm={() => { setConfirmId(''); return onArchiveRow(sr.id, true); }}
                        dragEntity={{
                          kind: 'sunx',
                          id: sr.id,
                          label,
                          ...(sr.file !== undefined && sr.file !== '' ? { file: sr.file } : {}),
                          ...(sr.root !== undefined && sr.root !== '' ? { root: sr.root } : {}),
                        }}
                      />
                    );
                  })}
                </ul>
              </div>
            </li>
          );
        })}
        </ul>
        )}
      </div>
    </>
  );
});
