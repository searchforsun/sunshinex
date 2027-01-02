import { test } from 'node:test';
import assert from 'node:assert/strict';
import { resolveProfile } from './wire-profile';
import type { EncodeInput } from './wire-profile';
import type { ChatMessage } from '../types';

const profile = resolveProfile('anthropic');
const enc = (messages: ChatMessage[], extra: Partial<EncodeInput> = {}): Record<string, unknown> =>
  profile.encodeBody({ messages, model: 'claude-x', stream: false, ...extra } as EncodeInput);

test('requestTarget: /v1/messages + x-api-key + anthropic-version', () => {
  const t = profile.requestTarget('https://api.anthropic.com/', 'sk-ant', 'claude-x', false);
  assert.equal(t.url, 'https://api.anthropic.com/v1/messages');
  assert.deepEqual(t.headers, { 'x-api-key': 'sk-ant', 'anthropic-version': '2023-06-01' });
});

test('encodeBody: system 提取顶层块数组带缓存断点①；严格交替与 tool_result 归并', () => {
  const messages: ChatMessage[] = [
    { role: 'system', content: 'be brief' },
    { role: 'user', content: 'hi' },
    { role: 'assistant', content: null, toolCalls: [{ id: 't1', name: 'get', argsJson: '{"q":1}' }] },
    { role: 'tool', content: 'r1', toolCallId: 't1' },
    { role: 'tool', content: 'r2', toolCallId: 't2' }, // 并连 tool 归并进同一 user 消息
  ];
  const body = enc(messages);
  assert.deepEqual(body['system'], [{ type: 'text', text: 'be brief', cache_control: { type: 'ephemeral' } }]);
  const msgs = body['messages'] as Array<{ role: string; content: Array<Record<string, unknown>> }>;
  assert.deepEqual(msgs.map((m) => m.role), ['user', 'assistant', 'user']); // 两 tool 合一 user
  assert.deepEqual(msgs[1]['content'], [{ type: 'tool_use', id: 't1', name: 'get', input: { q: 1 } }]);
  assert.deepEqual(msgs[2]['content'], [
    { type: 'tool_result', tool_use_id: 't1', content: 'r1' },
    { type: 'tool_result', tool_use_id: 't2', content: 'r2' },
  ]);
});

test('encodeBody: tools 形态 + 末项缓存断点②；无 tools 零键', () => {
  const tools = [{ type: 'function' as const, function: { name: 'f', description: 'd', parameters: { type: 'object' as const, properties: {} } } }];
  const withTools = enc([{ role: 'user', content: 'u' }], { tools }) as { tools: Array<Record<string, unknown>> };
  assert.deepEqual(withTools['tools'][0]['cache_control'], { type: 'ephemeral' });
  assert.deepEqual(withTools['tools'][0]['input_schema'], { type: 'object', properties: {} });
  const noTools = enc([{ role: 'user', content: 'u' }]);
  assert.equal('tools' in noTools, false);
});

test('encodeBody: thinking 置首回传仅当 reasoning+签名双在场；无签名思考确定性不回传', () => {
  const withSig = enc([
    { role: 'user', content: 'q' },
    { role: 'assistant', content: '', reasoning: 'r', reasoningSignature: 'sigX', toolCalls: [{ id: 't', name: 'f', argsJson: '{}' }] },
    { role: 'tool', content: 'ok', toolCallId: 't' },
  ]);
  const msgs = withSig['messages'] as Array<{ content: Array<Record<string, unknown>> }>;
  assert.deepEqual(msgs[1]['content'][0], { type: 'thinking', thinking: 'r', signature: 'sigX' });
  assert.equal((msgs[1]['content'][1] as Record<string, unknown>)['type'], 'tool_use');
  const noSig = enc([{ role: 'user', content: 'q' }, { role: 'assistant', content: 'a', reasoning: 'r' }]);
  const blocks = (noSig['messages'] as Array<{ content: Array<Record<string, unknown>> }>)[1]['content'];
  assert.deepEqual(blocks, [{ type: 'text', text: 'a' }]);
});

test('encodeBody: effort 映射表全档 + max_tokens 约束 max(cfg, budget+1024)；none 不发 thinking', () => {
  const budgets: Record<string, number> = { minimal: 1024, low: 2048, medium: 8192, high: 16384, xhigh: 32768, max: 60000 };
  for (const [e, budget] of Object.entries(budgets)) {
    const body = enc([{ role: 'user', content: 'u' }], { effort: e as never });
    assert.deepEqual(body['thinking'], { type: 'enabled', budget_tokens: budget });
    assert.equal(body['max_tokens'], Math.max(16384, budget + 1024));
  }
  const none = enc([{ role: 'user', content: 'u' }], { effort: 'none' });
  assert.equal('thinking' in none, false);
  assert.equal(none['max_tokens'], 16384);
  const raised = enc([{ role: 'user', content: 'u' }], { effort: 'max', maxOutputTokens: 1000 });
  assert.equal(raised['max_tokens'], 61024);
  const cfgWins = enc([{ role: 'user', content: 'u' }], { maxOutputTokens: 32000 });
  assert.equal(cfgWins['max_tokens'], 32000);
});

test('encodeBody: user images → base64 source 块（dataURL 解析）；字节稳定（两次编码逐字节同）', () => {
  const png = 'data:image/png;base64,aGVsbG8=';
  const messages: ChatMessage[] = [{ role: 'user', content: 'see', images: [png] }];
  const b1 = JSON.stringify(enc(messages));
  assert.equal(b1, JSON.stringify(enc(messages)));
  const msgs = enc(messages)['messages'] as Array<{ content: Array<Record<string, unknown>> }>;
  assert.deepEqual(msgs[0]['content'], [
    { type: 'text', text: 'see' },
    { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'aGVsbG8=' } },
  ]);
});

test('parseResponse: 块聚合 text/thinking/tool_use；stop_reason tool_use → tool_calls；签名随轮聚合', () => {
  const r = profile.parseResponse({
    content: [
      { type: 'thinking', thinking: 'r1', signature: 's1' },
      { type: 'text', text: 'hello' },
      { type: 'tool_use', id: 't9', name: 'f', input: { a: 2 } },
    ],
    stop_reason: 'tool_use',
  });
  assert.deepEqual(r, { finish: 'tool_calls', content: 'hello', toolCalls: [{ id: 't9', name: 'f', argsJson: '{"a":2}' }], reasoning: 'r1', reasoningSignature: 's1' });
  const stop = profile.parseResponse({ content: [{ type: 'text', text: 'done' }], stop_reason: 'end_turn' });
  assert.deepEqual(stop, { finish: 'stop', content: 'done', toolCalls: [] });
});

test('openStreamParser: 五事件全钉 + usage 跨帧装配（message_start 输入 × message_delta 输出）；未知事件忽略', () => {
  const parser = profile.openStreamParser();
  const d1 = parser.parse('event: message_start\ndata: {"type":"message_start","message":{"usage":{"input_tokens":100,"cache_read_input_tokens":20}}}');
  const d2 = parser.parse('event: content_block_start\ndata: {"type":"content_block_start","index":1,"content_block":{"type":"tool_use","id":"t1","name":"f"}}');
  const d3 = parser.parse([
    'data: {"type":"content_block_delta","index":0,"delta":{"type":"thinking_delta","thinking":"th"}}',
    'data: {"type":"content_block_delta","index":0,"delta":{"type":"signature_delta","signature":"sig"}}',
    'data: {"type":"content_block_delta","index":1,"delta":{"type":"input_json_delta","partial_json":"{\\"a\\":"}}',
    'data: {"type":"ping"}',
  ].join('\n'));
  const d4 = parser.parse('event: message_delta\ndata: {"type":"message_delta","delta":{"stop_reason":"tool_use"},"usage":{"output_tokens":50}}');
  assert.deepEqual(d1, []);
  assert.deepEqual(d2, [{ kind: 'tool', index: 1, id: 't1', name: 'f' }]);
  assert.deepEqual(d3, [
    { kind: 'reasoning', text: 'th' },
    { kind: 'reasoning', text: '', signatureDelta: 'sig' },
    { kind: 'tool', index: 1, argsDelta: '{"a":' },
  ]);
  assert.deepEqual(d4, [
    { kind: 'finish', toolCalls: true },
    { kind: 'usage', usage: { usage: 150, prompt: 100, cache: 20, completion: 50 } },
  ]);
});

test('extractUsage: input/output/cache_read 量纲', () => {
  assert.deepEqual(profile.extractUsage({ usage: { input_tokens: 10, output_tokens: 4, cache_read_input_tokens: 6 } }), { usage: 14, prompt: 10, cache: 6, completion: 4 });
});

test('isUnsupportedEffortError: 400 点名 thinking/budget_tokens', () => {
  assert.equal(profile.isUnsupportedEffortError(new Error('Anthropic request failed: 400 thinking is not supported')), true);
  assert.equal(profile.isUnsupportedEffortError(new Error('Anthropic request failed: 400 budget_tokens exceeds maximum')), true);
  assert.equal(profile.isUnsupportedEffortError(new Error('Anthropic request failed: 401 auth')), false);
});

/* ---------- 适配器级往返：HttpChatAdapter + anthropic profile 全链（fetch stub） ---------- */

test('HttpChatAdapter+anthropic: chat 全链（fetch stub）——请求体协议形 + 响应解析 + usage 钩子', async () => {
  const calls: Array<{ url: string; init: RequestInit }> = [];
  const original = globalThis.fetch;
  globalThis.fetch = (async (url: string | URL, init?: RequestInit) => {
    calls.push({ url: String(url), init: init ?? {} });
    return new Response(JSON.stringify({ content: [{ type: 'text', text: 'ok' }], stop_reason: 'end_turn', usage: { input_tokens: 11, output_tokens: 3, cache_read_input_tokens: 7 } }), { status: 200 });
  }) as typeof fetch;
  try {
    const { HttpChatAdapter } = await import('./transport');
    const adapter = new HttpChatAdapter({ provider: 'openai', protocol: 'anthropic', apiKey: 'k', model: 'claude-x', baseURL: 'https://api.anthropic.com' }, resolveProfile('anthropic'));
    let usage = 0; let prompt = 0; let cache = 0; let completion = 0;
    const r = await adapter.chat(
      { messages: [{ role: 'system', content: 's' }, { role: 'user', content: 'hi' }] },
      { onUsage: (n) => { usage = n; }, onPrompt: (n) => { prompt = n; }, onCache: (n) => { cache = n; }, onCompletion: (n) => { completion = n; } },
    );
    assert.equal(r.content, 'ok');
    assert.deepEqual([usage, prompt, cache, completion], [14, 11, 7, 3]);
    const sent = JSON.parse(String(calls[0].init.body)) as Record<string, unknown>;
    assert.equal(calls[0].url, 'https://api.anthropic.com/v1/messages');
    assert.deepEqual((calls[0].init.headers as Record<string, string>)['anthropic-version'], '2023-06-01');
    assert.deepEqual(sent['system'], [{ type: 'text', text: 's', cache_control: { type: 'ephemeral' } }]);
  } finally {
    globalThis.fetch = original;
  }
});

test('HttpChatAdapter+anthropic: chatStream 全链——thinking 签名聚合进 reasoningSignature；tool 分片拼装', async () => {
  const sse = [
    'event: message_start\ndata: {"type":"message_start","message":{"usage":{"input_tokens":10}}}\n\n',
    'event: content_block_start\ndata: {"type":"content_block_start","index":1,"content_block":{"type":"tool_use","id":"t1","name":"f"}}\n\n',
    'data: {"type":"content_block_delta","index":0,"delta":{"type":"thinking_delta","thinking":"th"}}\n\n',
    'data: {"type":"content_block_delta","index":0,"delta":{"type":"signature_delta","signature":"sg"}}\n\n',
    'data: {"type":"content_block_delta","index":1,"delta":{"type":"input_json_delta","partial_json":"{\\"a\\":1}"}}\n\n',
    'event: message_delta\ndata: {"type":"message_delta","delta":{"stop_reason":"tool_use"},"usage":{"output_tokens":5}}\n\n',
  ].join('');
  const original = globalThis.fetch;
  globalThis.fetch = (async () => new Response(new ReadableStream({
    start(c) { c.enqueue(new TextEncoder().encode(sse)); c.close(); },
  }))) as typeof fetch;
  try {
    const { HttpChatAdapter } = await import('./transport');
    const adapter = new HttpChatAdapter({ provider: 'openai', protocol: 'anthropic', apiKey: 'k', model: 'claude-x', baseURL: 'https://api.anthropic.com' }, resolveProfile('anthropic'));
    const reasoning: string[] = [];
    const r = await adapter.chatStream({ messages: [{ role: 'user', content: 'hi' }] }, () => {}, { onReasoning: (t) => { reasoning.push(t); } });
    assert.equal(r.finish, 'tool_calls');
    assert.equal(r.reasoning, 'th');
    assert.equal(r.reasoningSignature, 'sg');
    assert.deepEqual(r.toolCalls, [{ id: 't1', name: 'f', argsJson: '{"a":1}' }]);
    assert.equal(reasoning.join(''), 'th');
  } finally {
    globalThis.fetch = original;
  }
});
