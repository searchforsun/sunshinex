// 后台任务线 T4：task_wait 工具行为测试——阻塞等待后台任务到终态并内联回执（对标 CC TaskOutput）：
// 已终态幂等即回；运行中等到终态回执带 exitCode 与日志尾部；超时回执 running；
// taskIds=null 等全部 running、无 running 立即空回执；未知 id INVALID_ARG 附现存清单；
// 子智能体任务回执 [conclusion] 结论全文；空数组 INVALID_ARG。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { TaskRegistry, type BackgroundTask } from '../tasks';
import { TaskBoard } from '../../taskboard/board';
import { TeamStore } from '../../taskboard/store';
import { AgentTeamRegistry, MemoryAgentTeamStore } from '../../taskboard/team-registry';
import { makeAgentTeamTaskWaitTool, makeTaskStatusTool, makeTaskWaitTool, receiptBody } from './task-wait';
import { ToolRegistry } from '../tools';

const stubSafety = {
  async evaluateAsync(name: string, input: unknown) {
    return { allowed: true, tool: name, input };
  },
  maskResult(_name: string, r: unknown) {
    return r;
  },
} as never;

/** promote 在场的 runtimeSafety 桩（stubSafety 为 never 型不可散布——同字段直构） */
function promoteSafety(gate: unknown): never {
  return {
    async evaluateAsync(name: string, input: unknown) {
      return { allowed: true, tool: name, input };
    },
    maskResult(_name: string, r: unknown) {
      return r;
    },
    promote: gate,
  } as never;
}

function makeRegistry(tasks: TaskRegistry): ToolRegistry {
  const registry = new ToolRegistry();
  registry.register(makeTaskWaitTool(tasks));
  return registry;
}

test('task_wait 已终态任务幂等即回：状态 + exitCode', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sunshinex-taskwait-tool-'));
  try {
    const tasks = new TaskRegistry(path.join(root, 'data'));
    const t = tasks.submit({ kind: 'exec', label: 'done' });
    tasks.finish(t.id, 'done', { exitCode: 0 });
    const r = await makeRegistry(tasks).execute('task_wait', { taskIds: [t.id], timeoutSeconds: 60 }, stubSafety);
    assert.ok(r.ok);
    assert.match(r.value.stdout, new RegExp(`${t.id} \\(exec\\) done, exit 0`));
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('task_wait 等运行中任务到终态：回执 exitCode 与日志尾部', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sunshinex-taskwait-tool-'));
  try {
    const tasks = new TaskRegistry(path.join(root, 'data'));
    const t = tasks.submit({ kind: 'exec', label: 'build-all' });
    tasks.append(t.id, 'line-one\nline-two\n');
    setTimeout(() => tasks.finish(t.id, 'done', { exitCode: 0 }), 50);
    const r = await makeRegistry(tasks).execute('task_wait', { taskIds: [t.id], timeoutSeconds: 60 }, stubSafety);
    assert.ok(r.ok);
    assert.match(r.value.stdout, /exit 0/);
    assert.match(r.value.stdout, /line-two/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('task_wait 超时回执 running 状态与续等指引', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sunshinex-taskwait-tool-'));
  try {
    const tasks = new TaskRegistry(path.join(root, 'data'));
    const t = tasks.submit({ kind: 'exec', label: 'long' });
    const r = await makeRegistry(tasks).execute('task_wait', { taskIds: [t.id], timeoutSeconds: 0.2 }, stubSafety);
    assert.ok(r.ok);
    assert.match(r.value.stdout, /still running/);
    assert.match(r.value.stdout, /task_wait again/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('task_wait taskIds=null：等全部 running；无 running 立即空回执', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sunshinex-taskwait-tool-'));
  try {
    const tasks = new TaskRegistry(path.join(root, 'data'));
    const registry = makeRegistry(tasks);
    const empty = await registry.execute('task_wait', { taskIds: null, timeoutSeconds: 60 }, stubSafety);
    assert.ok(empty.ok);
    assert.match(empty.value.stdout, /no background tasks running/);
    const a = tasks.submit({ kind: 'exec', label: 'a' });
    const b = tasks.submit({ kind: 'subagent', label: 'b' });
    setTimeout(() => {
      tasks.append(a.id, 'out-a\n');
      tasks.finish(a.id, 'done', { exitCode: 2 });
      tasks.finish(b.id, 'stopped', { marker: '[stopped: test]' });
    }, 50);
    const r = await registry.execute('task_wait', { taskIds: null, timeoutSeconds: 60 }, stubSafety);
    assert.ok(r.ok);
    assert.match(r.value.stdout, new RegExp(`${a.id} \\(exec\\) done, exit 2`));
    assert.match(r.value.stdout, new RegExp(`${b.id} \\(subagent\\) stopped`));
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('task_wait 未知 id：INVALID_ARG 附现存任务清单', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sunshinex-taskwait-tool-'));
  try {
    const tasks = new TaskRegistry(path.join(root, 'data'));
    const t = tasks.submit({ kind: 'exec', label: 'known' });
    const r = await makeRegistry(tasks).execute('task_wait', { taskIds: ['b999'], timeoutSeconds: 60 }, stubSafety);
    assert.equal(r.ok, false);
    if (!r.ok) {
      assert.equal(r.error.code, 'INVALID_ARG');
      assert.match(r.error.message, /Unknown task id: b999/);
      assert.match(r.error.message, new RegExp(`${t.id} \\(exec, running\\) known`));
    }
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('task_wait 未知 id 清单截帽：超 8 条附 (+N more)（防整台账撑爆观察面）', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sunshinex-taskwait-cap-'));
  try {
    const tasks = new TaskRegistry(path.join(root, 'data'));
    for (let i = 0; i < 11; i += 1) tasks.submit({ kind: 'exec', label: `t${i}` });
    const r = await makeRegistry(tasks).execute('task_wait', { taskIds: ['b999'], timeoutSeconds: 60 }, stubSafety);
    assert.equal(r.ok, false);
    if (!r.ok) {
      assert.equal(r.error.code, 'INVALID_ARG');
      assert.match(r.error.message, /Unknown task id: b999/);
      assert.match(r.error.message, /\(\+3 more\)/, '超 8 条截帽附余量');
    }
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('task_wait 空数组：INVALID_ARG', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sunshinex-taskwait-tool-'));
  try {
    const tasks = new TaskRegistry(path.join(root, 'data'));
    const r = await makeRegistry(tasks).execute('task_wait', { taskIds: [], timeoutSeconds: 60 }, stubSafety);
    assert.equal(r.ok, false);
    if (!r.ok) assert.equal(r.error.code, 'INVALID_ARG');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('task_wait timeoutSeconds<0：INVALID_ARG（须为非负数）', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sunshinex-taskwait-tool-'));
  try {
    const tasks = new TaskRegistry(path.join(root, 'data'));
    const t = tasks.submit({ kind: 'exec', label: 'edge' });
    const r = await makeRegistry(tasks).execute('task_wait', { taskIds: [t.id], timeoutSeconds: -1 }, stubSafety);
    assert.equal(r.ok, false);
    if (!r.ok) {
      assert.equal(r.error.code, 'INVALID_ARG');
      assert.match(r.error.message, /timeoutSeconds must be a non-negative number/);
    }
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('task_wait timeoutSeconds=0：非阻塞 peek，即时回执当前状态快照', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sunshinex-taskwait-tool-'));
  try {
    const tasks = new TaskRegistry(path.join(root, 'data'));
    const running = tasks.submit({ kind: 'exec', label: 'peek-running' });
    const done = tasks.submit({ kind: 'exec', label: 'peek-done' });
    tasks.finish(done.id, 'done', { exitCode: 0 });
    const started = Date.now();
    const r = await makeRegistry(tasks).execute('task_wait', { taskIds: [running.id, done.id], timeoutSeconds: 0 }, stubSafety);
    // 非阻塞：整批立即返回（远小于任何等待窗口），不因 running 任务阻塞
    assert.ok(Date.now() - started < 1000, 'peek must return immediately without blocking');
    assert.equal(r.ok, true);
    if (r.ok) {
      assert.match(r.value.stdout, /status peek \(timeoutSeconds=0, non-blocking\)/);
      assert.match(r.value.stdout, new RegExp(`${running.id} \\(exec\\) running`));
      assert.match(r.value.stdout, new RegExp(`${done.id} \\(exec\\) done, exit 0`));
    }
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('task_wait 子智能体任务：回执 [conclusion] 结论全文', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sunshinex-taskwait-tool-'));
  try {
    const tasks = new TaskRegistry(path.join(root, 'data'));
    const t = tasks.submit({ kind: 'subagent', label: 'research' });
    tasks.append(t.id, '[conclusion] first line\nsecond line\n');
    tasks.finish(t.id, 'done');
    const r = await makeRegistry(tasks).execute('task_wait', { taskIds: [t.id], timeoutSeconds: 60 }, stubSafety);
    assert.ok(r.ok);
    assert.match(r.value.stdout, /\[conclusion\] first line\nsecond line/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('task_wait 前缀截抄 id 归一：统一 id ≥8 字符前缀命中台账条目(2026-10-19 真机「t5,t6,t7,t8 全量报错」回归的归一面,2026-12-08 统一 id 形态)', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sunshinex-taskwait-board-'));
  try {
    const tasks = new TaskRegistry(path.join(root, 'data'));
    // 统一 id(2026-12-08 前缀_UUIDv4):台账 id=task_<uuid>,label 不再进 id——截抄形态=自身 id 前缀
    const a = tasks.submit({ kind: 'subagent', label: 'task-t5' });
    const b = tasks.submit({ kind: 'subagent', label: 'task-t6' });
    tasks.append(a.id, '[conclusion] t5 done\n');
    tasks.finish(a.id, 'done');
    tasks.append(b.id, '[conclusion] t6 done\n');
    tasks.finish(b.id, 'done');
    const r = await makeRegistry(tasks).execute('task_wait', { taskIds: [a.id.slice(0, 12), b.id], timeoutSeconds: 60 }, stubSafety);
    assert.ok(r.ok, `id 归一命中，实际 ${r.ok ? '' : r.error?.message}`);
    if (r.ok) {
      assert.match(r.value.stdout, /task_[0-9a-f]{8}-/, '回执含统一 id 台账条目');
      assert.match(r.value.stdout, /all target tasks finished \(2\)/);
    }
    // 无派发条目的 id 仍 INVALID_ARG 附现存清单
    const bad = await makeRegistry(tasks).execute('task_wait', { taskIds: ['t7'] }, stubSafety);
    assert.ok(!bad.ok, '未派发 id 仍报错');
    assert.match(bad.error.message, /Unknown task id: t7/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('agent_team_task_wait 未派发板任务可等:pending 非终态,success 立即收口', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sunshinex-teamwait-boardpre-'));
  try {
    const tasks = new TaskRegistry(path.join(root, 'data'));
    const agentTeams = new AgentTeamRegistry(new MemoryAgentTeamStore(), () => 1);
    const team = agentTeams.create('alpha');
    assert.ok(team.ok);
    const teamId = team.value.teamId;
    let boardRef: TaskBoard | undefined;
    let hangResolve: (() => void) | undefined;
    const hang = new Promise<void>((res) => { hangResolve = res; });
    const worker = {
      name: 'worker',
      teamId,
      stopped: false,
      kick(): void {
        const task = boardRef!.claim('worker', teamId);
        if (task !== undefined) void this.runTask(task);
      },
      async runTask(task: { id: string; title: string }): Promise<void> {
        const board = boardRef!;
        if (!board.markClaimed(task.id, 'worker')) return;
        if (task.title === 'Blocker') await hang;
        else await new Promise<void>((r) => setImmediate(r));
        board.finishExecution(task.id, { ok: true, by: 'worker', reply: 'r', tokens: 1 });
      },
      interruptCurrent: () => false,
    };
    const stubTeam = {
      get: (name: string) => (name === 'worker' ? worker : undefined),
      aliveNames: () => ['worker'],
      hasAlive: () => true,
    };
    const board = new TaskBoard({
      store: new TeamStore(path.join(root, 'teams', 'main')),
      registry: { submit: () => ({ id: 'lx', stop: () => {} }), append: () => {}, finish: () => {}, list: () => [], get: () => undefined } as never,
      agentTeams,
      team: stubTeam as never,
      onEvent: () => {},
      now: (() => { let n = 1000; return () => ++n; })(),
    });
    boardRef = board;
    board.init();
    const blocker = board.create({ teamId, title: 'Blocker', spec: 'hold' });
    assert.ok(blocker.ok);
    const created = board.create({ teamId, title: 'WaitDemo', spec: 'demo', dependsOn: [blocker.value.taskId] });
    assert.ok(created.ok);
    const boardId = created.value.taskId;
    await new Promise((r) => setImmediate(r));
    const registry = new ToolRegistry();
    registry.register(makeAgentTeamTaskWaitTool(tasks, board));
    const peek = await registry.execute('agent_team_task_wait', { taskIds: [boardId], timeoutSeconds: 0 }, stubSafety);
    assert.ok(peek.ok, `板任务应合法,实际 ${peek.ok ? '' : peek.error?.message}`);
    if (peek.ok) {
      assert.match(peek.value.stdout, /\(board\) pending — WaitDemo/, '回执含板态与标题');
      assert.match(peek.value.stdout, /status peek/, 'peek 非阻塞');
      assert.doesNotMatch(peek.value.stdout, /all target tasks finished/);
    }
    hangResolve?.();
    for (let i = 0; i < 20 && board.snapshot().tasks[boardId]?.status !== 'success'; i++) {
      await new Promise((r) => setImmediate(r));
    }
    assert.equal(board.snapshot().tasks[boardId]!.status, 'success');
    const settled = await registry.execute('agent_team_task_wait', { taskIds: [boardId], timeoutSeconds: 1 }, stubSafety);
    assert.ok(settled.ok);
    if (settled.ok) {
      assert.match(settled.value.stdout, /all target tasks finished \(1\)/, 'success 即终态,立即收口');
      assert.match(settled.value.stdout, /\(board\) success — WaitDemo/);
      assert.doesNotMatch(settled.value.stdout, /to redo this work/);
    }
    const bad = await registry.execute('agent_team_task_wait', { taskIds: ['task-not-on-board-x9z9'], timeoutSeconds: 0 }, stubSafety);
    assert.ok(!bad.ok, '板/台账皆无仍报错');
    if (!bad.ok) {
      assert.match(bad.error.message, /Waitable now — board:/, '错误清单=板等待面投影');
      assert.match(bad.error.message, /WaitDemo/, '板任务在册即列(数据自解释,无补丁文案)');
    }
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('agent_team_task_wait 重启自愈 cancelled 立即收口', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sunshinex-teamwait-interrupted-'));
  try {
    const store = new TeamStore(path.join(root, 'teams', 'main'));
    store.append({ t: 'task-created', taskId: 'task-demo-crash-xx01', title: 'CrashDemo', spec: 's', dependsOn: [], teamId: 'team-alpha-ab12', ts: 1 });
    store.append({ t: 'status-changed', taskId: 'task-demo-crash-xx01', from: 'pending', to: 'running', ts: 2, by: 'code-analyst' });
    const tasks = new TaskRegistry(path.join(root, 'data'));
    const board = new TaskBoard({
      store,
      registry: { submit: () => ({ id: 'lx', stop: () => {} }), append: () => {}, finish: () => {}, list: () => [], get: () => undefined } as never,
      onEvent: () => {},
      now: (() => { let n = 1000; return () => ++n; })(),
    });
    board.init();
    assert.equal(board.snapshot().tasks['task-demo-crash-xx01']!.status, 'cancelled', '重启自愈为 cancelled');
    const registry = new ToolRegistry();
    registry.register(makeAgentTeamTaskWaitTool(tasks, board));
    const r = await registry.execute('agent_team_task_wait', { taskIds: ['task-demo-crash-xx01'], timeoutSeconds: 1 }, stubSafety);
    assert.ok(r.ok);
    if (r.ok) {
      assert.match(r.value.stdout, /all target tasks finished \(1\)/, 'cancelled 立即收口');
      assert.match(r.value.stdout, /\(board\) cancelled — CrashDemo/);
      assert.match(r.value.stdout, /to redo this work, create a new task with create_agent_team_task/);
    }
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('agent_team_task_wait 事件等待:任一板任务状态变更即回,不等全部(2026-11-02 用户裁定)', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sunshinex-teamwait-anychange-'));
  try {
    const tasks = new TaskRegistry(path.join(root, 'data'));
    const agentTeams = new AgentTeamRegistry(new MemoryAgentTeamStore(), () => 1);
    const team = agentTeams.create('alpha');
    assert.ok(team.ok);
    const teamId = team.value.teamId;
    let boardRef: TaskBoard | undefined;
    // 两任务各自挂起,按标题分别放行——A 先完成而 B 仍 running 时等待面必须已醒
    const gates = new Map<string, () => void>();
    const holds = new Map<string, Promise<void>>();
    for (const title of ['HoldA', 'HoldB']) {
      holds.set(title, new Promise<void>((res) => { gates.set(title, res); }));
    }
    const worker = {
      name: 'worker',
      teamId,
      stopped: false,
      kick(): void {
        // 一次 kick 认领全部可派发任务(两任务并行挂起)
        for (;;) {
          const task = boardRef!.claim('worker', teamId);
          if (task === undefined) return;
          void this.runTask(task);
        }
      },
      async runTask(task: { id: string; title: string }): Promise<void> {
        const board = boardRef!;
        if (!board.markClaimed(task.id, 'worker')) return;
        await holds.get(task.title);
        board.finishExecution(task.id, { ok: true, by: 'worker', reply: 'r', tokens: 1 });
      },
      interruptCurrent: () => false,
    };
    const stubTeam = {
      get: (name: string) => (name === 'worker' ? worker : undefined),
      aliveNames: () => ['worker'],
      hasAlive: () => true,
    };
    const board = new TaskBoard({
      store: new TeamStore(path.join(root, 'teams', 'main')),
      registry: { submit: () => ({ id: 'lx', stop: () => {} }), append: () => {}, finish: () => {}, list: () => [], get: () => undefined } as never,
      agentTeams,
      team: stubTeam as never,
      onEvent: () => {},
      now: (() => { let n = 1000; return () => ++n; })(),
    });
    boardRef = board;
    board.init();
    const a = board.create({ teamId, title: 'HoldA', spec: 'a' });
    assert.ok(a.ok);
    // 让首轮 drain 收兵再建 B(drain 在飞时 kick 被吞,B 会留 pending——与本测无关的派发节奏)
    await new Promise((r) => setImmediate(r));
    const b = board.create({ teamId, title: 'HoldB', spec: 'b' });
    assert.ok(b.ok);
    for (let i = 0; i < 20 && (board.snapshot().tasks[a.value.taskId]?.status !== 'running' || board.snapshot().tasks[b.value.taskId]?.status !== 'running'); i++) {
      await new Promise((r) => setImmediate(r));
    }
    assert.equal(board.snapshot().tasks[a.value.taskId]!.status, 'running');
    assert.equal(board.snapshot().tasks[b.value.taskId]!.status, 'running');
    const registry = new ToolRegistry();
    registry.register(makeAgentTeamTaskWaitTool(tasks, board));
    // 入口快照 A/B 皆 running;放行 A → A success、B 仍 running → 等待面须立即回(远早于 5s 超时)
    const waiting = registry.execute('agent_team_task_wait', { taskIds: [a.value.taskId, b.value.taskId], timeoutSeconds: 5 }, stubSafety);
    await new Promise((r) => setTimeout(r, 50));
    gates.get('HoldA')!();
    const t0 = Date.now();
    const r = await waiting;
    assert.ok(Date.now() - t0 < 3000, '任一变更即醒,不应等到超时');
    assert.ok(r.ok);
    if (r.ok) {
      assert.match(r.value.stdout, new RegExp(`^status changed: ${a.value.taskId} running → success; 1 of 2 board task\\(s\\) still unfinished — call agent_team_task_wait again`), '头行点名变更与余量');
      assert.match(r.value.stdout, /\(board\) success — HoldA/);
      assert.match(r.value.stdout, /\(board\) running — HoldB/, 'B 仍 running 照常列出');
      assert.doesNotMatch(r.value.stdout, /all target tasks finished/);
      assert.doesNotMatch(r.value.stdout, /timeout after/);
    }
    // 无变更期间仍阻塞到超时(基线=入口快照,已终态 A 不再触发)
    const idle = await registry.execute('agent_team_task_wait', { taskIds: [a.value.taskId, b.value.taskId], timeoutSeconds: 0.3 }, stubSafety);
    assert.ok(idle.ok);
    if (idle.ok) assert.match(idle.value.stdout, /^timeout after 0.3s/, '已终态 id 不算变更,无事件则超时');
    // 放行 B → 全部终态按 settled 收口
    gates.get('HoldB')!();
    const done = await registry.execute('agent_team_task_wait', { taskIds: [a.value.taskId, b.value.taskId], timeoutSeconds: 5 }, stubSafety);
    assert.ok(done.ok);
    if (done.ok) assert.match(done.value.stdout, /^all target tasks finished \(2\)/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('task_wait kinds=exec：可等 exec；拒 subagent/板派发台账；null 只收 exec running', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sunshinex-taskwait-execonly-'));
  try {
    const tasks = new TaskRegistry(path.join(root, 'data'));
    const ex = tasks.submit({ kind: 'exec', label: 'build' });
    const sa = tasks.submit({ kind: 'subagent', label: 'task-board-a' });
    tasks.finish(ex.id, 'done', { exitCode: 0 });
    const registry = new ToolRegistry();
    registry.register(makeTaskWaitTool(tasks, undefined, undefined, { kinds: ['exec'] }));
    const okExec = await registry.execute('task_wait', { taskIds: [ex.id], timeoutSeconds: 60 }, stubSafety);
    assert.ok(okExec.ok);
    if (okExec.ok) assert.match(okExec.value.stdout, new RegExp(`${ex.id} \\(exec\\) done`));
    const badSa = await registry.execute('task_wait', { taskIds: [sa.id], timeoutSeconds: 0 }, stubSafety);
    assert.ok(!badSa.ok);
    assert.match(badSa.error.message, /only accepts exec/);
    // null：running 的 subagent 不计；无 exec running → 空回执
    const empty = await registry.execute('task_wait', { taskIds: null, timeoutSeconds: 60 }, stubSafety);
    assert.ok(empty.ok);
    if (empty.ok) assert.match(empty.value.stdout, /no background tasks running/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('task_wait 板任务 id：INVALID_ARG 点名 agent_team_task_wait', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sunshinex-taskwait-board-reject-'));
  try {
    const tasks = new TaskRegistry(path.join(root, 'data'));
    const agentTeams = new AgentTeamRegistry(new MemoryAgentTeamStore(), () => 1);
    const team = agentTeams.create('alpha');
    assert.ok(team.ok);
    const teamId = team.value.teamId;
    const board = new TaskBoard({
      store: new TeamStore(path.join(root, 'teams', 'main')),
      registry: { submit: () => ({ id: 'lx', stop: () => {} }), append: () => {}, finish: () => {}, list: () => [], get: () => undefined } as never,
      agentTeams,
      team: { get: () => undefined, aliveNames: () => [], hasAlive: () => false } as never,
      onEvent: () => {},
      now: (() => { let n = 1000; return () => ++n; })(),
    });
    board.init();
    const created = board.create({ teamId, title: 'BoardOnly', spec: 's' });
    assert.ok(created.ok);
    const boardId = created.value.taskId;
    const registry = new ToolRegistry();
    registry.register(makeTaskWaitTool(tasks, board));
    const r = await registry.execute('task_wait', { taskIds: [boardId], timeoutSeconds: 0 }, stubSafety);
    assert.equal(r.ok, false);
    if (!r.ok) {
      assert.equal(r.error.code, 'INVALID_ARG');
      assert.match(r.error.message, /agent_team_task_wait/);
    }
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('agent_team_task_wait exec id：INVALID_ARG 点名 task_wait', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sunshinex-teamwait-exec-reject-'));
  try {
    const tasks = new TaskRegistry(path.join(root, 'data'));
    const ex = tasks.submit({ kind: 'exec', label: 'build-only' });
    const agentTeams = new AgentTeamRegistry(new MemoryAgentTeamStore(), () => 1);
    const team = agentTeams.create('alpha');
    assert.ok(team.ok);
    const board = new TaskBoard({
      store: new TeamStore(path.join(root, 'teams', 'main')),
      registry: { submit: () => ({ id: 'lx', stop: () => {} }), append: () => {}, finish: () => {}, list: () => [], get: () => undefined } as never,
      agentTeams,
      team: { get: () => undefined, aliveNames: () => [], hasAlive: () => false } as never,
      onEvent: () => {},
      now: (() => { let n = 1000; return () => ++n; })(),
    });
    board.init();
    const registry = new ToolRegistry();
    registry.register(makeAgentTeamTaskWaitTool(tasks, board));
    const r = await registry.execute('agent_team_task_wait', { taskIds: [ex.id], timeoutSeconds: 0 }, stubSafety);
    assert.equal(r.ok, false);
    if (!r.ok) {
      assert.equal(r.error.code, 'INVALID_ARG');
      assert.match(r.error.message, /task_wait/);
    }
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// bg-wake 批C：终态回执即置 receipted（spec §3.1）——回执返回 ⇒ 对应台账行 isReceipted === true，未终态不置位
test('task_wait 终态回执即置 receipted；仍在跑的不置位（peek 形态）', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tw-'));
  const tasks = new TaskRegistry(dir); // 纯内存形态（ledgerPath 缺省）
  const tool = makeTaskWaitTool(tasks);
  const done = tasks.submit({ kind: 'exec', label: 'c1', ownerRun: 'main' });
  tasks.finish(done.id, 'done', { exitCode: 0 });
  const running = tasks.submit({ kind: 'exec', label: 'c2', ownerRun: 'main' });
  const r = await tool.executor({ taskIds: [done.id, running.id], timeoutSeconds: 0 } as never);
  assert.match(r.stdout, new RegExp(done.id));
  assert.equal(tasks.isReceipted(done.id), true);
  assert.equal(tasks.isReceipted(running.id), false); // still running 不置位
});

// ── sunx 工具面（2026-11-15 P1 Task 3）：task_status 恒窥视变体——timeoutSeconds 固定 0、
// 窥视即消费（终态行置 receipted，唤醒不再重复）、kinds=exec+subagent 双档 ──

function makeStatusRegistry(tasks: TaskRegistry): ToolRegistry {
  const registry = new ToolRegistry();
  registry.register(makeTaskStatusTool(tasks));
  return registry;
}

test('task_status 终态窥视：回执含 conclusion 且置 receipted（后续唤醒不再通知）', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sunshinex-taskstatus-'));
  try {
    const tasks = new TaskRegistry(path.join(root, 'data'));
    const t = tasks.submit({ kind: 'subagent', label: 'research' });
    tasks.append(t.id, '[conclusion] all findings recorded\nsecond line\n');
    tasks.finish(t.id, 'done');
    const r = await makeStatusRegistry(tasks).execute('task_status', { taskIds: [t.id] }, stubSafety);
    assert.ok(r.ok);
    if (r.ok) {
      assert.match(r.value.stdout, /\[conclusion\] all findings recorded\nsecond line/, '子智能体终态行承载结论全文');
      assert.match(r.value.stdout, new RegExp(`${t.id} \\(subagent\\) done`));
    }
    assert.equal(tasks.isReceipted(t.id), true, '窥视即消费：终态行置 receipted（WakeController 唤醒汇按 isReceipted 跳过）');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('task_status running 行：status peek 非阻塞即时回执；不置 receipted', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sunshinex-taskstatus-'));
  try {
    const tasks = new TaskRegistry(path.join(root, 'data'));
    const t = tasks.submit({ kind: 'exec', label: 'long-build' });
    const started = Date.now();
    const r = await makeStatusRegistry(tasks).execute('task_status', { taskIds: [t.id] }, stubSafety);
    assert.ok(Date.now() - started < 1000, '恒窥视：不因 running 任务阻塞');
    assert.ok(r.ok);
    if (r.ok) {
      assert.match(r.value.stdout, /status peek/, '回执头=既有窥视措辞（formatReceipt 单点）');
      assert.match(r.value.stdout, new RegExp(`${t.id} \\(exec\\) running`));
    }
    assert.equal(tasks.isReceipted(t.id), false, 'running 行不置 receipted（仍可唤醒）');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('task_status taskIds=null：全部 running 台账（exec+subagent 双 kind）；无 running 空回执；未知 id INVALID_ARG', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sunshinex-taskstatus-'));
  try {
    const tasks = new TaskRegistry(path.join(root, 'data'));
    const registry = makeStatusRegistry(tasks);
    const empty = await registry.execute('task_status', { taskIds: null }, stubSafety);
    assert.ok(empty.ok);
    if (empty.ok) assert.match(empty.value.stdout, /no background tasks running/);
    const a = tasks.submit({ kind: 'exec', label: 'build' });
    const b = tasks.submit({ kind: 'subagent', label: 'dispatch-w' });
    const done = tasks.submit({ kind: 'exec', label: 'already-done' });
    tasks.finish(done.id, 'done', { exitCode: 0 });
    const r = await registry.execute('task_status', { taskIds: null }, stubSafety);
    assert.ok(r.ok);
    if (r.ok) {
      assert.match(r.value.stdout, new RegExp(`${a.id} \\(exec\\) running`), 'null=全部 running，双 kind 全列');
      assert.match(r.value.stdout, new RegExp(`${b.id} \\(subagent\\) running`));
      // 终态不入 running 清单,但按「任务记录」段可见（2026-11-25 /new 复制记录可读根修）
      assert.match(r.value.stdout, /task records \(terminal/);
      assert.match(r.value.stdout, new RegExp(`${done.id} \\(exec, done\\)`));
    }
    const bad = await registry.execute('task_status', { taskIds: ['ghost-id'] }, stubSafety);
    assert.equal(bad.ok, false);
    if (!bad.ok) {
      assert.equal(bad.error.code, 'INVALID_ARG');
      assert.match(bad.error.message, /Unknown task id: ghost-id/);
    }
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('task_status null 窥视列出收养的历史记录（/new 复制任务记录后新会话读得到;2026-11-25 根修）', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sunshinex-taskstatus-'));
  try {
    // 旧座账本:一条 stopped(reason manual=用户主动取消)+一条 done——让位并入全为终态
    const src = path.join(root, 'old', 'tasks', 'ledger-j1.jsonl');
    fs.mkdirSync(path.dirname(src), { recursive: true });
    const t1 = { id: 'bg-old-1', kind: 'exec', label: 'long-5min', status: 'running', startedAt: 1 };
    const t2 = { id: 'bg-old-2', kind: 'subagent', label: 'research', status: 'running', startedAt: 2 };
    fs.writeFileSync(
      src,
      [
        JSON.stringify({ op: 'submit', pid: process.pid, task: t1 }),
        JSON.stringify({ op: 'submit', pid: process.pid, task: t2 }),
        JSON.stringify({ op: 'finish', id: 'bg-old-1', status: 'stopped', endedAt: 3, reason: 'manual' }),
        JSON.stringify({ op: 'finish', id: 'bg-old-2', status: 'done', endedAt: 4 }),
      ].join('\n') + '\n',
      'utf8',
    );
    // 新座:并入同文件（daemon retireOtherChatSessions 的合并口径）
    const dst = path.join(root, 'new', 'tasks', 'ledger-j2.jsonl');
    fs.mkdirSync(path.dirname(dst), { recursive: true });
    fs.appendFileSync(dst, fs.readFileSync(src, 'utf8'), 'utf8');
    const tasks = new TaskRegistry(path.join(root, 'new', 'data'));
    tasks.adoptLedger(dst); // 收养重放零 onChange(不产生幽灵唤醒)
    const r = await makeStatusRegistry(tasks).execute('task_status', { taskIds: null }, stubSafety);
    assert.ok(r.ok);
    if (r.ok) {
      assert.match(r.value.stdout, /no background tasks running/, '无 running——收养行不复活');
      assert.match(r.value.stdout, /task records \(terminal/);
      assert.match(r.value.stdout, /bg-old-1 \(exec, stopped, manual\) long-5min/, '用户主动取消原因可见');
      assert.match(r.value.stdout, /bg-old-2 \(subagent, done\) research/);
    }
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('task_status status 参数：默认 running；done/stopped/all 分档查历史；原因可见；非法档 INVALID_ARG', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sunshinex-taskstatus-'));
  try {
    const tasks = new TaskRegistry(path.join(root, 'data'));
    const registry = makeStatusRegistry(tasks);
    const running = tasks.submit({ kind: 'exec', label: 'still-running' });
    const done = tasks.submit({ kind: 'exec', label: 'finished-ok' });
    tasks.finish(done.id, 'done', { exitCode: 0 });
    const cancelled = tasks.submit({ kind: 'subagent', label: 'cancelled-work' });
    tasks.finish(cancelled.id, 'stopped', { reason: 'manual' });

    // 缺省 status=running：在跑行进回执,终态只在记录段
    const def = await registry.execute('task_status', { taskIds: null }, stubSafety);
    assert.ok(def.ok);
    if (def.ok) {
      assert.match(def.value.stdout, new RegExp(`${running.id} \\(exec\\) running`));
      assert.doesNotMatch(def.value.stdout, new RegExp(`${done.id} \\(exec\\) done`), '终态不进在跑回执');
    }
    // done：只列 done,不列 running/stopped
    const onlyDone = await registry.execute('task_status', { taskIds: null, status: 'done' }, stubSafety);
    assert.ok(onlyDone.ok);
    if (onlyDone.ok) {
      assert.match(onlyDone.value.stdout, /task records \(done, 1\):/);
      assert.match(onlyDone.value.stdout, new RegExp(`${done.id} \\(exec, done\\) finished-ok`));
      assert.doesNotMatch(onlyDone.value.stdout, new RegExp(running.id));
      assert.doesNotMatch(onlyDone.value.stdout, new RegExp(cancelled.id));
    }
    // stopped：带取消原因（用户主动取消）
    const onlyStopped = await registry.execute('task_status', { taskIds: null, status: 'stopped' }, stubSafety);
    assert.ok(onlyStopped.ok);
    if (onlyStopped.ok) assert.match(onlyStopped.value.stdout, new RegExp(`${cancelled.id} \\(subagent, stopped, manual\\) cancelled-work`));
    // all：在跑+终态全列
    const all = await registry.execute('task_status', { taskIds: null, status: 'all' }, stubSafety);
    assert.ok(all.ok);
    if (all.ok) {
      assert.match(all.value.stdout, /task records \(all, 3\):/);
      for (const id of [running.id, done.id, cancelled.id]) assert.match(all.value.stdout, new RegExp(id));
    }
    // 空档文案 + 非法档
    const emptyFailed = await registry.execute('task_status', { taskIds: null, status: 'failed' }, stubSafety);
    assert.ok(emptyFailed.ok);
    if (emptyFailed.ok) assert.equal(emptyFailed.value.stdout, 'no failed tasks');
    const bad = await registry.execute('task_status', { taskIds: null, status: 'weird' }, stubSafety);
    assert.equal(bad.ok, false);
    if (!bad.ok) {
      assert.equal(bad.error.code, 'INVALID_ARG');
      assert.match(bad.error.message, /Unknown status: weird/);
    }
    // 显式 taskIds 不受 status 影响（保持既有桩描述/结论面）
    const byId = await registry.execute('task_status', { taskIds: [done.id], status: 'running' }, stubSafety);
    assert.ok(byId.ok);
    if (byId.ok) assert.match(byId.value.stdout, new RegExp(`${done.id} \\(exec\\) done`));
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('agent_team_task_wait 板终态回执 → markBoardReceipted 命中板 id 本名台账行(2026-12-08 统一 id)', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'twb-'));
  try {
    const tasks = new TaskRegistry(path.join(root, 'data'));
    const agentTeams = new AgentTeamRegistry(new MemoryAgentTeamStore(), () => 1);
    const team = agentTeams.create('alpha');
    assert.ok(team.ok);
    const teamId = team.value.teamId;
    let boardRef: TaskBoard | undefined;
    let hangResolve: (() => void) | undefined;
    const hang = new Promise<void>((res) => { hangResolve = res; });
    const worker = {
      name: 'worker',
      teamId,
      stopped: false,
      kick(): void {
        const task = boardRef!.claim('worker', teamId);
        if (task !== undefined) void this.runTask(task);
      },
      async runTask(task: { id: string; title: string }): Promise<void> {
        const board = boardRef!;
        if (!board.markClaimed(task.id, 'worker')) return;
        await hang;
        board.finishExecution(task.id, { ok: true, by: 'worker', reply: 'r', tokens: 1 });
      },
      interruptCurrent: () => false,
    };
    const stubTeam = {
      get: (name: string) => (name === 'worker' ? worker : undefined),
      aliveNames: () => ['worker'],
      hasAlive: () => true,
    };
    const board = new TaskBoard({
      store: new TeamStore(path.join(root, 'teams', 'main')),
      registry: { submit: () => ({ id: 'lx', stop: () => {} }), append: () => {}, finish: () => {}, list: () => [], get: () => undefined } as never,
      agentTeams,
      team: stubTeam as never,
      onEvent: () => {},
      now: (() => { let n = 1000; return () => ++n; })(),
    });
    boardRef = board;
    board.init();
    const created = board.create({ teamId, title: 'BoardDone', spec: 's' });
    assert.ok(created.ok);
    const boardId = created.value.taskId;
    // teammate execute 登记口径：boardDispatch 台账行 label=板 id 本名(2026-12-08 统一 id)
    const ledger = tasks.submit({ kind: 'subagent', label: boardId, boardDispatch: true, ownerRun: 'fork:m1' });
    await new Promise((r) => setImmediate(r));
    const registry = new ToolRegistry();
    registry.register(makeAgentTeamTaskWaitTool(tasks, board));
    // peek：板任务仍 running（未终态）→ 回执不置 receipted
    const peek = await registry.execute('agent_team_task_wait', { taskIds: [boardId], timeoutSeconds: 0 }, stubSafety);
    assert.ok(peek.ok, `running 板任务应合法,实际 ${peek.ok ? '' : peek.error?.message}`);
    if (peek.ok) assert.match(peek.value.stdout, new RegExp(`${boardId} \\(board\\) running`));
    assert.equal(tasks.isReceipted(ledger.id), false); // 未终态不置位
    hangResolve?.();
    for (let i = 0; i < 20 && board.snapshot().tasks[boardId]?.status !== 'success'; i++) {
      await new Promise((r) => setImmediate(r));
    }
    assert.equal(board.snapshot().tasks[boardId]!.status, 'success');
    // 板侧终态回执 → 板 id 标签匹配台账行置 receipted
    const settled = await registry.execute('agent_team_task_wait', { taskIds: [boardId], timeoutSeconds: 1 }, stubSafety);
    assert.ok(settled.ok);
    if (settled.ok) {
      assert.match(settled.value.stdout, new RegExp(`${boardId} \\(board\\) success`));
      assert.match(settled.value.stdout, /all target tasks finished/);
    }
    assert.equal(tasks.isReceipted(ledger.id), true);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

/** D140 补钉①：agent_team_task_wait 分支同样参与插入让路——共享 waitSignals 面在板等待工具上生效。
 *  直调 executor（runtimeSafety=第二参——ToolRegistry.execute 第三参是 safety 槽，promote 不经此） */
test('agent_team_task_wait 插入让路：等待期插入即刻返回「插入打断等待」回执', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sunshinex-teamwait-promote-'));
  try {
    const tasks = new TaskRegistry(path.join(root, 'data'));
    // 「未派发可等」测试同构：真 team+挂起 worker（认领后 hang）——等待期任务恒 running
    const agentTeams = new AgentTeamRegistry(new MemoryAgentTeamStore(), () => 1);
    const team = agentTeams.create('alpha');
    assert.ok(team.ok);
    const teamId = team.value.teamId;
    let boardRef: TaskBoard | undefined;
    let hangResolve: (() => void) | undefined;
    const hang = new Promise<void>((res) => { hangResolve = res; });
    const worker = {
      name: 'worker',
      teamId,
      stopped: false,
      kick(): void {
        const task = boardRef!.claim('worker', teamId);
        if (task !== undefined) void this.runTask(task);
      },
      async runTask(task: { id: string; title: string }): Promise<void> {
        const board = boardRef!;
        if (!board.markClaimed(task.id, 'worker')) return;
        await hang;
        board.finishExecution(task.id, { ok: true, by: 'worker', reply: 'r', tokens: 1 });
      },
      interruptCurrent: () => false,
    };
    const stubTeam = {
      get: (name: string) => (name === 'worker' ? worker : undefined),
      aliveNames: () => ['worker'],
      hasAlive: () => true,
    };
    const board = new TaskBoard({
      store: new TeamStore(path.join(root, 'teams', 'main')),
      registry: { submit: () => ({ id: 'lx', stop: () => {} }), append: () => {}, finish: () => {}, list: () => [], get: () => undefined } as never,
      agentTeams,
      team: stubTeam as never,
      onEvent: () => {},
      now: (() => { let n = 1000; return () => ++n; })(),
    });
    boardRef = board;
    board.init();
    const created = board.create({ teamId, title: 'PromoteDemo', spec: 's' });
    assert.ok(created.ok);
    const boardId = created.value.taskId;
    await new Promise((r) => setImmediate(r));
    let pending = false;
    let listeners: Array<() => void> = [];
    const gate = {
      pending: (): boolean => pending,
      subscribe: (fn: () => void): (() => void) => {
        listeners.push(fn);
        return () => {
          listeners = listeners.filter((x) => x !== fn);
        };
      },
    };
    const tool = makeAgentTeamTaskWaitTool(tasks, board);
    const p = tool.executor({ taskIds: [boardId], timeoutSeconds: 60 }, promoteSafety(gate));
    await new Promise((r) => setImmediate(r));
    const t0 = Date.now();
    pending = true; // 插入发生：promote pending 成真
    for (const fn of [...listeners]) fn();
    const r = await p;
    assert.ok(Date.now() - t0 < 3000, '插入后板等待应立即让路返回');
    assert.match(String(r.stdout), /a message was inserted; stopped waiting/, '让路头行');
    const boardRow = new RegExp(boardId.replace(/[.*+?^{}()|[\]\\]/g, String.fromCharCode(92) + '$&') + ' .board. running'); // (board) 括号转义
    assert.match(String(r.stdout), boardRow, '任务仍在跑如实用出');
    hangResolve?.(); // worker 收口补写 events.jsonl 须在 rmSync 前落定——挂起 worker 的 teardown 面
    await new Promise((r) => setImmediate(r));
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

/** D140 补钉②：timeout=0 peek 无等待期可打断——promote pending 在场也不误报插入打断 */
test('task_wait timeout=0 窥视不参与 promote：pending 在场回执仍为 status peek', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sunshinex-taskwait-peek-'));
  try {
    const tasks = new TaskRegistry(path.join(root, 'data'));
    const t = tasks.submit({ kind: 'exec', label: 'peek-me' });
    const gate = {
      pending: (): boolean => true, // 恒 pending——窥视回执不得误报为插入打断
      subscribe: (): (() => void) => () => {},
    };
    const tool = makeTaskWaitTool(tasks);
    const r = await tool.executor({ taskIds: [t.id], timeoutSeconds: 0 }, promoteSafety(gate));
    assert.match(String(r.stdout), /status peek .timeoutSeconds=0, non-blocking./, '窥视头行');
    assert.doesNotMatch(String(r.stdout), /a message was inserted/, 'peek 不参与让路');
    assert.match(String(r.stdout), new RegExp(t.id.replace(/[.*+?^{}()|[\]\\]/g, String.fromCharCode(92) + '$&') + ' .exec. running'));
    tasks.finish(t.id, 'done', { exitCode: 0 });
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

/** 回执头行时刻面(2026-12-22 用户裁定「等待任务返回加上开始/结束时间,精确到 s」):
 *  running 行带 started(本地秒级时钟)+elapsed;终态行带 started+ended+elapsed——模型不再乱猜执行时间 */
test('receiptBody 头行携带开始/结束时刻与已运行时长(秒级)', () => {
  const base = Date.now();
  const running: BackgroundTask = {
    id: 'task_run1',
    kind: 'subagent',
    label: 'raw',
    title: '日志分析-720',
    status: 'running',
    startedAt: base - 65_000,
    outputFilePath: '/tmp/nonexistent.log',
  };
  const r = receiptBody(running, 'task_wait');
  assert.match(r, /started \d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}, elapsed 1m5s/, 'running 行=started+elapsed(秒级)');
  assert.match(r, /still running/, '仍带续等指引');
  assert.doesNotMatch(r, /ended /, 'running 行无结束时刻');

  // exec 终态:回执尾读日志面(readTail 容错);subagent 终态会直读结论日志,桩路径不可用
  const done: BackgroundTask = { ...running, kind: 'exec', status: 'done', exitCode: 0, endedAt: base };
  const d = receiptBody(done, 'task_wait');
  assert.match(d, /started \d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}, ended \d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}, elapsed 1m5s/, '终态行=started+ended+elapsed');
  assert.match(d, /exit 0/, 'exit 码随行');
});
