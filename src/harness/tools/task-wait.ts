// task_wait：仅等台账 exec / spawn(subagent) 后台任务到终态并内联回执（对标 CC TaskOutput）。
// agent_team_task_wait：仅等板任务（可含板派发台账 id）；事件等待——任一板任务状态偏离入口快照即回
// （不是等全部，leader 每次变更都要能即时反应），全部终态 success/failed/cancelled 仍收口。
// 分域拒识：task_wait 遇板 id → INVALID_ARG 点名 agent_team_task_wait；对称拒识 exec/spawn 纯后台 id。
// taskIds=null：task_wait 等当前 running 台账；agent_team_task_wait 等板上非终态任务。
// timeoutSeconds=0 非阻塞 peek；子面 kinds=['exec'] 防板派发台账自等。
// task_status：task_wait 恒窥视变体（timeout 固定 0），仅 sunx 会话注册。
import * as fs from 'fs';
import { CodedToolError, RegisteredTool } from '../tools';
import type { BackgroundTask, TaskRegistry } from '../tasks';
import type { TaskBoard } from '../../taskboard/board';
import { BOARD_TERMINAL, type TaskStatus } from '../../taskboard/model';
import type { PromoteGate } from '../../types';

/** 等待阻塞范围(1-30 分钟,模型按具体情况设置):
 *  模型声明的 timeoutSeconds 钳进 [60, 1800]——防 30 分钟死等不加节制,也防误传 1s 使等待形同虚设;
 *  0 保留为非阻塞状态窥视(语义=不等待,不进范围) */
const WAIT_CLAMP_MIN_SECONDS = 60;
const WAIT_CLAMP_MAX_SECONDS = 1800;
const RECEIPT_TAIL_LINES = 200;
/** 板任务终态：success 完成、failed 执行错误、cancelled 主动停止或重启自愈 */

type TaskWaitKind = BackgroundTask['kind'];

interface TaskWaitToolOpts {
  /** 可等待的台账 kind；缺省 exec+subagent。子面传 ['exec'] 排除板派发台账自等 */
  readonly kinds?: readonly TaskWaitKind[];
}

function readTail(filePath: string, lines: number): string {
  try {
    const all = fs.readFileSync(filePath, 'utf8').split('\n');
    while (all.length > 0 && all[all.length - 1] === '') all.pop();
    return all.slice(-lines).join('\n');
  } catch {
    return '(log unavailable)';
  }
}

/** 时刻格式化(观察面,精确到秒):本地 YYYY-MM-DD HH:MM:SS——跨日执行不歧义 */
function fmtClock(ms: number): string {
  const d = new Date(ms);
  const p = (n: number): string => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}

/** 时长格式化(观察面,精确到秒):compact h/m/s(1h2m3s / 34m12s / 45s) */
function fmtElapsed(ms: number): string {
  const sec = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = sec % 60;
  if (h > 0) return `${h}h${m}m${s}s`;
  if (m > 0) return `${m}m${s}s`;
  return `${s}s`;
}

/** 终态回执体（bg-wake 批C 导出）：宿主起轮处唤醒通知文复用单点（receiptBody(t, WAKE_HINT_RECEIPT_TOOL)）。
 *  头行带开始/结束时刻与已运行时长（2026-12-22 用户裁定「等待任务返回的信息有必要加上开始时间,
 *  和有结束时间,精确到 s」——模型不再乱猜执行时间;running 行 endedAt 缺席=elapsed 按 now 计） */
export function receiptBody(t: BackgroundTask, againTool: string): string {
  const code = t.exitCode !== undefined ? `, exit ${t.exitCode}` : '';
  // 收口原因透出(异常结束也要支持唤醒):stopped 行带 manual/agent/cascade/interrupt
  const reason = t.status === 'stopped' && t.stopReason !== undefined ? `, ${t.stopReason}` : '';
  const times = `started ${fmtClock(t.startedAt)}${t.endedAt !== undefined ? `, ended ${fmtClock(t.endedAt)}` : ''}, elapsed ${fmtElapsed((t.endedAt ?? Date.now()) - t.startedAt)}`;
  const head = `${t.id} (${t.kind}) ${t.status}${code}${reason} — ${t.title ?? t.label} (${times})`; // 任务名优先
  if (t.status === 'running') {
    return `${head} (still running; call ${againTool} again to continue waiting, or task_stop / agent_team_task_stop to cancel)`;
  }
  if (t.kind === 'subagent') {
    const log = fs.readFileSync(t.outputFilePath, 'utf8');
    const idx = log.indexOf('[conclusion] ');
    if (idx >= 0) return `${head}\n${log.slice(idx).trimEnd()}`;
  }
  return `${head}\n${readTail(t.outputFilePath, RECEIPT_TAIL_LINES)}`;
}

/** 板键：原生 id 直查（旧档 task-tN 补前缀方言不迁移——task-stop/tasks 同款口径） */
function boardKeyOf(boardTasks: Record<string, { id: string }>, rawId: string): string | undefined {
  return boardTasks[rawId] !== undefined ? rawId : undefined;
}

/** 共享校验（两钳制策略同源）：非负有限数，0 保留为窥视态 */
function validateTimeoutSeconds(rawTimeout: number): number {
  if (typeof rawTimeout !== 'number' || !Number.isFinite(rawTimeout) || rawTimeout < 0) {
    throw new CodedToolError(
      'INVALID_ARG',
      `timeoutSeconds must be a non-negative number (0 = non-blocking status peek), got: ${String(rawTimeout)}`,
    );
  }
  return rawTimeout === 0 ? 0 : rawTimeout;
}

function parseTimeout(rawTimeout: number): number {
  // 钳进 1–30 分钟窗口:低于 1 分钟抬高到 1 分钟(短抖动等待无意义),
  // 高于 30 分钟压回 30 分钟(防死等;模型可到期回执后再等一轮);0=窥视态不进范围
  const v = validateTimeoutSeconds(rawTimeout);
  return v === 0 ? 0 : Math.min(Math.max(v, WAIT_CLAMP_MIN_SECONDS), WAIT_CLAMP_MAX_SECONDS);
}

/** 板任务等待钳制(智能体等待给 5-30 分钟窗口):封顶 1800 秒,
 *  下不限——该工具是**事件等待**(任一状态变更即回),短窗口正是核心设计且永不死等;
 *  30 分钟上限防「无事件 blind block」。schema 描述里 5-30 分钟为模型推荐窗口 */
function parseTeamTimeout(rawTimeout: number): number {
  // 不复用 parseTimeout(其 60s 下限会破事件等待的短窗口);同校验单点+仅封顶
  return Math.min(validateTimeoutSeconds(rawTimeout), WAIT_CLAMP_MAX_SECONDS);
}

/** 板态变化（任一即醒）：from=本次调用入口快照，to=醒时板态 */
interface BoardChange {
  readonly id: string;
  readonly from: TaskStatus;
  readonly to: TaskStatus;
}

interface WaitResult {
  settled: boolean;
  tasks: BackgroundTask[];
  /** 本次等待期间观察到的板态变化；台账路径恒空 */
  changes: BoardChange[];
}

/** 等待面：台账 ids 等到 settled；板 ids 以调用入口板态为基线，任一板任务状态偏离基线即醒
 *  （不是等全部——任一 pending→running / running→终态都算事件，lead 据此即时反应后再续等），
 *  全部终态仍以 settled 收口。未知 id 按 pending 处理（保守：宁多等不早放） */
async function waitMixed(
  tasks: TaskRegistry,
  ids: string[],
  board: TaskBoard | undefined,
  boardWaitIds: string[],
  timeoutSeconds: number,
  signal: AbortSignal | undefined,
): Promise<WaitResult> {
  const boardStatus = (id: string): TaskStatus => board?.snapshot().tasks[id]?.status ?? 'pending';
  const boardPending = (): string[] => boardWaitIds.filter((id) => !BOARD_TERMINAL.has(boardStatus(id)));
  if (boardWaitIds.length === 0) {
    return { ...(await tasks.waitUntilSettled(ids, timeoutSeconds * 1000, signal)), changes: [] };
  }
  const baseline = new Map(boardWaitIds.map((id) => [id, boardStatus(id)] as const));
  const changesNow = (): BoardChange[] => {
    const out: BoardChange[] = [];
    for (const [id, from] of baseline) {
      const to = boardStatus(id);
      if (to !== from) out.push({ id, from, to });
    }
    return out;
  };
  const collect = (): BackgroundTask[] => ids.map((id) => tasks.get(id)!).filter((t) => t !== undefined);
  const deadline = Date.now() + timeoutSeconds * 1000;
  for (;;) {
    if (signal?.aborted) {
      return { settled: false, tasks: collect(), changes: [] };
    }
    const ledgerRunning = ids.filter((id) => tasks.get(id)?.status === 'running');
    if (ledgerRunning.length === 0 && boardPending().length === 0) {
      return { settled: true, tasks: collect(), changes: changesNow() };
    }
    const changes = changesNow();
    if (changes.length > 0) {
      return { settled: false, tasks: collect(), changes };
    }
    if (Date.now() >= deadline) {
      return { settled: false, tasks: collect(), changes: [] };
    }
    await new Promise((r) => setTimeout(r, 200));
  }
}

/** 等待面信号合成：run 中断信号 + 插入让路（promote pending 成真即视为等待中断，标记 yieldedByInsert）。
 *  无 promote 时原样透传 run 信号（零行为变化）；promote 在场时新建控制器桥接（TUI 无 runSignal 也能让路） */
function waitSignals(
  signal: AbortSignal | undefined,
  promote: PromoteGate | undefined,
): { signal: AbortSignal | undefined; yieldedByInsert: () => boolean; dispose: () => void } {
  if (promote === undefined) return { signal, yieldedByInsert: () => false, dispose: () => {} };
  const ac = new AbortController();
  let inserted = false;
  const onRunAbort = (): void => ac.abort();
  if (signal !== undefined) {
    if (signal.aborted) ac.abort();
    else signal.addEventListener('abort', onRunAbort, { once: true });
  }
  let unsub: (() => void) | undefined;
  const trigger = (): void => {
    if (!ac.signal.aborted && promote.pending()) {
      inserted = true;
      ac.abort();
    }
  };
  unsub = promote.subscribe(trigger);
  trigger();
  return {
    signal: ac.signal,
    yieldedByInsert: () => inserted,
    dispose: () => {
      if (signal !== undefined) signal.removeEventListener('abort', onRunAbort);
      if (unsub !== undefined) { const u = unsub; unsub = undefined; u(); }
    },
  };
}

function formatReceipt(
  result: WaitResult,
  board: TaskBoard | undefined,
  boardWaitIds: string[],
  timeoutSeconds: number,
  signal: AbortSignal | undefined,
  againTool: string,
  yieldedByInsert = false,
): { exitCode: number; stdout: string; stderr: string; timedOut: false } {
  const lines = result.tasks.map((t) => receiptBody(t, againTool));
  let unfinishedBoard = 0;
  for (const id of boardWaitIds) {
    const bt = board?.snapshot().tasks[id];
    if (bt === undefined) continue;
    if (!BOARD_TERMINAL.has(bt.status)) unfinishedBoard += 1;
    const hint =
      bt.status === 'failed' || bt.status === 'cancelled'
        ? ' — terminal; to redo this work, create a new task with create_agent_team_task'
        : '';
    // 板任务同样带时刻面(2026-12-22 用户裁定「各种后台命令/子智能体/团队任务获取任务信息
    // 都带上时间」):创建=任务诞生,更新=末次状态变迁(派发/终态),elapsed=诞生至今
    lines.push(`${id} (board) ${bt.status} — ${bt.title} (created ${fmtClock(bt.createdAt)}, updated ${fmtClock(bt.updatedAt)}, elapsed ${fmtElapsed(Date.now() - bt.createdAt)})${hint}`);
  }
  const total = result.tasks.length + boardWaitIds.length;
  const head = result.settled
    ? `all target tasks finished (${total})`
    : result.changes.length > 0
      ? `status changed: ${result.changes.map((c) => `${c.id} ${c.from} → ${c.to}`).join(', ')}; ${unfinishedBoard} of ${boardWaitIds.length} board task(s) still unfinished — call ${againTool} again to keep waiting`
      : yieldedByInsert
        ? 'a message was inserted; stopped waiting — tasks still running are marked below'
        : signal?.aborted === true
          ? 'aborted by user; tasks still running are marked below'
          : timeoutSeconds === 0
            ? 'status peek (timeoutSeconds=0, non-blocking); tasks still running are marked below'
            : `timeout after ${timeoutSeconds}s; tasks still running are marked below`;
  return { exitCode: 0, stdout: [head, ...lines].join('\n'), stderr: '', timedOut: false };
}

function sharedParams(taskIdsDesc: string) {
  return {
    type: 'object',
    additionalProperties: false,
    required: ['taskIds', 'timeoutSeconds'],
    properties: {
      taskIds: {
        type: ['array', 'null'],
        items: { type: 'string' },
        description: taskIdsDesc,
      },
      timeoutSeconds: {
        type: 'number',
        description: 'Block cap in seconds (required, always pass an explicit value); capped at 1800. Recommended window — task_wait: 60-1800 (1-30 min); agent_team_task_wait: 300-1800 (5-30 min, shorter event windows allowed). Prefer shorter windows and re-wait in a loop on each receipt instead of one long blind block. 0 = status peek without waiting.',
      },
    },
  };
}

/** 台账等待：exec / spawn(subagent)。板 id → INVALID_ARG 点名 agent_team_task_wait。board 仅供拒识。 */
export function makeTaskWaitTool(
  tasks: TaskRegistry,
  board?: TaskBoard,
  getRunSignal?: () => AbortSignal | undefined,
  opts?: TaskWaitToolOpts,
): RegisteredTool {
  const allowedKinds = new Set<TaskWaitKind>(opts?.kinds ?? ['exec', 'subagent']);
  const execOnly = allowedKinds.size === 1 && allowedKinds.has('exec');

  return {
    parameters: sharedParams(
      execOnly
        ? 'Exec background ids; JSON null = all currently running exec work. Board task ids belong to agent_team_task_wait.'
        : 'Background exec/spawn ledger ids only. JSON null = currently running ledger work. Board task ids → agent_team_task_wait.',
    ),
    name: 'task_wait',
    description: execOnly
      ? 'Wait for an auto-backgrounded exec command (receipt: id, status, exit, log tail). JSON null waits running exec only. Board task ids belong to agent_team_task_wait.'
      : 'Wait until listed exec/spawn background ledger tasks reach a terminal state; return id, kind, status, exit, and exec log tail or conclusion. Board task ids belong to agent_team_task_wait. taskIds=null waits currently running ledger work only. Blocking window: timeoutSeconds clamped to 1-30 minutes — pick a short window (1-5 min) for quick checks and re-wait in a loop on the receipt instead of one long blind block.',
    category: 'task',
    fullObservation: true,
    executor: async (input, runtimeSafety) => {
      const raw = input as { taskIds?: string[] | null; timeoutSeconds: number };
      const rawTimeout = raw.timeoutSeconds;
      let ids: string[];
      const kindOk = (t: BackgroundTask): boolean => allowedKinds.has(t.kind);
      if (raw.taskIds === null || raw.taskIds === undefined) {
        ids = tasks.list().filter((t) => t.status === 'running' && kindOk(t)).map((t) => t.id);
        if (ids.length === 0) {
          return { exitCode: 0, stdout: 'no background tasks running', stderr: '', timedOut: false };
        }
      } else {
        if (!Array.isArray(raw.taskIds) || raw.taskIds.length === 0) {
          throw new CodedToolError('INVALID_ARG', 'taskIds must be a non-empty array of task ids, or null to wait for all running tasks');
        }
        ids = [];
        const boardTasks = board?.snapshot().tasks ?? {};
        const boardRejected: string[] = [];
        const unknown: string[] = [];
        const kindRejected: string[] = [];
        for (const rawId of raw.taskIds.map(String)) {
          const bKey = boardKeyOf(boardTasks, rawId);
          if (bKey !== undefined) {
            boardRejected.push(rawId);
            continue;
          }
          const rid = tasks.resolveId(rawId);
          const hit = tasks.get(rid);
          if (hit !== undefined) {
            if (!kindOk(hit)) {
              kindRejected.push(`${rawId} (${hit.kind})`);
              continue;
            }
            ids.push(rid);
            continue;
          }
          unknown.push(rawId);
        }
        if (boardRejected.length > 0) {
          throw new CodedToolError(
            'INVALID_ARG',
            `Board task ids belong to agent_team_task_wait, not task_wait: ${boardRejected.join(', ')}`,
          );
        }
        if (kindRejected.length > 0) {
          throw new CodedToolError(
            'INVALID_ARG',
            `task_wait on this face only accepts exec background work; not waitable: ${kindRejected.join(', ')}. Board/orchestration waits belong to agent_team_task_wait.`,
          );
        }
        if (unknown.length > 0) {
          const waitable = tasks
            .list()
            .filter(kindOk)
            .map((t) => `${t.id} (${t.kind}, ${t.status}) ${t.label}`)
            .join('; ');
          throw new CodedToolError(
            'INVALID_ARG',
            `Unknown task id: ${unknown.join(', ')}. Waitable now — tasks: ${waitable === '' ? '(none)' : waitable}. Board task ids use agent_team_task_wait.`,
          );
        }
      }
      const timeoutSeconds = parseTimeout(rawTimeout);
      // 非阻塞 peek(timeout 0) 无等待期可打断：promote 不参与（避免窥视回执被误报成插入打断）
      const gates = waitSignals(getRunSignal?.(), timeoutSeconds > 0 ? runtimeSafety?.promote : undefined);
      let result: WaitResult;
      try {
        result = await waitMixed(tasks, ids, undefined, [], timeoutSeconds, gates.signal);
      } finally {
        gates.dispose();
      }
      // bg-wake 终态回执消费标记（spec §3.1）：回执面出现的终态行即视为已消费，唤醒汇不再重复通知
      const doneIds = result.tasks.filter((x) => x.status !== 'running').map((x) => x.id);
      if (doneIds.length > 0) tasks.markReceipted(doneIds);
      return formatReceipt(result, undefined, [], timeoutSeconds, gates.signal, 'task_wait', gates.yieldedByInsert());
    },
  };
}

/** task_status 可查状态档（按状态查任务,缺省查正在运行）：
 *  running=在跑（缺省）；done/failed/stopped=终态分档；all=全量（含在跑） */
const TASK_STATUS_FILTERS = ['running', 'done', 'failed', 'stopped', 'all'] as const;
type TaskStatusFilter = (typeof TASK_STATUS_FILTERS)[number];

/** 回执记录段防爆长帽：终态记录段近 8 条 / 显式状态查询近 20 条（submit 序倒尾截取） */
const TASK_RECORDS_SECTION_CAP = 8;
const TASK_RECORDS_LIST_CAP = 20;

/** task_status 工具工厂：task_wait 的恒窥视变体——timeoutSeconds 固定 0
 *  （无阻塞档），sunx 编排主链在自身工作间隙快查台账。与 task_wait 同底座：waitMixed(timeout 0) 单点、
 *  receiptBody/formatReceipt 单点（回执头=既有窥视措辞）、终态行即置 markReceipted（bg-wake spec §3.1
 *  「窥视即消费」同口径——回执面出现过的终态行不再唤醒）。kinds=exec+subagent 双档（编排器名下两类
 *  后台工作全可见）。仅 sunx 会话注册（harness/index.ts kind 分叉） */
export function makeTaskStatusTool(
  tasks: TaskRegistry,
  scheduleList?: () => Array<{ name: string; nextRunAt: number | null }>,
): RegisteredTool {
  return {
    parameters: {
      type: 'object',
      additionalProperties: false,
      required: ['taskIds'],
      properties: {
        taskIds: {
          type: ['array', 'null'],
          items: { type: 'string' },
          description: 'Background exec/spawn ledger ids to inspect; JSON null = list ledger tasks filtered by `status` (default: currently running)',
        },
        status: {
          type: 'string',
          enum: [...TASK_STATUS_FILTERS],
          description: 'Filter used only when taskIds is JSON null: running (default), done, failed, stopped, or all. Ignored when explicit taskIds are given',
        },
      },
    },
    name: 'task_status',
    description:
      'Non-blocking status peek at background ledger tasks (exec and spawn): returns id, kind, status, exit code, and the exec log tail or the subagent conclusion — it never waits. Terminal rows in the receipt are consumed: you will not be woken again for them; running rows remain eligible for the background wake-up. taskIds=null lists tasks filtered by status (default running; pass status="all"/"done"/"stopped"/"failed" to query history, including records adopted from a previous session via /new); the default running peek also appends the most recent terminal records. Use it for a quick check between your own work; use task_wait when you want to block until terminal state.',
    category: 'task',
    fullObservation: true,
    executor: async (input) => {
      const raw = input as { taskIds?: string[] | null; status?: string };
      const rawStatus = raw.status;
      if (rawStatus !== undefined && !(TASK_STATUS_FILTERS as readonly string[]).includes(rawStatus)) {
        throw new CodedToolError('INVALID_ARG', `Unknown status: ${rawStatus}. Expected one of ${TASK_STATUS_FILTERS.join('/')}`);
      }
      const statusFilter: TaskStatusFilter = (rawStatus ?? 'running') as TaskStatusFilter;
      let ids: string[];
      const scheduledSection = (): string => {
        const jobs = scheduleList?.() ?? [];
        if (jobs.length === 0) return '';
        const rows = jobs
          .map((j) => {
            const eta = j.nextRunAt !== null ? new Date(j.nextRunAt).toISOString() : 'unscheduled';
            const inSec = j.nextRunAt !== null ? Math.max(0, Math.round((j.nextRunAt - Date.now()) / 1000)) : null;
            return `- ${j.name} — next ${eta}${inSec !== null ? ` (in ${inSec}s)` : ''}`;
          })
          .join('\n');
        return `scheduled dispatches (auto-wake this session on completion):\n${rows}`;
      };
      /** 记录行单点（记录段与 status 查询共用）：终态带取消原因（manual=用户主动取消） */
      const recordRow = (t: BackgroundTask): string => {
        const mark = t.stopReason !== undefined ? `, ${t.stopReason}` : '';
        return `- ${t.id} (${t.kind}, ${t.status}${mark}) ${t.label}`;
      };
      // 终态记录段（「sunx /new 复制任务记录要读取得到」根修）：null 窥视此前
      // 只列 running——让位并入的收养行全是终态,新会话查任务状态恒空。补终态记录段（近
      // TASK_RECORDS_SECTION_CAP 条,含收养历史, submit 序倒尾截取）,纯展示不消费——唤醒靠 finish
      // 旁路登记（adopt 重放零回调,收养行不产生幽灵唤醒）,receipted 语义不动
      const recordsSection = (): string => {
        const recs = tasks.list().filter((t) => t.status !== 'running').slice(-TASK_RECORDS_SECTION_CAP);
        if (recs.length === 0) return '';
        const rows = recs.map(recordRow);
        return `task records (terminal, most recent ${recs.length}):\n${rows.join('\n')}`;
      };
      if (raw.taskIds === null || raw.taskIds === undefined) {
        if (statusFilter !== 'running') {
          // 显式状态查询：按状态列台账（all=含在跑）,近 TASK_RECORDS_LIST_CAP
          // 条防回执爆长;终态行同「窥视即消费」口径置 receipted（对已终态行是零副作用,不产生幽灵唤醒）
          const hits = tasks.list().filter((t) => statusFilter === 'all' || t.status === statusFilter);
          if (hits.length === 0) {
            const what = statusFilter === 'all' ? 'no tasks recorded' : `no ${statusFilter} tasks`;
            return { exitCode: 0, stdout: what, stderr: '', timedOut: false };
          }
          const shown = hits.slice(-TASK_RECORDS_LIST_CAP);
          const terminalIds = shown.filter((t) => t.status !== 'running').map((t) => t.id);
          if (terminalIds.length > 0) tasks.markReceipted(terminalIds);
          const label = statusFilter === 'all' ? 'all' : statusFilter;
          const head = `task records (${label}, ${shown.length}${hits.length > shown.length ? ` of ${hits.length} most recent` : ''}):`;
          return { exitCode: 0, stdout: `${head}\n${shown.map(recordRow).join('\n')}`, stderr: '', timedOut: false };
        }
        ids = tasks.list().filter((t) => t.status === 'running').map((t) => t.id);
        if (ids.length === 0) {
          const sched = scheduledSection();
          const records = recordsSection();
          let out = sched !== '' ? `no background tasks running\n\n${sched}` : 'no background tasks running';
          if (records !== '') out += `\n\n${records}`;
          return { exitCode: 0, stdout: out, stderr: '', timedOut: false };
        }
      } else {
        if (!Array.isArray(raw.taskIds) || raw.taskIds.length === 0) {
          throw new CodedToolError('INVALID_ARG', 'taskIds must be a non-empty array of task ids, or null to inspect all running tasks');
        }
        const unknown: string[] = [];
        ids = [];
        for (const rawId of raw.taskIds.map(String)) {
          const rid = tasks.resolveId(rawId);
          if (tasks.get(rid) !== undefined) ids.push(rid);
          else unknown.push(rawId);
        }
        if (unknown.length > 0) {
          const known = tasks.list().map((t) => `${t.id} (${t.kind}, ${t.status}) ${t.label}`).join('; ');
          throw new CodedToolError('INVALID_ARG', `Unknown task id: ${unknown.join(', ')}. Known tasks — ${known === '' ? '(none)' : known}`);
        }
      }
      // 恒窥视：timeout 固定 0（waitMixed 0 档=非阻塞快照）；无板无信号（peek 无阻塞期可中断）
      const result = await waitMixed(tasks, ids, undefined, [], 0, undefined);
      // bg-wake 终态回执消费标记（spec §3.1，与 task_wait 窥视同口径）：回执面出现的终态行即视为已消费
      const doneIds = result.tasks.filter((x) => x.status !== 'running').map((x) => x.id);
      if (doneIds.length > 0) tasks.markReceipted(doneIds);
      const receipt = formatReceipt(result, undefined, [], 0, undefined, 'task_status');
      const records = recordsSection(); // 在跑行回执在上,终态记录段殿后(查历史同面可见)
      if (records !== '') receipt.stdout = `${receipt.stdout}\n\n${records}`;
      return receipt;
    },
  };
}

/** 板任务等待（可含板派发台账 id）。exec/spawn 纯后台 id → INVALID_ARG 点名 task_wait。 */
export function makeAgentTeamTaskWaitTool(
  tasks: TaskRegistry,
  board: TaskBoard,
  getRunSignal?: () => AbortSignal | undefined,
): RegisteredTool {
  return {
    parameters: sharedParams(
      'Board task ids from create_agent_team_task/get_agent_team_board (e.g. ["task-build-parser-k3f2"]), and/or board-dispatch ledger ids. Prefer explicit board ids. JSON null = non-terminal board tasks. Already-terminal ids never block (all-terminal returns an immediate receipt). Exec/spawn-only ledger ids belong to task_wait.',
    ),
    name: 'agent_team_task_wait',
    description:
      'Wait on board tasks and return as soon as ANY listed task changes status (pending → running, running → success/failed/cancelled) or all are terminal — it is an event wait, not wait-for-all. The receipt names the change(s) and how many are still unfinished; react (assign, retry, message) and call again to keep waiting. Returns board status per task (and dispatch ledger receipt when present). Board terminals: success / failed / cancelled (failed/cancelled are final — redo with create_agent_team_task + retryOf). Exec/spawn-only background ids belong to task_wait. taskIds=null waits non-terminal board tasks.',
    category: 'task',
    fullObservation: true,
    executor: async (input, runtimeSafety) => {
      const raw = input as { taskIds?: string[] | null; timeoutSeconds: number };
      const rawTimeout = raw.timeoutSeconds;
      let ids: string[] = [];
      let boardWaitIds: string[] = [];
      const boardTasks = board.snapshot().tasks;

      const correlateBoardFromLedger = (hit: BackgroundTask): string | undefined => {
        for (const bt of Object.values(boardTasks)) {
          if (hit.label === bt.id) return bt.id; // 板派发台账 label=板 id 本名(统一 id)
        }
        return undefined;
      };

      if (raw.taskIds === null || raw.taskIds === undefined) {
        boardWaitIds = Object.values(boardTasks)
          .filter((t) => !BOARD_TERMINAL.has(t.status))
          .map((t) => t.id);
        if (boardWaitIds.length === 0) {
          return { exitCode: 0, stdout: 'no board tasks pending', stderr: '', timedOut: false };
        }
      } else {
        if (!Array.isArray(raw.taskIds) || raw.taskIds.length === 0) {
          throw new CodedToolError('INVALID_ARG', 'taskIds must be a non-empty array of task ids, or null to wait for all non-terminal board tasks');
        }
        const ledgerRejected: string[] = [];
        const unknown: string[] = [];
        for (const rawId of raw.taskIds.map(String)) {
          const bKey = boardKeyOf(boardTasks, rawId);
          if (bKey !== undefined) {
            boardWaitIds.push(bKey);
            continue;
          }
          const rid = tasks.resolveId(rawId);
          const hit = tasks.get(rid);
          if (hit !== undefined) {
            const correlated = correlateBoardFromLedger(hit);
            if (correlated !== undefined) {
              boardWaitIds.push(correlated);
              ids.push(rid);
              continue;
            }
            ledgerRejected.push(`${rawId} (${hit.kind})`);
            continue;
          }
          unknown.push(rawId);
        }
        if (ledgerRejected.length > 0) {
          throw new CodedToolError(
            'INVALID_ARG',
            `agent_team_task_wait only accepts board task ids (and board-dispatch ledger ids); exec/spawn-only ids belong to task_wait: ${ledgerRejected.join(', ')}`,
          );
        }
        if (unknown.length > 0) {
          const boardList = Object.values(boardTasks)
            .map((t) => `${t.id} (board, ${t.status}) ${t.title}`)
            .join('; ');
          throw new CodedToolError(
            'INVALID_ARG',
            `Unknown task id: ${unknown.join(', ')}. Waitable now — board: ${boardList === '' ? '(none)' : boardList}`,
          );
        }
      }

      const timeoutSeconds = parseTeamTimeout(rawTimeout); // 封顶 1800;短窗口(事件等待)不设下限
      // 去重板 id（派发台账归一可能与显式板 id 重复）
      boardWaitIds = [...new Set(boardWaitIds)];
      ids = [...new Set(ids)];
      // 非阻塞 peek(timeout 0) 无等待期可打断：promote 不参与（同 task_wait 口径）
      const gates = waitSignals(getRunSignal?.(), timeoutSeconds > 0 ? runtimeSafety?.promote : undefined);
      let result: WaitResult;
      try {
        result = await waitMixed(tasks, ids, board, boardWaitIds, timeoutSeconds, gates.signal);
      } finally {
        gates.dispose();
      }
      // bg-wake 终态回执消费标记（spec §3.1）：台账侧终态行置 receipted；板侧终态 id 经
      // markBoardReceipted 按板 id 标签匹配 boardDispatch 台账行
      const doneIds = result.tasks.filter((x) => x.status !== 'running').map((x) => x.id);
      if (doneIds.length > 0) tasks.markReceipted(doneIds);
      const terminalBoardIds = boardWaitIds.filter((id) => BOARD_TERMINAL.has(board.snapshot().tasks[id]?.status ?? 'pending'));
      if (terminalBoardIds.length > 0) tasks.markBoardReceipted(terminalBoardIds);
      // 板回执权威；台账条目已在 result.tasks 时避免双计——formatReceipt 用 boardWaitIds 条数+台账条
      // 仅输出板行时不把「已关联台账」再算进 finished 总数之外的重复：若 ids 与 board 关联，仍保留台账回执行
      return formatReceipt(result, board, boardWaitIds, timeoutSeconds, gates.signal, 'agent_team_task_wait', gates.yieldedByInsert());
    },
  };
}
