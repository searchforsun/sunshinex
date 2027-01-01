import { RunSpinner } from '../components/run-spinner';
import { Suspense, lazy, useEffect, useMemo, useRef, useState } from 'react';
import { AlarmClock, Clock, RefreshCw, Square } from 'lucide-react';
import { AgentLogo } from '../components/agent-logo';
import { extAgentIdOf } from '../ext-agent-logos';
import type { TaskBoardState, Delegation, BoardTask } from '../projection';
import { msg, t } from '../i18n';
import { fmtDurMs, markJumpHighlight, timeStampMs, withMinSpin } from '../ui-util';
import { BusyContent } from '../components/busy';
import { BoardEmptyState } from './tab-bits';
import { groupByDate, ListSearchInput, matchesQuery } from './time-list';
/** DAG 视图懒载面(React Flow + dagre)。节点与列表行共用五态点色与停钮。 */
const TaskDag = lazy(() => import('./TaskDag'));

/**
 * 智能体团队页签：一队一卡，卡头为团队名称（teams.name：快照 + team-created / task-created 直播）。
 * 卡内三分栏：成员 | 任务 | 编排（默认任务）。
 * 五态只以点色表达：pending 灰、running 转圈、success 蓝、failed 红、cancelled 黄且标题划线。
 * pending 与 running 的行在 hover 时露出停止，点击上抛 onStopTask。
 * 行点击打开执行中的子智能体转录。测试钩子：aria-label `${id} [${status}] ${title}`。
 */

export interface BoardTeamRef {
  readonly teamId: string;
  readonly name: string;
  readonly createdAt?: number;
}

/** 存活成员（快照 team 段；teamId 用于按队过滤；createdAt=名册创建时刻） */
export interface TeamMemberRef {
  readonly name: string;
  readonly busy: boolean;
  readonly teamId?: string;
  readonly createdAt?: number;
  readonly externalAgent?: string;
}

interface TaskBoardTabProps {
  readonly board: TaskBoardState;
  readonly delegations: readonly Delegation[];
  /** 团队清单（快照 + team-created / task-created 直播）：卡头名称；缺名时回退 teamId */
  readonly teams?: readonly BoardTeamRef[];
  /** 存活成员清单（快照 team）；按队卡 teamId 过滤 */
  readonly members?: readonly TeamMemberRef[];
  /** 点击任务/节点/成员跳对应子智能体只读页签(第 4 参=板任务 id,转录页定位到该任务气泡) */
  readonly onOpenAgent?: (label: string, agentTitle: string, task?: string, focusTaskId?: string) => void;
  /** pending|running 停止（App 注入 conn.boardStop） */
  readonly onStopTask?: (taskId: string) => void | Promise<unknown>;
  /** 工具行点开的定位信号：kind=task 高亮任务行并切到任务栏；kind=team 高亮队卡（ref=teamId 或队名） */
  readonly focus?: { ref: string; nonce: number; kind?: 'task' | 'team' | 'agent' } | null;
  /** 顶部刷新：sessionSnapshot 拉权威 board/teams/team。返回 Promise 期间钮转圈 */
  readonly onRefresh?: () => Promise<void>;
  /** 正文/顶栏打开侧栏时 App 递增——主动刷一次 */
  readonly refreshNonce?: number;
}

/** 任务 → 委派投影：按 delegationId/label 同文命中（统一 id 后 delegationId=板 id 本名），
 *  title 同文兜底 */
function agentOfTask(task: BoardTask, delegations: readonly Delegation[]): Delegation | undefined {
  return (
    delegations.find((d) => d.id === task.id || d.label === task.id) ??
    delegations.find((d) => d.title !== undefined && d.title === task.title)
  );
}

/** 执行体显示名：优先板态 executedBy/assignee（成员名）；委派 label 与 task id 同文时不当作智能体名 */
function agentDisplayName(task: BoardTask, d: Delegation | undefined): string {
  const by = task.executedBy;
  if (typeof by === 'string' && by !== '') return by;
  if (typeof task.assignee === 'string' && task.assignee !== '') return task.assignee;
  if (d === undefined) return '';
  if (d.label === task.id) return '';
  return d.label !== '' ? d.label : '';
}

function taskMatchesFocus(task: BoardTask, ref: string): boolean {
  return task.id === ref || task.title === ref;
}

interface TeamGroup {
  teamId: string;
  name: string;
  tasks: BoardTask[];
}

function teamLabel(teamId: string, teams: readonly BoardTeamRef[]): string {
  const hit = teams.find((team) => team.teamId === teamId);
  if (hit !== undefined && hit.name !== '') return hit.name;
  if (teamId !== '') return teamId;
  return msg('tabs.board.teamFallback');
}

  /** 一队一卡。已知团队（含尚无任务的空队）按 createdAt 新者在上；快照未列的 teamId 按 id 排在后面。 */
function groupByTeam(tasks: readonly BoardTask[], teams: readonly BoardTeamRef[]): TeamGroup[] {
  const buckets = new Map<string, BoardTask[]>();
  for (const task of tasks) {
    const bucket = buckets.get(task.teamId);
    if (bucket === undefined) buckets.set(task.teamId, [task]);
    else bucket.push(task);
  }
  const sortTasks = (list: BoardTask[]): BoardTask[] =>
    [...list].sort((a, b) => (a.createdAt - b.createdAt) || a.id.localeCompare(b.id, undefined, { numeric: true }));
  const seen = new Set<string>();
  const groups: TeamGroup[] = [];
  const known = [...teams].sort((a, b) => (b.createdAt ?? 0) - (a.createdAt ?? 0));
  for (const team of known) {
    if (seen.has(team.teamId)) continue;
    seen.add(team.teamId);
    groups.push({ teamId: team.teamId, name: teamLabel(team.teamId, teams), tasks: sortTasks(buckets.get(team.teamId) ?? []) });
  }
  for (const teamId of [...buckets.keys()].filter((id) => !seen.has(id)).sort((a, b) => a.localeCompare(b))) {
    groups.push({ teamId, name: teamLabel(teamId, teams), tasks: sortTasks(buckets.get(teamId) ?? []) });
  }
  return groups;
}

/** 队卡成员：优先 teamId 精确匹配；缺 teamId 的旧快照回落——单队全显，多队则按任务 assignee/executedBy 归属 */
function membersOfTeam(
  teamId: string,
  members: readonly TeamMemberRef[],
  tasks: readonly BoardTask[],
  teamCount: number,
): TeamMemberRef[] {
  const withId = members.filter((m) => typeof m.teamId === 'string' && m.teamId !== '');
  if (withId.length > 0) return withId.filter((m) => m.teamId === teamId);
  if (teamCount <= 1) return [...members];
  const names = new Set<string>();
  for (const task of tasks) {
    if (typeof task.assignee === 'string' && task.assignee !== '') names.add(task.assignee);
    if (typeof task.executedBy === 'string' && task.executedBy !== '') {
      names.add(task.executedBy);
    }
  }
  return members.filter((m) => names.has(m.name));
}

type CardView = 'members' | 'tasks' | 'orchestration';

const STOPPABLE = new Set<BoardTask['status']>(['pending', 'running']);

/** 队卡时间（分组与卡头同源）：团队创建时刻优先，缺省取任务最大 updatedAt */
function teamHeadStampOf(group: TeamGroup, teamCreatedAt?: number): number {
  return teamCreatedAt !== undefined && teamCreatedAt > 0
    ? teamCreatedAt
    : group.tasks.reduce((m, x) => Math.max(m, x.updatedAt ?? 0), 0);
}

/** 完成耗时=artifact.durationMs；运行中=自进入 running 的 updatedAt 起算（板态无独立 startedAt） */
function taskDurationMs(task: BoardTask, now: number): number | undefined {
  const finished = task.artifact?.durationMs;
  if (typeof finished === 'number' && finished >= 0
    && (task.status === 'success' || task.status === 'failed' || task.status === 'cancelled')) {
    return finished;
  }
  if (task.status === 'running' && task.updatedAt > 0) return Math.max(0, now - task.updatedAt);
  return undefined;
}

function TaskCard({
  group,
  board,
  delegations,
  members,
  teamCount,
  teamCreatedAt,
  onOpenAgent,
  onStopTask,
  focus,
}: {
  group: TeamGroup;
  board: TaskBoardState;
  delegations: readonly Delegation[];
  members: readonly TeamMemberRef[];
  teamCount: number;
  teamCreatedAt?: number;
  onOpenAgent?: (label: string, agentTitle: string, task?: string, focusTaskId?: string) => void;
  onStopTask?: (taskId: string) => void | Promise<unknown>;
  focus?: { ref: string; nonce: number; kind?: 'task' | 'team' | 'agent' } | null;
}): JSX.Element {
  const [view, setView] = useState<CardView>('tasks');
  /** 停止二段确认武装态(「点击按钮变红边框」):首击红边武装,3s 内再击执行 */
  const [armedStop, setArmedStop] = useState<string | null>(null);
  /** 停止在途任务 id（确认后按钮原地 loading） */
  const [stopping, setStopping] = useState<string | null>(null);
  const hasRunning = group.tasks.some((x) => x.status === 'running');
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!hasRunning) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [hasRunning]);
  const headStamp = teamHeadStampOf(group, teamCreatedAt);
  const byId = useMemo(() => new Map(group.tasks.map((x) => [x.id, x])), [group.tasks]);
  const focusTaskId = useMemo(() => {
    if (focus === undefined || focus === null || focus.ref === '' || focus.kind === 'team') return undefined;
    return group.tasks.find((task) => taskMatchesFocus(task, focus.ref))?.id;
  }, [focus?.ref, focus?.nonce, focus?.kind, group.tasks]);
  // 工具行定位到任务：切到任务栏（编排面 DAG 自带 focusId，仍可高亮）
  useEffect(() => {
    if (focusTaskId === undefined) return;
    setView('tasks');
  }, [focus?.nonce, focusTaskId]);
  const teamMembers = useMemo(
    () => membersOfTeam(group.teamId, members, group.tasks, teamCount),
    [group.teamId, group.tasks, members, teamCount],
  );
  /** 成员/任务执行体名 -> 外置条目 id(成员名册/会话路由表双源;内置=undefined) */
  const externalOf = (name: string): string | undefined =>
    extAgentIdOf(members.find((m) => m.name === name)?.externalAgent, name);
  // 成员定位（$ 子智能体点击）：成员行只挂 Members 视图,先切视图
  // （命中判定在父层 findHit；不命中本队成员也无害——该卡只是展示成员名册）
  useEffect(() => {
    if (focus === undefined || focus === null || focus.kind !== 'agent' || focus.ref === '') return;
    const want = focus.ref.toLowerCase().replace(/^\$/, '');
    const hit = teamMembers.some((m) => m.name.toLowerCase().replace(/^\$/, '') === want);
    if (hit) setView('members');
  }, [focus?.nonce, focus?.kind, focus?.ref, teamMembers]);
  const openTaskAgent = (task: BoardTask): void => {
    const d = agentOfTask(task, delegations);
    const agentName = agentDisplayName(task, d);
    if (agentName === '' && d === undefined) return;
    const label = agentName !== '' ? agentName : (d !== undefined && d.label !== '' ? d.label : task.id);
    const taskText = (task.title !== '' ? `${task.title}\n` : '') + task.spec;
    onOpenAgent?.(label, agentName !== '' ? agentName : task.title, taskText, task.id);
  };
  return (
    <section className="tb-card" data-team-id={group.teamId}>
      <div className="tb-card-head">
        <div className="view-toggle" role="group" aria-label="task card view">
          <button type="button" aria-pressed={view === 'members'} className={view === 'members' ? 'active' : ''} onClick={() => setView('members')}>
            {msg('common.field.members')}
          </button>
          <button type="button" aria-pressed={view === 'tasks'} className={view === 'tasks' ? 'active' : ''} onClick={() => setView('tasks')}>
            {msg('tabs.board.tasks')}
          </button>
          <button type="button" aria-pressed={view === 'orchestration'} className={view === 'orchestration' ? 'active' : ''} onClick={() => setView('orchestration')}>
            {msg('tabs.board.orchestration')}
          </button>
        </div>
        <span className="tb-team-name">{group.name}</span>
        {headStamp > 0 && (
          <span className="todo-card-time" data-tip={msg('tabs.common.created')}>
            <Clock size={14} strokeWidth={1.75} aria-hidden="true" />
            {timeStampMs(headStamp)}
          </span>
        )}
      </div>
      {view === 'members' ? (
        teamMembers.length === 0 ? (
          <BoardEmptyState title={msg('tabs.board.noMembers')} />
        ) : (
          <ul className="tb-task-list" aria-label="member list">
            {teamMembers.map((m) => (
              <li key={m.name} className={`tb-task-row${m.busy ? ' task-status-running' : ''}`}>
                <button
                  type="button"
                  className="tb-task-main"
                  data-member-name={m.name}
                  aria-label={`${m.name}${m.busy ? ' [busy]' : ''}`}
                  data-tip={msg('tabs.subagent.open')}
                  onClick={() => onOpenAgent?.(m.name, m.name)}
                >
                  <span className={`tb-status-dot${m.busy ? ' task-status-running' : ' task-status-pending'}`} aria-hidden="true">{m.busy && <RunSpinner />}</span>
                  <span className="tb-task-title">{m.name}</span>
                  <span className="tb-task-agent">
                    <AgentLogo external={extAgentIdOf(m.externalAgent, m.name)} size={14} />
                    {m.busy ? msg('tabs.board.busy') : msg('tabs.board.idle')}
                  </span>
                  {typeof m.createdAt === 'number' && m.createdAt > 0 && (
                    <span className="todo-card-time" data-tip={msg('tabs.common.created')}>
                      <Clock size={14} strokeWidth={1.75} aria-hidden="true" />
                      {timeStampMs(m.createdAt)}
                    </span>
                  )}
                </button>
              </li>
            ))}
          </ul>
        )
      ) : view === 'tasks' ? (
        <ul className="tb-task-list" aria-label="task list">
          {group.tasks.map((task) => {
            const d = agentOfTask(task, delegations);
            const agentName = agentDisplayName(task, d);
            const title = task.title !== '' ? task.title : task.id;
            const dur = taskDurationMs(task, now);
            return (
              <li key={task.id} className={`tb-task-row task-status-${task.status}`}>
                <button
                  type="button"
                  className="tb-task-main" data-task-id={task.id} data-task-title={task.title}
                  aria-label={`${task.id} [${task.status}] ${task.title}`}
                  data-tip={agentName !== '' ? msg('tabs.board.viewSubagent') : undefined}
                  onClick={() => openTaskAgent(task)}
                >
                  <span className={`tb-status-dot task-status-${task.status}`} aria-hidden="true">{task.status === 'running' && <RunSpinner />}</span>
                  <span className={`tb-task-title${task.status === 'cancelled' ? ' tb-struck' : ''}`}>{title}</span>
                  {agentName !== '' && (
                    <span className="tb-task-agent">
                      <AgentLogo external={externalOf(agentName)} size={14} />
                      {agentName}
                    </span>
                  )}
                  {dur !== undefined && (
                    <span className="bg-dur" data-tip={msg('tabs.common.elapsed')}>
                      <AlarmClock size={14} strokeWidth={1.75} aria-hidden="true" />
                      {fmtDurMs(dur)}
                    </span>
                  )}
                  {task.createdAt > 0 && (
                    <span className="todo-card-time" data-tip={msg('tabs.common.created')}>
                      <Clock size={14} strokeWidth={1.75} aria-hidden="true" />
                      {timeStampMs(task.createdAt)}
                    </span>
                  )}
                </button>
                {STOPPABLE.has(task.status) && (
                  <button
                    type="button"
                    className={`tb-stop${armedStop === task.id || stopping === task.id ? ' arm' : ''}`}
                    aria-label={`${msg('expose.action.stop')} ${task.id}`}
                    aria-busy={stopping === task.id}
                    data-tip={armedStop === task.id ? msg('tabs.common.confirmAgain') : msg('expose.action.stop')}
                    disabled={stopping !== null}
                    onClick={() => {
                      if (stopping !== null) return;
                      if (armedStop === task.id) {
                        setArmedStop(null);
                        const result = onStopTask?.(task.id);
                        if (result !== undefined && typeof (result as PromiseLike<unknown>).then === 'function') {
                          setStopping(task.id);
                          void withMinSpin(Promise.resolve(result)).catch(() => undefined).finally(() => setStopping(null));
                        }
                      } else {
                        setArmedStop(task.id);
                        setTimeout(() => setArmedStop((cur) => (cur === task.id ? null : cur)), 3000);
                      }
                    }}
                  >
                    <BusyContent busy={stopping === task.id}>
                      <Square size={14} strokeWidth={2} aria-hidden="true" />
                    </BusyContent>
                  </button>
                )}
              </li>
            );
          })}
        </ul>
      ) : (
        <div className="tb-dag-wrap">
          <div className="board-dag-scroll tb-dag-scroll">
            <Suspense fallback={<div className="tb-dag-loading">{msg('tabs.board.loadingGraph')}</div>}>
              <TaskDag
                tasks={group.tasks}
                agentOf={(taskId) => {
                  const task = byId.get(taskId) ?? board.tasks[taskId];
                  if (task === undefined) return '';
                  return agentDisplayName(task, agentOfTask(task, delegations));
                }}
                durationOf={(taskId) => {
                  const task = byId.get(taskId) ?? board.tasks[taskId];
                  if (task === undefined) return undefined;
                  return taskDurationMs(task, now);
                }}
                externalOf={externalOf}
                focusId={focusTaskId}
                focusNonce={focus?.nonce}
                onTaskOpen={(taskId) => {
                  const task = byId.get(taskId) ?? board.tasks[taskId];
                  if (task === undefined) return;
                  openTaskAgent(task);
                }}
                onStopTask={onStopTask}
              />
            </Suspense>
          </div>
        </div>
      )}
    </section>
  );
}

export function TaskBoardTab({ board, delegations, teams = [], members = [], onOpenAgent, onStopTask, focus, onRefresh, refreshNonce }: TaskBoardTabProps): JSX.Element {
  const rootRef = useRef<HTMLDivElement | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  // 刷新失败可见化(D30 口径:静默吞=点了没反应;InsightTabs 停止失败横幅同款形态)
  const [actError, setActError] = useState('');
  const [query, setQuery] = useState('');
  const refresh = (): void => {
    if (refreshing || onRefresh === undefined) return;
    setRefreshing(true);
    void withMinSpin(onRefresh())
      .then(() => setActError(''))
      .catch((err: unknown) => setActError(`${msg('tabs.board.refreshFailed')}: ${err instanceof Error ? err.message : String(err)}`))
      .finally(() => setRefreshing(false));
  };
  // 正文打开 / 工具行定位:主动拉快照(成员名册仅快照有;busy 靠 delegation 直播)
  useEffect(() => {
    if (refreshNonce === undefined || onRefresh === undefined) return;
    refresh();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [refreshNonce]);
  useEffect(() => {
    if (focus === undefined || focus === null || onRefresh === undefined) return;
    refresh();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focus?.nonce]);
  const bar = (
    <div className="insight-bar tb-board-bar">
      {onRefresh !== undefined && (
        <button type="button" className="sx-changes-act" aria-label="refresh" data-tip={refreshing ? msg('tabs.board.refreshing') : msg('common.action.refresh')} disabled={refreshing} onClick={refresh}>
          <RefreshCw size={14} strokeWidth={1.75} className={refreshing ? 'sx-fetching' : undefined} />
        </button>
      )}
      {actError !== '' && <p className="home-error" role="alert">{actError}</p>}
      <ListSearchInput value={query} onChange={setQuery} placeholder={t('Search agent teams', '搜索智能体团队')} ariaLabel={t('Search agent teams', '搜索智能体团队')} />
    </div>
  );
  useEffect(() => {
    if (focus === undefined || focus === null || focus.ref === '') return;
    // 定位共体（team/agent/task 三分型仅选择器与判别面不同,滚动单点承载;瞬跳到位。
    // 落点加蓝色高亮 markJumpHighlight 自动解除——确认点击生效+对应关系）
    const flashAndScroll = (hit: Element): (() => void) => {
      hit.scrollIntoView({ block: 'center' }); // 「去掉滑动」:瞬跳到位
      markJumpHighlight(hit);
      return () => undefined;
    };
    // 取数重试（「打开智能体团队要高亮蓝色」根修）：新开页签首帧卡面未渲染,
    // 一次匹配必落空——rAF 轮询 ≤1.5s,命中即闪;期间 focus 变更由 cleanup 取消
    const findHit = (): Element | undefined => {
      if (focus.kind === 'team') {
        return [...(rootRef.current?.querySelectorAll('.tb-card') ?? [])].find((card) => {
          const id = card.getAttribute('data-team-id') ?? '';
          const name = card.querySelector('.tb-team-name')?.textContent ?? '';
          return id === focus.ref || name === focus.ref;
        });
      }
      if (focus.kind === 'agent') {
        // 成员行（$ 子智能体点击）：优先名字精确；label/title 大小写兜底
        const rows = [...(rootRef.current?.querySelectorAll('.tb-task-main[data-member-name]') ?? [])];
        const want = focus.ref.toLowerCase();
        return rows.find((r) => {
          const nm = (r.getAttribute('data-member-name') ?? '').toLowerCase();
          return nm === want || nm.replace(/^\$/, '') === want.replace(/^\$/, '');
        });
      }
      const norm = focus.ref.replace(/^task-/, '');
      return [...(rootRef.current?.querySelectorAll('.tb-task-main') ?? [])].find((r) => {
        const id = r.getAttribute('data-task-id') ?? '';
        const title = r.getAttribute('data-task-title') ?? '';
        return id === focus.ref || id === norm || title === focus.ref;
      });
    };
    let raf = 0;
    const deadline = performance.now() + 1500;
    const tick = (): void => {
      const hit = findHit();
      if (hit !== undefined) { flashAndScroll(hit); return; }
      if (performance.now() > deadline) return;
      raf = window.requestAnimationFrame(tick);
    };
    tick();
    return () => window.cancelAnimationFrame(raf);
  }, [focus?.nonce, focus?.ref, focus?.kind]);
  const tasks = useMemo(() => Object.values(board.tasks), [board]);
  const groups = useMemo(() => groupByTeam(tasks, teams), [tasks, teams]);
  const createdAtOf = useMemo(() => {
    const m = new Map<string, number>();
    for (const team of teams) {
      if (typeof team.createdAt === 'number' && team.createdAt > 0) m.set(team.teamId, team.createdAt);
    }
    return m;
  }, [teams]);
  const filteredGroups = useMemo(() => groups.filter((group) => {
    if (query.trim() === '') return true;
    const teamMembers = membersOfTeam(group.teamId, members, group.tasks, groups.length);
    return matchesQuery(query, [
      group.teamId,
      group.name,
      ...teamMembers.map((m) => m.name),
      ...group.tasks.map((task) => `${task.id} ${task.title} ${task.spec} ${task.status}`),
    ]);
  }), [groups, query, members]);
  const datedGroups = useMemo(
    () => groupByDate(
      filteredGroups.map((group) => ({ group, headStamp: teamHeadStampOf(group, createdAtOf.get(group.teamId)) })),
      (row) => row.headStamp,
    ),
    [filteredGroups, createdAtOf],
  );
  const isEmpty = tasks.length === 0 && teams.length === 0;
  return (
    <div className="insight-tab">
      {bar}
      <div className="taskboard-cards" aria-label="agent teams" ref={rootRef}>
        {isEmpty && (
          <BoardEmptyState
            title={msg('tabs.board.agentTeamsEmpty')}
            hint={msg('tabs.board.agentTeamsHint')}
          />
        )}
        {!isEmpty && filteredGroups.length === 0 && (
          <BoardEmptyState title={t('No matching agent teams', '无匹配智能体团队')} />
        )}
        {datedGroups.length > 0 && (
          <div className="sx-date-groups">
            {datedGroups.map((g) => (
              <section key={g.key} className="sx-date-group" data-date-group={g.key}>
                <h3 className="sx-date-heading">{g.label}</h3>
                <div className="sx-date-items">
                  {g.items.map(({ group, headStamp }) => (
                    <TaskCard
                      key={group.teamId}
                      group={group}
                      board={board}
                      delegations={delegations}
                      members={members}
                      teamCount={groups.length}
                      teamCreatedAt={headStamp}
                      onOpenAgent={onOpenAgent}
                      onStopTask={onStopTask}
                      focus={focus}
                    />
                  ))}
                </div>
              </section>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
