import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SessionKernel, type KernelEvent } from './kernel';
import { applyEvent, applySeed, initialKernelState, isQuietNotice } from './entry';
import type { KernelEntry } from './entry';
import type { SessionEvent } from '../types';

/**
 * SessionKernel 合并用例表(spec §7:三份投影的既有用例合并参数化——差异显式成行)。
 * 来源标注:①-⑧ = serve/transcript.test 平移;「gui·」= chat-reducer.test 语义;其余为并集新钉面。
 */

function ev(type: SessionEvent['type'], text?: string, payload?: Record<string, unknown>, ts = 4242): SessionEvent {
  return { type, ts, ...(text !== undefined ? { text } : {}), ...(payload !== undefined ? { payload } : {}) };
}

function pump(k: SessionKernel, ...events: SessionEvent[]): void {
  for (const e of events) k.pump(e);
}

/** reducer 纯件直驱(kernel 薄壳的等价断言捷径) */
function reduce(state: ReturnType<typeof initialKernelState>, ...events: SessionEvent[]): ReturnType<typeof initialKernelState> {
  let s = state;
  for (const e of events) s = applyEvent(s, e);
  return s;
}

test('① user+流式段+done:段边界落 assistant(G14.213),末段与 done 同文不重复;usage/route 不产条目', () => {
  const k = new SessionKernel();
  pump(k, ev('user', '把测试跑绿'), ev('token', '先跑'), ev('usage', undefined, { turnTotal: 1 }), ev('route', undefined, { tier: 'base' }), ev('token', '后查通过'), ev('done', '后查通过', { stopReason: 'done' }));
  const es = k.replay();
  assert.equal(es.length, 3, '流式段与终答各自入档;usage/route 非归档面事件不产条目');
  assert.equal(es[0]!.kind, 'user');
  assert.equal(es[0]!.md, '把测试跑绿');
  assert.equal(es[1]!.kind, 'assistant');
  assert.equal(es[1]!.md, '先跑');
  assert.equal(es[2]!.kind, 'assistant');
  assert.equal(es[2]!.md, '后查通过');
  assert.ok(es[0]!.seq < es[1]!.seq && es[1]!.seq < es[2]!.seq, 'seq 全局单调');
});

test('①b done 终答与开启段同文 → 不重复入档', () => {
  const k = new SessionKernel();
  pump(k, ev('token', '只有一段'), ev('done', '只有一段', { stopReason: 'done' }));
  const es = k.replay();
  assert.equal(es.length, 1);
  assert.equal(es[0]!.kind, 'assistant');
  assert.equal(es[0]!.md, '只有一段');
});

test('①c gui·model-start 开 run 条,done 封段:seconds 计 ts 差、steps/runSteps/tokens 透传、endedTs 回填', () => {
  const k = new SessionKernel();
  pump(
    k,
    ev('user', '写个函数'),
    ev('model-start', undefined, undefined, 1000),
    ev('token', '你好', undefined, 2000),
    ev('done', '你好', { steps: 12, runSteps: 3, tokensUsed: 8400, stopReason: 'done' }, 35_000),
  );
  const es = k.replay();
  assert.deepEqual(
    es.map((e) => e.kind),
    ['user', 'run', 'assistant'],
    '轮次顺序=[用户输入]→[run 条]→[终答](G14.22 同序)',
  );
  const run = es[1]!;
  assert.equal(run.md, '');
  // done 载荷 steps/runSteps 不再透传(2026-10-31「1 轮 1 动作显示 5 步」根修):载荷是 reactor
  // 链全宽步号(含指令注入/notice/工具回执行),与 stats 动作轮口径不一致;meta.steps/runSteps
  // 权威=stats(kernel pump 同步,①c-b 钉),本例零 step 事件→非零门不带步数字段
  assert.deepEqual(run.meta, { seconds: 34, tokens: 8400, endedTs: 35_000 });
  assert.equal(es[2]!.md, '你好', '终稿与流式段同文合并单条');
});

test('①c-b open run meta 随统计前进+runmeta 事件增量落行(2026-10-31 用户裁定「步数统计要持久化」):运行中重建精确', () => {
  const metas: Array<{ steps?: number; runSteps?: number; tokens?: number; cacheTokens?: number } | undefined> = [];
  const k2 = new SessionKernel({ onKernelEvent: (e) => { if (e.t === 'runmeta') metas.push(e.entry.meta); } });
  pump(k2, ev('model-start', undefined, undefined, 1000));
  pump(k2, ev('step', 'tool_call'), ev('usage', undefined, { turnTotal: 1200 }), ev('step', 'tool_call'), ev('usage', undefined, { turnTotal: 3400 }));
  const run = k2.replay().find((e) => e.kind === 'run')!;
  // live meta:steps=会话累计 2,runSteps=回合自身 2,tokens=回合累计 3400(非零门:零值字段不带)
  assert.equal(run.meta?.steps, 2);
  assert.equal(run.meta?.runSteps, 2);
  assert.equal(run.meta?.tokens, 3400);
  assert.equal(metas.length >= 2, true, '每次统计前进增量发 runmeta 事件');
  // 重建:applySeed 自 open run meta 求和/取 max——切换会话/重启后统计精确(非 0 非全量)
  const st = applySeed(initialKernelState(), k2.replay().map((e) => ({ ...e })));
  assert.equal(st.stats.sessionSteps, 2);
  assert.equal(st.stats.sessionTotalTokens, 3400);
  // 无统计前进零事件(纯 token/正文帧不发 runmeta)
  const k3 = new SessionKernel({ onKernelEvent: (e) => { if (e.t === 'runmeta') metas.push(undefined); } });
  const before = metas.length;
  pump(k3, ev('model-start', undefined, undefined, 1000), ev('token', 'hi'));
  assert.equal(metas.length - before, 0, '纯正文帧零 runmeta(零值门)');
});

test('①d done 载荷 stopReason 非 done → meta.stopped(中断/失败收口显「已停止」)', () => {
  const k = new SessionKernel();
  pump(k, ev('model-start', undefined, undefined, 1000), ev('done', '', { stopReason: 'interrupted' }, 9000));
  const run = k.replay().find((e) => e.kind === 'run');
  assert.equal(run?.meta?.stopped, true);
  assert.equal(run?.meta?.seconds, 8);
});

test('①e gui·mergeFinal 前缀重叠取长:流式 acc 是终稿前缀 → 终稿为准不拼接', () => {
  const s = reduce(initialKernelState(), ev('token', 'abc'), ev('done', 'abcdef', { stopReason: 'done' }));
  assert.equal(s.entries.length, 1);
  assert.equal(s.entries[0]!.md, 'abcdef');
});

test('② tool-call+tool-result 同 callId:单条配对(name/result/input 全量随档)', () => {
  const k = new SessionKernel();
  k.pump(ev('tool-call', 'create_agent_team_task', { callId: 'c1', input: { title: 'A' }, status: 'pending' }));
  assert.equal(k.replay().length, 1, 'call 先到:占位条先入');
  assert.equal(k.replay()[0]!.md, '', 'tool md 恒空(字段单源)');
  assert.equal(k.replay()[0]!.status, 'pending', 'call 发射即前态');
  k.pump(ev('tool-result', 'task t1 created\nboard: t1 pending', { callId: 'c1', ok: true, tool: 'create_agent_team_task', status: 'completed' }));
  const es = k.replay();
  assert.equal(es.length, 1, '同 callId 配对归并为单条(不新增条目)');
  assert.equal(es[0]!.kind, 'tool');
  assert.equal(es[0]!.md, '', 'tool md 恒空(name/result/input 字段单源)');
  assert.equal(es[0]!.status, undefined, 'result 收口即终态(字段省略)');
  assert.equal(es[0]!.name, 'create_agent_team_task');
  assert.deepEqual(es[0]!.input, { title: 'A' });
  assert.deepEqual(es[0]!.result, { text: 'task t1 created\nboard: t1 pending', ok: true });
  assert.equal(es[0]!.ts, 4242);
});

test('③ 乱序:result 先到 call 后到 → 按 callId 归位同条(name 回填,seq/ts 保持 result 到达位)', () => {
  const k = new SessionKernel();
  k.pump(ev('tool-result', 'file content here', { callId: 'x', ok: true, tool: 'read', status: 'completed' }, 100));
  assert.equal(k.replay().length, 1);
  assert.equal(k.replay()[0]!.md, '', 'tool md 恒空(字段单源)');
  assert.equal(k.replay()[0]!.name, 'read', 'result 先行条立行即携载荷动词(拒绝/坏参调用零 call 帧,动词唯一源=result 载荷)');
  const seqBefore = k.replay()[0]!.seq;
  k.pump(ev('tool-call', 'read', { callId: 'x', input: { path: 'a.ts' }, status: 'pending' }, 200));
  const es = k.replay();
  assert.equal(es.length, 1, '后到 call 归位同条(不新增)');
  assert.equal(es[0]!.md, '', 'tool md 恒空(字段单源)');
  assert.equal(es[0]!.status, undefined, 'result 先行条已终态(call 回填不复活 status)');
  assert.equal(es[0]!.name, 'read');
  assert.deepEqual(es[0]!.input, { path: 'a.ts' });
  assert.equal(es[0]!.seq, seqBefore, 'seq 保持 result 先行时刻');
  assert.equal(es[0]!.ts, 100);
});

test('④ 无 callId:FIFO 兜底——result 配最老未配对条,后来者保持占位', () => {
  const k = new SessionKernel();
  pump(k, ev('tool-call', 'read', { status: 'pending' }), ev('tool-call', 'grep', { status: 'pending' }), ev('tool-result', 'first result', { ok: true, status: 'completed' }));
  const es = k.replay();
  assert.equal(es.length, 2, '无 callId 不并条,各自占位');
  assert.equal(es[0]!.md, '', '无 callId result 归最老未配对条(FIFO);tool md 恒空');
  assert.equal(es[0]!.status, undefined, 'FIFO 回填即终态(字段省略)');
  assert.equal(es[1]!.md, '', '后来条保持占位;tool md 恒空');
  assert.equal(es[1]!.status, 'pending', '后来条未回程仍前态');
});

test('⑤ call 未配对:占位条定格(result 永不到场不蒸发)', () => {
  const k = new SessionKernel();
  pump(k, ev('tool-call', 'bash', { callId: 'z', input: { command: 'ls' }, status: 'pending' }), ev('done', '收尾', { stopReason: 'done' }));
  const es = k.replay();
  assert.equal(es.length, 2);
  assert.equal(es[0]!.kind, 'tool');
  assert.equal(es[0]!.md, '', 'call 未配对:tool md 恒空(字段单源)');
  assert.equal(es[0]!.status, 'pending', 'call 未配对定格前态(result 永不到场不蒸发)');
  assert.equal(es[1]!.md, '收尾');
  assert.ok(es[0]!.seq < es[1]!.seq);
});

test('⑥ kind 扩:error→error(缺 text 回落);notice→notice;delegation-started/ended 零条目(G14.213);agent-message→[from → to] text', () => {
  const k = new SessionKernel();
  pump(
    k,
    ev('error', 'boom'),
    ev('error'),
    ev('notice', '技能已安装'),
    ev('delegation-started', undefined, { delegationId: 'd1', kind: 'subagent', label: 'build' }),
    ev('delegation-ended', undefined, { delegationId: 'd1', kind: 'subagent', label: 'build', status: 'done' }),
    ev('delegation-ended', undefined, { delegationId: 'd2', kind: 'graph-node', label: 'deploy', status: 'failed' }),
    ev('agent-message', undefined, { messageId: 'm0', from: 'w1', to: 'w2', text: '队友互发不上屏' }),
    ev('agent-message', undefined, { messageId: 'm1', from: 'w1', to: 'leader', text: '先跑测试' }),
  );
  const es = k.replay();
  assert.deepEqual(
    es.map((e) => e.kind),
    ['error', 'error', 'notice', 'notice'],
    '只产 error/notice 两 kind;delegation 状态不入转录(G14.213);队友互发 agent-message 零条目',
  );
  assert.deepEqual(
    es.map((e) => e.md),
    ['boom', 'error', '技能已安装', '[w1 → leader] 先跑测试'],
  );
  for (let i = 1; i < es.length; i++) assert.ok(es[i]!.seq > es[i - 1]!.seq, 'kind 扩条目共用同一 seq 单调序列');
});

test('⑥b notice 不做显示面过滤(G14.90/G14.106 是显示裁定——内核忠实归档,过滤归消费方)', () => {
  const k = new SessionKernel();
  pump(k, ev('notice', 'ask p1 answered'), ev('notice', '[memory] index changed: xxx'));
  assert.deepEqual(
    k.replay().map((e) => e.md),
    ['ask p1 answered', '[memory] index changed: xxx'],
  );
});

test('⑦ 上限 2000 丢最老(T5δ):压 2005 条 user/assistant 混合 → 恒 2000 且最老 5 条出档', () => {
  const k = new SessionKernel();
  for (let i = 0; i < 2005; i++) {
    if (i % 2 === 0) k.pump(ev('user', `goal-${i}`));
    else k.pump(ev('done', `reply-${i}`, { stopReason: 'done' }));
  }
  const es = k.replay();
  assert.equal(es.length, 2000, '超限丢最老,档面恒 2000');
  const mds = new Set(es.map((e) => e.md));
  for (let i = 0; i < 5; i++) {
    const oldestMd = i % 2 === 0 ? `goal-${i}` : `reply-${i}`;
    assert.ok(!mds.has(oldestMd), `最老第 ${i} 条(${oldestMd})应已出档`);
  }
  assert.ok(mds.has('reply-5') && mds.has('goal-6') && mds.has('reply-2003') && mds.has('goal-2004'), '第 6 条起与最新条均在档');
  for (let i = 1; i < es.length; i++) assert.ok(es[i]!.seq > es[i - 1]!.seq, '裁后档内 seq 仍单调');
});

test('⑧ seed 播种同裁:注入 2005 条超限 → 恒 2000;后续 pump 续用同一上限;seed 不触发事件;seq 保留形态', () => {
  const events: string[] = [];
  const k = new SessionKernel({ onKernelEvent: (e) => events.push(e.t) });
  const batch: Array<Omit<KernelEntry, 'seq'>> = [];
  for (let i = 0; i < 2005; i++)
    batch.push({ ts: 100 + i, kind: i % 2 === 0 ? 'user' : 'assistant', md: i % 2 === 0 ? `seed-goal-${i}` : `seed-reply-${i}` });
  k.seed(batch);
  let es = k.replay();
  assert.equal(es.length, 2000, '播种注入同样过 2000 上限');
  assert.equal(events.length, 0, 'seed 回种不触发内核事件(防装载双写)');
  assert.ok(es[0]!.seq >= 1 && es[es.length - 1]!.seq < 2006, 'seq 由内核续发(入参缺省形态)');
  const mds = new Set(es.map((e) => e.md));
  assert.ok(!mds.has('seed-goal-0') && mds.has('seed-reply-5') && mds.has('seed-goal-6'), '最老 5 条出档,第 6 条起在档');
  // seq 保留形态(v2 行与 live 同源):显式 seq 原样沿用,truncate 对位依赖
  const k2 = new SessionKernel();
  k2.seed([
    { seq: 3, ts: 1, kind: 'user', md: '一' },
    { seq: 7, ts: 2, kind: 'assistant', md: '答' },
  ]);
  k2.pump(ev('user', '二'));
  const es2 = k2.replay();
  assert.deepEqual(
    es2.map((e) => e.seq),
    [3, 7, 8],
    '显式 seq 沿用;后续条目自 max+1 续发',
  );
  k.pump(ev('done', 'post-seed reply', { stopReason: 'done' }));
  es = k.replay();
  assert.equal(es.length, 2000);
  assert.equal(es[es.length - 1]!.md, 'post-seed reply', '最新条在档');
  assert.equal(events.length, 1, 'pump 的新条目触发事件(播种后恢复正常落档)');
  assert.equal(events[0], 'seg-open');
  const mds2 = new Set(es.map((e) => e.md));
  assert.ok(!mds2.has('seed-reply-5'), '再压一条又丢一条最老');
  assert.ok(mds2.has('seed-goal-6'), '次老条仍在档');
});

test('⑨ gui·thinking 秒:reasoning 段聚合,边界封段计秒=真实思考时长(首增量→最近增量;停更后的静默窗不计入)', () => {
  const k = new SessionKernel();
  pump(k, ev('model-start', undefined, undefined, 500), ev('reasoning', '想', undefined, 1000), ev('reasoning', '思路', undefined, 2000), ev('notice', '边界', undefined, 8000));
  const es = k.replay();
  assert.deepEqual(
    es.map((e) => e.kind),
    ['run', 'thinking', 'notice'],
  );
  assert.equal(es[1]!.md, '想思路');
  assert.equal(es[1]!.seconds, 1, '计秒=真实思考时长(1.0s→2.0s);2s→8s 的静默窗不计入');
  assert.equal(k.openSeg(), -1, '封段后无开启段');
});

test('⑨b thinking 无时刻差 → seconds 省略;token 到来先封思考段(思考先行)', () => {
  const k = new SessionKernel();
  pump(k, ev('reasoning', '想', undefined, 1000), ev('token', '正文', undefined, 1000), ev('done', '', { stopReason: 'done' }, 1000));
  const es = k.replay();
  assert.deepEqual(
    es.map((e) => e.kind),
    ['thinking', 'assistant'],
  );
  assert.equal(es[0]!.seconds, undefined);
  assert.equal(es[1]!.md, '正文');
});

test('⑩ run 内续轮 model-start 不重插 run 条(水位/游标单点)', () => {
  const k = new SessionKernel();
  pump(
    k,
    ev('model-start', undefined, undefined, 1000),
    ev('token', '一', undefined, 1100),
    ev('model-start', undefined, undefined, 2000),
    ev('token', '二', undefined, 2100),
    ev('done', '二', { stopReason: 'done' }, 3000),
  );
  const runs = k.replay().filter((e) => e.kind === 'run');
  assert.equal(runs.length, 1, 'model-start 每模型轮一次,run 条只在 run 边界开');
  assert.equal(runs[0]!.meta?.seconds, 2, 'seconds 自首个 model-start 起算');
});

test('⑪ runmeta 帧补全/覆盖 run 统计:steps/runSteps/tokens/cacheTokens/endedTs/changes 净化合入', () => {
  const k = new SessionKernel();
  pump(
    k,
    ev('model-start', undefined, undefined, 1000),
    ev('done', '答', { steps: 5, runSteps: 2, tokensUsed: 8000, stopReason: 'done' }, 2000),
    ev(
      'runmeta',
      undefined,
      {
        seconds: 14,
        steps: 5,
        runSteps: 2,
        tokens: 12_000,
        cacheTokens: 7,
        endedTs: 2500,
        changes: [
          { path: 'src/a.ts', status: 'modified', added: 3, deleted: 1 },
          { path: '', status: 'modified', added: 9, deleted: 9 },
          { path: 'new.ts', status: 'untracked', added: null, deleted: null, newLines: 12 },
        ],
      },
      2600,
    ),
  );
  const run = k.replay().find((e) => e.kind === 'run')!;
  assert.deepEqual(
    run.meta,
    {
      seconds: 14, // 帧覆盖 done 的 ts 差口径(权威统计晚到)
      steps: 5,
      runSteps: 2,
      tokens: 12_000,
      cacheTokens: 7,
      endedTs: 2500,
      changes: [
        { path: 'src/a.ts', status: 'modified', added: 3, deleted: 1 },
        { path: 'new.ts', status: 'untracked', added: null, deleted: null, newLines: 12 },
      ],
    },
    '帧字段覆盖;空 path 行丢弃;untracked 行数面保留',
  );
});

test('⑫ truncate:保留 seq<=upToSeq 前缀;序号不复用,后续条目续接单调序列', () => {
  const k = new SessionKernel();
  pump(k, ev('user', '一'), ev('done', '答一', { stopReason: 'done' }), ev('user', '二'), ev('done', '答二', { stopReason: 'done' }));
  const before = k.replay();
  assert.equal(before.length, 4);
  const cut = before[1]!.seq;
  k.truncate(cut);
  let es = k.replay();
  assert.deepEqual(
    es.map((e) => e.md),
    ['一', '答一'],
    '截断保留前缀',
  );
  k.pump(ev('user', '三'));
  es = k.replay();
  assert.equal(es.length, 3);
  assert.ok(es[2]!.seq > cut, 'truncate 后新条目 seq 续接(不复用被截号段)');
});

test('⑬ 段级事件面(v2 写者契约):seg-open open 标志/seg-update 回填/段闭合落终态;token 拼接零事件', () => {
  const events: Array<{ t: string; seq?: number; open?: boolean; kind?: string }> = [];
  const k = new SessionKernel({
    onKernelEvent: (e) => events.push(e.t === 'truncate' ? { t: e.t, seq: e.upToSeq } : e.t === 'steer' ? { t: e.t } : e.t === 'stats' || e.t === 'shadow' ? { t: e.t } : { t: e.t, seq: e.entry.seq, open: 'open' in e ? e.open : undefined, kind: e.entry.kind }),
  });
  pump(k, ev('user', '问'), ev('token', '答'));
  assert.deepEqual(
    events.map((e) => `${e.t}:${e.kind}:${e.open}`),
    ['seg-open:user:false', 'seg-open:assistant:true'],
    'user 即终态(open=false);正文开启段 open=true',
  );
  k.pump(ev('token', '案'));
  assert.equal(events.length, 2, 'token 并入开启段零事件(落档等闭合)');
  k.pump(ev('tool-call', 'read', { callId: 'c9' }));
  assert.equal(events.length, 4, 'tool-call 段边界:先发开启正文段闭合,再发工具条开启');
  assert.equal(events[2]!.t, 'seg-close');
  assert.equal(events[3]!.t, 'seg-open');
  k.pump(ev('tool-result', 'ok', { callId: 'c9', ok: true }));
  assert.equal(events.length, 5);
  assert.equal(events[4]!.t, 'seg-update', 'result 回填 → seg-update 行事件');
  k.pump(ev('done', '答案', { stopReason: 'done' }, 9999));
  assert.equal(events.length, 6);
  assert.equal(events[5]!.t, 'seg-open', 'done 无开启段:终答以闭合态直建(open=false,写者立即落行)');
  // truncate 事件
  k.truncate(0);
  assert.equal(events.length, 7);
  assert.equal(events[6]!.t, 'truncate');
});

test('⑭ reducer 纯件:applyEvent 零副作用(入参态不变)', () => {
  const s0 = initialKernelState();
  const s1 = applyEvent(s0, ev('token', 'x'));
  const s2 = applyEvent(s1, ev('tool-call', 'read', { callId: 'c' }));
  assert.equal(s0.entries.length, 0, '初始态不被扰动');
  assert.equal(s1.entries.length, 1);
  assert.equal(s2.entries.length, 2);
  assert.equal(s2.pending.length, 1);
});

test('⑭b GUI 旁路直播:bg-task/catalog-changed 不封流式段、不产条目', () => {
  const s0 = applyEvent(initialKernelState(), ev('token', 'hello'));
  assert.equal(s0.openSeg >= 0, true, '流式段开启');
  const s1 = applyEvent(s0, { type: 'bg-task', ts: 2, payload: { id: 'bg1', kind: 'exec', status: 'done' } });
  assert.equal(s1.openSeg, s0.openSeg, 'bg-task 不封段');
  assert.equal(s1.entries.length, s0.entries.length);
  const s2 = applyEvent(s1, { type: 'catalog-changed', ts: 3, payload: { kind: 'memory' } });
  assert.equal(s2.openSeg, s0.openSeg, 'catalog-changed 不封段');
  assert.equal(s2.entries.length, s0.entries.length);
  const s3 = applyEvent(s2, ev('token', ' world'));
  const idx = s3.entries.findIndex((x) => x.seq === s3.openSeg);
  assert.equal(s3.entries[idx]?.md, 'hello world', '旁路事件后正文续拼同一开启段');
});

test('⑭c done 从 stats 落 steps(子智能体/影子水合只走 applyEvent,不经 kernel pump 同步)', () => {
  let s = initialKernelState();
  s = applyEvent(s, ev('model-start', undefined, undefined, 1000));
  s = applyEvent(s, ev('step', 'tool_call', undefined, 1100));
  s = applyEvent(s, ev('step', 'tool_call', undefined, 1200));
  s = applyEvent(s, ev('token', '答', undefined, 1300));
  s = applyEvent(s, ev('done', '答', { tokensUsed: 500, stopReason: 'done' }, 2000));
  const run = s.entries.find((e) => e.kind === 'run');
  assert.equal(run?.meta?.steps, 2, 'stats.sessionSteps 落入 meta');
  assert.equal(run?.meta?.runSteps, 2);
  assert.equal(run?.meta?.tokens, 500);
  assert.equal(run?.meta?.endedTs, 2000);
});

test('⑮ 子智能体事件另轨:payload.subagent 零条目(G8d 入口过滤单点)', () => {
  const k = new SessionKernel();
  pump(k, ev('token', '子智能体正文', { subagent: 'w1' }), ev('tool-call', 'read', { callId: 's1', subagent: 'w1' }), ev('user', '主流'));
  const es = k.replay();
  assert.deepEqual(
    es.map((e) => e.kind),
    ['user'],
    '子智能体事件不进主流转录',
  );
});

test('⓯ 等待队列(P5 内核化,spec §12):入队/编辑/重排/置首/撤回全操作——seq 位置重排、front 标记、变更即发 steer 整列事件', () => {
  const events: Array<{ t: string; items?: Array<{ seq: number; text: string; front: boolean }> }> = [];
  const k = new SessionKernel({ onKernelEvent: (e) => { if (e.t === 'steer') events.push({ t: e.t, items: e.items.map((x) => ({ ...x })) }); } });
  k.steerEnqueue('  一  '); // trim 入队
  k.steerEnqueue('二');
  k.steerEnqueue('   '); // 空白忽略
  assert.deepEqual(k.steerPendingItems(), [
    { seq: 0, text: '一', front: false },
    { seq: 1, text: '二', front: false },
  ]);
  assert.equal(events.length, 2, '空白入队零事件');
  assert.deepEqual(events[0]!.items, [{ seq: 0, text: '一', front: false }]);
  assert.ok(k.steerEditAt(1, '二改'), '编辑命中');
  assert.equal(k.steerEditAt(9, 'x'), false, '越界编辑 false');
  assert.ok(k.steerMove(1, 0), '重排');
  assert.ok(k.steerMoveToFront(1), '置首+front 标记');
  assert.deepEqual(k.steerPendingItems(), [
    { seq: 0, text: '一', front: true },
    { seq: 1, text: '二改', front: false },
  ]);
  assert.ok(k.steerRemoveAt(0), '撤回');
  assert.equal(k.steerRemoveAt(9), false, '越界撤回 false');
  assert.deepEqual(k.steerPendingItems(), [{ seq: 0, text: '二改', front: false }]);
  assert.equal(events.length, 6, '每次变更一事件(空白/越界零事件)');
  assert.deepEqual(events[events.length - 1]!.items, [{ seq: 0, text: '二改', front: false }], '事件=变更后整列快照');
});

test('⓯-1 队列编辑文本+图片:images 传入整列替换/空数组清除/缺省保留,纯图允许空文本,空内容 false', () => {
  const k = new SessionKernel();
  k.steerEnqueue('一', ['a.png']);
  k.steerEnqueue('二');
  assert.equal(k.steerEditAt(0, '', []), false, '空文本空图拒');
  assert.ok(k.steerEditAt(0, '', ['b.png']), '纯图编辑允许空文本');
  assert.deepEqual(k.steerPendingItems()[0]!, { seq: 0, text: '', front: false, images: ['b.png'] });
  assert.ok(k.steerEditAt(0, '一改'), '缺省 images 保留原图');
  assert.deepEqual(k.steerPendingItems()[0]!, { seq: 0, text: '一改', front: false, images: ['b.png'] });
  assert.ok(k.steerEditAt(0, '一改', []), '空数组清除图片');
  assert.equal('images' in k.steerPendingItems()[0]!, false, '清除后不残留 images 键');
});

test('⓯b 队列消费语义:steerDrain 仅取走 front 条(步边界注入);steerTakePending 全取(轮收束补跑);steerRestore 装载零事件', () => {
  const events: unknown[] = [];
  const k = new SessionKernel({ onKernelEvent: (e) => { if (e.t === 'steer') events.push(e); } });
  k.steerRestore([
    { seq: 0, text: '甲', front: false },
    { seq: 1, text: '乙', front: true },
    { seq: 2, text: '丙', front: false },
  ]);
  assert.equal(events.length, 0, '装载回种不发事件(防双写)');
  assert.deepEqual(k.steerDrain(), [{ text: '乙' }], 'drain 只取置首(text+images 载荷形——images 缺省不落键)');
  assert.deepEqual(k.steerPendingItems().map((x) => x.text), ['甲', '丙'], '普通条目留队并重排');
  assert.deepEqual(k.steerTakePending().map((x) => x.text), ['甲', '丙'], 'takePending 全取');
  assert.deepEqual(k.steerDrain(), []);
  assert.equal(k.steerPendingItems().length, 0);
});

test('⓯c 队列与转录互不扰动:steer 事件不产条目;pump 段面不受队列操作影响(G14.51 开启段保持)', () => {
  const k = new SessionKernel();
  pump(k, ev('user', '问'), ev('token', '答'));
  k.steerEnqueue('插话');
  const es = k.replay();
  assert.deepEqual(es.map((e) => e.kind), ['user', 'assistant'], '队列操作零转录条目');
  assert.equal(k.openSeg(), es[1]!.seq, '开启段游标不受扰');
  pump(k, ev('done', '答', { stopReason: 'done' }));
  assert.equal(k.replay().length, 2, '后续 done 仍正常闭合合并');
});

// ---- P9 统计面:计数器唯一权威(水位差值法/run 轮窗/per-child 水位/ctx 水位/seed 重建) ----

test('P9 统计面：usage 水位差值并入会话累计,轮窗=run(done 后新 model-start 重置 turn 面)', () => {
  const k = new SessionKernel();
  pump(k, ev('model-start', undefined, undefined, 1000));
  assert.equal(k.stats().sessionTurns, 1, '开轮计数');
  pump(k, ev('usage', undefined, { turnTotal: 100 }, 1100));
  pump(k, ev('usage', undefined, { turnTotal: 250 }, 1200)); // 同 run 单调累计:增量 150,不重复计
  let s = k.stats();
  assert.equal(s.turnTokens, 250, 'turn 窗=run 累计值直读');
  assert.equal(s.sessionTotalTokens, 250, '会话累计只吃增量');
  pump(k, ev('done', '答', { steps: 2 }, 1300));
  pump(k, ev('model-start', undefined, undefined, 2000)); // 新 run:turn 面重置
  pump(k, ev('usage', undefined, { turnTotal: 50 }, 2100));
  s = k.stats();
  assert.equal(s.turnTokens, 50, 'turn 窗随新 run 重置');
  assert.equal(s.sessionTotalTokens, 300, '会话累计跨 run 持续(250+50)');
  assert.equal(s.sessionTurns, 2, '两轮');
  assert.equal(s.turnStartedAt, 2000, '轮窗起点=最近 model-start');
});

test('P9 统计面：子智能体 usage per-child 水位(增量并入 child 两级,零转录条目)', () => {
  const k = new SessionKernel();
  pump(k, ev('usage', undefined, { subagent: 'r1', turnTotal: 500 }));
  pump(k, ev('usage', undefined, { subagent: 'r1', turnTotal: 1200 })); // 同 child 差值 700
  pump(k, ev('usage', undefined, { subagent: 'r2', turnTotal: 80 })); // 另 child 独立水位
  const s = k.stats();
  assert.equal(s.turnChildTokens, 1280, 'child 面=r1 累计 1200 + r2 80');
  assert.equal(s.sessionChildTokens, 1280, 'session child 同步');
  assert.equal(k.replay().length, 0, '子智能体事件零转录条目(G8d 不变)');
  assert.deepEqual(s.childWatermarks, { r1: 1200, r2: 80 }, 'per-child 水位记账');
});

test('P9 统计面：step 计数含 done 终稿轮(2026-10-31 裁定:直答轮=1 步);ctx 水位 exact 采信/估算只上', () => {
  const k = new SessionKernel();
  pump(k, ev('step', '1'), ev('step', '2'), ev('step', 'done'));
  assert.equal(k.stats().sessionSteps, 3, '终稿轮也计步(旧「done 不计」口径使纯对话轮恒 0 步)');
  pump(k, ev('ctx', undefined, { used: 500, exact: false }));
  assert.equal(k.stats().ctxUsed, 500, '估算向上预告');
  pump(k, ev('ctx', undefined, { used: 300, exact: false }));
  assert.equal(k.stats().ctxUsed, 500, '估算不得回落');
  pump(k, ev('ctx', undefined, { used: 300, exact: true }));
  assert.equal(k.stats().ctxUsed, 300, 'exact 真实值直接采信(允许回落)');
  assert.equal(k.stats().ctxExact, true, 'exact 标志随行');
});

test('P9 统计面：seed 自 run meta 重建会话累计(G14.18 回放不从零起)', () => {
  const k = new SessionKernel();
  k.seed([
    { ts: 1, kind: 'run', md: '', seq: 1, meta: { steps: 5, tokens: 100, cacheTokens: 40 } },
    { ts: 2, kind: 'user', md: 'hi', seq: 2 },
    { ts: 3, kind: 'run', md: '', seq: 3, meta: { steps: 9, tokens: 200, cacheTokens: 60 } },
  ]);
  const s = k.stats();
  assert.equal(s.sessionTotalTokens, 300, 'tokens 逐 run 求和');
  assert.equal(s.sessionCacheTokens, 100, 'cache 逐 run 求和');
  assert.equal(s.sessionSteps, 9, 'steps 取末次覆盖值(载荷为累计口径)');
  assert.equal(s.sessionTurns, 2, 'turns 数 run 条');
});

test('⓰ 渲染中立条目模型:tool md 恒空+字段单源;user 裸文;三态 pending→running→done', () => {
  const k = new SessionKernel();
  pump(k, ev('tool-call', 'read', { callId: 'c1', input: { path: 'a.ts' }, status: 'pending' }));
  let es = k.replay();
  assert.equal(es[0]!.md, '', 'tool md 恒空(字段单源)');
  assert.equal(es[0]!.status, 'pending', 'call 发射即前态');
  pump(k, ev('tool-call', 'read', { callId: 'c1', input: { path: 'a.ts' }, status: 'running' }));
  es = k.replay();
  assert.equal(es.length, 1, '执行起点同 callId 二次 call 幂等回填(不建新条)');
  assert.equal(es[0]!.status, 'running', 'running 升级');
  pump(k, ev('tool-result', 'body', { callId: 'c1', ok: true }));
  es = k.replay();
  assert.equal(es[0]!.status, undefined, 'done 以缺省承载(字段省略)');
  assert.deepEqual(es[0]!.result, { text: 'body', ok: true });
  pump(k, ev('user', '问'));
  assert.equal(k.replay()[1]!.md, '问', 'user 裸文(无 > 前缀)');
  const k2 = new SessionKernel();
  pump(k2, ev('model-start'));
  assert.equal(k2.replay()[0]!.status, 'running', 'run 行开即 running');
  pump(k2, ev('done', '答', { stopReason: 'done' }));
  assert.equal(k2.replay()[0]!.status, undefined, 'run 收口 done 缺省');
  assert.equal(k2.replay()[1]!.status, undefined, '正文封段 done 缺省');
});

test('⓱ 段开 running:token/reasoning 开启段显 running,封段删字段', () => {
  const k = new SessionKernel();
  pump(k, ev('reasoning', '想'));
  assert.equal(k.replay()[0]!.kind, 'thinking');
  assert.equal(k.replay()[0]!.status, 'running');
  pump(k, ev('token', '答'));
  assert.equal(k.replay()[1]!.kind, 'assistant');
  assert.equal(k.replay()[1]!.status, 'running');
  pump(k, ev('done', '答', { stopReason: 'done' }));
  assert.equal(k.replay()[0]!.status, undefined);
  assert.equal(k.replay()[1]!.status, undefined);
});

test('model-retry 瞬态事件：不产条目、不封开启段、零 kernel 事件', () => {
  const emitted: Array<{ t: string }> = [];
  const k = new SessionKernel({ onKernelEvent: (e) => emitted.push({ t: e.t }) });
  pump(k, ev('model-start'), ev('token', 'half'));
  emitted.length = 0;
  pump(k, ev('model-retry', 'HTTP 502', { attempt: 3, max: 10, delayMs: 4000, reason: 'HTTP 502' }));
  pump(k, ev('model-retry', undefined, { recovered: true }));
  assert.equal(emitted.length, 0, '重连事件不触发内核段级事件/落档');
  pump(k, ev('token', ' more'), ev('done', 'half more', { stopReason: 'done' }));
  const es = k.replay();
  const assistant = es.filter((e) => e.kind === 'assistant');
  assert.equal(assistant.length, 1, '重连期间流式段不得被封裂');
  assert.equal(assistant[0]!.md, 'half more');
  assert.equal(es.some((e) => e.kind === 'error'), false, '重连事件不产错误条目');
});

test('⑯ 面事件透传落档:task-/delegation-/子智能体流发 shadow 事件,转录面零扰动', () => {
  const events: Array<{ t: string }> = [];
  const k = new SessionKernel({ onKernelEvent: (e) => events.push({ t: e.t }) });
  pump(
    k,
    ev('task-created', undefined, { taskId: 't1', title: 'x' }),
    ev('task-blocked', undefined, { taskId: 't1' }),
    ev('delegation-started', undefined, { delegationId: 'd1' }),
    ev('tool-call', undefined, { subagent: 'w1' }),
    ev('user', '普通消息'), // user 走 seg 面,不发 shadow
  );
  assert.deepEqual(events.map((e) => e.t), ['shadow', 'shadow', 'shadow', 'shadow', 'seg-open'], '面事件各发一次 shadow,user 走 seg');
});

test('⓲ 迟到 result 同 callId 原位配对(2026-10-25 重连/重启 healed):快照条(status running)不在 pending 池,result 不再裂新条', () => {
  // 重播种面:live 配对后 pending 清空,seed 重建(等价 GUI 重连/daemon 重启后)——在列 running 条+迟到 result
  let s = initialKernelState();
  s = applySeed(s, [{ seq: 7, ts: 1000, kind: 'tool', md: '', callId: 'c7', name: 'task_wait', input: { taskIds: ['t1'] }, status: 'running' }]);
  s = reduce(s, ev('tool-result', 'timeout after 1800s', { callId: 'c7', ok: true, tool: 'task_wait' }, 2000));
  assert.equal(s.entries.length, 1, '不裂占位新条');
  assert.equal(s.entries[0]!.seq, 7, '原位回填');
  assert.equal(s.entries[0]!.status, undefined, '终态字段省略');
  assert.equal(s.entries[0]!.result?.text, 'timeout after 1800s');
  assert.equal(s.pending.length, 0, '不进配对池');
  // live 面回归:正常 call→result 配对路径不受扰动
  const k = new SessionKernel();
  pump(k, ev('tool-call', 'task_wait', { callId: 'c8', input: {}, status: 'running' }, 100));
  assert.equal(k.replay()[0]!.status, 'running');
  pump(k, ev('tool-result', 'done receipt', { callId: 'c8', ok: true }, 200));
  assert.equal(k.replay().length, 1);
  assert.equal(k.replay()[0]!.result?.text, 'done receipt');
});

// ---- bg-wake 批A:notice wake 载荷归约/安静判定(spec §5.1;条目字段随档,显示面过滤归消费方) ----

test('notice 事件携带合法 wake 载荷 → 条目回填 wake；非法载荷丢字段退化为普通 notice', () => {
  const k = new SessionKernel();
  k.pump({ type: 'notice', text: 'boot', ts: 1, payload: { wake: [{ id: 't1', name: '构建前端' }, { board: true }] } });
  const ok = k.replay().find((e) => e.kind === 'notice');
  assert.deepEqual(ok?.wake, [{ id: 't1', name: '构建前端' }]); // 非法条目({board:true} 无 id)被剔除，合法条目保留

  const k2 = new SessionKernel();
  k2.pump({ type: 'notice', text: 'boot', ts: 1, payload: { wake: 'nope' } });
  const bad = k2.replay().find((e) => e.kind === 'notice');
  assert.equal(bad?.wake, undefined);
});

test('唤醒通知属安静 notice（<task-notification> 开头），journal 审计面保留、显示面过滤', () => {
  assert.equal(isQuietNotice('<task-notification>\nAutomated notice'), true);
  assert.equal(isQuietNotice('ask p1 answered'), true); // 既有规则不回归
});

// ---- 模型切换说明插入序（2026-11-24 用户裁定「提示应该在上面」:GUI 回显 user 条先入核,说明帧后到） ----

test('modelSwitch notice 插到尾随回显 user 条之前;无标记/尾非 user 照旧尾插', () => {
  // 回显竞态复现:user 条(本地回显合成)先入核,modelSwitch 说明帧后到 → 插到回显之前
  let s = reduce(initialKernelState(), ev('notice', 'earlier'), ev('user', 'hi'));
  s = reduce(s, ev('notice', 'Model switched from a to b', { modelSwitch: true }));
  assert.equal(s.entries.length, 3);
  assert.equal(s.entries[1]!.kind, 'notice', '说明行在回显 user 条之前');
  assert.equal(s.entries[1]!.md, 'Model switched from a to b');
  assert.equal(s.entries[2]!.kind, 'user', '回显条仍在末位');
  assert.ok(s.entries[1]!.seq < s.entries[2]!.seq, 'seq 重排后保持单调');
  // 无标记:照旧尾插(普通 notice 不越位)
  const s2 = reduce(initialKernelState(), ev('user', 'hi'), ev('notice', 'ambient'));
  assert.equal(s2.entries[1]!.kind, 'notice');
  // 标记在场但尾非 user(run 已开):照旧尾插,不插队
  const s3 = reduce(initialKernelState(), ev('user', 'hi'), ev('model-start', undefined, undefined, 1000));
  const s4 = reduce(s3, ev('notice', 'Model switched from a to b', { modelSwitch: true }));
  assert.equal(s4.entries[2]!.kind, 'notice', '尾非 user 不插队');
});

// ---- 4A-3: 增量 token/reasoning O(1) 快速路径(pump 跳过 O(N) prevBySeq Map 重建;KernelEvent 语义不变) ----

test('4A-3: incremental token/reasoning appends to openSeg emit zero KernelEvents and preserve final seg-close', () => {
  const emitted: Array<KernelEvent['t']> = [];
  const k = new SessionKernel({ onKernelEvent: (ev) => emitted.push(ev.t) });
  // Seed 500 prior entries to simulate a long session
  const seeded = Array.from({ length: 500 }, (_, i) => ({
    seq: i + 1,
    ts: i,
    kind: (i % 2 === 0 ? 'user' : 'assistant') as 'user' | 'assistant',
    md: `turn-${i}`,
    status: 'done' as const,
  }));
  k.seed(seeded);
  emitted.length = 0;

  k.pump({ type: 'token', text: 'hello', ts: 1000 });
  assert.deepEqual(emitted, ['seg-open']);
  emitted.length = 0;

  // Spy on entries.map via Array.prototype.map during 50 incremental tokens
  const origMap = Array.prototype.map;
  let mapCalls = 0;
  Array.prototype.map = function (this: unknown, ...args: unknown[]) {
    mapCalls += 1;
    return (origMap as (...a: unknown[]) => unknown).apply(this, args);
  } as unknown as typeof Array.prototype.map;
  try {
    for (let i = 0; i < 50; i += 1) {
      k.pump({ type: 'token', text: ` ${i}`, ts: 1001 + i });
    }
  } finally {
    Array.prototype.map = origMap;
  }

  assert.equal(mapCalls, 0, 'incremental token appends must skip O(N) prevBySeq Map rebuild');
  assert.deepEqual<KernelEvent['t'][]>(emitted, []); // 显式 T:deepEqual 是 asserts 函数,裸 [] 会把 emitted 收窄成 never[]

  k.pump({ type: 'done', text: '', ts: 2000 });
  assert.ok(emitted.includes('seg-close'));
  const last = k.replay().at(-1)!;
  assert.equal(last.kind, 'assistant');
  assert.ok(last.md.startsWith('hello 0 1') && last.md.endsWith(' 49'));
});

test('4A-3b: reasoning→token 段切换不进快速路径——thinking 封段(seg-close)+assistant 开启(seg-open)事件齐全', () => {
  const events: Array<KernelEvent['t']> = [];
  const k = new SessionKernel({ onKernelEvent: (e) => events.push(e.t) });
  k.pump(ev('model-start', undefined, undefined, 900));
  events.length = 0;
  k.pump({ type: 'reasoning', text: 'think', ts: 1000 });
  assert.deepEqual(events, ['seg-open'], 'thinking 段开启');
  events.length = 0;
  k.pump({ type: 'reasoning', text: ' more', ts: 1001 });
  assert.deepEqual(events, [], 'reasoning 增量走快速路径零事件');
  events.length = 0;
  k.pump({ type: 'token', text: 'answer', ts: 1002 });
  // openSeg 游标 thinking→assistant 切换使快速路径失效:先封 thinking 段再开 assistant 段
  assert.deepEqual(events, ['seg-close', 'seg-open']);
  events.length = 0;
  k.pump({ type: 'token', text: ' more', ts: 1003 });
  assert.deepEqual(events, [], 'token 增量走快速路径零事件');
  const es = k.replay();
  assert.equal(es[es.length - 2]!.kind, 'thinking');
  assert.equal(es[es.length - 2]!.md, 'think more');
  assert.equal(es[es.length - 1]!.kind, 'assistant');
  assert.equal(es[es.length - 1]!.md, 'answer more', '切换后正文在新 assistant 段续拼');
});

test('⑮ tool-args 首片=思考→出牌相变边界:封开放 thinking 段且计秒=真实思考时长(攒块静默窗不计入,他方 Agent 同款语义);assistant 正文段不拆;后续帧零扰动', () => {
  // ① thinking 开启中 → 首片 tool-args 封段:seconds=首增量→最近增量(真实思考时长),
  //   攒块静默窗(6s→40s 无增量)不计入;openSeg 归位、后续帧零扰动
  let s = reduce(initialKernelState(), ev('reasoning', 'thinking line', undefined, 1000));
  s = reduce(s, ev('reasoning', 'still thinking', undefined, 6000));
  const thinkSeq = s.openSeg;
  assert.ok(thinkSeq! > 0, 'reasoning 开 thinking 段');
  s = reduce(s, ev('tool-args', undefined, { index: 0, tool: 'write', lines: 12 }, 40000));
  const sealed = s.entries.find((e) => e.seq === thinkSeq);
  assert.equal(sealed!.status, undefined, 'thinking 段已封(相变边界)');
  assert.equal(sealed!.seconds, 5, '计秒=真实思考时长(1.0s→6.0s=5s;静默 34s 攒块窗不计入)');
  assert.equal(s.openSeg, -1, '开启段游标归位');
  const after = reduce(s, ev('tool-args', undefined, { index: 0, tool: 'write', lines: 30 }, 41000));
  assert.equal(after, s, '后续进度帧零扰动(已封不再动)');
  // ② 非进度工具(exec 等)首片同样是相变边界(无 lines 也封)
  let s1 = reduce(initialKernelState(), ev('reasoning', 'th', undefined, 1000));
  s1 = reduce(s1, ev('tool-args', undefined, { index: 0, tool: 'exec' }, 4000));
  assert.equal(s1.openSeg, -1, 'exec 首片同样封思考段');
  // ③ assistant 正文段开启中 → tool-args 不拆流式正文
  let s2 = reduce(initialKernelState(), ev('token', '正文还在流', undefined, 1000));
  const replySeq = s2.openSeg;
  s2 = reduce(s2, ev('tool-args', undefined, { index: 0, tool: 'write', lines: 5 }, 4000));
  const reply = s2.entries.find((e) => e.seq === replySeq);
  assert.equal(reply!.status, 'running', 'assistant 正文段不被进度帧拆口(开启段 running)');
  assert.equal(reply!.md, '正文还在流');
});


test('⑯ tool-args 流式增量按 callId 原位追加 pending write/edit 入参(不新建条目)', () => {
  let s = reduce(initialKernelState(), ev('tool-call', 'write', { callId: 'c1', status: 'pending', input: { path: 'a.md', content: 'l1' } }, 1000));
  s = reduce(s, ev('tool-args', undefined, { index: 0, tool: 'write', callId: 'c1', path: 'a.md', textDelta: '\nl2' }, 1100));
  const tools = s.entries.filter((e) => e.kind === 'tool');
  assert.equal(tools.length, 1, '增量更新不新建工具条');
  assert.deepEqual(tools[0]!.input, { path: 'a.md', content: 'l1\nl2' });
  assert.equal(tools[0]!.status, 'pending', '生成期保持 pending 三态');

  let s2 = reduce(initialKernelState(), ev('tool-call', 'edit', { callId: 'e1', status: 'pending', input: { path: 'b.ts', oldString: 'old', newString: 'n' } }, 1000));
  s2 = reduce(s2, ev('tool-args', undefined, { index: 0, tool: 'edit', callId: 'e1', textDelta: '2', oldTextDelta: '-more' }, 1100));
  const e = s2.entries.find((x) => x.callId === 'e1');
  assert.deepEqual(e!.input, { path: 'b.ts', oldString: 'old-more', newString: 'n2' });
});

test('⑰ 生成期 pending 入参增量不逐帧落档(只更新投影;执行/结果落档)', () => {
  const k = new SessionKernel();
  const evs: KernelEvent[] = [];
  const k2 = new SessionKernel({ onKernelEvent: (x) => evs.push(x) });
  pump(k2, ev('tool-call', 'write', { callId: 'c1', status: 'pending', input: { path: 'a.md', content: 'l1' } }, 1000));
  const before = evs.length;
  pump(k2, ev('tool-args', undefined, { index: 0, tool: 'write', callId: 'c1', textDelta: '\nl2' }, 1100));
  assert.equal(evs.length, before, 'pending 增量不发 seg-update');
  assert.deepEqual(k2.replay().find((x) => x.callId === 'c1')!.input, { path: 'a.md', content: 'l1\nl2' });
  // 无事件泄漏的对照内核
  void k;
});

test('⑱ 轮内插入 user 显式标记：run 开启期到达的 user 事件落 insert:true；新回合/收口后不带', () => {
  let s = reduce(initialKernelState(), ev('user', '开场', undefined, 1000));
  assert.equal(s.entries[0]!.insert, undefined, '开场 user 非插入');
  s = reduce(initialKernelState(), ev('user', '开场', undefined, 1000), ev('model-start', undefined, { step: 1 }, 1010), ev('user', '运行中插入', undefined, 1020));
  const inserted = s.entries.find((e) => e.kind === 'user' && e.md === '运行中插入');
  assert.equal(inserted!.insert, true, 'run 开启期 user 事件显式标记 insert');
  s = reduce(s, ev('done', '答', { stopReason: 'done' }, 1030), ev('user', '下一轮', undefined, 1040));
  const next = s.entries.find((e) => e.kind === 'user' && e.md === '下一轮');
  assert.equal(next!.insert, undefined, 'run 收口后的新回合不标插入');
});

test('⑲ localEcho 本地回显不误标插入：run 未消费 done 时回显仍按新回合(insert 缺省)', () => {
  const s = reduce(initialKernelState(), ev('model-start', undefined, { step: 1 }, 1000), ev('user', '暂停后立发', { localEcho: true }, 1010));
  const u = s.entries.find((e) => e.kind === 'user');
  assert.equal(u!.insert, undefined, '本地乐观回显不标 insert');
});
