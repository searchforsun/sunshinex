import { RunSpinner } from '../components/run-spinner';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { CircleHelp } from 'lucide-react';
import { SunxIcon } from '../sunx-icon';
import { msg, t } from '../i18n';
import type { Connection, SessionRow } from '../connection';
import { SESSION_KIND_SUNX } from '../connection';
import { relTime, withMinSpin } from '../ui-util';
import { wsName } from '../ui-util';
import { groupIdOf } from '../group-contract';
import { NewSunxDialog } from '../welcome/NewSunxDialog';
import { openCreateInChat } from '../settings/create-in-chat-bus';
import { BoardEmptyState, TabRefreshButton } from './tab-bits';
import { aggregateSunxCards, assembleSunxCards, sunxSectionsOf, sunxSnapOf, type SunxCard, type SunxSnapSlice } from './sunx-board';
import { ListSearchInput, matchesQuery } from './time-list';

/**
 * SUNX 总览页(sunx P2 Task 8,spec §17.3 裁定形态):单例 `sunxboard` 页签——应用级(不绑会话,
 * 欢迎页座同渲染)。顶部全局聚合条(运行中实例 n/进行中任务 n/等待确认 n,卡片数据前端推导;「在飞/待裁决」黑话换人话)+
 * 卡片网格(按工作区分节 R10):每实例卡=姓名+状态点+任务进度(进行中/完成计数)+最近活动一行+
 * 等待确认徽标;点卡片 onOpenInstance 上抛(attach 两步/openSession 归 App——spec「点卡片进实例」);
 * 「新建 Sunx」入口卡复用 NewSunxDialog(P1 组件,侧栏接线同款 props 形态)。
 *
 * 数据语义(controller ruling 2,懒快照视图):打开/刷新各拉一次全量(GET /sunx/sessions 域容器
 * 全域枚举——sunx P3 Task 3 数据源改向,逐工作区 sessionsOf+kind 过滤+workspaces 三拉退役)+
 * 逐 live 行 sessionSnapshot bumpSeq:false 只读通道——防抬基线,connection.ts 先例),快照权威
 * 整替(agents 页签刷新先例);不订阅 WS 实时——「打开即所见,刷新即新」。
 * 未挂载行(无 liveSessionId 标注,daemon 只标注运行中)零快照降级:计数归零、待裁决退行级
 * awaiting 布尔;快照拉取失败同降级不炸(行仍在卡)。
 */

interface SunxBoardTabProps {
  readonly conn: Connection;
  /** App panelRefreshNonce(打开即刷一次;REFRESHABLE_TAB_TYPES 同款) */
  readonly refreshNonce?: number;
  /** 进实例/建会话成功上抛(journalId=attachSunx 直寻址重开;sessionId=新建裸 openSession;App 注入) */
  readonly onOpenInstance?: (target: { journalId?: string; sessionId?: string; root: string }) => void;
  /** 群隔离：群聊右栏面板只列本群成员；缺省=全局（存量页签）。 */
  readonly groupId?: string;
}

/** 全量拉取编排:GET /sunx/sessions 单点→live 行双拉(任务账本 sessionTasks+快照 bumpSeq:false)
 *  →卡片;账本/快照任一失败该行降级(null)——不击穿整页。账本=后台任务页签同源(
 *  用户实测「数据不对」根修:委派投影缺后台任务终态,计数恒 0),快照出团队板任务+挂起段。
 *  groupId 在场=群隔离视图：只留该群、且只留未归档成员。 */
async function loadBoard(conn: Connection, groupId?: string): Promise<{ cards: SunxCard[] }> {
  if (typeof conn.sunxSessions !== 'function') return { cards: [] }; // 旧桩缺方法守卫(use-menu-channels 同口径):测试桩降级空板
  const list = await conn.sunxSessions().catch(() => [] as SessionRow[]); // 拉取失败按空清单降级(空态呈现,不炸整页)
  const scoped = groupId === undefined
    ? list
    : list.filter((x) => groupIdOf(x.groupId) === groupId && x.archived !== true);
  const rows = scoped.map((x) => ({ ...x, root: x.root ?? '', slug: x.root ?? '' })); // 分节键=工作区根(wsName 显示走 root basename)
  const snaps = new Map<string, SunxSnapSlice>();
  await Promise.all(
    rows
      .filter((x): x is typeof x & { liveSessionId: string } => x.kind === SESSION_KIND_SUNX && x.liveSessionId !== undefined)
      .map(async (x) => {
        const liveId = x.liveSessionId; // 谓词收窄(技术债补审 I3:替两处 as string)
        const [ledger, snap] = await Promise.all([
          conn.sessionTasks(liveId).catch(() => []), // 账本(后台任务同源;失败=空账本降级)
          conn.sessionSnapshot(liveId, undefined, { bumpSeq: false }).catch(() => null), // 只读通道:防抬 seq 基线;失败该行降级
        ]);
        snaps.set(
          liveId,
          snap !== null
            ? sunxSnapOf(snap, ledger)
            : { ledger, boardTasks: [], pendingCount: 0, awaitingKnown: false }, // 快照缺席:账本计数照用,等待确认退行级 awaitingRow
        );
      }),
  );
  return { cards: assembleSunxCards(rows, (liveId) => snaps.get(liveId) ?? null) };
}

export function SunxBoardTab({ conn, refreshNonce, onOpenInstance, groupId }: SunxBoardTabProps): JSX.Element {
  const [cards, setCards] = useState<SunxCard[] | null>(null);
  const [error, setError] = useState('');
  const [fetching, setFetching] = useState(true);
  const [tick, setTick] = useState(0);
  const [dialogOpen, setDialogOpen] = useState(false);
  const reload = useCallback(() => setTick((v) => v + 1), []);
  useEffect(() => {
    let alive = true;
    setFetching(true);
    withMinSpin(loadBoard(conn, groupId)).then(
      (r) => {
        if (alive) {
          setCards(r.cards);
          setError('');
          setFetching(false);
        }
      },
      (e: unknown) => {
        if (alive) {
          setError(e instanceof Error ? e.message : String(e));
          setFetching(false);
        }
      },
    );
    return () => {
      alive = false;
    };
  }, [conn, tick, refreshNonce, groupId]);
  const [query, setQuery] = useState('');
  const agg = aggregateSunxCards(cards ?? []);
  const filteredCards = useMemo(() => (cards ?? []).filter((c) => matchesQuery(query, [
    c.name,
    c.root,
    c.slug,
    c.journalId,
    c.lastActivity.label,
    c.live ? 'running 运行中' : '',
    c.awaitingRow ? 'awaiting 等待确认' : '',
  ])), [cards, query]);
  const sections = sunxSectionsOf(filteredCards);
  return (
    <div className="insight-tab sx-sunxboard">
      <div className="insight-bar">
        <TabRefreshButton onClick={reload} fetching={fetching} />
        <ListSearchInput value={query} onChange={setQuery} placeholder={t('Search Sunx instances', '搜索 Sunx 实例')} ariaLabel={t('Search Sunx instances', '搜索 Sunx 实例')} />
      </div>
      {/* 第二行：顶部全局聚合条(spec §17.3):卡片数据前端推导,零新增后端 */}
      <span className="sx-sunxboard-stats" role="status" aria-label="sunx board aggregate">
          {/* 状态词汇/图标对齐既有体系:.tb-status-dot 家族=智能体团队板
              同件同尺寸(6px 态点/12px running 转动环);等待确认=CircleHelp(侧栏会话行同件);
              零计数 chip 不显(聚合条降噪) */}
          <span className="sx-sunxboard-stat">
            <span className={`tb-status-dot${agg.running > 0 ? ' task-status-running' : ''}`} aria-hidden="true">{agg.running > 0 && <RunSpinner />}</span>
            {msg('common.status.running')} {agg.running}
          </span>
          {agg.tasks.running > 0 && (
            <span className="sx-sunxboard-stat">
              <span className="tb-status-dot task-status-running" aria-hidden="true"><RunSpinner /></span>
              {msg('tabs.sunxboard.activeTasks')} {agg.tasks.running}
            </span>
          )}
          {agg.tasks.pending > 0 && (
            <span className="sx-sunxboard-stat">
              <span className="tb-status-dot task-status-pending" aria-hidden="true" />
              {msg('tabs.sunxboard.waiting')} {agg.tasks.pending}
            </span>
          )}
          {agg.tasks.done > 0 && (
            <span className="sx-sunxboard-stat">
              <span className="tb-status-dot task-status-success" aria-hidden="true" />
              {msg('common.action.done')} {agg.tasks.done}
            </span>
          )}
          {agg.tasks.failed > 0 && (
            <span className="sx-sunxboard-stat">
              <span className="tb-status-dot task-status-failed" aria-hidden="true" />
              {msg('schedule.status.failed')} {agg.tasks.failed}
            </span>
          )}
          {agg.tasks.cancelled > 0 && (
            <span className="sx-sunxboard-stat">
              <span className="tb-status-dot task-status-cancelled" aria-hidden="true" />
              {msg('tabs.sunxboard.cancelled')} {agg.tasks.cancelled}
            </span>
          )}
          {agg.awaiting > 0 && (
            <span className="sx-sunxboard-stat">
              <CircleHelp size={14} strokeWidth={1.75} aria-hidden="true" />
              {msg('tabs.sunxboard.awaiting')} {agg.awaiting}
            </span>
          )}
      </span>
      {error !== '' && <p className="home-error" role="alert">{error}</p>}
      {cards !== null && cards.length === 0 && (
        <BoardEmptyState
          title={msg('tabs.sunxboard.emptyTitle')}
          hint={msg('tabs.sunxboard.emptyHint')}
        />
      )}
      {cards !== null && cards.length > 0 && filteredCards.length === 0 && (
        <BoardEmptyState title={t('No matching Sunx instances', '无匹配 Sunx 实例')} />
      )}
      {sections.map((sec) => (
        <section key={sec.slug} className="sx-sunxboard-sec" aria-label={`sunx workspace ${wsName({ root: sec.root, slug: sec.slug })}`}>
          {/* 工作区小节头(R10):目录名 basename(wsName 单点,侧栏 SUNX 组同款) */}
          <div className="sx-sunxboard-ws">{wsName({ root: sec.root, slug: sec.slug })}</div>
          <div className="sx-sunxboard-grid">
            {sec.cards.map((c) => {
              const badge = c.awaitingKnown ? c.awaiting > 0 : c.awaitingRow; // 快照缺席退行级 awaitingRow(徽标无数)
              // 任务五态 chips(图标/大小=团队板 .tb-status-dot 同件;词汇对齐
              // 后台任务语义:stopped=已取消;零计数不显)
              const chips: Array<{ cls: string; label: string; n: number }> = [
                { cls: 'task-status-running', label: msg('tabs.sunxboard.active'), n: c.tasks.running },
                { cls: 'task-status-pending', label: msg('tabs.sunxboard.waiting'), n: c.tasks.pending },
                { cls: 'task-status-success', label: msg('common.action.done'), n: c.tasks.done },
                { cls: 'task-status-failed', label: msg('schedule.status.failed'), n: c.tasks.failed },
                { cls: 'task-status-cancelled', label: msg('tabs.sunxboard.cancelled'), n: c.tasks.cancelled },
              ];
              return (
                <button
                  key={c.journalId}
                  type="button"
                  className="sx-sunxboard-card"
                  onClick={() => onOpenInstance?.({ journalId: c.journalId, root: c.root })}
                >
                  <span className="sx-sunxboard-cardline">
                    <span className={`tb-status-dot${c.live ? ' task-status-running' : ''}`} aria-hidden="true">{c.live && <RunSpinner />}</span>
                    <span className="sx-sunxboard-name">{c.name === '' ? msg('tabs.sunxboard.untitled') : c.name}</span>
                    {badge && (
                      <span className="sx-sunx-badge">
                        {c.awaitingKnown && c.awaiting > 0 ? `${msg('tabs.sunxboard.awaiting')} ${c.awaiting}` : msg('tabs.sunxboard.awaiting')}
                      </span>
                    )}
                  </span>
                  <span className="sx-sunxboard-progress">
                    {chips.filter((x) => x.n > 0).length === 0 ? (
                      msg('tabs.sunxboard.noTasks')
                    ) : (
                      chips.filter((x) => x.n > 0).map((x) => (
                        <span key={x.cls} className="sx-sunxboard-chip">
                          <span className={`tb-status-dot ${x.cls}`} aria-hidden="true" />
                          {x.label} {x.n}
                        </span>
                      ))
                    )}
                  </span>
                  <span className="sx-sunxboard-activity">
                    {c.lastActivity.label !== '' ? `${c.lastActivity.label} · ` : ''}
                    {relTime(c.lastActivity.ts)}
                  </span>
                </button>
              );
            })}
          </div>
        </section>
      ))}
      {/* 「新建 Sunx」入口卡(spec §17.3:与实例卡同网格语义;复用 P1 弹窗,props 形态=侧栏接线同款) */}
      <button type="button" className="sx-sunxboard-entry" aria-label="new sunx" onClick={() => setDialogOpen(true)}>
        <SunxIcon size={14} strokeWidth={1.75} aria-hidden="true" />
        {msg('welcome.newSunx.title.new')}
      </button>
      {dialogOpen && (
        <NewSunxDialog
          open
          onClose={() => setDialogOpen(false)}
          conn={conn}
          {...(groupId !== undefined ? { defaultGroupId: groupId } : {})}
          onCreateInChat={() => openCreateInChat('sunx')}
          onOpenSession={(sessionId, root) => onOpenInstance?.({ sessionId, root })} // 新建=canonical,裸 openSession
        />
      )}
    </div>
  );
}
