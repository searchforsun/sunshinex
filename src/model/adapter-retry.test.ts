import { test } from 'node:test';
import assert from 'node:assert/strict';
import { OpenAIAdapter, type UsageHooks } from './adapter';
import { MAX_REQUEST_RETRIES, type ModelRetryInfo } from './retry';

/** 模型请求自动重连（对标 Claude Code / OpenAI SDK）：瞬时网络错、408/409/425、429 限流、5xx/529
 *  指数退避重连最多 10 次（不含初次）；fatal 4xx、429 配额/余额耗尽、本端超时与外部中断直抛。
 *  判别力锚——换回无重试或旧 3 次上限时，「错两次再成功」「429 后成功」「5xx 恰 11 次」即红；
 *  换回盲重试 429 时，insufficient_quota 直抛用例即红。retryDelayMs=0 旋钮使退避零负担。
 *  全局 fetch 以可编程桩置换（save/restore 对称复原）。 */

type FetchStub = (url: string | URL, init?: RequestInit) => Promise<Response> | Response;

function withFetchStub(stub: FetchStub): () => void {
  const prev = globalThis.fetch;
  globalThis.fetch = stub as typeof fetch;
  return () => {
    globalThis.fetch = prev;
  };
}

function chatResponse(content: string): Response {
  return new Response(
    JSON.stringify({ choices: [{ message: { role: 'assistant', content }, finish_reason: 'stop' }] }),
    { status: 200, headers: { 'content-type': 'application/json' } },
  );
}

const CFG = { provider: 'openai' as const, baseURL: 'https://mock/v1', apiKey: 'k', model: 'm', retryDelayMs: 0 };
const REQ = { messages: [{ role: 'user' as const, content: 'hi' }] };

test('网络错两次后成功——重连到位并逐次回调计数，恢复后回调 null 清指示', async () => {
  let calls = 0;
  const restore = withFetchStub(() => {
    calls += 1;
    if (calls <= 2) throw Object.assign(new Error('socket hang up'), { code: 'ECONNRESET' });
    return chatResponse('ok');
  });
  const events: Array<ModelRetryInfo | null> = [];
  const hooks: UsageHooks = { onRetry: (info) => events.push(info) };
  try {
    const r = await new OpenAIAdapter(CFG).chat(REQ, hooks);
    assert.equal(r.content, 'ok');
    assert.equal(calls, 3, '初次+两次重连');
    assert.equal(events.length, 3, '两次重连计数 + 一次恢复清除');
    assert.equal(events[0]?.attempt, 1);
    assert.equal(events[0]?.max, MAX_REQUEST_RETRIES);
    assert.match(events[0]?.reason ?? '', /network ECONNRESET/);
    assert.equal(events[1]?.attempt, 2);
    assert.equal(events[2], null, '恢复正常后清除重连指示');
  } finally {
    restore();
  }
});

test('429 限流一次后成功重试；401 fatal 不重试直抛；402 余额不足不重试', async () => {
  let calls = 0;
  const restore = withFetchStub(() => {
    calls += 1;
    return calls === 1 ? new Response('rate limited', { status: 429 }) : chatResponse('ok');
  });
  try {
    const r = await new OpenAIAdapter(CFG).chat(REQ);
    assert.equal(r.content, 'ok');
    assert.equal(calls, 2);
  } finally {
    restore();
  }
  let fatalCalls = 0;
  const restore2 = withFetchStub(() => {
    fatalCalls += 1;
    return new Response('unauthorized', { status: 401 });
  });
  try {
    await assert.rejects(() => new OpenAIAdapter(CFG).chat(REQ), /401/);
    assert.equal(fatalCalls, 1, 'fatal 4xx 不重试');
  } finally {
    restore2();
  }
  let balanceCalls = 0;
  const retried: Array<ModelRetryInfo | null> = [];
  const restore3 = withFetchStub(() => {
    balanceCalls += 1;
    return new Response(
      '{"error":{"message":"Insufficient Balance (request_id: a71f5312)","type":"insufficient_balance_error","param":null,"code":"insufficient_balance_error"}}',
      { status: 402, headers: { 'content-type': 'application/json' } },
    );
  });
  try {
    await assert.rejects(() => new OpenAIAdapter(CFG).chat(REQ, { onRetry: (info) => retried.push(info) }), /402.*insufficient_balance_error/);
    assert.equal(balanceCalls, 1, '402 余额不足直报错');
    assert.equal(retried.length, 0, '不显示重连计数');
  } finally {
    restore3();
  }
});

test('429 insufficient_quota 与 400 上下文超长直抛（不盲重试）', async () => {
  let quotaCalls = 0;
  const restore = withFetchStub(() => {
    quotaCalls += 1;
    return new Response('{"error":{"message":"You exceeded your current quota","type":"insufficient_quota","code":"insufficient_quota"}}', { status: 429 });
  });
  try {
    await assert.rejects(() => new OpenAIAdapter(CFG).chat(REQ), /429/);
    assert.equal(quotaCalls, 1, '配额耗尽 429 不重试');
  } finally {
    restore();
  }
  let overflowCalls = 0;
  const restore2 = withFetchStub(() => {
    overflowCalls += 1;
    return new Response('{"error":{"message":"This model\'s maximum context length is 128000 tokens"}}', { status: 400 });
  });
  try {
    await assert.rejects(() => new OpenAIAdapter(CFG).chat(REQ), /400/);
    assert.equal(overflowCalls, 1, '400 上下文超长交 reactor 反应式压缩，不在此重试');
  } finally {
    restore2();
  }
});

test('5xx/529 连续超上限——重连 10 次后如实抛最终状态（初次+10=11 次请求）', async () => {
  let calls = 0;
  const restore = withFetchStub(() => {
    calls += 1;
    return new Response('bad gateway', { status: 502 });
  });
  const events: Array<ModelRetryInfo | null> = [];
  try {
    await assert.rejects(() => new OpenAIAdapter(CFG).chat(REQ, { onRetry: (info) => events.push(info) }), /502/);
    assert.equal(calls, MAX_REQUEST_RETRIES + 1, '初次+10 次重连上限');
    assert.equal(events.filter((x) => x !== null).length, MAX_REQUEST_RETRIES, '10 次重连逐次计数');
    assert.equal(events.filter((x) => x !== null).at(-1)?.attempt, MAX_REQUEST_RETRIES);
  } finally {
    restore();
  }
  let overloadedCalls = 0;
  const restore2 = withFetchStub(() => {
    overloadedCalls += 1;
    return overloadedCalls === 1 ? new Response('overloaded', { status: 529 }) : chatResponse('ok');
  });
  try {
    const r = await new OpenAIAdapter(CFG).chat(REQ);
    assert.equal(r.content, 'ok');
    assert.equal(overloadedCalls, 2, '529 过载重连后可恢复');
  } finally {
    restore2();
  }
});

test('退避等待可被外部中断即刻取消（不睡满退避窗）', async () => {
  const ctrl = new AbortController();
  const restore = withFetchStub(() => {
    throw Object.assign(new Error('socket hang up'), { code: 'ECONNRESET' });
  });
  try {
    const started = Date.now();
    await assert.rejects(
      () => new OpenAIAdapter({ ...CFG, retryDelayMs: 60_000 }).chat(
        { messages: REQ.messages, signal: ctrl.signal },
        { onRetry: (info) => { if (info !== null) ctrl.abort(); } },
      ),
      /Task interrupted/,
    );
    assert.ok(Date.now() - started < 2000, '中断后立即退出退避等待');
  } finally {
    restore();
  }
});
