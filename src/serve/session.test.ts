import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { SessionRuntime } from './session';
import type { DaemonFrame } from './daemon-wire';
import type { SessionRuntimeOpts } from './session';
import { liveSessionByJournal } from './sessions-list-handlers';
import { ScriptedAdapter } from '../model/adapter';
import { SessionJournal, readSessionMeta, writeSessionMeta } from '../session/journal';
import { resolveDataDir } from '../config/data-dir';
import type { ModelAdapter } from '../model/adapter';
import type { ChatRequest, ChatResult } from '../types';
import { MemoryAgentTeamStore } from '../taskboard/team-registry';
import type { AgentTeamRegistry } from '../taskboard/team-registry';

/** T1 SessionRuntime 平移面测试：从 daemon 单会话态抽出的会话运行时——帧形(sessionId+seq)/影子投影/
 *  转录/submit 202 语义/interrupt/status/snapshotResponse 形态/reset 软重置/teardown 有界收口。
 *  直构形态（不经 GuiDaemon）：nextSeq/broadcast 注入桩，会话语义自包含可断 */

/** 轮询等待（同 daemon.test.ts 惯例）：20ms 片轮询直至 pred 为真，超时抛错 */
async function waitFor(pred: () => boolean, timeoutMs: number): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!pred()) {
    if (Date.now() > deadline) throw new Error('waitFor 超时');
    await new Promise((r) => setTimeout(r, 20));
  }
}

const TEAM_ID = 'team-alpha-test';

function tmpdir(prefix: string): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

/** 经 harness 注册表注入固定 teamId（会话隔离后不再写工作区级 teams/registry.json） */
function seedTeam(agentTeams: AgentTeamRegistry): void {
  const store = new MemoryAgentTeamStore();
  store.save([{ teamId: TEAM_ID, name: 'alpha', createdAt: 1 }]);
  agentTeams.adopt(store);
}

/** 挂起适配器（同 daemon.test.ts）：模型调用永挂直至 signal 中止——「运行中」锁的中正模拟 */
class HangingAdapter implements ModelAdapter {
  readonly provider = 'hanging';
  calls = 0;
  async chat(req: ChatRequest): Promise<ChatResult> {
    this.calls++;
    const signal = req.signal;
    return new Promise((_, reject) => {
      if (signal?.aborted) return reject(new Error('Task interrupted'));
      signal?.addEventListener('abort', () => reject(new Error('Task interrupted')), { once: true });
    });
  }
}

/** signal 无视的挂起适配器：chat promise 永不收束——teardown 有界等待上限路径的中正模拟 */
class SignalDeafAdapter implements ModelAdapter {
  readonly provider = 'deaf';
  calls = 0;
  async chat(_req: ChatRequest): Promise<ChatResult> {
    this.calls++;
    return new Promise<ChatResult>(() => {});
  }
}

interface Ctx {
  session: SessionRuntime;
  frames: DaemonFrame[];
  tmp: string;
}

/** 装配样板（环境隔离同 daemon.test.ts）：SUNSHINEX_DATA_DIR 钉 tmp；nextSeq 本地计数器（daemon 级
 *  全局单调的注入面）；broadcast 收集帧。extra 透传 mode/asker/onAskUser（G4 acceptEdits 接线）。
 *  finally 兜 teardown——断言失败也不留悬挂 run/事件循环 */
async function withSession(model: ModelAdapter, fn: (ctx: Ctx) => Promise<void>, extra?: Partial<SessionRuntimeOpts>): Promise<void> {
  const tmp = tmpdir('sunshinex-session-');
  const prevData = process.env.SUNSHINEX_DATA_DIR;
  process.env.SUNSHINEX_DATA_DIR = path.join(tmp, 'data');
  let seq = 0;
  let pidSeq = 0;
  const frames: DaemonFrame[] = [];
  let session: SessionRuntime | undefined;
  try {
    session = new SessionRuntime({
      id: 's1',
      root: tmp,
      model,
      nextSeq: () => {
        seq += 1;
        return seq;
      },
      broadcast: (f) => frames.push(f),
      mintPid: () => `pt${(pidSeq += 1)}`, // 测试面铸造(产线=daemon `p<n>` 单调,语义同)
      ...(extra ?? {}),
    });
    seedTeam(session.runtime.harness.agentTeams);
    await fn({ session, frames, tmp });
  } finally {
    await session?.teardown();
    if (prevData === undefined) delete process.env.SUNSHINEX_DATA_DIR;
    else process.env.SUNSHINEX_DATA_DIR = prevData;
    try {
      fs.rmSync(tmp, { recursive: true, force: true });
    } catch {
      // win32：收口后偶发目录锁（watcher/句柄迟滞），不挡断言
    }
  }
}

test('① pump 平移面：帧恒 {kind:"event",sessionId,seq,e}、seq 计数在先首帧=1、广播帧与缓冲同源', async () => {
  await withSession(new ScriptedAdapter(['{"done":true,"reply":"ok"}']), async (ctx) => {
    const e1 = { type: 'notice', text: 'n1', ts: 1 } as const;
    const e2 = { type: 'task-created', payload: { taskId: 't1', title: 'A', spec: 'a' }, ts: 2 } as const;
    const e3 = { type: 'done', text: 'ok', ts: 3 } as const;
    ctx.session.pump(e1);
    ctx.session.pump(e2);
    ctx.session.pump(e3);
    assert.equal(ctx.frames.length, 3, '每 pump 一次广播一帧');
    assert.deepEqual(ctx.frames[0], { kind: 'event', sessionId: 's1', seq: 1, e: e1 }, '首帧 seq=1（计数在先帧在后）且挂会话 id');
    assert.deepEqual(ctx.frames[2], { kind: 'event', sessionId: 's1', seq: 3, e: e3 });
    const events = ctx.frames.filter((f) => f.kind === 'event');
    for (let i = 1; i < events.length; i++) {
      assert.ok(events[i].seq > events[i - 1].seq, `seq 单调递增（${i}）`);
      assert.equal(events[i].sessionId, 's1', '全帧恒挂本会话 sessionId');
    }
    // 补发窗口与广播同源：缓冲帧即已广播帧（逐字段等）
    const buffered = ctx.session.bufferedFrames();
    assert.equal(buffered.length, 3);
    assert.deepEqual(buffered, ctx.frames, '缓冲帧与广播帧同源同序');
    // 影子投影平移面：task-created 经 boardEventFrom/applyBoardEvent 落位
    assert.equal(ctx.session.shadowBoard.tasks.t1?.title, 'A', '影子 board 含 pump 喂入的 t1');
    // 转录平移面：notice/done 入归档面
    const mds = ctx.session.sessionKernel.replay().map((m) => m.kind);
    assert.ok(mds.includes('notice') && mds.includes('assistant'), '转录含 notice 与 done→assistant 条');
  });
});

test('② 实跑平移面：submit 受理→running→done→idle；转录三类在场、board 影子落位、snapshotResponse 形态', async () => {
  // 消费序（taskboard.e2e 实测口径，同 daemon.contract ③）：create_agent_team_task 牌 → done 牌收束
  const model = new ScriptedAdapter([
    `{"tool":"create_agent_team_task","input":{"teamId":"${TEAM_ID}","title":"A","spec":"a","dependsOn":null,"assignee":null,"executor":null,"retryOf":null}}`,
    '{"done":true,"reply":"task created"}',
  ]);
  await withSession(model, async (ctx) => {
    assert.equal(ctx.session.status(), 'idle', '初始 idle');
    const r = ctx.session.submit('建个任务');
    assert.deepEqual(r, { ok: true }, '空闲 submit 受理（HTTP 202 面）');
    await waitFor(() => ctx.session.status() === 'idle', 10_000);
    // 转录三类：user 提交回显 / tool 配对条 / assistant 终答
    const kinds = ctx.session.sessionKernel.replay().map((m) => m.kind);
    assert.ok(kinds.includes('user'), '转录含 user 条');
    assert.ok(kinds.includes('tool'), '转录含 tool 条');
    assert.ok(kinds.includes('assistant'), '转录含 assistant 条');
    const user = ctx.session.sessionKernel.replay().find((m) => m.kind === 'user');
    assert.equal(user?.md, '建个任务', 'user 条为裸文(渲染中立,P11)');
    // 影子：实跑事件流泵入投影(板 id 不透明方言:单任务板取键)
    const boardIds = Object.keys(ctx.session.shadowBoard.tasks);
    assert.equal(boardIds.length, 1, '前置:恰一个板任务');
    assert.equal(ctx.session.shadowBoard.tasks[boardIds[0]!]?.title, 'A', '实跑后影子 board 含该任务');
    assert.ok(Array.isArray(ctx.session.shadowDelegations), 'delegations 影子恒数组');
    // snapshotResponse 形态：五字段齐、lastSeq=本会话已泵最大 seq
    const snap = ctx.session.snapshotResponse();
    assert.equal(snap.status, 'idle');
    assert.ok(Array.isArray(snap.messages) && snap.messages.length > 0);
    assert.notEqual(snap.board.tasks[boardIds[0]!], undefined);
    assert.ok(Array.isArray(snap.delegations));
    assert.equal(snap.lastSeq, Math.max(...ctx.frames.filter((f) => f.kind === 'event').map((f) => f.seq)), 'lastSeq=已广播事件帧最大 seq');
    assert.equal(snap.openRun, -1, '完成后内核流式游标归位(-1)——快照客户端零反推');
    assert.equal(snap.openSeg, -1);
    assert.equal(snap.archived, false, '归档态字段恒在场:未附 journal=false(2026-10-21 快照归档态契约钉)');
    // 任务14 帧并集增 config-changed（daemon 级无 sessionId）——本面泵只产会话帧，字段访问按可选收窄
    assert.ok(ctx.frames.length > 0 && ctx.frames.every((f) => (f as { sessionId?: string }).sessionId === 's1'), '实跑帧恒挂 sessionId');
  });
});

test('③b liveStatus 呈现口径：model-start 当拍 running；done 广播当拍即 idle（收尾落档仍持 current 锁）；列表标注按 liveStatus 收环', async () => {
  let sessionRef: SessionRuntime | undefined;
  const seen: Array<{ type: string; status: string; liveStatus: string }> = [];
  await withSession(
    new ScriptedAdapter(['{"done":true,"reply":"ok"}']),
    async (ctx) => {
      sessionRef = ctx.session;
      const s = ctx.session.submit('一轮');
      assert.deepEqual(s, { ok: true });
      await waitFor(() => ctx.session.status() === 'idle', 5000);
      const stub = {
        id: 's-foreign',
        attachedJournalId: 'j-foreign',
        status: () => 'running' as const,
        liveStatus: () => 'idle' as const,
      } as unknown as SessionRuntime;
      assert.equal(liveSessionByJournal(new Map([['s-foreign', stub]])).get('j-foreign'), undefined, '列表运行标注按 liveStatus（收尾锁期不算 running）');
    },
    {
      broadcast: (f) => {
        if (f.kind !== 'event' || sessionRef === undefined) return;
        if (typeof f.e.payload?.subagent === 'string') return;
        if (f.e.type === 'model-start' || f.e.type === 'done') {
          seen.push({ type: f.e.type, status: sessionRef.status(), liveStatus: sessionRef.liveStatus() });
        }
      },
    },
  );
  const start = seen.find((x) => x.type === 'model-start');
  const done = seen.find((x) => x.type === 'done');
  assert.equal(start?.status, 'running', 'model-start 当拍 status=running');
  assert.equal(start?.liveStatus, 'running', 'model-start 当拍 liveStatus=running');
  assert.equal(done?.status, 'running', 'done 广播当拍收尾落档仍是 current 锁（并发保护不变）');
  assert.equal(done?.liveStatus, 'idle', 'done 广播当拍呈现态即 idle（列表不再标 liveSessionId）');
});

test('③ run 锁平移面：运行中二次 submit 拒（409 面）；interrupt 生效清锁；无运行 interrupt 拒', async () => {
  await withSession(new HangingAdapter(), async (ctx) => {
    const first = ctx.session.submit('长任务');
    assert.deepEqual(first, { ok: true });
    await waitFor(() => ctx.session.status() === 'running', 3000);
    await waitFor(() => ctx.session.snapshotResponse().openRun >= 0, 3000);
    assert.ok(ctx.session.snapshotResponse().openRun >= 0, '运行中快照携带内核 openRun 游标(模型轮已开 run 条)');
    const second = ctx.session.submit('再来');
    assert.deepEqual(second, { ok: false, status: 409, error: 'run in progress' }, '运行中 submit 拒且不排队');
    const it = ctx.session.interrupt();
    assert.deepEqual(it, { ok: true });
    await waitFor(() => ctx.session.status() === 'idle', 3000);
    const noRun = ctx.session.interrupt();
    assert.deepEqual(noRun, { ok: false, error: 'no run in progress' }, '无运行 interrupt 拒');
    // 中止后锁已清：可再受理
    const again = ctx.session.submit('重跑');
    assert.deepEqual(again, { ok: true }, 'interrupt 后可再 submit');
    ctx.session.interrupt(); // 收尾：停掉第二次 run 不留悬挂
    await waitFor(() => ctx.session.status() === 'idle', 3000);
  });
});

test('④ reset 软重置（旧 /session/new 语义迁入）：运行中先中止；影子/转录/缓冲清空；seq 计数不回拨', async () => {
  await withSession(new HangingAdapter(), async (ctx) => {
    ctx.session.submit('长任务');
    await waitFor(() => ctx.session.status() === 'running', 3000);
    const seqBefore = ctx.session.snapshotResponse().lastSeq;
    await ctx.session.reset();
    assert.equal(ctx.session.status(), 'idle', 'reset 中止在跑 run（有界等待 settle）');
    // 清空面：转录/影子/补发缓冲
    const snap = ctx.session.snapshotResponse();
    assert.equal(snap.messages.length, 0, 'reset 后转录清空');
    assert.deepEqual(snap.board, { tasks: {}, seq: 0 }, 'reset 后影子 board 归空');
    assert.equal(snap.delegations.length, 0);
    assert.equal(ctx.session.bufferedFrames().length, 0, 'reset 后补发缓冲清空');
    assert.ok(snap.lastSeq >= seqBefore, 'seq 全局单调语义：reset 不回拨（后续帧续接不重号）');
    // reset 后会话仍可用：新 submit 受理且事件续推
    const after = ctx.session.submit('重置后再跑');
    assert.deepEqual(after, { ok: true }, 'reset 后可再 submit');
    await waitFor(() => ctx.session.status() === 'running', 3000);
    await waitFor(() => ctx.frames.some((f) => f.kind === 'event' && f.seq > snap.lastSeq), 3000);
    ctx.session.interrupt();
    await waitFor(() => ctx.session.status() === 'idle', 3000);
    const seqAfter = ctx.session.snapshotResponse().lastSeq;
    assert.ok(seqAfter > snap.lastSeq, 'reset 后新 run 事件 seq 续接（全局计数器不重置）');
  });
});

test('⑤ teardown 平移面：signal 无视的悬挂 run 有界收口（≤3s）；status 回 idle', { timeout: 8000 }, async () => {
  const tmp = tmpdir('sunshinex-session-teardown-');
  const prevData = process.env.SUNSHINEX_DATA_DIR;
  process.env.SUNSHINEX_DATA_DIR = path.join(tmp, 'data');
  let seq = 0;
  const session = new SessionRuntime({
    id: 's9',
    root: tmp,
    model: new SignalDeafAdapter(),
    nextSeq: () => {
      seq += 1;
      return seq;
    },
    broadcast: () => {},
    mintPid: () => 'p9',
  });
  try {
    session.submit('挂到天荒地老');
    await waitFor(() => session.status() === 'running', 3000);
    const t0 = Date.now();
    await session.teardown();
    const elapsed = Date.now() - t0;
    assert.ok(elapsed <= 3000, `teardown 应有界（≤3s）完成，实际 ${elapsed}ms`);
    await session.teardown(); // 幂等：二次调用不抛（无 current 时直落内脏收口）
  } finally {
    if (prevData === undefined) delete process.env.SUNSHINEX_DATA_DIR;
    else process.env.SUNSHINEX_DATA_DIR = prevData;
    try {
      fs.rmSync(tmp, { recursive: true, force: true });
    } catch {
      // win32：收口后偶发目录锁
    }
  }
});

test('⑥ 挂起表下沉（G4/P6 §4）：acceptEdits 会话 write 越信任域挂起 approval（帧+表+快照同源）→deny 回执写被拒;ask_question 挂起 ask→dismissed;full-access 写直放、ask 仍挂起（G14.93）', async () => {
  // 写目标在会话 root 之外（chain.resolveSafe 写分支：信任域内直放——挂起链只在越域时触发，chain.ts 现场核）
  const out = tmpdir('sunshinex-session-manual-out-');
  const script = (): ScriptedAdapter =>
    new ScriptedAdapter([
      JSON.stringify({ tool: 'write', input: { path: path.join(out, 'manual.txt'), content: 'x' } }),
      JSON.stringify({
        tool: 'ask_question',
        input: { question: 'Q?', options: [{ label: 'a', description: null }, { label: 'b', description: null }], multiple: null, allowCustom: null },
      }),
      '{"done":true,"reply":"done"}',
    ]);
  try {
    await withSession(
      script(),
      async (ctx) => {
        assert.deepEqual(ctx.session.submit('写与问'), { ok: true });
        // approval 挂起:帧广播+会话表登记(快照段同源,P6 §4)
        await waitFor(() => ctx.session.pendingSnapshot().some((r) => r.kind === 'approval'), 10_000);
        const apRow = ctx.session.pendingSnapshot().find((r) => r.kind === 'approval')!;
        const apFrames = ctx.frames.filter((f) => f.kind === 'approval');
        assert.equal(apFrames.length, 1, 'approval 帧恰一(广播面)');
        const ap0 = apFrames[0] as { pid: string; req: { kind: string; subject: string } };
        assert.equal(ap0.pid, apRow.pid, '帧与表同 pid(daemon 级铸造票据)');
        assert.equal(ap0.req.kind, 'write', 'ApprovalRequest.kind=write');
        assert.ok(ap0.req.subject.includes('manual.txt'), 'ApprovalRequest.subject=写目标');
        // deny 回执:命中→写被拒;重复回执 false(404 面)
        assert.equal(ctx.session.resolvePendingApproval(apRow.pid, 'deny'), true, 'deny 回执命中');
        assert.equal(ctx.session.resolvePendingApproval(apRow.pid, 'deny'), false, '重复回执 false(已删表)');
        // ask_question 挂起(G14.93):ask 帧+表
        await waitFor(() => ctx.session.pendingSnapshot().some((r) => r.kind === 'ask'), 10_000);
        const askRow = ctx.session.pendingSnapshot().find((r) => r.kind === 'ask')!;
        const ask0 = ctx.frames.filter((f) => f.kind === 'ask').at(-1) as { pid: string; req: { question: string; options: unknown[] } };
        assert.equal(ask0.pid, askRow.pid, 'ask 帧与表同 pid');
        assert.equal(ask0.req.question, 'Q?', 'AskUserRequest.question 透传');
        assert.equal(ask0.req.options.length, 2, 'AskUserRequest.options 透传');
        assert.equal(ctx.session.resolvePendingAsk(askRow.pid, { type: 'dismissed' }), true, 'dismissed 回执命中');
        await waitFor(() => ctx.session.status() === 'idle', 10_000);
        assert.equal(fs.existsSync(path.join(out, 'manual.txt')), false, 'deny 回执下写被拒');
        // 回执 notice 入转录(P6 随迁语义:daemon noticePending → 会话 pump)
        const notices = ctx.session.sessionKernel.replay().filter((m) => m.kind === 'notice');
        assert.ok(notices.some((n) => n.md.includes(`approval ${apRow.pid} resolved: deny`)), 'approval 回执 notice 入转录');
        assert.ok(notices.some((n) => n.md.includes(`ask ${askRow.pid} answered`)), 'ask 回执 notice 入转录');
      },
      { mode: 'acceptEdits' },
    );
    // 对照组 full-access:写直放落盘(guard 自动放行前置,零 approval 帧/表);ask_question 仍挂起(G14.93 任意档)
    fs.rmSync(path.join(out, 'manual.txt'), { force: true });
    await withSession(script(), async (ctx) => {
      assert.deepEqual(ctx.session.submit('再写再问'), { ok: true });
      await waitFor(() => ctx.session.pendingSnapshot().some((r) => r.kind === 'ask'), 10_000);
      assert.equal(ctx.frames.filter((f) => f.kind === 'approval').length, 0, 'full-access 零 approval(guard 前置放行)');
      assert.equal(ctx.session.pendingSnapshot().filter((r) => r.kind === 'approval').length, 0, 'full-access 零 approval 表项');
      const row = ctx.session.pendingSnapshot().find((r) => r.kind === 'ask')!;
      assert.equal(ctx.session.resolvePendingAsk(row.pid, { type: 'dismissed' }), true);
      await waitFor(() => ctx.session.status() === 'idle', 10_000);
      assert.equal(fs.existsSync(path.join(out, 'manual.txt')), true, 'full-access 写直放落盘');
    });
  } finally {
    fs.rmSync(out, { recursive: true, force: true });
  }
});

test('⓿ snapshot 缺省尾窗(200):total/oldestSeq/hasMore 齐、full 恒剥;tail/before 显式分页', async () => {
  await withSession(new ScriptedAdapter(['{"done":true,"reply":"ok"}']), async (ctx) => {
    // 种 5 条(seq 1..5),奇数条带 result.full:tool-call/tool-result 成对携 full
    for (let i = 1; i <= 5; i += 1) {
      ctx.session.pump({ type: 'tool-call', text: 'read', ts: i * 10, payload: { callId: `c${i}`, input: { path: `f${i}` }, status: 'pending' } } as never);
      ctx.session.pump({ type: 'tool-result', text: `out ${i}`, ts: i * 10 + 5, payload: { callId: `c${i}`, ok: true, full: `FULL ${i}` } } as never);
    }
    // 缺省(无参):尾窗 200 → 5 条全在(不足尾窗);total/oldestSeq/hasMore 齐;full 恒剥
    const snap = ctx.session.snapshotResponse();
    assert.equal(snap.messages.length, 5, '5 条 < 200:全量即尾窗(call+result 配对成单条)');
    assert.equal(snap.total, 5);
    assert.equal(snap.oldestSeq, snap.messages[0]!.seq);
    assert.equal(snap.hasMore, false, '头部已到');
    for (const m of snap.messages) {
      assert.equal((m as { result?: { full?: string } }).result?.full, undefined, 'full 恒剥');
      assert.equal((m as { result?: { text?: string } }).result?.text, `out ${m!.seq}`, 'text 保留');
    }
    // 显式 tail=3:取最新 3 条(seq 3,4,5),hasMore=true
    const tail = ctx.session.snapshotResponse({ tail: 3 });
    assert.equal(tail.messages.length, 3);
    assert.deepEqual(tail.messages.map((m) => m.seq), [3, 4, 5]);
    assert.equal(tail.hasMore, true);
    // before 游标:seq<4 取 2 条 → seq 2,3;头部未到 hasMore=true
    const page = ctx.session.snapshotResponse({ before: 4, limit: 2 });
    assert.deepEqual(page.messages.map((m) => m.seq), [2, 3]);
    assert.equal(page.hasMore, true);
    // before 到头:seq<2 → 仅 seq 1,hasMore=false
    const head = ctx.session.snapshotResponse({ before: 2, limit: 2 });
    assert.deepEqual(head.messages.map((m) => m.seq), [1]);
    assert.equal(head.hasMore, false);
  });
});

test('⓿b entryObservation:按 seq 取全量观测(按需端点数据源)', async () => {
  await withSession(new ScriptedAdapter(['{"done":true,"reply":"ok"}']), async (ctx) => {
    ctx.session.pump({ type: 'tool-call', text: 'read', ts: 10, payload: { callId: 'c1', input: {}, status: 'pending' } } as never);
    ctx.session.pump({ type: 'tool-result', text: 'short', ts: 15, payload: { callId: 'c1', ok: true, full: 'THE FULL OBSERVATION' } } as never);
    const seq = ctx.session.sessionKernel.replay().find((m) => m.kind === 'tool')!.seq;
    const obs = ctx.session.entryObservation(seq);
    assert.equal(obs?.full, 'THE FULL OBSERVATION');
    assert.equal(obs?.text, 'short');
    assert.equal(ctx.session.entryObservation(99999), undefined);
  });
});

test('板影子重启对齐:journal 回放打开态后 reconcile→cancelled;stop 终态幂等同步影子', async () => {
  await withSession(new ScriptedAdapter(['{"done":true,"reply":"ok"}']), async (ctx) => {
    // 影子板:模拟 attach seedShadow 回放出 running + pending 孤儿(不经物理板 create,避免 drain 派发)
    ctx.session.pump({
      type: 'task-created',
      ts: 1,
      payload: { taskId: 'task-orphan-run', title: '调研', spec: 'a', teamId: TEAM_ID, dependsOn: [] },
    });
    ctx.session.pump({
      type: 'task-status-changed',
      ts: 2,
      payload: { taskId: 'task-orphan-run', from: 'pending', status: 'running' },
    });
    ctx.session.pump({
      type: 'task-created',
      ts: 3,
      payload: { taskId: 'task-orphan-pend', title: '简介', spec: 'b', teamId: TEAM_ID, dependsOn: [] },
    });
    assert.equal(ctx.session.shadowBoard.tasks['task-orphan-run']?.status, 'running');
    assert.equal(ctx.session.shadowBoard.tasks['task-orphan-pend']?.status, 'pending');
    // 物理板无此二任务(=已自愈后的空权威面);reconcile 应将影子打开态一律 cancelled
    ctx.session.reconcileBoardWithHarness();
    assert.equal(ctx.session.shadowBoard.tasks['task-orphan-run']?.status, 'cancelled');
    assert.equal(ctx.session.shadowBoard.tasks['task-orphan-pend']?.status, 'cancelled');

    // stop 幂等同步:影子仍是 running 时 syncBoardStopToShadow 拉回 cancelled
    ctx.session.pump({
      type: 'task-created',
      ts: 10,
      payload: { taskId: 'task-stuck', title: 'Stuck', spec: 'x', teamId: TEAM_ID, dependsOn: [] },
    });
    ctx.session.pump({
      type: 'task-status-changed',
      ts: 11,
      payload: { taskId: 'task-stuck', from: 'pending', status: 'running' },
    });
    assert.equal(ctx.session.shadowBoard.tasks['task-stuck']?.status, 'running');
    ctx.session.syncBoardStopToShadow('task-stuck');
    assert.equal(ctx.session.shadowBoard.tasks['task-stuck']?.status, 'cancelled');
  });
});


test('goal 重启恢复口径：meta 残留 running 的目标装载即落 paused，继续可用（死态根修 2026-12-27 用户裁定「重启时应该是暂停的吧」）', { timeout: 15000 }, async () => {
  const tmp = tmpdir('sunshinex-session-goal-restore-');
  const prevData = process.env.SUNSHINEX_DATA_DIR;
  process.env.SUNSHINEX_DATA_DIR = path.join(tmp, 'data');
  const dataDir = resolveDataDir(tmp);
  // 磁盘先造重启前残留：goal running + 迭代行 running（进程重启未落终态的典型残迹）
  const j = new SessionJournal(dataDir);
  j.start(3);
  const jid = j.currentId!;
  writeSessionMeta(dataDir, jid, {
    goals: [{ id: 'goal-1', text: 'do it（验收标准：t1=ok）', status: 'running', startedAt: Date.now(), iterations: [{ round: 1, status: 'running', startedAt: Date.now(), text: '执行目标' }] }],
  } as never);
  let seq = 0;
  let pidSeq = 0;
  const frames: DaemonFrame[] = [];
  const session = new SessionRuntime({
    id: 's-goal',
    root: tmp,
    model: new ScriptedAdapter(['{"done":true,"reply":"ok"}']),
    nextSeq: () => {
      seq += 1;
      return seq;
    },
    broadcast: (f) => frames.push(f),
    mintPid: () => `pt${(pidSeq += 1)}`,
  });
  session.attachJournal(j);
  try {
    // 恢复装载黑盒：若 running 未落 paused，resume 报「no paused goal」409；恢复成功=起跑受理
    const r = await session.controlGoal('resume');
    assert.equal(r.ok, true, '残留 running 装载即 paused → resume 受理（死态根修锚）');
    // 对照：paused 态（current 缺失）pause 仍 409 面——恢复态的控制钮语义=继续，不冲突
    await session.teardown();
  } finally {
    if (prevData === undefined) delete process.env.SUNSHINEX_DATA_DIR;
    else process.env.SUNSHINEX_DATA_DIR = prevData;
    try {
      fs.rmSync(tmp, { recursive: true, force: true });
    } catch {
      // win32 目录锁兜底
    }
  }
});


test('goal 名称程序性生成：新建（/goal 命令路径）与 adjust 双路径回填 name', { timeout: 20000 }, async () => {
  // 双路径共用 submit 分支接线（新建=无 goalId 开卡；adjust=同分支新建新卡）——
  // 用户桌面端观察「新建没名称」的卡=部署前旧束创建（无名称机制时期），当前束两路径恒触发
  const model = new ScriptedAdapter([
    { content: '统计 src 行数报告' },   // 新建的名称蒸馏出牌
    '{"done":true,"reply":"ok"}',        // 新建 runLoop 轮收口
    { content: '统计 src 行数报告 v2' }, // adjust 的名称蒸馏出牌
    '{"done":true,"reply":"ok"}',        // adjust runLoop 轮收口
  ]);
  await withSession(model, async (ctx) => {
    // ① 新建路径（/goal 命令同款 submit 形态）
    const r1 = ctx.session.submit('把 src 下所有 .ts 文件的行数统计写入 line-report.txt', undefined, undefined, undefined, { loop: true, userEntry: false });
    assert.equal(r1.ok, true, '新建受理');
    await new Promise((res) => setTimeout(res, 250));
    const goalsAfterCreate = ctx.session.snapshotResponse();
    const snapGoal = (goalsAfterCreate as unknown as { goals?: Array<{ name?: string }> }).goals;
    void snapGoal;
    // ② adjust 路径（GoalTab 调整确认同款 controlGoal）
    const r2 = await ctx.session.controlGoal('adjust', '统计 src 下 .ts 文件行数并生成报告');
    assert.equal(r2.ok, true, 'adjust 受理');
    await new Promise((res) => setTimeout(res, 250));
    // goal 帧面双卡名称断言
    const gf = [...ctx.frames].reverse().find((f) => {
      const e = (f as { e?: { type?: string; payload?: { goals?: Array<{ name?: string }> } } }).e;
      return e?.type === 'goal' && Array.isArray(e.payload?.goals);
    }) as { e?: { payload?: { goals?: Array<{ name?: string }> } } } | undefined;
    const goals = gf?.e?.payload?.goals ?? [];
    const withName = goals.filter((g) => g.name !== undefined && g.name !== '');
    assert.ok(withName.length >= 2, `双路径名称回填在场（got ${goals.map((g) => g.name ?? '(原文)').join(' / ')}）`);
  });
});


test('goal meta 往返：name/kind 过 sanitize 白名单（重启恢复不丢名称与前缀标记,2026-12-28 用户报障「重启后目标名称变成原文了」）', () => {
  const tmp = tmpdir('sunshinex-goal-meta-');
  const prevData = process.env.SUNSHINEX_DATA_DIR;
  process.env.SUNSHINEX_DATA_DIR = path.join(tmp, 'data');
  try {
    const dataDir = resolveDataDir(tmp);
    writeSessionMeta(dataDir, 'j-goalmeta', {
      goals: [{ id: 'g1', text: '把 src 下所有 .ts 文件的行数统计写入 line-report.txt', name: '统计 src 行数报告', status: 'paused', startedAt: 1, iterations: [{ round: 1, kind: 'adjust', startedAt: 1, status: 'passed' }] }],
    } as never);
    const meta = readSessionMeta(dataDir, 'j-goalmeta');
    const g = meta.goals?.[0];
    assert.equal(g?.name, '统计 src 行数报告', 'name 过白名单（缺失=重启后显示原文的根因）');
    assert.equal(g?.iterations?.[0]?.kind, 'adjust', '迭代 kind 过白名单（缺失=重启后前缀分层失效）');
  } finally {
    if (prevData === undefined) delete process.env.SUNSHINEX_DATA_DIR;
    else process.env.SUNSHINEX_DATA_DIR = prevData;
    try {
      fs.rmSync(tmp, { recursive: true, force: true });
    } catch {
      // win32 目录锁兜底
    }
  }
});
