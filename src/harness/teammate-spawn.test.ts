/** T3(create_agent_teammate + teammate 工具面):独立动词建长驻执行体 → TeamRegistry
 *  长驻 teammate(非 fork);teammate 派生面 get_agent_team_board/get_task 只读注入、主链面零污染;agent_team_task_stop 按名可打断。 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { Harness } from './index';
import { CodedToolError, ToolRegistry } from './tools';
import { ScriptedAdapter } from '../model/adapter';
import type { ModelAdapter } from '../model/adapter';
import { deriveTeammateRegistry } from '../taskboard/teammate-tools';
import { AgentTeamRegistry, MemoryAgentTeamStore } from '../taskboard/team-registry';
import type { AskUserRequest, ChatRequest, SessionEvent } from '../types';
import { TaskBoard } from '../taskboard/board';
import { Teammate, TeamRegistry, type TeammateDeps } from '../taskboard/teammate';
import { TeammateRosterStore, TeamStore } from '../taskboard/store';
import { resolveDataDir, sessionTeamsRoot } from '../config/data-dir';
import { FileInbox } from '../taskboard/file-inbox';
import { makeSendMessageTool } from '../taskboard/message-tools';
import { SafetyChain } from './security/chain';
import { SecurityGuard } from './security/guard';
import { PolicyEngine } from './security/policy';
import { ProcessSandbox } from './security/sandbox';
import { FileStore } from '../storage/adapter';
import type { TaskRegistry } from './tasks';
import type { ExternalAgentRunner, ExternalRunRequest, ExternalRunResult } from './external-agents/runner';
import { fail, ok, type Result } from '../result';

const TEAM_ID = 'team-alpha-test';

/** 经 harness 注册表注入固定 teamId（会话隔离后不再写工作区级 teams/registry.json） */
function seedTeam(agentTeams: AgentTeamRegistry): void {
  const store = new MemoryAgentTeamStore();
  store.save([{ teamId: TEAM_ID, name: 'alpha', createdAt: 1 }]);
  agentTeams.adopt(store);
}

function withDataDir(root: string): () => void {
  const prev = process.env.SUNSHINEX_DATA_DIR;
  process.env.SUNSHINEX_DATA_DIR = path.join(root, 'data');
  return () => {
    if (prev === undefined) delete process.env.SUNSHINEX_DATA_DIR;
    else process.env.SUNSHINEX_DATA_DIR = prev;
  };
}

const TEAM_ENVELOPE = JSON.stringify({ tool: 'create_agent_teammate', input: { teamId: TEAM_ID, name: 'w1', prompt: 'review stuff' } });

test('create_agent_teammate:teammate 建成(aliveNames 含 w1),回执 teammate w1 started,主链面零污染、teammate 面含 get_agent_team_board/get_task,agent_team_task_stop 按名可打断', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sunshinex-tm-spawn-1-'));
  const restore = withDataDir(tmp);
  let h: Harness | undefined;
  try {
    const model = new ScriptedAdapter([
      TEAM_ENVELOPE,
      JSON.stringify({ done: true, reply: '主链完成' }),
    ]);
    h = new Harness({ root: tmp, mode: 'full-access', model, learnSkills: false });
    seedTeam(h.agentTeams);
    const r = await h.reactor.run({ goal: '主任务' }, { maxSteps: 5 });
    assert.equal(r.done, true, '主链应正常收束');
    const obs = r.steps.map((s) => s.observation).join('\n');
    assert.ok(/teammate "?w1"? started/.test(obs), `spawn 观察应含 teammate w1 started,实际:${obs}`);
    // 长驻体定位(2026-10-20 用户裁决「teammate 是声明不是任务」):存活面=TeamRegistry 活名,
    // 不进任务账本(账本只承载有生命周期的工作单元);打断=agent_team_task_stop 按名寻址
    assert.ok(h.team.aliveNames().includes('w1'), 'w1 应为活 teammate');
    assert.ok(!h.tasks.list().some((t) => t.label === 'w1'), 'teammate 不进任务账本(无生命周期不入工作单元账)');
    // agent_team_task_stop 按名=打断当前任务,成员存活(上下文承载体无停止概念;任务才有生命周期)
    const stopOut = (await h.tools.execute('agent_team_task_stop', { taskId: 'w1' }, h.safety)) as
      | { ok: true; value: { stdout: string } }
      | { ok: false; error: { message: string } };
    assert.ok(stopOut.ok, `agent_team_task_stop 按名打断应成功`);
    if (stopOut.ok) assert.match(stopOut.value.stdout, /idle|interrupted/, '回执按在跑与否分流');
    assert.equal(h.team.get('w1')!.stopped, false, '成员存活(不消亡)');
    // 面隔离(2026-10-20 收束后):get_agent_team_board 读权收编进主链面;teammate 派生面剔除写板四件套、
    // 注入只读对(get_agent_team_board/get_task)
    assert.ok(h.tools.get('get_agent_team_board') !== undefined, '主链面含 get_agent_team_board(板读取权在 lead)');
    assert.equal(h.tools.get('get_task'), undefined, '主链面不得有 get_task');
    const face = deriveTeammateRegistry(h.tools, h.taskboard, { tasks: h.tasks });
    assert.ok(face.get('get_agent_team_board') !== undefined, 'teammate 面应含 get_agent_team_board');
    assert.ok(face.get('get_task') !== undefined, 'teammate 面应含 get_task');
    assert.equal(face.get('spawn'), undefined, 'teammate 面不得再生子代');
    assert.equal(face.get('create_agent_team_task'), undefined, 'teammate 面不得碰板面写操作');
    assert.equal(face.get('create_agent_teammate'), undefined, 'teammate 面不得再建成员(lead-only)');
    assert.notEqual(face.get('task_wait'), undefined, 'teammate 面保留 task_wait(等 exec 自动转后台)');
    // fork 子面剔除 send_agent_team_message / create_agent_teammate(消息身份与建成员属 lead);task_wait 保留为 exec-only
    assert.equal(h.runner.deriveChildRegistry().get('send_agent_team_message'), undefined, 'fork 子面缺省派生不得含 send_agent_team_message');
    assert.equal(h.runner.deriveChildRegistry().get('create_agent_teammate'), undefined, 'fork 子面不得含 create_agent_teammate');
    assert.notEqual(h.runner.deriveChildRegistry().get('task_wait'), undefined, 'fork 子面保留 task_wait(exec-only)');
    assert.equal(h.runner.deriveChildRegistry().get('send_agent_team_message'), undefined, '显式 allowlist 亦恒剔除 send_agent_team_message');
    assert.equal(h.runner.deriveChildRegistry().get('create_agent_teammate'), undefined, '显式 allowlist 亦恒剔除 create_agent_teammate');
    assert.notEqual(h.runner.deriveChildRegistry().get('task_wait'), undefined, '显式 allowlist 内 task_wait 换装保留');
    const created = h.taskboard.create({ teamId: TEAM_ID, title: 'A', spec: 'do A stuff' });
    assert.ok(created.ok);
    const aId = created.value.taskId;
    await new Promise((r) => setImmediate(r));
    await new Promise((r) => setImmediate(r));
    const status = h.taskboard.snapshot().tasks[aId]!.status;
    const boardOut = (await face.get('get_agent_team_board')!.executor({})) as { stdout: string };
    assert.ok(boardOut.stdout.includes(`${aId} [${status}] A`), 'get_agent_team_board 应回板摘要行');
    const taskOut = (await face.get('get_task')!.executor({ taskId: aId })) as { stdout: string };
    assert.ok(taskOut.stdout.includes(`id: ${aId}`));
    assert.match(taskOut.stdout, new RegExp(`status: ${status}`));
    assert.match(taskOut.stdout, /spec: do A stuff/);
    await assert.rejects(
      face.get('get_task')!.executor({ taskId: 'zz' }),
      (e: unknown) => e instanceof CodedToolError && e.code === 'INVALID_ARG',
      '未知 taskId 应 INVALID_ARG',
    );
  } finally {
    h?.team.stopAll();
    h?.tasks.stopAll();
    restore();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('create_agent_teammate:agent_id 字符串 "null" 归一为缺席——只传 prompt 即可建队友(防 Subagent not found 死循环)', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sunshinex-tm-nullish-'));
  const restore = withDataDir(tmp);
  let h: Harness | undefined;
  try {
    h = new Harness({ root: tmp, mode: 'full-access', model: new ScriptedAdapter([]), learnSkills: false });
    seedTeam(h.agentTeams);
    const r = await h.tools.execute(
      'create_agent_teammate',
      { teamId: TEAM_ID, name: '小助手', prompt: 'help with board tasks', agent_id: 'null' },
      h.safety,
    );
    assert.ok(r.ok && r.value.exitCode === 0, `agent_id:"null" 应成功:${JSON.stringify(r)}`);
    assert.match(r.value.stdout, /teammate "小助手" started/);
    assert.ok(h.team.aliveNames().includes('小助手'));
  } finally {
    h?.team.stopAll();
    h?.tasks.stopAll();
    restore();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('create_agent_teammate 带 agent_id:目录注册角色的 frontmatter 成为队友框定(name=agent_id)', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sunshinex-tm-spawn-2-'));
  const restore = withDataDir(tmp);
  let h: Harness | undefined;
  try {
    fs.mkdirSync(path.join(tmp, '.sunshinex', 'agents', 'ee'), { recursive: true });
    fs.writeFileSync(
      path.join(tmp, '.sunshinex', 'agents', 'ee', 'agent.md'),
      '---\nname: EE\ndescription: x\n---\nYou are the reviewer.\n',
      'utf8',
    );
    const model = new ScriptedAdapter([
      JSON.stringify({ tool: 'create_agent_teammate', input: { teamId: TEAM_ID, name: 'ee', agent_id: 'ee' } }),
      JSON.stringify({ done: true, reply: '主链完成' }),
    ]);
    h = new Harness({ root: tmp, mode: 'full-access', model, learnSkills: false });
    seedTeam(h.agentTeams);
    const r = await h.reactor.run({ goal: '主任务' }, { maxSteps: 5 });
    assert.equal(r.done, true);
    const obs = r.steps.map((s) => s.observation).join('\n');
    assert.ok(obs.includes('teammate "ee" started') || obs.includes('teammate ee started'), `create_agent_teammate 应建 teammate ee,实际:${obs}`);
    assert.ok(h.team.aliveNames().includes('ee'));
  } finally {
    h?.team.stopAll();
    h?.tasks.stopAll();
    restore();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('mode 缺席 + 无 frontmatter executor:普通 fork 路径原样(team 零登记)', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sunshinex-tm-spawn-3-'));
  let h: Harness | undefined;
  try {
    h = new Harness({ root: tmp, mode: 'full-access', model: new ScriptedAdapter([]), learnSkills: false });
    // 无预算源(reactor run 外直执):fork 路径确定性 INVALID_STATE 回执——证明走的是 SubagentRunner 而非 team 分流
    const r = await h.tools.execute('spawn', { prompt: 'x', label: 'x' }, h.safety);
    assert.ok(r.ok && r.value.exitCode === 1 && r.value.stdout.includes('budget source not attached'), `应走 fork 路径,实际:${JSON.stringify(r)}`);
    assert.deepEqual(h.team.aliveNames(), [], 'team 零登记');
  } finally {
    h?.team.stopAll();
    h?.tasks.stopAll();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('mountTeammate 链注 ask/kind(P2 Task 1):sunx 装配成员面路由 ask(askedBy=成员名+板任务 id)且稳定段带 Sunx 身份行', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sunshinex-tm-spawn-askkind-'));
  const restore = withDataDir(tmp);
  let h: Harness | undefined;
  try {
    const prompts: string[] = [];
    const seen: AskUserRequest[] = [];
    const base = new ScriptedAdapter([
      JSON.stringify({ tool: 'ask_question', input: { question: 'Proceed?', options: [{ label: 'A' }, { label: 'B' }] } }),
      JSON.stringify({ done: true, reply: 'ok' }),
    ]);
    const model: ModelAdapter = {
      provider: 'probe',
      chat: async (req: ChatRequest) => {
        prompts.push(req.messages.map((m) => (typeof m.content === 'string' ? m.content : '')).join('\n'));
        return base.chat(req);
      },
    };
    const parentAsk = async (req: AskUserRequest): Promise<{ type: 'dismissed' }> => {
      seen.push(req);
      return { type: 'dismissed' };
    };
    // sunx 装配 + 真实 ask 接缝:opts.kind/opts.ask 经 mountTeammate 链入 teammate(TeammateDeps.kind/registryFactory)
    h = new Harness({ root: tmp, mode: 'full-access', kind: 'sunx', model, learnSkills: false, ask: parentAsk });
    seedTeam(h.agentTeams);
    const created = await h.tools.execute('create_agent_teammate', { teamId: TEAM_ID, name: 'w1', prompt: 'help board tasks', agent_id: 'null' }, h.safety);
    assert.ok(created.ok && created.value.exitCode === 0, `create_agent_teammate 应成功:${JSON.stringify(created)}`);
    assert.ok(h.team.aliveNames().includes('w1'), 'w1 应为活 teammate');
    const t = h.taskboard.create({ teamId: TEAM_ID, title: 'A', spec: 'do A' });
    assert.ok(t.ok);
    const idA = t.value.taskId;
    const okA = await (async (): Promise<boolean> => {
      const deadline = Date.now() + 5000;
      while (Date.now() < deadline) {
        if (h!.taskboard.snapshot().tasks[idA]?.status === 'success') return true;
        await new Promise((r) => setTimeout(r, 50));
      }
      return h!.taskboard.snapshot().tasks[idA]?.status === 'success';
    })();
    assert.ok(okA, `成员应消化板任务(ask 裁决回填后收口):${JSON.stringify(h.taskboard.snapshot().tasks[idA])}`);
    assert.equal(seen.length, 1, '路由 ask 恰一次到装配接缝');
    assert.deepEqual(seen[0].askedBy, { label: 'w1', taskId: idA }, '归因=成员名+板任务 id(mountTeammate 闭包转交 deriveTeammateRegistry)');
    assert.ok(prompts[0]?.includes('You are the SunshineX agent'), `sunx 装配的成员=standard 身份面(2026-11-16 二轮裁定「根部不加工具和分派工具,不需要反向约束,更加纯净」;自有 fresh ctx 既有):${prompts[0]?.slice(0, 200)}`);
    assert.ok(!prompts[0]?.includes('You are the Sunx orchestrator'), '零编排者身份行(成员是 worker,矛盾从根上不产生)');
    assert.ok(!prompts[0]?.includes('never do the work yourself'), '零编排章程行组(随身份槽一并退出)');
    assert.ok(!prompts[0]?.includes('Override:'), '零覆写尾行(覆写是 chain 同面通道补丁,clean 面不需要)');
    assert.ok(!prompts[0]?.includes('dispatch_task tool'), '零反向约束(工具清单自会说话,提示词不重复干工具描述的活)');
  } finally {
    h?.team.stopAll();
    h?.tasks.stopAll();
    restore();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

// ===== 外部 teammate（spec §4.5 收窄形态）：claim 循环/台账/delegation/回板机制全保留，
// 单任务执行缝从 Reactor fork 换 ExternalAgentRunner——零 own chain 预置、零 Reactor、
// 零收件箱（inbox/inboxCursors 键整体缺席）、禁互发消息；abort 与 restore 全套复用 =====

/** 外部 runner fake:记录每次 run 的 req 并按注入行为回值（缝在 TeammateDeps.externalRunner,
 *  直接 fake runner 表面——resolve/enabledIds 与真件同形,装配校验面可复用） */
function externalRunnerFake(
  configuredIds: string[],
  run: (req: ExternalRunRequest, calls: number) => Promise<Result<ExternalRunResult>>,
): ExternalAgentRunner & { reqs: ExternalRunRequest[]; closed: string[] } {
  const fake = {
    reqs: [] as ExternalRunRequest[],
    closed: [] as string[],
    resolve: (id: string) =>
      configuredIds.includes(id)
        ? ({ id, name: id, transport: 'cli', command: 'ext', args: ['{prompt}'], dialect: 'text', enabled: true } as never)
        : undefined,
    enabledIds: () => configuredIds,
    run: async (req: ExternalRunRequest) => {
      fake.reqs.push(req);
      return run(req, fake.reqs.length);
    },
    closeSession: async (key: string) => {
      fake.closed.push(key);
    },
  };
  return fake as unknown as ExternalAgentRunner & { reqs: ExternalRunRequest[]; closed: string[] };
}

/** 外部成员单测 rig:真 TaskBoard + 真 Teammate(externalId + fake runner)。外部成员 deps 与
 *  harness 外部装配同形:inbox/inboxCursors 键整体缺席(drainInbox 按缺席零操作,不是旗标);
 *  model=ScriptedAdapter([]) 空脚本——外部路径一旦误触 Reactor 即炸脚本(任务 fail),测试零默通过 */
function makeExternalRig(tmp: string): {
  board: TaskBoard;
  team: TeamRegistry;
  teamId: string;
  events: SessionEvent[];
  ledgerSubmitted: string[];
  ledgerBoardDispatch: boolean[];
  makeExternal(
    name: string,
    externalId: string,
    run: (req: ExternalRunRequest, calls: number) => Promise<Result<ExternalRunResult>>,
    depsPatch?: Partial<TeammateDeps>,
  ): { tm: Teammate; reqs: ExternalRunRequest[] };
  addInternal(name: string): Teammate;
} {
  const events: SessionEvent[] = [];
  const ledgerSubmitted: string[] = [];
  const ledgerBoardDispatch: boolean[] = [];
  const registry = {
    submit: (input: { kind: string; label: string; boardDispatch?: boolean }) => {
      ledgerSubmitted.push(input.label);
      ledgerBoardDispatch.push(input.boardDispatch === true);
      return { id: `lg${ledgerSubmitted.length}`, stop: () => {} };
    },
    append: () => {},
    finish: () => {},
    list: () => [],
    get: () => undefined,
  } as unknown as TaskRegistry;
  const team = new TeamRegistry();
  const agentTeams = new AgentTeamRegistry(new MemoryAgentTeamStore(), () => 1);
  const createdTeam = agentTeams.create('alpha');
  if (!createdTeam.ok) throw new Error(createdTeam.error.message);
  const teamId = createdTeam.value.teamId;
  const board = new TaskBoard({
    store: new TeamStore(path.join(tmp, 'teams', 'main')),
    registry,
    agentTeams,
    team,
    onEvent: (e) => events.push(e),
    now: (() => { let n = 1000; return () => ++n; })(),
  });
  board.init();
  const safety = new SafetyChain(new SecurityGuard(new PolicyEngine(), 'full-access'), new ProcessSandbox(), tmp);
  const tools = new ToolRegistry();
  const register = (tm: Teammate): void => {
    const r = team.register(tm);
    assert.ok(r.ok, `register ${tm.name} 应成功`);
  };
  return {
    board,
    team,
    teamId,
    events,
    ledgerSubmitted,
    ledgerBoardDispatch,
    makeExternal: (name, externalId, run, depsPatch = {}) => {
      const runner = externalRunnerFake([externalId], run);
      const tm = new Teammate({
        name,
        framing: '',
        teamId,
        externalId,
        deps: {
          safety,
          model: new ScriptedAdapter([]),
          registry: tools,
          root: tmp,
          store: new FileStore(path.join(tmp, 'ctx', name)),
          board,
          tasks: registry,
          externalRunner: runner,
          onEvent: (e: SessionEvent) => events.push(e),
          ...depsPatch,
        },
      });
      register(tm);
      return { tm, reqs: runner.reqs };
    },
    addInternal: (name) => {
      const tm = new Teammate({
        name,
        framing: `framing of ${name}`,
        teamId,
        deps: {
          safety,
          model: new ScriptedAdapter([]),
          registry: tools,
          root: tmp,
          store: new FileStore(path.join(tmp, 'ctx', name)),
          board,
          tasks: registry,
          onEvent: (e: SessionEvent) => events.push(e),
        },
      });
      register(tm);
      return tm;
    },
  };
}

const untilStatus = async (board: TaskBoard, id: string, status: string, ms = 4000): Promise<void> => {
  const deadline = Date.now() + ms;
  while (Date.now() < deadline) {
    if (board.snapshot().tasks[id]?.status === status) return;
    await new Promise((r) => setTimeout(r, 25));
  }
  assert.equal(board.snapshot().tasks[id]?.status, status, `任务 ${id} 应到 ${status}`);
};

test('外部成员 execute:认领→externalRunner.run(简报=title+spec)→终态回板;无 Reactor/无工具面', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sunshinex-tm-ext-exec-'));
  let rig: ReturnType<typeof makeExternalRig> | undefined;
  try {
    rig = makeExternalRig(tmp);
    const { tm, reqs } = rig.makeExternal('w1', 'opencode', async (req) => {
      // fake runner 经 req.onEvent 前发一条转录事件:证明 tagger 打标链路(payload.subagent 归属)
      req.onEvent?.({ type: 'step', text: '', ts: 1, payload: { externalProbe: true } });
      return ok({ reply: 'board-done', tokens: 3 });
    });
    assert.equal(tm.isExternal(), true, 'isExternal 观测面:externalId 在场即外部收窄形态');
    const ra = rig.board.create({ teamId: rig.teamId, title: 'A', spec: 'do A', assignee: 'w1' });
    assert.ok(ra.ok);
    const idA = ra.value.taskId;
    await untilStatus(rig.board, idA, 'success');
    // 执行缝:恰一次 runner.run,简报=任务 title+spec,身份/信号/事件出口/工作根在场
    assert.equal(reqs.length, 1, '外部 runner 恰调用一次');
    const req = reqs[0]!;
    assert.equal(req.id, 'opencode');
    assert.equal(req.label, 'w1');
    assert.equal(req.prompt, `Task ${idA}: A\ndo A`, '简报=任务 title+spec(外部进程零快照,简报即全部上下文)');
    assert.equal(req.cwd, tmp, '工作根透传');
    assert.ok(req.signal !== undefined, 'abort 信号在场(task_stop→runner 杀树缝)');
    assert.ok(req.onEvent !== undefined, '事件出口在场(tagger 转录归属)');
    assert.equal(reqs[0]!.pinned, true, '外部成员会话 pin 住（不参与 TTL/CAP）');
    // 缺省单任务预算=30 分钟(deps.taskTimeoutMs 缺席同 board 口径)
    assert.ok(req.deadlineAt > Date.now() + 29 * 60_000 && req.deadlineAt <= Date.now() + 30 * 60_000 + 5_000, `deadline 应为 startedAt+30min,实际偏差 ${(req.deadlineAt - Date.now()) / 1000}s`);
    // 终态回板:ok→done(结论+tokens 落 artifact,executedBy=成员名)
    const snap = rig.board.snapshot().tasks[idA]!;
    assert.equal(snap.executedBy, 'w1');
    assert.equal(snap.artifact?.conclusion, 'board-done', 'runner reply 即任务结论');
    assert.equal((snap.artifact as unknown as Record<string, unknown>).tokens, 3, 'runner tokens 随回板');
    // 零 Reactor:模型脚本为空,任务 success 本身即证明 chat 零调用(误触 Reactor 即脚本炸 fail)
    // 台账与 delegation 机制照旧(收窄形态只换执行缝)
    assert.deepEqual(rig.ledgerSubmitted, [idA], '板任务台账登记照旧');
    assert.deepEqual(rig.ledgerBoardDispatch, [true]);
    const started = rig.events.filter((e) => e.type === 'delegation-started');
    const ended = rig.events.filter((e) => e.type === 'delegation-ended');
    assert.equal(started.length, 1, 'delegation-started 照旧');
    assert.equal(ended.length, 1, 'delegation-ended 照旧');
    assert.equal(ended[0]!.payload?.status, 'done');
    assert.equal(ended[0]!.payload?.delegationId, idA);
    assert.equal(ended[0]!.payload?.label, 'w1');
    assert.equal(ended[0]!.payload?.tokens, 3, 'delegation-ended 带 runner tokens');
    // tagger 打标:fake runner 发的转录事件已带 payload.subagent=成员名(ChildPanel 通道复用)
    const probe = rig.events.find((e) => (e.payload as Record<string, unknown> | undefined)?.externalProbe === true);
    assert.ok(probe !== undefined, '外部进程事件已透传');
    assert.equal(probe.payload?.subagent, 'w1', '转录事件归属成员名(tagger)');
    // 自定义单任务预算注入:第二成员显式 taskTimeoutMs 钉死透传
    const { reqs: reqs2 } = rig.makeExternal('w2', 'opencode', async () => ok({ reply: 'x', tokens: 1 }), { taskTimeoutMs: 5_000 });
    const rb = rig.board.create({ teamId: rig.teamId, title: 'B', spec: 'b', assignee: 'w2' });
    assert.ok(rb.ok);
    await untilStatus(rig.board, rb.value.taskId, 'success');
    assert.ok(reqs2[0]!.deadlineAt <= Date.now() + 5_000 + 5_000, 'deps.taskTimeoutMs 注入生效(deadline=startedAt+5s)');
  } finally {
    rig?.team.stopAll();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('外部 teammate stop():关闭其长驻会话（按成员名 closeSession）', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sunshinex-tm-close-'));
  try {
    const rig = makeExternalRig(tmp);
    const { tm } = rig.makeExternal('w1', 'codex', async () => ok({ reply: 'r', tokens: 1 }));
    const runner = (tm as unknown as { deps: { externalRunner: { closed: string[] } } }).deps.externalRunner;
    tm.stop();
    assert.deepEqual(runner.closed, ['w1'], 'stop 关闭外部会话');
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('外部成员:inbox 缺席(drainInbox 零投递零游标);send_message 对外部成员 INVALID_ARG 引导板任务', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sunshinex-tm-ext-inbox-'));
  let rig: ReturnType<typeof makeExternalRig> | undefined;
  try {
    rig = makeExternalRig(tmp);
    const rigL = rig;
    const inbox = new FileInbox(path.join(tmp, 'inbox'));
    // 先投一条消息到外部成员名下:若 inbox 被误注入,worker 首轮 drain 即消费并上屏 ✉ 行
    await inbox.send('w1', { from: 'leader', text: 'hello ext' });
    const { tm } = rigL.makeExternal('w1', 'opencode', async () => ok({ reply: 'done', tokens: 1 }));
    assert.equal(tm.isExternal(), true, 'isExternal 观测面在场');
    rigL.addInternal('w2');
    const ra = rigL.board.create({ teamId: rigL.teamId, title: 'A', spec: 'do A', assignee: 'w1' });
    assert.ok(ra.ok);
    await untilStatus(rigL.board, ra.value.taskId, 'success');
    // 零投递:事件面零 messageLine(drain 消费即发 ✉ 行);消息仍原样在其名下
    assert.equal(rigL.events.filter((e) => e.payload?.messageLine !== undefined).length, 0, '外部成员零收件(drainInbox 按缺席零操作)');
    const raw = fs.readFileSync(path.join(tmp, 'inbox', 'w1.jsonl'), 'utf8').trim();
    assert.match(raw, /hello ext/, '消息未被消费(外部成员无收件箱可poll)');
    // 收件闸:leader 面定向消息拒(INVALID_ARG 引导板任务通道),不落档
    const msgTool = makeSendMessageTool({
      inbox,
      knownRecipients: () => rigL.team.aliveNames(),
      from: () => 'leader',
      recipientTeamId: (n) => rigL.team.teamIdOf(n),
      recipientTeammate: (n) => rigL.team.get(n),
    });
    await assert.rejects(
      msgTool.executor({ to: 'w1', text: 'hi' }),
      (e: unknown) =>
        e instanceof CodedToolError && e.code === 'INVALID_ARG' &&
        /"w1" is an external teammate — it does not take messages; assign work with create_agent_team_task/.test(e.message),
      '外部成员收件应点名拒并引导 create_agent_team_task',
    );
    assert.equal(fs.existsSync(path.join(tmp, 'inbox', 'w2.jsonl')), false);
    assert.ok(!fs.readFileSync(path.join(tmp, 'inbox', 'w1.jsonl'), 'utf8').includes('hi'), '被拒消息不得落档');
    // 对照:内部成员照常可达(闸只命中 isExternal)
    const out = (await msgTool.executor({ to: 'w2', text: 'internal ok' })) as { stdout: string };
    assert.match(out.stdout, /delivered to w2/, '内部成员收件不受影响');
  } finally {
    rig?.team.stopAll();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('外部成员 abort:stop→runner 收 abort→finishExecution cancelled;成员存活继续 claim 下一任务', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sunshinex-tm-ext-abort-'));
  let rig: ReturnType<typeof makeExternalRig> | undefined;
  try {
    rig = makeExternalRig(tmp);
    const { tm, reqs } = rig.makeExternal('w1', 'opencode', async (req, calls) => {
      // 首跑挂起至 signal 中止(外部进程被杀树形态);未中止(第二跑起)直接 ok
      if (calls > 1) return ok({ reply: 'board-done', tokens: 2 });
      await new Promise<void>((resolve) => {
        if (req.signal?.aborted) resolve();
        else req.signal?.addEventListener('abort', () => resolve(), { once: true });
      });
      return req.signal?.aborted ? fail('EXTERNAL', `external agent "${req.id}" aborted`) : ok({ reply: 'board-done', tokens: 2 });
    });
    const ra = rig.board.create({ teamId: rig.teamId, title: 'A', spec: 'slow', assignee: 'w1' });
    assert.ok(ra.ok);
    const idA = ra.value.taskId;
    const deadline = Date.now() + 4000;
    while (Date.now() < deadline && reqs.length === 0) await new Promise((r) => setTimeout(r, 25));
    assert.equal(reqs.length, 1, '外部 runner 已在飞');
    // 让在飞板派发 drain 收口再停(teammate.test.ts 同款纪律):否则 draining 旗吞掉 stopTask/create 的
    // kick,后续任务不派发——假件同步推 reqs,测试栈零让步即到此
    await new Promise((r) => setImmediate(r));
    await new Promise((r) => setImmediate(r));
    // agent_team_task_stop → board.stopTask → interruptCurrent → taskAbort → runner 杀树(假件即信号中止)
    const stopped = rig.board.stopTask(idA);
    assert.ok(stopped.ok, `stop 应成功:${JSON.stringify(stopped)}`);
    await untilStatus(rig.board, idA, 'cancelled');
    // runner fail + 信号已中止 → 回写 cancelled(ABORTED),不是 failed
    assert.equal(rig.board.snapshot().tasks[idA]!.status, 'cancelled');
    // 成员存活(上下文承载体无生命周期),继续 claim 下一任务(未指派任务走自主 claim 路)
    assert.equal(tm.stopped, false, 'stop 任务不打断成员存活');
    const rb = rig.board.create({ teamId: rig.teamId, title: 'B', spec: 'quick' });
    assert.ok(rb.ok);
    const idB = rb.value.taskId;
    await untilStatus(rig.board, idB, 'success');
    assert.equal(reqs.length, 2, '第二任务再跑一次 runner');
    assert.equal(rig.board.snapshot().tasks[idB]!.artifact?.conclusion, 'board-done');
    // 板已 cancelled 的收口:delegation-ended 报 skipped(与 Reactor 路径同款)
    const endedA = rig.events.find((e) => e.type === 'delegation-ended' && e.payload?.delegationId === idA);
    assert.ok(endedA !== undefined, 'A 的 delegation-ended 在场');
    assert.equal(endedA.payload?.status, 'skipped', 'cancelled 收口报 skipped');
  } finally {
    rig?.team.stopAll();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('外部成员 throw-guard:runner 实现炸错(throw 非 Result fail)→回板 failed(THROWN) 不炸 claim 循环;已中止炸错回 cancelled;成员存活继续认领', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sunshinex-tm-ext-throw-'));
  let rig: ReturnType<typeof makeExternalRig> | undefined;
  try {
    rig = makeExternalRig(tmp);
    const { tm, reqs } = rig.makeExternal('w1', 'opencode', async (req, calls) => {
      if (calls === 1) throw new Error('runner implementation exploded'); // throw 非 Result fail——炸错形态
      if (calls === 2) {
        // 第二跑挂起至中止后炸错:信号已中止的 throw 回 cancelled(Reactor catch 同款分流)
        await new Promise<void>((resolve) => {
          if (req.signal?.aborted) resolve();
          else req.signal?.addEventListener('abort', () => resolve(), { once: true });
        });
        throw new Error('exploded after abort');
      }
      return ok({ reply: 'board-done', tokens: 2 });
    });
    // 任务 A:炸错 → failed 带 THROWN code,claim 循环不被单任务炸停
    const ra = rig.board.create({ teamId: rig.teamId, title: 'A', spec: 'boom', assignee: 'w1' });
    assert.ok(ra.ok);
    const idA = ra.value.taskId;
    await untilStatus(rig.board, idA, 'failed');
    const noteA = rig.events.find((e) => e.type === 'task-status-changed' && (e.payload as Record<string, unknown> | undefined)?.status === 'failed');
    assert.ok(noteA !== undefined, 'failed 状态事件在场');
    assert.ok(
      String((noteA!.payload as Record<string, unknown>).note).includes('execution failed: THROWN: runner implementation exploded'),
      `回板 failed 带 THROWN code,实际:${JSON.stringify(noteA!.payload)}`,
    );
    const endedA = rig.events.find((e) => e.type === 'delegation-ended' && e.payload?.delegationId === idA);
    assert.equal(endedA?.payload?.status, 'failed', 'delegation-ended failed 照 Reactor catch 形态收口');
    // 任务 B:在跑时 stop → runner 炸错且信号已中止 → cancelled(ABORTED 分流)
    const rb = rig.board.create({ teamId: rig.teamId, title: 'B', spec: 'slow', assignee: 'w1' });
    assert.ok(rb.ok);
    const idB = rb.value.taskId;
    const deadline = Date.now() + 4000;
    while (Date.now() < deadline && reqs.length < 2) await new Promise((r) => setTimeout(r, 25));
    assert.equal(reqs.length, 2, '成员存活,炸错后继续认领第二任务');
    // 在飞板派发 drain 收口再停(上方 abort 测试同款纪律)
    await new Promise((r) => setImmediate(r));
    await new Promise((r) => setImmediate(r));
    const stopped = rig.board.stopTask(idB);
    assert.ok(stopped.ok, `stop 应成功:${JSON.stringify(stopped)}`);
    await untilStatus(rig.board, idB, 'cancelled');
    assert.equal(tm.stopped, false, '任务炸错/取消均不打断成员存活');
    // 任务 C:claim 循环完好在炸错与取消之后,照常 success
    const rc = rig.board.create({ teamId: rig.teamId, title: 'C', spec: 'quick', assignee: 'w1' });
    assert.ok(rc.ok);
    await untilStatus(rig.board, rc.value.taskId, 'success');
    assert.equal(reqs.length, 3, '第三任务再跑一次 runner');
    assert.equal(rig.board.snapshot().tasks[rc.value.taskId]!.artifact?.conclusion, 'board-done');
  } finally {
    rig?.team.stopAll();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('外部成员装配与恢复:create_agent_teammate 只传 external 即成;未知名拒列出已配 id;名册落 externalId,新进程 restore 复原同 externalId', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sunshinex-tm-ext-restore-'));
  const restore = withDataDir(tmp);
  let h: Harness | undefined;
  try {
    const opencode = { id: 'opencode', name: 'OpenCode', transport: 'cli' as const, command: 'opencode', args: ['run', '{prompt}'], dialect: 'text' as const, enabled: true };
    h = new Harness({
      root: tmp, mode: 'full-access', model: new ScriptedAdapter([]), learnSkills: false,
      externalAgents: [opencode], teamsSessionId: 'j-ext',
    });
    // 队经注册表真实创建(落 registry.json,新进程 adopt 才复原得出成员)
    const created = h.agentTeams.create('alpha');
    assert.ok(created.ok, `建队应成功:${JSON.stringify(created)}`);
    const teamId = created.value.teamId;
    // external 单参即成:prompt/agent_id 双 null(可选项 null 联合 schema 口径),校验 external 在场即放行
    const r = await h.tools.execute('create_agent_teammate', { teamId, name: 'ext1', prompt: null, agent_id: null, external: 'opencode' }, h.safety);
    assert.ok(r.ok && r.value.exitCode === 0, `external-only 应建成:${JSON.stringify(r)}`);
    assert.ok(h.team.aliveNames().includes('ext1'), '外部成员已挂 claim 循环(活名在场)');
    const tm = h.team.get('ext1')!;
    assert.equal(tm.isExternal(), true, 'restore 面前置:实例为外部收窄形态');
    // 未知名拒:Task 7 同款文案 + 已配 id 清单
    const bad = await h.tools.execute('create_agent_teammate', { teamId, name: 'ext2', prompt: null, agent_id: null, external: 'ghost' }, h.safety);
    assert.ok(bad.ok && bad.value.exitCode === 1, '未知名应回 exit 1 回执');
    assert.match(bad.value.stdout, /unknown external agent "ghost"; configured: opencode/);
    // 名册落 externalId(重启复原的真相源)
    const rosterRoot = sessionTeamsRoot(resolveDataDir(tmp), 'j-ext');
    const rows = new TeammateRosterStore(rosterRoot).load();
    const row = rows.find((x) => x.name === 'ext1');
    assert.ok(row !== undefined, '名册应含 ext1');
    assert.equal(row!.externalId, 'opencode', '名册行带 externalId');
    assert.equal(row!.framing, '', '外部成员框定留空(无角色行,简报=任务 title+spec)');
    // 新进程 restore:同 journal 复原 claim 循环,externalId 随档走(零上下文可复——外部成员本无链)
    const h2 = new Harness({
      root: tmp, mode: 'full-access', model: new ScriptedAdapter([]), learnSkills: false,
      externalAgents: [opencode], teamsSessionId: 'j-ext',
    });
    assert.ok(h2.team.aliveNames().includes('ext1'), '新进程应复原外部成员');
    const tm2 = h2.team.get('ext1')!;
    assert.equal(tm2.isExternal(), true, '复原实例保持外部形态(externalId 随档)');
    assert.equal(tm2.stopped, false);
    h2.team.stopAll();
  } finally {
    h?.team.stopAll();
    h?.tasks.stopAll();
    restore();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
