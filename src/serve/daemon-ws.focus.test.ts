import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { WebSocket } from 'ws';
import { GuiDaemon } from './daemon';
import { ScriptedAdapter } from '../model/adapter';
import type { ModelAdapter } from '../model/adapter';
import type { SessionEvent } from '../types';
import type { EventFrame } from './session';
import { canMergeDeltas, passesFocusFilter, focusSetFromParams } from './daemon-ws';

/**
 * 4B-3 WS 协议瘦身测试面：
 * ① batch=1 合帧窗内同会话连续 token 合并单帧（text 逐字拼接/seq 取末帧），语义等价；
 * ② 非 batch 老客户端逐帧原文（零合并零破坏）；
 * ③④⑤ 合帧/focus 谓词单点直测（不同 type/不同 subagent/跨会话不误合并；边界帧恒过；
 *     ?focus= 查询参数解析）;
 * ⑥⑦ ?focus= 首连/重连回放只全量回放 focus 会话，非 focus 会话仅边界帧；老客户端回放全量不变；
 * ⑧ focus 上行消息（未知 kind 忽略不抛；sideIds 并入 focusSet；focus 控制帧本身永不广播）；
 * ⑨ 挂起帧（approval/ask）不受 focus 过滤——必达。
 */

/** WS 下行事件帧（同 daemon.ws.test 口径） */
interface Frame {
  kind: string;
  sessionId: string;
  seq: number;
  e: SessionEvent;
}
/** batch 帧宽松形态（事件帧数组内嵌,序保持） */
interface BatchFrame {
  kind: 'batch';
  frames: Frame[];
}
type AnyFrame = Frame | BatchFrame | { kind: string; pid?: string };
const isBatch = (f: AnyFrame): f is BatchFrame => f.kind === 'batch';
/** 展平事件帧:batch 内嵌 + 顶层 event 兜底 */
const eventFramesOf = (frames: AnyFrame[]): Frame[] =>
  frames.flatMap((f) => (isBatch(f) ? f.frames : f.kind === 'event' ? [f as Frame] : []));
const tokensOf = (frames: AnyFrame[], sid: string): Frame[] =>
  eventFramesOf(frames).filter((f) => f.sessionId === sid && (f.e.type === 'token' || f.e.type === 'reasoning'));

async function waitFor(pred: () => boolean, timeoutMs: number): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!pred()) {
    if (Date.now() > deadline) throw new Error('waitFor 超时');
    await new Promise((r) => setTimeout(r, 20));
  }
}

/** 会话 idle 轮询：snapshot.status 回 idle */
async function sessionIdle(http: string, H: Record<string, string>, sid: string): Promise<boolean> {
  const r = await fetch(`${http}/session/${sid}/snapshot`, { headers: H });
  return ((await r.json()) as { status: string }).status === 'idle';
}
async function waitForAsync(pred: () => Promise<boolean>, timeoutMs: number): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!(await pred())) {
    if (Date.now() > deadline) throw new Error('waitForAsync 超时');
    await new Promise((r) => setTimeout(r, 20));
  }
}

function tmpdir(prefix: string): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

interface Ctx {
  http: string;
  ws: string;
  sid: string;
  post: (goal: string, sid?: string) => Promise<Response>;
  newSession: (root?: string) => Promise<string>;
  acceptEdits: () => string;
  out: string;
  H: Record<string, string>;
}

async function withWsDaemon(model: ModelAdapter | ((out: string) => ModelAdapter), fn: (ctx: Ctx) => Promise<void>): Promise<void> {
  const tmp = tmpdir('sunshinex-serve-ws-focus-');
  const out = tmpdir('sunshinex-serve-ws-focus-out-');
  const prevData = process.env.SUNSHINEX_DATA_DIR;
  process.env.SUNSHINEX_DATA_DIR = path.join(tmp, 'data');
  try {
    const daemon = new GuiDaemon({ model: typeof model === 'function' ? model(out) : model });
    const s = await daemon.start({ port: 0, token: 'test-token' });
    const http = `http://127.0.0.1:${s.port}`;
    const H = { authorization: 'Bearer test-token', 'content-type': 'application/json' } as Record<string, string>;
    const newSession = async (root?: string): Promise<string> => {
      const r = await fetch(`${http}/session/new`, { method: 'POST', headers: H, body: JSON.stringify({ root: root ?? tmp }) });
      assert.equal(r.status, 200, 'session/new 应 200');
      return ((await r.json()) as { sessionId: string }).sessionId;
    };
    const sid = await newSession();
    const post = async (goal: string, target?: string): Promise<Response> => {
      const r = await fetch(`${http}/session/${target ?? sid}/submit`, { method: 'POST', headers: H, body: JSON.stringify({ goal }) });
      assert.equal(r.status, 202, 'submit 应 202');
      return r;
    };
    const acceptEdits = (): string => {
      const r = daemon.createSession(tmp, { mode: 'acceptEdits' });
      if (!r.ok) throw new Error(`createSession failed: ${r.error.message}`);
      return r.value.sessionId;
    };
    try {
      await fn({ http, ws: `ws://127.0.0.1:${s.port}`, sid, post, newSession, acceptEdits, out, H });
    } finally {
      await s.close();
    }
  } finally {
    if (prevData === undefined) delete process.env.SUNSHINEX_DATA_DIR;
    else process.env.SUNSHINEX_DATA_DIR = prevData;
    fs.rmSync(tmp, { recursive: true, force: true });
    fs.rmSync(out, { recursive: true, force: true });
  }
}

/** 开连接并同步挂帧收集器（正确 token；message 监听先于 open 挂——补发帧可能与握手同段到达） */
function openCollecting(url: string, headers?: Record<string, string>): Promise<{ ws: WebSocket; frames: AnyFrame[] }> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url, { headers: headers ?? { authorization: 'Bearer test-token' } });
    const frames: AnyFrame[] = [];
    ws.on('message', (data) => {
      frames.push(JSON.parse(data.toString()) as AnyFrame);
    });
    ws.once('open', () => resolve({ ws, frames }));
    ws.once('error', reject);
  });
}

/* ─── ①② 合帧/旁路（端到端） ─────────────────────────────────────────────── */

test('① batch=1 合帧：30ms 窗内同会话连续 token 合并单帧——text 逐字拼接、seq 取末帧', async () => {
  // ScriptedAdapter.chatStream 逐字符回调——'abcdef' 同步泵 6 个 token 帧,同拍入窗必合并
  await withWsDaemon(new ScriptedAdapter(['{"done":true,"reply":"abcdef"}']), async (ctx) => {
    const { ws, frames } = await openCollecting(`${ctx.ws}/?batch=1`);
    try {
      await ctx.post('第一问');
      await waitFor(() => eventFramesOf(frames).some((f) => f.e.type === 'done'), 10_000);
      assert.ok(frames.every((f) => f.kind === 'batch'), 'batch 客户端只收 batch 帧');
      const inner = eventFramesOf(frames);
      const tokens = inner.filter((f) => f.e.type === 'token');
      assert.equal(tokens.map((f) => f.e.text ?? '').join(''), 'abcdef', 'token text 拼接=reply 正文（合并语义等价）');
      assert.equal(tokens.length, 1, '同步 6 连 token 全在单窗内——合并为 1 帧');
      const doneIdx = inner.findIndex((f) => f.e.type === 'done');
      const msIdx = inner.findIndex((f) => f.e.type === 'model-start');
      assert.ok(msIdx >= 0 && doneIdx > msIdx, 'model-start→done 序保持');
      assert.ok(tokens[0]!.seq > inner[msIdx]!.seq, '合并帧 seq 取末 token 帧');
      assert.ok(tokens[0]!.seq < inner[doneIdx]!.seq, '合并帧 seq 先于 done');
    } finally {
      ws.close();
    }
  });
});

test('② 非 batch 老客户端逐帧原文：6 个 token 帧零合并（老客户端帧流逐字节不变）', async () => {
  await withWsDaemon(new ScriptedAdapter(['{"done":true,"reply":"abcdef"}']), async (ctx) => {
    const { ws, frames } = await openCollecting(ctx.ws);
    try {
      await ctx.post('第一问');
      await waitFor(() => eventFramesOf(frames).some((f) => f.e.type === 'done'), 10_000);
      assert.ok(frames.every((f) => f.kind === 'event'), '老客户端只收 event 帧零 batch 帧');
      const tokens = eventFramesOf(frames).filter((f) => f.e.type === 'token');
      assert.equal(tokens.length, 6, '逐字符 token 帧原样下发（零合并）');
      assert.equal(tokens.map((f) => f.e.text ?? '').join(''), 'abcdef', '拼接仍=reply 正文');
    } finally {
      ws.close();
    }
  });
});

/* ─── ③④⑤ 谓词单点 ─────────────────────────────────────────────────────────── */

const evFrame = (sessionId: string, seq: number, e: SessionEvent): EventFrame => ({ kind: 'event', sessionId, seq, e });

test('③ canMergeDeltas：同会话同类型(token|reasoning)同 subagent 才合;夹 tool-call/不同 subagent/跨会话不误合', () => {
  const mk = (type: SessionEvent['type'], text: string, payload?: Record<string, unknown>, images?: string[]): SessionEvent =>
    ({ type, text, ...(payload !== undefined ? { payload } : {}), ...(images !== undefined ? { images } : {}), ts: 1000 });
  const f = (sid: string, seq: number, e: SessionEvent): EventFrame => evFrame(sid, seq, e);
  // 同会话同类型同缺席 subagent ⇒ 合
  assert.equal(canMergeDeltas(f('s1', 1, mk('token', 'a')), f('s1', 2, mk('token', 'b'))), true, 'token+token 同会话同缺席 subagent');
  assert.equal(canMergeDeltas(f('s1', 1, mk('reasoning', 'a', { subagent: 'w1' })), f('s1', 2, mk('reasoning', 'b', { subagent: 'w1' }))), true, 'reasoning 同 subagent');
  // 不误合并面
  assert.equal(canMergeDeltas(f('s1', 1, mk('token', 'a')), f('s1', 2, mk('tool-call', 'b'))), false, 'token≠tool-call');
  assert.equal(canMergeDeltas(f('s1', 1, mk('token', 'a')), f('s1', 2, mk('reasoning', 'b'))), false, 'token≠reasoning');
  assert.equal(canMergeDeltas(f('s1', 1, mk('token', 'a', { subagent: 'w1' })), f('s1', 2, mk('token', 'b', { subagent: 'w2' }))), false, 'subagent 相异');
  assert.equal(canMergeDeltas(f('s1', 1, mk('token', 'a', { subagent: 'w1' })), f('s1', 2, mk('token', 'b'))), false, 'subagent 有无相异');
  assert.equal(canMergeDeltas(f('s1', 1, mk('token', 'a')), f('s2', 2, mk('token', 'b'))), false, '跨会话');
  assert.equal(canMergeDeltas(f('s1', 1, mk('token', 'a', { tier: 'x' })), f('s1', 2, mk('token', 'b'))), false, 'payload 含 subagent 之外差异键——保守不合并');
  assert.equal(canMergeDeltas(f('s1', 1, mk('token', 'a', undefined, ['img'])), f('s1', 2, mk('token', 'b'))), false, '随行 images 保守不合并');
});

test('④ passesFocusFilter：仅 token|reasoning 受 focusSet 过滤,状态边界帧恒过;focusSet=null 恒全量', () => {
  const e = (type: SessionEvent['type'], payload?: Record<string, unknown>): SessionEvent =>
    ({ type, ...(payload !== undefined ? { payload } : {}), ts: 1000 });
  const focus = new Set(['s1']);
  assert.equal(passesFocusFilter(null, evFrame('s9', 1, e('token'))), true, '未声明 focus=旧客户端:全量恒过');
  assert.equal(passesFocusFilter(focus, evFrame('s1', 1, e('token'))), true, 'focus 会话 token 过');
  assert.equal(passesFocusFilter(focus, evFrame('s1', 1, e('reasoning', { subagent: 'w' }))), true, 'focus 会话 reasoning 过');
  assert.equal(passesFocusFilter(focus, evFrame('s2', 1, e('token'))), false, '非 focus 会话 token 跳');
  assert.equal(passesFocusFilter(focus, evFrame('s2', 1, e('reasoning', { subagent: 'w' }))), false, '非 focus 会话 reasoning(subagent) 跳');
  // 状态边界帧（硬红线）：非 focus 会话也必达
  for (const t of ['model-start', 'done', 'error', 'tool-call', 'bg-task', 'catalog-changed', 'task-created', 'delegation-started', 'team-created', 'teammate-created', 'agent-message', 'notice', 'route'] as const) {
    assert.equal(passesFocusFilter(focus, evFrame('s2', 1, e(t, t === 'delegation-started' ? {} : t === 'catalog-changed' ? { kind: 'memory' } : undefined))), true, `边界帧 ${t} 恒过`);
  }
});

test('⑤ focusSetFromParams：?focus= 缺席/空=null;带 sides 并入', () => {
  assert.equal(focusSetFromParams(new URLSearchParams('')), null, '无参数=null');
  assert.equal(focusSetFromParams(new URLSearchParams('batch=1')), null, '仅 batch=null');
  assert.equal(focusSetFromParams(new URLSearchParams('focus=')), null, '空 focus=null');
  assert.deepEqual([...focusSetFromParams(new URLSearchParams('focus=s1'))!], ['s1']);
  assert.deepEqual(
    [...focusSetFromParams(new URLSearchParams('focus=s1&sides=a,b'))!].sort(),
    ['a', 'b', 's1'],
    'sides 并入 focusSet',
  );
});

/* ─── ⑥ ?focus= 回放 scoping + 老客户端回放全量 ─────────────────────────────── */

test('⑥ ?focus= 首连回放：focus 会话全量(含 token),非 focus 会话仅边界帧;老客户端回放全量不变', async () => {
  await withWsDaemon(new ScriptedAdapter(['{"done":true,"reply":"s1tok"}']), async (ctx) => {
    const H = ctx.H;
    // s1（ctx.sid）先跑完：token 帧 's1tok' 逐字泵入缓冲
    await ctx.post('s1 跑完', ctx.sid);
    await waitForAsync(() => sessionIdle(ctx.http, H, ctx.sid), 10_000);
    // s2 独立会话跑完
    const s2 = await ctx.newSession();
    await ctx.post('s2 跑完', s2);
    await waitForAsync(() => sessionIdle(ctx.http, H, s2), 10_000);

    // focus 客户端（batch=1 + ?focus=s1）：回放只全量给 s1;s2 只边界帧
    const a = await openCollecting(`${ctx.ws}/?batch=1&focus=${encodeURIComponent(ctx.sid)}`);
    try {
      await waitFor(() => eventFramesOf(a.frames).some((f) => f.sessionId === s2 && f.e.type === 'done'), 5000);
      const s1All = eventFramesOf(a.frames).filter((f) => f.sessionId === ctx.sid);
      const s2All = eventFramesOf(a.frames).filter((f) => f.sessionId === s2);
      assert.ok(s1All.some((f) => f.e.type === 'token'), 'focus 会话回放含 token');
      assert.equal(s1All.filter((f) => f.e.type === 'token').map((f) => f.e.text ?? '').join(''), 's1tok', 'focus 会话 token 全量拼接');
      assert.equal(s2All.filter((f) => f.e.type === 'token' || f.e.type === 'reasoning').length, 0, '非 focus 会话零 token/reasoning 回放');
      assert.ok(s2All.some((f) => f.e.type === 'route'), '非 focus 会话边界帧(route)照回放');
      assert.ok(s2All.some((f) => f.e.type === 'model-start') && s2All.some((f) => f.e.type === 'done'), '非 focus 会话边界帧(model-start/done)照回放');
    } finally {
      a.ws.close();
    }

    // 老客户端（无参数）：回放全量——s2 token 帧在场（兼容性锚）
    const b = await openCollecting(ctx.ws);
    try {
      await waitFor(() => eventFramesOf(b.frames).some((f) => f.sessionId === s2 && f.e.type === 'done'), 5000);
      const s2Tokens = eventFramesOf(b.frames).filter((f) => f.sessionId === s2 && f.e.type === 'token');
      assert.ok(s2Tokens.length > 1, '老客户端回放逐帧原文（含他会话 token,零过滤零合并）');
      assert.equal(s2Tokens.map((f) => f.e.text ?? '').join(''), 's1tok', '老客户端回放 token 拼接=正文');
    } finally {
      b.ws.close();
    }
  });
});

/* ─── ⑦ 实时 focus 过滤 + 未声明连接全量（兼容性） ───────────────────────────── */

test('⑦ 实时过滤：?focus=s1 连接不收 s2 的 token/reasoning,但 s2 的 model-start/done 必达;未声明连接全量收到', async () => {
  await withWsDaemon(new ScriptedAdapter(['{"done":true,"reply":"first"}', '{"done":true,"reply":"zz"}']), async (ctx) => {
    const H = ctx.H;
    // s1 先跑完（消费首脚本步,后续 submit 循环 'zz' 步——流式 token 面恒在）
    await ctx.post('s1 跑完', ctx.sid);
    await waitForAsync(() => sessionIdle(ctx.http, H, ctx.sid), 10_000);
    const s2 = await ctx.newSession();

    const a = await openCollecting(`${ctx.ws}/?batch=1&focus=${encodeURIComponent(ctx.sid)}`);
    const b = await openCollecting(`${ctx.ws}/?batch=1`);
    try {
      // 回放基线落定（b 收 s1 回放 done）
      await waitFor(() => eventFramesOf(b.frames).some((f) => f.sessionId === ctx.sid && f.e.type === 'done'), 5000);
      const baselineA = a.frames.length;
      // s2 实时跑：流式 'zz'
      await ctx.post('s2 流式跑', s2);
      await waitFor(() => eventFramesOf(a.frames).some((f) => f.sessionId === s2 && f.e.type === 'done'), 10_000);
      // A（focus=s1）：s2 零 token/reasoning,model-start/done 必达
      const aS2 = eventFramesOf(a.frames).filter((f) => f.sessionId === s2);
      assert.ok(aS2.some((f) => f.e.type === 'model-start'), 's2 model-start 必达');
      assert.ok(aS2.some((f) => f.e.type === 'done'), 's2 done 必达');
      assert.equal(aS2.filter((f) => f.e.type === 'token' || f.e.type === 'reasoning').length, 0, 's2 token/reasoning 全滤');
      // A 的 s1 实时面不受影响（本轮无 s1 运行,仅断 s1 帧基线不动）
      assert.equal(eventFramesOf(a.frames).filter((f) => f.sessionId === ctx.sid).length, eventFramesOf(a.frames.slice(0, baselineA)).filter((f) => f.sessionId === ctx.sid).length, 's1 基线外零新增（本轮无 s1 运行）');
      // B（未声明 focus）：s2 全量——token 在场（老客户端/未上行客户端兼容性锚）
      const bS2Tokens = tokensOf(b.frames, s2);
      assert.ok(bS2Tokens.length > 0, '未声明 focus 的 batch 连接照收 s2 token（全量广播零破坏）');
      assert.equal(bS2Tokens.map((f) => f.e.text ?? '').join(''), 'zz', '未声明连接 token 拼接=正文');
    } finally {
      a.ws.close();
      b.ws.close();
    }
  });
});

/* ─── ⑧ focus 上行消息面 ─────────────────────────────────────────────────────── */

test('⑧ focus 上行：未知 kind/坏帧忽略不抛;focus 消息切换 focusSet;sideIds 并入;focus 帧永不广播', async () => {
  await withWsDaemon(new ScriptedAdapter(['{"done":true,"reply":"zz"}']), async (ctx) => {
    const H = ctx.H;
    const s2 = await ctx.newSession();
    const c = await openCollecting(`${ctx.ws}/?batch=1`);
    const d = await openCollecting(`${ctx.ws}/?batch=1`); // 旁路连接:兼证 focus 帧不广播
    const send = (obj: unknown): void => c.ws.send(typeof obj === 'string' ? obj : JSON.stringify(obj));
    try {
      // 坏帧/未知 kind/非法 focus：静默忽略,连接存活（此后 focus 仍生效即存活证明）
      send('not-json');
      send({ kind: 'bogus', x: 1 });
      send({ kind: 'focus', sessionId: 42 });
      send({ kind: 'focus', sessionId: '' });
      send(null);
      // focus=s2：s2 实时 token 应到达
      await new Promise((r) => setTimeout(r, 150)); // 上行消息处理拍（无 ack 面,拍后提交）
      send({ kind: 'focus', sessionId: s2 });
      await new Promise((r) => setTimeout(r, 150));
      await ctx.post('s2 第一跑', s2);
      await waitFor(() => eventFramesOf(c.frames).some((f) => f.sessionId === s2 && f.e.type === 'done'), 10_000);
      await waitForAsync(() => sessionIdle(ctx.http, H, s2), 10_000);
      assert.equal(tokensOf(c.frames, s2).map((f) => f.e.text ?? '').join(''), 'zz', 'focus=s2 时 s2 token 到达');

      // focus 切回 s1：s2 再跑——token 不再到达,done 仍必达
      const marker = tokensOf(c.frames, s2).length;
      send({ kind: 'focus', sessionId: ctx.sid });
      await new Promise((r) => setTimeout(r, 150));
      await ctx.post('s2 第二跑', s2);
      await waitFor(() => eventFramesOf(c.frames).filter((f) => f.sessionId === s2 && f.e.type === 'done').length >= 2, 10_000);
      await waitForAsync(() => sessionIdle(ctx.http, H, s2), 10_000);
      assert.equal(tokensOf(c.frames, s2).length, marker, 'focus 切走后 s2 新增 token 零下发');

      // focus=s1 + sideIds=[s2]：s2 token 恢复下发
      send({ kind: 'focus', sessionId: ctx.sid, sideIds: [s2] });
      await new Promise((r) => setTimeout(r, 150));
      await ctx.post('s2 第三跑', s2);
      await waitFor(() => tokensOf(c.frames, s2).length > marker, 10_000);
      // focus 控制帧本身永不广播：旁路连接全帧无 kind:'focus'
      assert.ok(d.frames.every((f) => f.kind !== 'focus'), 'focus 帧不出现在任何连接下行面');
      assert.ok(eventFramesOf(d.frames).some((f) => f.sessionId === s2 && f.e.type === 'done'), '旁路连接照常收全量事件（未声明 focus 兼容）');
    } finally {
      c.ws.close();
      d.ws.close();
    }
  });
});

/* ─── ⑨ 挂起帧不受 focus 过滤 ───────────────────────────────────────────────── */

test('⑨ focus 声明连接照收他会话 approval 挂起帧（挂起必达,审批徽标实时）', async () => {
  await withWsDaemon(
    (out) =>
      new ScriptedAdapter([
        JSON.stringify({ tool: 'write', input: { path: path.join(out, 'focus-approval.txt'), content: 'hello-focus' } }),
        '{"done":true,"reply":"written"}',
      ]),
    async (ctx) => {
      const sid2 = ctx.acceptEdits();
      const a = await openCollecting(`${ctx.ws}/?batch=1&focus=${encodeURIComponent(ctx.sid)}`);
      try {
        await ctx.post('s2 写文件', sid2);
        await waitFor(() => a.frames.some((f) => f.kind === 'approval'), 10_000);
        const ap = a.frames.find((f) => f.kind === 'approval') as { kind: 'approval'; sessionId: string; pid: string };
        assert.equal(ap.sessionId, sid2, '非 focus 会话 approval 挂起帧照达（顶层直发,不入窗不过滤）');
        // 回执放行收尾,防悬挂 run 泄漏
        const r = await fetch(`${ctx.http}/approval/${ap.pid}`, { method: 'POST', headers: ctx.H, body: JSON.stringify({ decision: 'allow' }) });
        assert.equal(r.status, 200);
        await waitForAsync(() => sessionIdle(ctx.http, ctx.H, sid2), 10_000);
      } finally {
        a.ws.close();
      }
    },
  );
});
