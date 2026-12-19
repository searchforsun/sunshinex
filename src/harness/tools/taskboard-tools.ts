// TaskBoard lead 工具面:create_agent_team / create_agent_team_task / update_agent_team_task / get_agent_team_board。
// update_agent_team_task 只保留 assign|depend;取消走 agent_team_task_stop。观察尾附板摘要(summaryLines)。
// lead-only:板四件套 + create_agent_teammate + agent_team_task_wait/stop 经 FORK_EXCLUDED_TOOLS 剔出子面。
import { CodedToolError, RegisteredTool, jsonAbsent } from '../tools';
import { fail } from '../../result';
import type { SessionEvent } from '../../types';
import type { TaskBoard } from '../../taskboard/board';
import type { AgentTeamRegistry } from '../../taskboard/team-registry';
import { wakeHintSuffix, type TaskRegistry } from '../tasks';

export const TASKBOARD_TOOL_NAMES = ['create_agent_team', 'create_agent_team_task', 'update_agent_team_task', 'get_agent_team_board'] as const;

/** 子智能体派生面剔除族:send_agent_team_message + create_agent_teammate + 板四件套 + agent_team_task_wait/stop(lead-only)。
 *  三处 fork-scope 派生点同源;增名即扩剔(harness/fork-face.test.ts)。 */
export const FORK_EXCLUDED_TOOLS = [
  'send_agent_team_message',
  'create_agent_teammate',
  'agent_team_task_wait',
  'agent_team_task_stop',
  ...TASKBOARD_TOOL_NAMES,
] as const;

/** sunx 编排件剔除族：dispatch_task / task_status——分派权与
 *  台账窥视权归 sunx 编排主链（SUNX_FACE_TOOLS 白名单成员，harness/index.ts），fork 子面一律剔
 *  （防子生孙/自派发）。三处 fork-scope 派生点（subagent.deriveChildRegistry / loop agentNode /
 *  graph makeLoopNode）与 FORK_EXCLUDED_TOOLS 同点同源消费。独立成族不入 FORK_EXCLUDED_TOOLS：
 *  后者是板面剔除族（内容有常量契约钉测，语义=板操作件），编排件混入即破契约。
 *  落位本叶模块（而非 index.ts 与 SUNX_FACE_TOOLS 同文件）：三派生点皆已引本模块；若落 index.ts
 *  则 subagent.ts 须反向 import './index' 成环（harness index → subagent → index 的 CJS 循环）。
 *  语义对偶：SUNX_FACE_TOOLS=主链准入面，本清单=子面必剔面。
 *  跨 Sunx 对等消息两件（list_sunx_peers/send_sunx_messages）——子智能体互聊=绕过
 *  防子生孙的等价物，同族剔除 */
export const SUNX_ORCHESTRATION_TOOLS = ['dispatch_task', 'task_status', 'schedule_wakeup', 'schedule_task', 'list_sunx_peers', 'send_sunx_messages'] as const;

/** 目录加载件在子面是死路（「load_subagent/load_agent_teams 这个需要吗」）：
 *  两个工具的价值都是「加载 → 再委派/建队」——load_subagent 后要 spawn、load_agent_teams 后要
 *  create_agent_team，而子面这两件都被剔除（防子生孙/板权归 leader），加载出来的章程无处可用。
 *  三处 fork 派生点（subagent/loop/graph）同点同源消费；主链（standard/sunx）不受影响 */
export const FORK_CATALOG_LOAD_EXCLUDED = ['load_subagent', 'load_agent_teams'] as const;

function boardTail(board: TaskBoard): string {
  const lines = board.summaryLines();
  return lines.length === 0 ? '(task board empty)' : ['board:', ...lines].join('\n');
}

export function makeTaskBoardTools(
  board: TaskBoard,
  teams: AgentTeamRegistry,
  onEvent?: (e: SessionEvent) => void,
  /** bg-wake 分派回执提示接缝（spec §4.2）：harness 账本——create_agent_team_task 回执按
   *  宿主闸①（wakeHint 装配）× 闸②（主链归属，lead 分派恒满足）合成 WAKE_HINT 尾段；缺省无提示 */
  tasks?: TaskRegistry,
): RegisteredTool[] {
  const createTeam: RegisteredTool = {
    parameters: {
      type: 'object',
      additionalProperties: false,
      required: ['name'],
      properties: {
        name: { type: 'string', description: 'Display name for the team card; the system assigns teamId.' },
      },
    },
    name: 'create_agent_team',
    description:
      'Create a team and return teamId. Typical order: create_agent_team → create_agent_teammate (one or more) → create_agent_team_task. Board tasks are work items claimed by teammates on this teamId; without living teammates they stay pending. Several teams may exist in one session; tasks and messages stay inside one team.',
    category: 'task',
    fullObservation: true,
    executor: async (input) => {
      const name = String((input as { name?: unknown }).name ?? '');
      const r = teams.create(name);
      if (!r.ok) throw new CodedToolError('INVALID_ARG', r.error.message);
      onEvent?.({
        type: 'team-created',
        payload: { teamId: r.value.teamId, name: r.value.name, createdAt: r.value.createdAt },
        ts: Date.now(),
      });
      return {
        exitCode: 0,
        stdout: `team "${r.value.name}" created — teamId=${r.value.teamId} (bind create_agent_teammate / create_agent_team_task to this teamId)`,
        stderr: '',
        timedOut: false,
      };
    },
  };

  const createTask: RegisteredTool = {
    parameters: {
      type: 'object',
      additionalProperties: false,
      required: ['teamId', 'title', 'spec', 'dependsOn', 'assignee', 'executor', 'retryOf'],
      properties: {
        teamId: { type: 'string', description: 'teamId from create_agent_team.' },
        title: { type: 'string', description: 'Required short descriptive title naming the board task (what it does)' },
        spec: {
          type: ['string', 'null'],
          description: 'Self-contained instructions for the teammate (they see only this — include paths, inputs, outputs, acceptance).',
        },
        dependsOn: {
          type: ['array', 'null'],
          items: { type: 'string' },
          description: 'Same-team task ids that must be success before this task is claimable; JSON null = none.',
        },
        assignee: {
          type: ['string', 'null'],
          description: 'Living teammate name on this team, or JSON null so any idle teammate may claim it. A busy assignee queues the task (one task at a time per teammate).',
        },
        executor: {
          type: ['string', 'null'],
          enum: ['internal', 'external-cli', null],
          description: '"internal" (default) = teammates claim/assign; use this with assignee for external teammates created by create_agent_teammate(external=...). "external-cli" = legacy unassigned external CLI task (prefer external teammates). JSON null = internal.',
        },
        retryOf: {
          type: ['string', 'null'],
          description: 'JSON null normally; set to a FAILED/CANCELLED same-team task id only when recreating that work (success tasks cannot be retried — create an independent task).',
        },
      },
    },
    name: 'create_agent_team_task',
    description:
      'Add a work item to a team board (teamId from create_agent_team). Call create_agent_teammate on that team first — tasks run only when a living teammate claims or is assigned them; they stay pending otherwise. After dependencies are all success the task becomes claimable. Teammates run one task at a time: assigning a busy teammate queues the task behind its current work (the receipt notes it); assignee=null lets any idle teammate claim it. Wait with agent_team_task_wait on the board task id(s) from the receipt (prefer explicit ids; taskIds=null covers non-terminal board tasks). Terminal states are final; failed/cancelled work can be redone via a new create_agent_team_task with retryOf, while success cannot be retried — create an independent task instead. For a single one-shot subtask outside the board, use spawn. Unused optional fields: JSON null (not the string "null").',
    category: 'task',
    fullObservation: true,
    executor: async (input) => {
      const raw = input as {
        title?: string | null;
        spec?: string | null;
        dependsOn?: string[] | null;
        assignee?: string | null;
        teamId?: string | null;
        executor?: string | null;
        retryOf?: string | null;
      };
      const executor = raw.executor === 'internal' || raw.executor === 'external-cli' ? raw.executor : undefined;
      const retryOf = typeof raw.retryOf === 'string' && !jsonAbsent(raw.retryOf, true) ? raw.retryOf.trim() : undefined;
      const assignee = typeof raw.assignee === 'string' && !jsonAbsent(raw.assignee, true) ? raw.assignee.trim() : undefined;
      const dependsOn = Array.isArray(raw.dependsOn)
        ? raw.dependsOn.map(String).filter((d) => d !== '' && !jsonAbsent(d, true))
        : undefined;
      // 名称必传(2026-12-17 用户裁定「名称不是必传的直接报错给模型」):空标题落板=看板只显
      // taskId 不可辨——缺省即 INVALID_ARG 让模型当轮补名重试
      const title = String(raw.title ?? '').trim();
      if (title === '') {
        throw new CodedToolError('INVALID_ARG', 'title is required: pass a short descriptive name for the board task (what it does) — do not pass null');
      }
      const r = board.create({
        teamId: String(raw.teamId ?? ''),
        title,
        spec: String(raw.spec ?? ''),
        dependsOn,
        assignee,
        executor,
        ...(retryOf !== undefined ? { retryOf } : {}),
      });
      if (!r.ok) throw new CodedToolError('INVALID_ARG', r.error.message);
      const titleBit = `"${title}"`;
      // 指派忙碌成员的排队提示(C):入队不并行——lead 看得见后果
      const queueHint = assignee !== undefined ? board.assignmentQueueHint(assignee, r.value.taskId) : undefined;
      return {
        exitCode: 0,
        stdout: [
          `task ${titleBit} created (id=${r.value.taskId}); wait with agent_team_task_wait taskIds=["${r.value.taskId}"] (or other board ids)${tasks !== undefined ? wakeHintSuffix(tasks) : ''}`,
          ...(queueHint !== undefined ? [queueHint] : []),
          boardTail(board),
        ].join('\n'),
        stderr: '',
        timedOut: false,
      };
    },
  };

  const updateTask: RegisteredTool = {
    parameters: {
      type: 'object',
      additionalProperties: false,
      required: ['taskId', 'action', 'assignee', 'dependsOn'],
      properties: {
        taskId: { type: 'string', description: 'Board task id (e.g. "task-build-parser-k3f2").' },
        action: {
          type: 'string',
          enum: ['assign', 'depend'],
          description: 'assign = set living teammate (needs assignee); depend = add dependency (needs dependsOn). Stop with agent_team_task_stop.',
        },
        assignee: { type: ['string', 'null'], description: 'Living teammate name when action=assign; JSON null otherwise.' },
        dependsOn: { type: ['string', 'null'], description: 'Dependency task id when action=depend; JSON null otherwise.' },
      },
    },
    name: 'update_agent_team_task',
    description:
      'Change a non-terminal board task: assign routes it to a living teammate on the same team (triggers claim); depend adds a same-team dependency edge. Terminal tasks cannot be updated — recreate with create_agent_team_task and retryOf. Cancel with agent_team_task_stop.',
    category: 'task',
    fullObservation: true,
    executor: async (input) => {
      const raw = input as { taskId?: string | null; action?: string | null; assignee?: string | null; dependsOn?: string | null };
      const taskId = String(raw.taskId ?? '');
      const action = raw.action ?? '';
      const r =
        action === 'assign'
          ? board.assign(taskId, String(raw.assignee ?? ''))
          : action === 'depend'
            ? board.setDependency(taskId, String(raw.dependsOn ?? ''))
            : fail('INVALID_ARG', `unknown action: ${action} (assign|depend)`);
      if (!r.ok) throw new CodedToolError('INVALID_ARG', r.error.message);
      const queueHint = action === 'assign' ? board.assignmentQueueHint(String(raw.assignee ?? ''), taskId) : undefined;
      return { exitCode: 0, stdout: [`updated: ${taskId} ${action}`, ...(queueHint !== undefined ? [queueHint] : []), boardTail(board)].join('\n'), stderr: '', timedOut: false };
    },
  };

  return [createTeam, createTask, updateTask, makeGetBoardTool(board)];
}

/** get_agent_team_board 工厂(lead / teammate 面共享);description 可按面覆盖 */
export function makeGetBoardTool(board: TaskBoard, description?: string): RegisteredTool {
  return {
    parameters: {
      type: 'object',
      additionalProperties: false,
      required: [],
      properties: {},
    },
    name: 'get_agent_team_board',
    description:
      description ??
      'Read board task lines: id [status] title (needs deps) team=<teamId> [retryOf=…], plus budget line when capped. Does not list teammates — use names from create_agent_teammate receipts. Authority for planning and agent_team_task_wait board ids. When a user message references a board task as "#<taskId>" (for example "#t3"), it means a task on this board — read it here first, then drive it with update_agent_team_task (assign/depend), agent_team_task_stop, or send_agent_team_message.',
    category: 'task',
    fullObservation: true,
    executor: async () => {
      const lines = board.summaryLines();
      return { exitCode: 0, stdout: lines.length === 0 ? '(task board empty)' : lines.join('\n'), stderr: '', timedOut: false };
    },
  };
}
