import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { TaskBoard } from '../../taskboard/board';
import { TeamRegistry, Teammate, teammateSendTargets, type TeammateDeps } from './teammate';
import { deriveTeammateRegistry } from './teammate-tools';
import { InboxCursorStore } from '../../taskboard/inbox-cursors';
import { TeamStore } from '../../taskboard/store';
import { AgentTeamRegistry, MemoryAgentTeamStore } from '../../taskboard/team-registry';
import { FileInbox } from '../../taskboard/file-inbox';
import type { Inbox } from '../../taskboard/inbox';
import { AskUserRequest, AskUserSeam, ChatRequest, ChatResult, SessionEvent } from '../../types';
import { ProcessSandbox } from '../security/sandbox';
import { SecurityGuard } from '../security/guard';
import { PolicyEngine } from '../security/policy';
import { SafetyChain } from '../security/chain';
import { ToolRegistry } from '../tools';
import { FileStore } from '../../storage/adapter';
import type { TaskRegistry } from '../tasks';
import { ScriptedAdapter } from '../../model/adapter';
import type { ModelAdapter } from '../../model/adapter';

function tmpdir(prefix: string): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

/** 自增计数 fake ModelAdapter:chat() 恒一轮 stop 收束(最小桩,现场对齐 ModelAdapter.chat 签名);
 *  chats 捕获每轮消息面全文(T3 回合边界注入断言的可达面:msg 行经 own chain → seed → 模型) */
class CountingAdapter implements ModelAdapter {
  readonly provider = 'counting';
  n = 0;
  readonly chats: string[] = [];
  async chat(req: ChatRequest): Promise<ChatResult> {
    this.n += 1;
    this.chats.push(req.messages.map((m) => (typeof m.content === 'string' ? m.content : '')).join('\n'));
    return { finish: 'stop', content: `done ${this.n}`, toolCalls: [] };
  }
}

/** 子串出现次数(非重叠):消息行恰 N 条的精确计数断言 */
function countOccurrences(haystack: string, needle: string): number {
  let n = 0;
  let i = haystack.indexOf(needle);
  while (i !== -1) {
    n += 1;
    i = haystack.indexOf(needle, i + needle.length);
  }
  return n;
}

interface Rig {
  board: TaskBoard;
  team: TeamRegistry;
  teamId: string;
  events: SessionEvent[];
  forkCalls: string[];
  ledgerSubmitted: string[];
  /** submit 入参 boardDispatch 旗(板任务派发登记不进 GUI 后台任务面的承载) */
  ledgerBoardDispatch: boolean[];
  ledgerFinished: Array<[string, string]>;
  /** 真 FileInbox(与装配面同语义;测试按需注入 teammate deps) */
  inbox: FileInbox;
  /** 构造 Teammate(不注册);模型可注入以共享计数断言顺序,inbox 可注入以开回合边界注入;
   *  depsPatch 供 kind/registryFactory 等装配接缝逐例覆盖(P2 Task 1 路由 ask/kind 透传) */
  makeTeammate(name: string, model?: CountingAdapter, inbox?: Inbox, cursors?: InboxCursorStore, teamIdOverride?: string, depsPatch?: Partial<TeammateDeps>): Teammate;
  cursors: InboxCursorStore;
  /** 构造并注册 */
  addTeammate(name: string, model?: CountingAdapter, inbox?: Inbox, depsPatch?: Partial<TeammateDeps>): Teammate;
}

/** 装配:真 TaskBoard + 可选 team + 真 Teammate(fake model)。
 *  forkCalls 探针恒空(内部任务只经 teammate 认领/指派)。 */
function makeRig(tmp: string, withTeam: boolean, cap?: number): Rig {
  const events: SessionEvent[] = [];
  const forkCalls: string[] = [];
  const ledgerSubmitted: string[] = [];
  const ledgerBoardDispatch: boolean[] = [];
  const ledgerFinished: Array<[string, string]> = [];
  const registry = {
    submit: (input: { kind: string; label: string; boardDispatch?: boolean }) => { ledgerSubmitted.push(input.label); ledgerBoardDispatch.push(input.boardDispatch === true); return { id: `lg${ledgerSubmitted.length}`, stop: () => {} }; },
    append: () => {},
    finish: (id: string, status: string) => { ledgerFinished.push([id, status]); },
    list: () => [],
    get: () => undefined,
  } as unknown as TaskRegistry;
  const team = new TeamRegistry(cap);
  const agentTeams = new AgentTeamRegistry(new MemoryAgentTeamStore(), () => 1);
  const createdTeam = agentTeams.create('alpha');
  if (!createdTeam.ok) throw new Error(createdTeam.error.message);
  const teamId = createdTeam.value.teamId;
  const board = new TaskBoard({
    store: new TeamStore(path.join(tmp, 'teams', 'main')),
    registry,
    agentTeams,
    onEvent: (e) => events.push(e),
    now: (() => { let n = 1000; return () => ++n; })(),
    ...(withTeam ? { team } : {}),
  });
  board.init();
  const safety = new SafetyChain(new SecurityGuard(new PolicyEngine(), 'full-access'), new ProcessSandbox(), tmp);
  const tools = new ToolRegistry();
  const inbox = new FileInbox(path.join(tmp, 'teams', 'main', 'inbox'));
  const cursors = new InboxCursorStore(path.join(tmp, 'teams', 'inbox-cursors.json'));
  const depsOf = (name: string, model: CountingAdapter, depInbox?: Inbox, cursorStore: InboxCursorStore = cursors) => ({
    safety,
    model,
    registry: tools,
    root: tmp,
    store: new FileStore(path.join(tmp, 'ctx', name)),
    board,
    tasks: registry,
    ...(depInbox !== undefined ? { inbox: depInbox } : {}),
    inboxCursors: cursorStore,
    onEvent: (e: SessionEvent) => events.push(e),
  });
  const makeTeammate = (name: string, model?: CountingAdapter, depInbox?: Inbox, cursorStore?: InboxCursorStore, teamIdOverride?: string, depsPatch?: Partial<TeammateDeps>): Teammate =>
    new Teammate({
      name,
      framing: `framing of ${name}`,
      teamId: teamIdOverride ?? teamId,
      deps: { ...depsOf(name, model ?? new CountingAdapter(), depInbox, cursorStore), ...(depsPatch ?? {}) },
    });
  return {
    board,
    team,
    teamId,
    events,
    forkCalls,
    ledgerSubmitted,
    ledgerFinished,
    ledgerBoardDispatch,
    inbox,
    cursors,
    makeTeammate,
    addTeammate: (name: string, model?: CountingAdapter, depInbox?: Inbox, depsPatch?: Partial<TeammateDeps>) => {
      const tm = makeTeammate(name, model, depInbox, undefined, undefined, depsPatch);
      const r = team.register(tm);
      assert.ok(r.ok, `register ${name} 应成功`);
      return tm;
    },
  };
}

const drain = () => new Promise((r) => setImmediate(r));

/** 轮询快照直至谓词成立(≤2s,50ms 步) */
async function until(pred: () => boolean, ms = 2000): Promise<boolean> {
  const deadline = Date.now() + ms;
  while (Date.now() < deadline) {
    if (pred()) return true;
    await new Promise((r) => setTimeout(r, 50));
  }
  return pred();
}

test('teammate 自主 claim:未指派任务串行消化至 success,delegation 事件成对', async () => {
  const tmp = tmpdir('sunshinex-tm-claim-');
  try {
    const rig = makeRig(tmp, true);
    const model = new CountingAdapter();
    const w1 = rig.addTeammate('w1', model);
    assert.equal(rig.team.hasAlive(), true, '注册未停即活');
    assert.deepEqual(rig.team.aliveNames(), ['w1']);
    const ra = rig.board.create({ teamId: rig.teamId, title: 'A', spec: 'do A' });
    assert.ok(ra.ok);
    const idA = ra.value.taskId;
    const rb = rig.board.create({ teamId: rig.teamId, title: 'B', spec: 'do B' });
    assert.ok(rb.ok);
    const idB = rb.value.taskId;
    await drain();
    assert.equal(rig.forkCalls.length, 0);
    w1.kick(); // 显式踢点(派发路由已自动踢过,此处验证重入幂等)
    const done = await until(() => {
      const s = rig.board.snapshot();
      return s.tasks[idA]?.status === 'success' && s.tasks[idB]?.status === 'success';
    });
    assert.ok(done, '两任务均应回写 success');
    const s = rig.board.snapshot();
    // 单飞串行顺序:先建者先消化(模型计数 1),后建者后消化(计数 2)
    assert.equal(s.tasks[idA]!.artifact?.conclusion, 'done 1', '先建任务先执行');
    assert.equal(s.tasks[idB]!.artifact?.conclusion, 'done 2', '后建任务后执行');
    assert.equal(rig.forkCalls.length, 0);
    // delegation 生命周期事件:started/ended × 2,delegationId=dispatchTag(板 id,新方言原样透传),kind subagent
    const started = rig.events.filter((e) => e.type === 'delegation-started');
    const ended = rig.events.filter((e) => e.type === 'delegation-ended');
    assert.equal(started.length, 2, 'delegation-started × 2');
    assert.equal(ended.length, 2, 'delegation-ended × 2');
    // 任务带(「多轮对话,每轮一任务」,2026-10-06 用户定版):tagged step + taskBand,ChildInspector 灰底带渲染
    const bands = rig.events.filter((e) => e.type === 'step' && typeof e.payload?.taskBand === 'string' && (e.payload.taskBand as string).startsWith(`Task ${idA}:`));
    assert.equal(bands.length, 1, '每任务一条任务带');
    assert.equal(bands[0]!.payload?.subagent, 'w1', '任务带归属 teammate 转录');
    assert.ok((bands[0]!.payload?.taskBand as string).includes('do A'), '任务带含任务内容(spec)');
    const ids = [...started, ...ended].map((e) => e.payload?.delegationId).sort();
    assert.deepEqual(ids, [idA, idA, idB, idB].sort());
    for (const e of [...started, ...ended]) {
      assert.equal(e.payload?.kind, 'subagent');
      assert.equal(e.payload?.label, 'w1', 'label = teammate 名(2026-10-06 用户定版:Ctrl+B 行显执行者名)');
      assert.equal(e.payload?.subagent, undefined, '生命周期事件不带转录标');
    }
    for (const e of ended) assert.equal(e.payload?.status, 'done');
    // teammate 转录事件打标(复用 ChildPanel 通道):reactor done 事件带 payload.subagent = name
    const transcript = rig.events.find((e) => e.type === 'done');
    assert.ok(transcript, 'reactor done 事件已透传');
    assert.equal(transcript.payload?.subagent, 'w1');
    assert.equal(w1.isBusy(), false, '消化完空闲');
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('派发路由:assignee 命中活 teammate → runTask;无 team 注入 → 任务保持 pending', async () => {
  // ① 无 team 注入:create 未指派 → 任务保持 pending
  const tmpA = tmpdir('sunshinex-tm-route-a-');
  try {
    const rigA = makeRig(tmpA, false);
    const ra = rigA.board.create({ teamId: rigA.teamId, title: 'A', spec: 'a' });
    assert.ok(ra.ok);
    const idA = ra.value.taskId;
    await drain();
    await drain();
    assert.equal(rigA.board.snapshot().tasks[idA]!.status, 'pending', '无 team:任务保持 pending');
    assert.equal(rigA.forkCalls.length, 0);
  } finally {
    fs.rmSync(tmpA, { recursive: true, force: true });
  }
  // ② team 注册 w1:create assignee 'w1' → runTask 路径
  const tmpB = tmpdir('sunshinex-tm-route-b-');
  try {
    const rigB = makeRig(tmpB, true);
    rigB.addTeammate('w1');
    const rb = rigB.board.create({ teamId: rigB.teamId, title: 'B', spec: 'b', assignee: 'w1' });
    assert.ok(rb.ok);
    const idB = rb.value.taskId;
    const okB = await until(() => rigB.board.snapshot().tasks[idB]?.status === 'success');
    assert.ok(okB, '指派路由:teammate 消化回写 success');
    assert.equal(rigB.forkCalls.length, 0);
    const ended = rigB.events.filter((e) => e.type === 'delegation-ended');
    assert.equal(ended.length, 1);
    assert.equal(ended[0]!.payload?.delegationId, idB, '新方言 id 自带类别段,dispatchTag 原样透传');
    assert.equal(ended[0]!.payload?.status, 'done');
  } finally {
    fs.rmSync(tmpB, { recursive: true, force: true });
  }
});

test('帽与停:超帽注册拒(显式小帽钉死构造缺省);停后 hasAlive=false,未指派任务保持 pending', async () => {
  const tmp = tmpdir('sunshinex-tm-cap-');
  try {
    const rig = makeRig(tmp, true, 4);
    for (let i = 1; i <= 4; i++) rig.addTeammate(`w${i}`);
    const r5 = rig.team.register(rig.makeTeammate('w5'));
    assert.ok(!r5.ok, '第 5 个注册应失败');
    assert.equal(r5.error.code, 'INVALID_ARG');
    assert.equal(r5.error.message, 'teammate limit reached (4)');
    // 缺省帽(env 未设)= 8:8 个以内可注册(2026-10-06 用户「4 太少」提额)
    const dflt = new TeamRegistry();
    for (let i = 1; i <= 8; i++) assert.ok(dflt.register(rig.makeTeammate(`d${i}`)).ok, `缺省帽第 ${i} 个应成功`);
    assert.ok(!dflt.register(rig.makeTeammate('d9')).ok, '缺省帽第 9 个应拒');
    // 停:stop 幂等,全停后 hasAlive false
    rig.team.stop('w1');
    rig.team.stop('w1'); // 幂等
    assert.equal(rig.team.get('w1')!.stopped, true);
    rig.team.stopAll();
    assert.equal(rig.team.hasAlive(), false, '全停后无存活');
    assert.deepEqual(rig.team.aliveNames(), []);
    // 全停后未指派任务保持 pending(认领-only)
    const rc = rig.board.create({ teamId: rig.teamId, title: 'C', spec: 'c' });
    assert.ok(rc.ok);
    const idC = rc.value.taskId;
    await drain();
    await drain();
    assert.equal(rig.board.snapshot().tasks[idC]!.status, 'pending', '无活 teammate:任务保持 pending');
    assert.equal(rig.forkCalls.length, 0);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('指派下游不饿死:上游未指派消化后,依赖它的下游任务(assignee w1)解锁也被 w1 消化', async () => {
  const tmp = tmpdir('sunshinex-tm-down-');
  try {
    const rig = makeRig(tmp, true);
    rig.addTeammate('w1');
    const ra = rig.board.create({ teamId: rig.teamId, title: 'A', spec: 'do A' }); // 未指派
    assert.ok(ra.ok);
    const idA = ra.value.taskId;
    const rb = rig.board.create({ teamId: rig.teamId, title: 'B', spec: 'do B', assignee: 'w1', dependsOn: [idA] }); // 指派下游
    assert.ok(rb.ok);
    const idB = rb.value.taskId;
    const t1Done = await until(() => rig.board.snapshot().tasks[idA]?.status === 'success');
    assert.ok(t1Done, '上游消化至 success');
    const t2Done = await until(() => rig.board.snapshot().tasks[idB]?.status === 'success');
    assert.ok(t2Done, '指派下游不饿死,同样消化至 success');
    assert.equal(rig.forkCalls.length, 0);
    const ended = rig.events.filter((e) => e.type === 'delegation-ended');
    assert.deepEqual(ended.map((e) => e.payload?.delegationId).sort(), [idA, idB].sort(), '两任务 delegation 成对收口');
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('同批双指派串行:两任务均 assignee w1 → 单 worker 串行消化,running→success 无交叉', async () => {
  const tmp = tmpdir('sunshinex-tm-serial-');
  try {
    const rig = makeRig(tmp, true);
    rig.addTeammate('w1', new CountingAdapter());
    const ra = rig.board.create({ teamId: rig.teamId, title: 'A', spec: 'a', assignee: 'w1' });
    assert.ok(ra.ok);
    const idA = ra.value.taskId;
    const rb = rig.board.create({ teamId: rig.teamId, title: 'B', spec: 'b', assignee: 'w1' });
    assert.ok(rb.ok);
    const idB = rb.value.taskId;
    const done = await until(() => {
      const s = rig.board.snapshot();
      return s.tasks[idA]?.status === 'success' && s.tasks[idB]?.status === 'success';
    });
    assert.ok(done, '两指派任务均消化');
    assert.equal(rig.forkCalls.length, 0);
    const s = rig.board.snapshot();
    // 串行序由共享计数模型钉死:并发共享 ctx 的旧形态无法保证先建者先收口
    assert.equal(s.tasks[idA]!.artifact?.conclusion, 'done 1', '先建者先执行(串行序 1)');
    assert.equal(s.tasks[idB]!.artifact?.conclusion, 'done 2', '后建者后执行(串行序 2)');
    // 事件序交替无交叉:首个任务 running→success 完整收口后次个才 running(并发旧形态会先双 running)
    const seq = rig.events
      .filter((e) => e.type === 'task-status-changed')
      .map((e) => {
        const p = e.payload as Record<string, unknown>;
        return `${p.taskId}:${p.status}`;
      })
      .filter((x) => x === `${idA}:running` || x === `${idA}:success` || x === `${idB}:running` || x === `${idB}:success`);
    assert.deepEqual(seq, [`${idA}:running`, `${idA}:success`, `${idB}:running`, `${idB}:success`], `串行无交叉,实际:${seq.join(',')}`);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('回合边界注入(真 FileInbox):空闲期两条消息在首个任务轮可见且先于 task 行,多轮不双注入', async () => {
  const tmp = tmpdir('sunshinex-tm-inbox-');
  try {
    const rig = makeRig(tmp, true);
    const model = new CountingAdapter();
    const w1 = rig.addTeammate('w1', model, rig.inbox);
    // kick 前注入:消息先落收件箱,再建任务(派发路由自动踢点,worker 首轮 execute 前 drain)
    await rig.inbox.send('w1', { from: 'leader', text: 'hi' });
    await rig.inbox.send('w1', { from: 'leader', text: 'second note' });
    const ra = rig.board.create({ teamId: rig.teamId, title: 'A', spec: 'do A' });
    assert.ok(ra.ok);
    const idA = ra.value.taskId;
    const rb = rig.board.create({ teamId: rig.teamId, title: 'B', spec: 'do B' });
    assert.ok(rb.ok);
    const idB = rb.value.taskId;
    w1.kick(); // 幂等重踢:与派发路由共享在飞 worker
    const done = await until(() => {
      const s = rig.board.snapshot();
      return s.tasks[idA]?.status === 'success' && s.tasks[idB]?.status === 'success';
    });
    assert.ok(done, '两任务消化至 success');
    assert.ok(model.chats.length >= 2, '两任务各至少一轮 chat');
    // 至少一次:首轮消息面即含两条消息行(own chain → Reactor seed → 模型)
    const first = model.chats[0]!;
    assert.ok(first.includes('msg:m1 [message from leader] hi'), `首轮应含 m1 行,实际:${first}`);
    assert.ok(first.includes('msg:m2 [message from leader] second note'), '首轮应含 m2 行');
    // 回合边界语义:消息行在本任务 task 行之前(drain 先于 execute)
    assert.ok(first.indexOf('msg:m1') < first.indexOf(`Task ${idA}:`), '消息行应先于 task 行');
    // 幂等(cursor 位点):第二轮起链上消息行恰各一条,不因重 poll 双注入(计数恰 2)
    for (const c of model.chats) {
      assert.equal(countOccurrences(c, 'msg:m1 [message from leader] hi'), 1, 'm1 行恰一条');
      assert.equal(countOccurrences(c, 'msg:m2 [message from leader] second note'), 1, 'm2 行恰一条');
    }
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('msg-id 链前缀去重:poll 重复回放同消息(cursor 归零面)不双注入', async () => {
  const tmp = tmpdir('sunshinex-tm-dedup-');
  try {
    const rig = makeRig(tmp, true);
    // 位点无关恒回 m1:模拟重启 cursor 归零后的上游重放(至少一次投递的重复侧)
    const repeating: Inbox = {
      send: async () => {
        throw new Error('not used in this test');
      },
      poll: () => [{ id: 'm1', from: 'leader', to: 'w1', text: 'hi', ts: 42 }],
    };
    const model = new CountingAdapter();
    rig.addTeammate('w1', model, repeating);
    const ra = rig.board.create({ teamId: rig.teamId, title: 'A', spec: 'do A' });
    assert.ok(ra.ok);
    const idA = ra.value.taskId;
    const rb = rig.board.create({ teamId: rig.teamId, title: 'B', spec: 'do B' });
    assert.ok(rb.ok);
    const idB = rb.value.taskId;
    const done = await until(() => {
      const s = rig.board.snapshot();
      return s.tasks[idA]?.status === 'success' && s.tasks[idB]?.status === 'success';
    });
    assert.ok(done, '两任务消化至 success');
    assert.ok(model.chats.length >= 2, '两轮 chat 在场');
    for (const c of model.chats) {
      assert.equal(countOccurrences(c, 'msg:m1 [message from leader] hi'), 1, `每轮 m1 行恰一条(链前缀去重),实际:${c.slice(0, 200)}`);
    }
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('同队白名单不含他队与自己', () => {
  const tmp = tmpdir('sunshinex-tm-targets-');
  try {
    const rig = makeRig(tmp, true);
    rig.addTeammate('w1');
    rig.addTeammate('w2');
    const other = rig.makeTeammate('w9', undefined, undefined, undefined, 'team-other');
    const reg = rig.team.register(other);
    assert.ok(reg.ok);
    const targets = teammateSendTargets(rig.team, rig.teamId, 'w1');
    assert.deepEqual(targets.knownRecipients().sort(), ['w2']);
    assert.equal(targets.teamId(), rig.teamId);
    assert.equal(targets.recipientTeamId('w2'), rig.teamId);
    assert.equal(targets.recipientTeamId('w9'), 'team-other');
    assert.equal(targets.recipientTeamId('ghost'), undefined);
    other.stop();
    assert.equal(targets.recipientTeamId('w9'), undefined, '已停成员不再是活收件人');
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('inbox 位点持久化:新实例不把已消费消息再灌进链,位点之后的新消息仍进链', async () => {
  const tmp = tmpdir('sunshinex-tm-cursor-');
  try {
    const rig = makeRig(tmp, true);
    const model1 = new CountingAdapter();
    rig.addTeammate('w1', model1, rig.inbox);
    await rig.inbox.send('w1', { from: 'leader', text: 'once' });
    const ra = rig.board.create({ teamId: rig.teamId, title: 'A', spec: 'do A', assignee: 'w1' });
    assert.ok(ra.ok);
    const idA = ra.value.taskId;
    const done = await until(() => rig.board.snapshot().tasks[idA]?.status === 'success');
    assert.ok(done, '首任务消化');
    assert.ok(model1.chats[0]?.includes('msg:m1 [message from leader] once'), '首轮应灌入 m1');
    const cursorFile = path.join(tmp, 'teams', 'inbox-cursors.json');
    assert.ok(fs.existsSync(cursorFile), '位点应写入 inbox-cursors.json');
    const saved = JSON.parse(fs.readFileSync(cursorFile, 'utf8')) as Record<string, number>;
    assert.ok((saved.w1 ?? 0) > 0, 'w1 位点应大于 0');

    rig.team.get('w1')?.stop();
    const cursors2 = new InboxCursorStore(cursorFile);
    const model2 = new CountingAdapter();
    const restarted = rig.makeTeammate('w1', model2, rig.inbox, cursors2);
    const reg = rig.team.register(restarted);
    assert.ok(reg.ok);
    await rig.inbox.send('w1', { from: 'leader', text: 'after restart' });
    const rb = rig.board.create({ teamId: rig.teamId, title: 'B', spec: 'do B', assignee: 'w1' });
    assert.ok(rb.ok);
    const idB = rb.value.taskId;
    const done2 = await until(() => rig.board.snapshot().tasks[idB]?.status === 'success');
    assert.ok(done2, '重启后的任务应消化');
    assert.ok(model2.chats.length >= 1, '新实例应有一轮 chat');
    const second = model2.chats[0]!;
    assert.ok(second.includes(`Task ${idB}:`), '新实例应执行任务 B');
    assert.equal(countOccurrences(second, 'msg:m1 [message from leader] once'), 0, '已消费消息不得再次进链');
    assert.ok(second.includes('msg:m2 [message from leader] after restart'), '位点之后的新消息应进链');
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('未配 inbox 的 teammate 零变化:任务照常消化,消息面零 msg 行', async () => {
  const tmp = tmpdir('sunshinex-tm-noinbox-');
  try {
    const rig = makeRig(tmp, true);
    const model = new CountingAdapter();
    rig.addTeammate('w1', model); // deps 不注入 inbox(缺省形态)
    const ra = rig.board.create({ teamId: rig.teamId, title: 'A', spec: 'do A' });
    assert.ok(ra.ok);
    const idA = ra.value.taskId;
    const done = await until(() => rig.board.snapshot().tasks[idA]?.status === 'success');
    assert.ok(done, '未配 inbox 不影响消化');
    assert.ok(model.chats.length >= 1, '至少一轮 chat');
    assert.ok(model.chats.every((c) => !c.includes('msg:')), '消息面零 msg 行(零行为变化)');
    assert.equal(rig.board.snapshot().tasks[idA]!.artifact?.conclusion, 'done 1', '结论口径不变');
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("'leader' 名注册拒:L2 收件身份唯一性(主会话专属收件名)", () => {
  const tmp = tmpdir('sunshinex-tm-lead-');
  try {
    const rig = makeRig(tmp, true);
    const r = rig.team.register(rig.makeTeammate('leader'));
    assert.ok(!r.ok, "'leader' 注册应拒");
    assert.equal(r.error.code, 'INVALID_ARG');
    assert.equal(r.error.message, `'leader' is reserved for the main session`);
    assert.equal(rig.team.get('leader'), undefined, '拒后不入注册表');
    assert.deepEqual(rig.team.aliveNames(), [], '活名清单不含 lead');
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
test('板任务台账登记(2026-10-06 契约收敛):teammate 干的活提交 dispatchTag(板 id) 条目并随收口 finish——task_wait(null) 的可等面', async () => {
  const tmp = tmpdir('sunshinex-tm-ledger-');
  try {
    const rig = makeRig(tmp, true);
    // teammate 先在场上,再建任务——create 的同步派发才走 teammate 认领路径;
    // 反序则无活成员时任务留 pending,用例测不到 teammate 台账面
    rig.addTeammate('w1').kick();
    const ra = rig.board.create({ teamId: rig.teamId, title: 'A', spec: 'do A' });
    assert.ok(ra.ok);
    const idA = ra.value.taskId;
    const settled = await until(() => rig.board.snapshot().tasks[idA]?.status === 'success');
    assert.ok(settled, '任务收口');
    assert.deepEqual(rig.forkCalls, []);
    assert.equal(rig.board.snapshot().tasks[idA]!.executedBy, 'w1', 'executedBy 落实际执行者(Ctrl+T 执行者列)');
    assert.deepEqual(rig.ledgerSubmitted, [idA], 'submit 以 dispatchTag(板 id) 标签登记(新方言原样透传)');
    assert.deepEqual(rig.ledgerBoardDispatch, [true], '派发登记带 boardDispatch 旗(GUI 后台任务面过滤承载)');
    assert.equal(rig.ledgerFinished.length, 1);
    assert.equal(rig.ledgerFinished[0]![0], 'lg1');
    assert.equal(rig.ledgerFinished[0]![1], 'done');
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

/** 可挂起 fake 模型:gate() 预埋一次挂起,该次 chat 等放行或 req.signal 中止(拒绝);其余轮次即回 stop */
class GatedAdapter implements ModelAdapter {
  readonly provider = 'gated';
  readonly chats: string[] = [];
  private readonly gates: Array<Promise<void>> = [];
  gate(): () => void {
    let release!: () => void;
    this.gates.push(new Promise<void>((r) => { release = r; }));
    return release;
  }
  async chat(req: ChatRequest): Promise<ChatResult> {
    this.chats.push(req.messages.map((m) => (typeof m.content === 'string' ? m.content : '')).join('\n'));
    const gate = this.gates.shift();
    if (gate !== undefined) {
      await new Promise<void>((resolve, reject) => {
        const onAbort = (): void => reject(new Error('aborted by signal'));
        req.signal?.addEventListener('abort', onAbort, { once: true });
        void gate.then(() => { req.signal?.removeEventListener('abort', onAbort); resolve(); });
      });
    }
    return { finish: 'stop', content: `done ${this.chats.length}`, toolCalls: [] };
  }
}

test('任务闭合行(2026-11-02):取消/完成收口后 own chain 追终态说明,下一任务 seed 可见——被暂停的任务不再被同成员顺手重做', async () => {
  const tmp = tmpdir('sunshinex-tm-close-');
  try {
    const rig = makeRig(tmp, true);
    const model = new GatedAdapter();
    rig.addTeammate('w1', model as unknown as CountingAdapter);
    model.gate(); // 首任务挂起,等用户停止
    const ra = rig.board.create({ teamId: rig.teamId, title: 'Spec doc', spec: 'write docs/spec.md', assignee: 'w1' });
    const rb = rig.board.create({ teamId: rig.teamId, title: 'Readme', spec: 'write docs/README.md', assignee: 'w1' });
    assert.ok(ra.ok && rb.ok);
    const idA = ra.value.taskId;
    const idB = rb.value.taskId;
    assert.ok(await until(() => model.chats.length >= 1), 'A 的首轮 chat 已发起(挂起中)');
    // 让在飞 drain 收口再停(桩模型同步执行,stop 落在 drain 微任务收尾窗内会被吞——真模型异步无此窗)
    await new Promise((r) => setImmediate(r));
    await new Promise((r) => setImmediate(r));
    assert.match(model.chats[0]!, new RegExp(`Task ${idA}: Spec doc`));
    assert.doesNotMatch(model.chats[0]!, new RegExp(`Task ${idB}:`), 'A 在跑时 B 仍在指派队列,不入 A 的种子');
    // 用户停止 A → interruptCurrent → 模型调用随信号中止 → 板 cancelled;worker 继续消化 B
    const stopped = rig.board.stopTask(idA);
    assert.ok(stopped.ok);
    assert.ok(await until(() => rig.board.snapshot().tasks[idA]?.status === 'cancelled'), 'A cancelled');
    const okB = await until(() => rig.board.snapshot().tasks[idB]?.status === 'success');
    assert.ok(okB, `B 照常完成; A=${rig.board.snapshot().tasks[idA]?.status} B=${rig.board.snapshot().tasks[idB]?.status} chats=${model.chats.length} events=${rig.events.filter((e) => e.type === 'task-status-changed' || e.type.startsWith('delegation')).map((e) => `${e.type}:${JSON.stringify(e.payload)}`).join(' | ')}`);
    assert.ok(model.chats.length >= 2, 'B 发起过 chat');
    const seedB = model.chats[1]!;
    assert.ok(seedB.includes(`Task ${idA} was cancelled (stopped by user/leader) — it is closed; do not perform, resume or report it`), `B 的种子含 A 的取消闭合行:${seedB}`);
    assert.match(seedB, new RegExp(`Task ${idB}: Readme`));
    // 闭合行位于 A 指令行之后、B 指令行之前(链序=时间序)
    assert.ok(seedB.indexOf(`Task ${idA}: Spec doc`) < seedB.indexOf(`Task ${idA} was cancelled`), '闭合行在 A 指令之后');
    assert.ok(seedB.indexOf(`Task ${idA} was cancelled`) < seedB.indexOf(`Task ${idB}: Readme`), '闭合行在 B 指令之前');
    // 成功闭合:再派 C,其种子含 B 的 success 闭合行(带结论短摘)
    const rc = rig.board.create({ teamId: rig.teamId, title: 'Third', spec: 'c', assignee: 'w1' });
    assert.ok(rc.ok);
    assert.ok(await until(() => rig.board.snapshot().tasks[rc.value.taskId]?.status === 'success'), 'C 完成');
    const seedC = model.chats[2]!;
    assert.ok(seedC.includes(`Task ${idB} finished (success) — conclusion: done 2`), `C 的种子含 B 的成功闭合行:${seedC}`);
    assert.match(seedC, new RegExp(`Task ${idA} was cancelled`), '历史闭合行保留');
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

/** 探针包装(记录每轮消息面全文)+脚本应答:路由 ask/稳定段断言的可达面 */
function probeModel(base: ModelAdapter, prompts: string[]): ModelAdapter {
  return {
    provider: 'probe',
    chat: async (req: ChatRequest) => {
      prompts.push(req.messages.map((m) => (typeof m.content === 'string' ? m.content : '')).join('\n'));
      return base.chat(req);
    },
  };
}

test('teammate face 路由 ask(P2 Task 1):execute 经 registryFactory 带 askedBy(label=成员名,taskId=板任务 id)——ask_question 归因直通装配接缝', async () => {
  const tmp = tmpdir('sunshinex-tm-askroute-');
  try {
    const rig = makeRig(tmp, true);
    const seen: AskUserRequest[] = [];
    const parentAsk: AskUserSeam = async (req) => {
      seen.push(req);
      return { type: 'dismissed' };
    };
    // mountTeammate 装配闭包同构:ask 接缝+逐任务归因转交 deriveTeammateRegistry(路由版注册单点)
    const w1 = rig.addTeammate(
      'w1',
      probeModel(new ScriptedAdapter([
        JSON.stringify({ tool: 'ask_question', input: { question: 'Proceed?', options: [{ label: 'A' }, { label: 'B' }] } }),
        JSON.stringify({ done: true, reply: 'ok' }),
      ]), []) as unknown as CountingAdapter,
      undefined,
      {
        registryFactory: (b, askedBy) => deriveTeammateRegistry(b, rig.board, { ask: parentAsk, askedBy }),
      },
    );
    const ra = rig.board.create({ teamId: rig.teamId, title: 'A', spec: 'do A' });
    assert.ok(ra.ok);
    const idA = ra.value.taskId;
    await w1.runTask(rig.board.snapshot().tasks[idA]!);
    const done = await until(() => rig.board.snapshot().tasks[idA]?.status === 'success');
    assert.ok(done, `任务应正常收口(ask 裁决回填后继续):${rig.board.snapshot().tasks[idA]?.status}`);
    assert.equal(seen.length, 1, '路由 ask 恰一次到父接缝');
    assert.deepEqual(seen[0]?.askedBy, { label: 'w1', taskId: idA }, '归因=成员名+板任务 id(Task 2 板通道直接复用形态)');
    assert.equal(seen[0]?.question, 'Proceed?', '问询本体原样透传');
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('teammate Reactor 稳定段随 kind(P2 Task 1;2026-11-16 二轮 clean 翻转):sunx=standard 身份面(零编排者指令/零反向约束);缺席=standard 字节不变', async () => {
  const tmp = tmpdir('sunshinex-tm-kind-');
  let rig: ReturnType<typeof makeRig> | undefined;
  try {
    rig = makeRig(tmp, true);
    const sunxModel = new CountingAdapter();
    const w1 = rig.addTeammate('w1', sunxModel, undefined, { kind: 'sunx' });
    const ra = rig.board.create({ teamId: rig.teamId, title: 'A', spec: 'do A' });
    assert.ok(ra.ok);
    const idA = ra.value.taskId;
    await w1.runTask(rig.board.snapshot().tasks[idA]!);
    assert.ok(await until(() => rig!.board.snapshot().tasks[idA]?.status === 'success'), 'sunx 成员任务收口');
    assert.ok(sunxModel.chats.length >= 1, 'sunx 成员发起过 chat');
    assert.ok(sunxModel.chats[0]!.includes('You are the SunshineX agent'), `sunx 成员=standard 身份面(2026-11-16 二轮裁定「根部不加工具和分派工具,不需要反向约束,更加纯净」;缺接线即回 SunshineX 同面):${sunxModel.chats[0]!.slice(0, 200)}`);
    assert.ok(!sunxModel.chats[0]!.includes('You are the Sunx orchestrator'), '零编排者身份行(成员是 worker,矛盾从根上不产生)');
    assert.ok(!sunxModel.chats[0]!.includes('never do the work yourself'), '零编排章程行组(随身份槽一并退出)');
    assert.ok(!sunxModel.chats[0]!.includes('Override:'), '零覆写尾行(覆写是 chain 同面通道补丁,clean 面不需要)');
    assert.ok(!sunxModel.chats[0]!.includes('dispatch_task tool'), '零反向约束(工具清单自会说话,提示词不重复干工具描述的活)');
    // standard 反向锚:缺席 kind 字节不变(零 Sunx 泄漏)
    const stdModel = new CountingAdapter();
    const w2 = rig.addTeammate('w2', stdModel);
    const rb = rig.board.create({ teamId: rig.teamId, title: 'B', spec: 'do B' });
    assert.ok(rb.ok);
    const idB = rb.value.taskId;
    await w2.runTask(rig.board.snapshot().tasks[idB]!);
    assert.ok(await until(() => rig!.board.snapshot().tasks[idB]?.status === 'success'), 'standard 成员任务收口');
    assert.ok(stdModel.chats[0]!.includes('You are the SunshineX agent'), 'standard 成员身份行原样');
    assert.ok(!stdModel.chats[0]!.includes('Sunx orchestrator'), 'standard 成员零 Sunx 章程泄漏');
  } finally {
    rig?.team.stopAll();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
