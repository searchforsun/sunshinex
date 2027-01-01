import { RunSpinner } from '../components/run-spinner';
import { memo, useEffect, useRef, useState } from 'react';
import { Archive, CircleHelp, PinOff } from 'lucide-react';
import { msg, useLanguage } from '../i18n';
import { LiveTime } from '../components/live-time';
import { BusyContent } from '../components/busy';
import { rowRunning, SESSION_DOUBLE_CLICK_DELAY_MS, useConfirmOutsideCancel } from './project-menu-util';
import type { SessionEditTarget } from './project-menu-util';
import type { PinEntry } from './pin-store';
import { isRemoteRoot } from '../root-scheme';
import {
  ENTITY_DRAG_MIME,
  formatEntityMdLink,
  lookupSessionMetaHint,
  serializeEntityDrag,
  type EntityRef,
} from '../components/entity-ref';

/** 置顶会话分组:「项目」上方常驻层,不支持折叠;无置顶会话不渲染
 *  (宿主判空)。行=会话行同构:状态点(运行/未读)+标题+右槽[时间⇄归档](默认显时间,hover
 *  状态点位换取消置顶、右槽换归档钮;确认 morph 点外部取消);点击行经宿主 attachJournal 链
 *  正常打开。归档联动:已归档会话整行滤除
 *  (archivedIds);右缘锚=工作区「新会话」钮:时间/归档右缘对齐(margin -8 对齐中心线)。纯渲染件。 */
interface PinnedSectionProps {
  readonly pins: PinEntry[];
  /** 归档中(in-flight 禁双发/禁打开) */
  readonly busy: boolean;
  readonly activeSessionId: string;
  /** 运行态/未读态(置顶行状态点与会话行同语言) */
  readonly runningIds: ReadonlySet<string>;
  readonly journalOfSession: ReadonlyMap<string, string>;
  readonly isUnseen: (id: string, updatedAt: number) => boolean;
  readonly onOpenSession: (root: string, journalId: string, updatedAt?: number) => void;
  /** 双击置顶行打开重命名/编辑弹窗 */
  readonly onEditRow?: (row: SessionEditTarget) => void;
  readonly onUnpin: (id: string) => void;
  /** 行尾归档(落库+宿主重拉;hover 槽确认 morph,点外部取消) */
  readonly onArchiveRow: (id: string, archived: boolean) => void | Promise<unknown>;
  /** 已归档钉 id 集(已归档会话不显于置顶分组——整行滤除;
   *  解冻唯一出口=归档层/顶栏菜单) */
  readonly archivedIds?: ReadonlySet<string>;
  /** journal → daemon 运行标注(最近会话行 liveSessionId/awaiting 汇总):非当前会话的钉也显运行/待确认 */
  readonly liveJournals?: ReadonlyMap<string, { liveSessionId: string; awaiting: boolean; runStartedAt?: number }>;
}

export const PinnedSection = memo(function PinnedSection(props: PinnedSectionProps): JSX.Element {
  useLanguage(); // memo 响应面:语言同步强制重渲染(memo bail 否则永钉启动期语言,混排根修)
  const { pins, busy, activeSessionId, runningIds, journalOfSession, isUnseen, onOpenSession, onEditRow, onUnpin, onArchiveRow, archivedIds, liveJournals } = props;
  /** 行内归档确认 morph:存确认中的行 id('' = 无) */
  const [confirmId, setConfirmId] = useState('');
  const [archivingId, setArchivingId] = useState('');
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const clickTimerRef = useRef<number | undefined>(undefined);
  const clearClickTimer = (): void => {
    if (clickTimerRef.current !== undefined) {
      window.clearTimeout(clickTimerRef.current);
      clickTimerRef.current = undefined;
    }
  };
  useEffect(() => clearClickTimer, []);
  useConfirmOutsideCancel(confirmId, () => setConfirmId(''));
  // 已归档会话不显于置顶分组(整行滤除;归档集未拉到前原样显)
  const visiblePins = archivedIds === undefined ? pins : pins.filter((p) => !archivedIds.has(p.id));
  if (visiblePins.length === 0) return <></>;
  return (
    <>
      <div className="sx-side-head sx-side-head-row sx-side-head-btn">
        <span>{msg('sidebar.section.pinned')}</span>
      </div>
      <ul className="sx-pin-list" aria-label="pinned sessions">
        {visiblePins.map((p) => {
          const active = activeSessionId !== '' && journalOfSession.get(activeSessionId) === p.id;
          const live = liveJournals?.get(p.id);
          const running = rowRunning(active, activeSessionId, runningIds, live?.liveSessionId);
          const awaiting = live?.awaiting === true;
          return (
            <li
              key={p.id}
              data-row-id={p.id}
              className="sx-pin-item"
              draggable
              onDragStart={(e) => {
                clearClickTimer();
                const hint = lookupSessionMetaHint(p.id);
                const kind: EntityRef['kind'] =
                  p.kind === 'sunx'
                    ? 'sunx'
                    : p.kind === 'channel'
                      ? 'channel'
                      : isRemoteRoot(p.root)
                        ? 'remote'
                        : (hint?.kind ?? 'session');
                const ref: EntityRef = {
                  kind,
                  id: p.id,
                  label: p.title || p.id,
                  ...(hint?.file !== undefined ? { file: hint.file } : {}),
                  ...(hint?.platform !== undefined ? { platform: hint.platform } : {}),
                  ...(p.root !== '' ? { root: p.root } : {}),
                };
                e.dataTransfer.setData(ENTITY_DRAG_MIME, serializeEntityDrag(ref));
                e.dataTransfer.setData('text/plain', formatEntityMdLink(ref));
                e.dataTransfer.effectAllowed = 'copy';
              }}
              onClick={() => {
                if (onEditRow === undefined) {
                  if (!busy) onOpenSession(p.root, p.id, p.updatedAt);
                  return;
                }
                clearClickTimer();
                clickTimerRef.current = window.setTimeout(() => {
                  clickTimerRef.current = undefined;
                  if (!busy) onOpenSession(p.root, p.id, p.updatedAt);
                }, SESSION_DOUBLE_CLICK_DELAY_MS);
              }}
              onDoubleClick={(e) => {
                if (onEditRow === undefined) return;
                if ((e.target as HTMLElement | null)?.closest('button') != null) return;
                e.preventDefault();
                clearClickTimer();
                onEditRow({
                  id: p.id, label: p.title || p.id, root: p.root,
                  ...(p.kind !== undefined ? { kind: p.kind } : {}),
                  ...(live?.liveSessionId !== undefined ? { liveSessionId: live.liveSessionId } : {}),
                });
              }}
            >
              {/* hover:取消置顶显于状态点位(与普通行置顶钮同款钮座,字形对齐 PinOff) */}
              <button
                type="button"
                className="sx-pin-btn"
                data-tip={msg('sidebar.action.unpin')}
                aria-label={`${msg('sidebar.action.unpin')} ${p.id}`}
                onClick={(e) => {
                  e.stopPropagation();
                  onUnpin(p.id);
                }}
              >
                <PinOff size={16} strokeWidth={1.75} />
              </button>
              {awaiting ? (
                <span className="sx-session-dot asking">
                  <CircleHelp size={16} strokeWidth={1.75} />
                </span>
              ) : running ? (
                <span className="sx-session-dot running"><RunSpinner /></span>
              ) : isUnseen(p.id, p.updatedAt) && !active ? (
                // 当前打开会话恒已读(与 SessionRow 蓝点守卫同口径)
                <span className="sx-session-dot unseen" />
              ) : null}
              <span className="sx-pin-title">{p.title}</span>
              {/* kind 徽标退役(「Sunx 标签去掉」):钉行与普通会话行同款零徽标;
                  PinEntry.kind 快照保留(数据面不动) */}
              {confirmId === p.id || archivingId === p.id ? (
                // 二次确认统一形态:归档图标原地红底 18px 盒(白 14px 图形);在途 loading 禁连点
                <button
                  type="button"
                  className="sx-arm"
                  aria-label={`${msg('sidebar.action.confirmArchive')} ${p.id}`}
                  data-tip={msg('sidebar.action.confirmArchive')}
                  disabled={archivingId === p.id}
                  aria-busy={archivingId === p.id}
                  onClick={(e) => {
                    e.stopPropagation();
                    if (archivingId === p.id) return;
                    const result = onArchiveRow(p.id, true);
                    if (result !== undefined && typeof (result as PromiseLike<unknown>).then === 'function') {
                      setArchivingId(p.id);
                      void Promise.resolve(result).catch(() => undefined).finally(() => {
                        if (!mounted.current) return;
                        setArchivingId('');
                        setConfirmId('');
                      });
                      return;
                    }
                    setConfirmId('');
                  }}
                >
                  <BusyContent busy={archivingId === p.id}>
                    <Archive size={14} strokeWidth={2} />
                  </BusyContent>
                </button>
              ) : (
                <>
                  {/* 右槽:默认时间,hover 换归档钮(同槽切换);margin -8 对齐新会话钮中心线 */}
                  <span className="sx-pin-time"><LiveTime ts={running && live?.runStartedAt !== undefined ? live.runStartedAt : p.updatedAt} /></span>
                  <button
                    type="button"
                    className="sx-iconbtn sx-pin-archive"
                    data-tip={msg('sidebar.action.archive')}
                    aria-label={`${msg('sidebar.action.archive')} ${p.id}`}
                    onClick={(e) => {
                      e.stopPropagation();
                      setConfirmId(p.id);
                    }}
                  >
                    <Archive size={14} strokeWidth={1.75} />
                  </button>
                </>
              )}
            </li>
          );
        })}
      </ul>
    </>
  );
});
