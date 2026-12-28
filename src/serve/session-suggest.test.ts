import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { handleSessionSuggest } from './session-handlers';
import type { SessionHandlerIo } from './session-handlers';
import { buildSuggestionMessages, cleanSuggestionText, SUGGESTION_PROMPT } from './session-suggest';
import type { ChatRequest, ChatResult } from '../types';
import type { KernelEntry } from '../session/entry';
import type { SessionRuntime } from './session';

class ResStub extends EventEmitter {
  writableEnded = false;
  headersSent = false;
  status = 0;
  headers: Record<string, string> = {};
  chunks: string[] = [];
  writeHead(status: number, headers?: Record<string, string>): this {
    this.status = status;
    this.headers = headers ?? {};
    this.headersSent = true;
    return this;
  }
  flushHeaders(): void {}
  write(chunk: string): boolean {
    this.chunks.push(String(chunk));
    return true;
  }
  end(): this {
    this.writableEnded = true;
    return this;
  }
  lines(): Array<Record<string, unknown>> {
    return this.chunks.join('').split('\n').filter((l) => l.trim() !== '').map((l) => JSON.parse(l) as Record<string, unknown>);
  }
}

function entry(kind: KernelEntry['kind'], md: string, seq: number): KernelEntry {
  return { seq, ts: seq, kind, md };
}

function makeSession(messages: KernelEntry[]): SessionRuntime {
  return {
    id: 's1',
    snapshotResponse: () => ({ messages }),
  } as unknown as SessionRuntime;
}

function makeIo(opts: {
  model: SessionHandlerIo['model'];
  messages?: KernelEntry[];
}): { io: SessionHandlerIo; sent: Array<{ status: number; body: object }> } {
  const sent: Array<{ status: number; body: object }> = [];
  const io = {
    send: (_res: unknown, status: number, body: object) => {
      sent.push({ status, body });
    },
    sessionFor: () => makeSession(opts.messages ?? []),
    model: opts.model,
  } as unknown as SessionHandlerIo;
  return { io, sent };
}

test('buildSuggestionMessages: 取近期 user/assistant 文本并保持上下文提示英文单语', () => {
  const entries: KernelEntry[] = [
    entry('user', '帮我检查认证模块', 1),
    entry('thinking', '先看代码', 2),
    entry('assistant', '认证模块使用 JWT 校验。', 3),
    entry('tool', '', 4),
    entry('user', '把过期时间改为 2 小时', 5),
    entry('assistant', '已修改，测试通过。', 6),
  ];
  const messages = buildSuggestionMessages(entries);
  assert.ok(messages !== null);
  assert.equal(messages.length, 1);
  assert.equal(messages[0]!.role, 'user');
  assert.ok(messages[0]!.content.includes(SUGGESTION_PROMPT));
  assert.ok(messages[0]!.content.includes('User: 帮我检查认证模块'));
  assert.ok(messages[0]!.content.includes('Assistant: 已修改，测试通过。'));
  assert.ok(!messages[0]!.content.includes('thinking'));
  assert.equal(buildSuggestionMessages([entry('notice', 'only notice', 1)]), null);
});

test('cleanSuggestionText: 去引号/多行折叠/截长', () => {
  assert.equal(cleanSuggestionText('  "继续完善测试并运行一遍"  '), '继续完善测试并运行一遍');
  assert.equal(cleanSuggestionText('第一行\n第二行'), '第一行 第二行');
  assert.equal(cleanSuggestionText('「下一步」'), '下一步');
  assert.equal(cleanSuggestionText(''), '');
});

test('handleSessionSuggest: 流式 NDJSON 输出上下文建议并收终稿', async () => {
  let seen: ChatRequest | null = null;
  const model: SessionHandlerIo['model'] = {
    provider: 'test',
    capabilities: { chat: true },
    async chat(): Promise<ChatResult> {
      throw new Error('should not call non-stream chat');
    },
    async chatStream(req, onDelta): Promise<ChatResult> {
      seen = req;
      onDelta('继续');
      onDelta('运行测试');
      return { finish: 'stop', content: '继续运行测试', toolCalls: [] };
    },
  };
  const { io, sent } = makeIo({
    model,
    messages: [entry('user', '修一下登录问题', 1), entry('assistant', '已修复登录校验。', 2)],
  });
  const res = new ResStub();
  await handleSessionSuggest(io, {} as never, res as never, 's1');
  assert.equal(sent.length, 0);
  assert.equal(res.status, 200);
  assert.equal(res.headers['content-type'], 'application/x-ndjson; charset=utf-8');
  assert.equal(res.headers['x-accel-buffering'], 'no');
  assert.deepEqual(res.lines(), [
    { delta: '继续' },
    { delta: '运行测试' },
    { done: true, text: '继续运行测试' },
  ]);
  assert.equal(res.writableEnded, true);
  const seenReq = seen as unknown as ChatRequest | null;
  assert.ok(seenReq !== null);
  const content = seenReq.messages[0]!.content ?? '';
  assert.ok(content.includes('User: 修一下登录问题'));
  assert.ok(content.includes('Assistant: 已修复登录校验。'));
  assert.ok(seenReq.signal instanceof AbortSignal);
});

test('handleSessionSuggest: 模型未接线 503 降级（不写流）', async () => {
  const model: SessionHandlerIo['model'] = {
    provider: 'stub',
    async chat(): Promise<ChatResult> {
      return { finish: 'stop', content: 'x', toolCalls: [] };
    },
  };
  const { io, sent } = makeIo({ model, messages: [entry('user', 'hi', 1)] });
  const res = new ResStub();
  await handleSessionSuggest(io, {} as never, res as never, 's1');
  assert.equal(res.chunks.length, 0);
  assert.equal(sent.length, 1);
  assert.equal(sent[0]!.status, 503);
});

test('handleSessionSuggest: chatStream 异常写 error 帧并收流；无上下文返回空 done', async () => {
  const failing: SessionHandlerIo['model'] = {
    provider: 'test',
    capabilities: { chat: true },
    async chat(): Promise<ChatResult> {
      throw new Error('boom');
    },
  };
  const { io } = makeIo({ model: failing, messages: [entry('user', 'a', 1), entry('assistant', 'b', 2)] });
  const res = new ResStub();
  await handleSessionSuggest(io, {} as never, res as never, 's1');
  assert.deepEqual(res.lines(), [{ error: 'boom' }]);
  assert.equal(res.writableEnded, true);

  const { io: io2 } = makeIo({ model: failing, messages: [entry('notice', 'n', 1)] });
  const res2 = new ResStub();
  await handleSessionSuggest(io2, {} as never, res2 as never, 's1');
  assert.deepEqual(res2.lines(), [{ done: true, text: '' }]);
  assert.equal(res2.writableEnded, true);
});

test('POST /session/:id/suggest 路由：鉴权 + 真 daemon NDJSON 流', async () => {
  const fs = await import('node:fs');
  const os = await import('node:os');
  const path = await import('node:path');
  const { GuiDaemon } = await import('./daemon');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sunshinex-suggest-daemon-'));
  const prevData = process.env.SUNSHINEX_DATA_DIR;
  process.env.SUNSHINEX_DATA_DIR = path.join(tmp, 'data');
  const model: SessionHandlerIo['model'] = {
    provider: 'test',
    capabilities: { chat: true },
    async chat(): Promise<ChatResult> {
      return { finish: 'stop', content: '下一步', toolCalls: [] };
    },
    async chatStream(_req, onDelta): Promise<ChatResult> {
      onDelta('下一步');
      return { finish: 'stop', content: '下一步', toolCalls: [] };
    },
  };
  const daemon = new GuiDaemon({ model, staticRoot: path.join(tmp, 'no-gui') });
  const server = await daemon.start({ port: 0, token: 'test-token' });
  try {
    const base = `http://127.0.0.1:${server.port}`;
    const headers = { authorization: 'Bearer test-token', 'content-type': 'application/json' } as Record<string, string>;
    const created = await fetch(`${base}/session/new`, { method: 'POST', headers, body: JSON.stringify({ root: tmp }) });
    assert.equal(created.status, 200);
    const { sessionId } = (await created.json()) as { sessionId: string };
    const sessions = (daemon as unknown as { sessions: Map<string, SessionRuntime> }).sessions;
    sessions.get(sessionId)!.kernelSeed([
      { seq: 1, ts: 1, kind: 'user', md: '帮我处理一下' },
      { seq: 2, ts: 2, kind: 'assistant', md: '已经处理好了。' },
    ]);
    const unauth = await fetch(`${base}/session/${sessionId}/suggest`, { method: 'POST' });
    assert.equal(unauth.status, 401);
    const res = await fetch(`${base}/session/${sessionId}/suggest`, { method: 'POST', headers });
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('content-type'), 'application/x-ndjson; charset=utf-8');
    const lines = (await res.text()).trim().split('\n').map((line) => JSON.parse(line) as Record<string, unknown>);
    assert.deepEqual(lines, [{ delta: '下一步' }, { done: true, text: '下一步' }]);
  } finally {
    await server.close();
    if (prevData === undefined) delete process.env.SUNSHINEX_DATA_DIR;
    else process.env.SUNSHINEX_DATA_DIR = prevData;
    try {
      fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    } catch {
      /* win32 目录锁迟滞 */
    }
  }
});
