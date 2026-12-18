import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { SessionRuntime } from './session';
import { runCommand } from './session-commands';
import type { DaemonFrame } from './daemon-wire';
import type { ModelAdapter } from '../model/adapter';
import type { ChatRequest, ChatResult, SessionEvent } from '../types';

/** 提交前置自动压缩（GUI 气泡→流光压缩中→完成→处理消息）与系统命令零压缩面 */

async function waitFor(pred: () => boolean, timeoutMs = 8000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!pred()) {
    if (Date.now() > deadline) throw new Error('waitFor 超时');
    await new Promise((r) => setTimeout(r, 10));
  }
}

function recorder(): { model: ModelAdapter; calls: ChatRequest[] } {
  const calls: ChatRequest[] = [];
  const model: ModelAdapter = {
    provider: 'recorder',
    async chat(req: ChatRequest): Promise<ChatResult> {
      calls.push(req);
      return { finish: 'stop', content: 'ok', toolCalls: [] };
    },
  };
  return { model, calls };
}

async function withSession(windowTokens: string, fn: (ctx: { session: SessionRuntime; frames: DaemonFrame[]; tmp: string; calls: ChatRequest[] }) => Promise<void>): Promise<void> {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sunshinex-session-compact-'));
  const prevData = process.env.SUNSHINEX_DATA_DIR;
  const prevWindow = process.env.SUNSHINEX_CONTEXT_WINDOW;
  const prevThreshold = process.env.SUNSHINEX_COMPACTION_THRESHOLD;
  process.env.SUNSHINEX_DATA_DIR = path.join(tmp, 'data');
  process.env.SUNSHINEX_CONTEXT_WINDOW = windowTokens;
  process.env.SUNSHINEX_COMPACTION_THRESHOLD = '80';
  const { model, calls } = recorder();
  const frames: DaemonFrame[] = [];
  let seq = 0;
  const session = new SessionRuntime({
    id: 's1',
    root: tmp,
    model,
    nextSeq: () => {
      seq += 1;
      return seq;
    },
    broadcast: (f) => frames.push(f),
    mintPid: () => `pt${seq}`,
  });
  try {
    await fn({ session, frames, tmp, calls });
  } finally {
    await session.teardown();
    if (prevData === undefined) delete process.env.SUNSHINEX_DATA_DIR;
    else process.env.SUNSHINEX_DATA_DIR = prevData;
    if (prevWindow === undefined) delete process.env.SUNSHINEX_CONTEXT_WINDOW;
    else process.env.SUNSHINEX_CONTEXT_WINDOW = prevWindow;
    if (prevThreshold === undefined) delete process.env.SUNSHINEX_COMPACTION_THRESHOLD;
    else process.env.SUNSHINEX_COMPACTION_THRESHOLD = prevThreshold;
    try {
      fs.rmSync(tmp, { recursive: true, force: true });
    } catch {
      // win32 收口目录偶发锁，不挡断言
    }
  }
}

function eventsOf(frames: DaemonFrame[]): SessionEvent[] {
  return frames.filter((f): f is Extract<DaemonFrame, { kind: 'event' }> => f.kind === 'event').map((f) => f.e);
}

test('用户消息达阈值：先广播 /compact 压缩中指示 → 压缩完成 → 用户气泡 → 再处理用户消息', async () => {
  await withSession('20000', async ({ session, frames, calls }) => {
    const ctx = session.runtime.harness.context;
    ctx.appendChain([{ action: 'note', observation: 'x'.repeat(70000) }]); // ≈17.5k tokens > 80%×20k 线
    assert.deepEqual(session.submit('处理后任务'), { ok: true, compacting: true });
    assert.equal(session.status(), 'running', '压缩阶段即持 run 锁');
    await waitFor(() => session.status() === 'idle');

    const events = eventsOf(frames);
    const callIdx = events.findIndex((e) => e.type === 'tool-call' && e.text === '/compact');
    assert.ok(callIdx >= 0, '广播 /compact 压缩中指示（GUI 流光行数据源）');
    const callId = events[callIdx]!.payload?.callId;
    assert.equal(typeof callId, 'string');
    assert.equal(events[callIdx]!.payload?.status, 'pending');
    const resultIdx = events.findIndex((e, i) => i > callIdx && e.type === 'tool-result' && e.payload?.callId === callId);
    assert.ok(resultIdx > callIdx, '压缩结果行配对收口');
    assert.equal(events[resultIdx]!.payload?.ok, true);
    assert.match(events[resultIdx]!.text ?? '', /^Context compacted \(ctx \d+ → \d+ tokens\)$/);
    const userIdx = events.findIndex((e, i) => i > resultIdx && e.type === 'user' && e.text === '处理后任务');
    assert.ok(userIdx > resultIdx, '压缩完成后才广播用户气泡帧');
    const modelIdx = events.findIndex((e) => e.type === 'model-start');
    assert.ok(modelIdx > userIdx, '用户气泡与压缩完成后才处理消息（model-start）');

    const msgs = session.snapshotResponse().messages;
    const msgUserIdx = msgs.findIndex((m) => m.kind === 'user' && m.md === '处理后任务');
    const cmdIdx = msgs.findIndex((m) => m.kind === 'tool' && m.name === '/compact');
    assert.ok(cmdIdx >= 0 && msgUserIdx > cmdIdx, '转录序：压缩指示行 → 用户气泡');
    assert.ok(ctx.assemble().some((i) => i.content.startsWith('[Compacted summary')), '旧链已被压缩块代表');
    assert.ok(ctx.chainView().some((s) => s.action === 'task' && s.observation === '处理后任务'), '新用户指令行压缩后入链（不被摘要吞）');
    const prompt = JSON.stringify(calls.map((c) => c.messages));
    assert.ok(prompt.includes('处理后任务'), '模型实际处理的是压缩完成后的用户消息');
    assert.ok(prompt.includes('[Compacted summary'), '模型看到压缩块');
  });
});

test('未达阈值：直接处理用户消息，不广播压缩指示', async () => {
  await withSession('20000', async ({ session, frames }) => {
    assert.deepEqual(session.submit('小任务'), { ok: true });
    await waitFor(() => session.status() === 'idle');
    const events = eventsOf(frames);
    assert.equal(events.some((e) => e.type === 'tool-call' && e.text === '/compact'), false, '未超阈值零压缩指示');
    assert.equal(events.some((e) => e.type === 'user'), false, '普通 HTTP 提交不广播 user 帧（GUI 本地回显契约）');
    assert.equal(session.runtime.harness.context.compactedView().length, 0);
    const call = events.find((e) => e.type === 'model-start');
    assert.ok(call !== undefined);
  });
});

test('系统命令 /status 不涉及上下文：达阈值也不触发自动压缩', async () => {
  await withSession('20000', async ({ session, frames }) => {
    const ctx = session.runtime.harness.context;
    ctx.appendChain([{ action: 'note', observation: 'y'.repeat(70000) }]);
    const before = ctx.chainView().length;
    const r = await runCommand(session, '/status');
    assert.equal(r, 'ok');
    const events = eventsOf(frames);
    assert.equal(events.some((e) => e.type === 'tool-call' && e.text === '/compact'), false, '系统命令零自动压缩指示');
    assert.equal(ctx.chainView().length, before, '上下文链未折叠');
    assert.equal(ctx.compactedView().length, 0, '未生成压缩块');
    assert.equal(session.status(), 'idle');
  });
});

test('主动 /compact：用户气泡后先广播压缩中指示，完成回执后 idle', async () => {
  await withSession('20000', async ({ session, frames }) => {
    const ctx = session.runtime.harness.context;
    ctx.appendChain([{ action: 'note', observation: 'z'.repeat(12000) }]);
    const pending = runCommand(session, '/compact');
    const syncEvents = eventsOf(frames);
    assert.ok(syncEvents.some((e) => e.type === 'tool-call' && e.text === '/compact' && e.payload?.status === 'pending'), 'await 前先广播压缩中指示');
    assert.equal(await pending, 'ok');
    const events = eventsOf(frames);
    const result = events.find((e) => e.type === 'tool-result' && typeof e.payload?.callId === 'string' && /^Compressed: \d+ summary chunks re-injected/.test(e.text ?? ''));
    assert.ok(result !== undefined, '压缩完成回执');
    assert.ok(ctx.chainView().length === 0, '主动 /compact 折链');
  });
});
