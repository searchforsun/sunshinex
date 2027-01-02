import { test } from 'node:test';
import assert from 'node:assert/strict';
import { resolveProfile } from './wire-profile';
import type { EncodeInput } from './wire-profile';
import type { ChatMessage } from '../types';

const profile = resolveProfile('google');
const enc = (messages: ChatMessage[], extra: Partial<EncodeInput> = {}): Record<string, unknown> =>
  profile.encodeBody({ messages, model: 'gemini-x', stream: false, ...extra } as EncodeInput);

test('requestTarget: generateContent / streamGenerateContent?alt=sse + x-goog-api-key', () => {
  const t = profile.requestTarget('https://generativelanguage.googleapis.com/', 'g-key', 'gemini-2.5-flash', false);
  assert.equal(t.url, 'https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent');
  assert.deepEqual(t.headers, { 'x-goog-api-key': 'g-key' });
  const s = profile.requestTarget('https://x', 'k', 'm', true);
  assert.equal(s.url, 'https://x/v1beta/models/m:streamGenerateContent?alt=sse');
});

test('encodeBody: systemInstruction 提取；role 映射 model；functionCall/functionResponse 形态', () => {
  const messages: ChatMessage[] = [
    { role: 'system', content: 'sys' },
    { role: 'user', content: 'q' },
    { role: 'assistant', content: '', toolCalls: [{ id: 'call_0', name: 'get', argsJson: '{"q":1}' }] },
    { role: 'tool', content: 'r', toolCallId: 'call_0' },
  ];
  const body = enc(messages);
  assert.deepEqual(body['systemInstruction'], { parts: [{ text: 'sys' }] });
  const contents = body['contents'] as Array<{ role: string; parts: Array<Record<string, unknown>> }>;
  assert.deepEqual(contents.map((c) => c.role), ['user', 'model', 'user']);
  assert.deepEqual(contents[1]['parts'], [{ functionCall: { name: 'get', args: { q: 1 } } }]);
  assert.deepEqual(contents[2]['parts'], [{ functionResponse: { name: 'get', response: { result: 'r' } } }]); // toolCallId→name 反查
});

test('encodeBody: functionResponse name 反查走紧邻前条 assistant.toolCalls；查无兜底 toolCallId', () => {
  const messages: ChatMessage[] = [
    { role: 'assistant', content: '', toolCalls: [{ id: 'a1', name: 'f1', argsJson: '{}' }, { id: 'a2', name: 'f2', argsJson: '{}' }] },
    { role: 'tool', content: 'x', toolCallId: 'a2' },
    { role: 'tool', content: 'y', toolCallId: 'unknown-id' },
  ];
  const parts = (enc(messages)['contents'] as Array<{ parts: Array<Record<string, unknown>> }>)[1]['parts'];
  assert.equal((parts[0]['functionResponse'] as Record<string, unknown>)['name'], 'f2');
  assert.equal((parts[1]['functionResponse'] as Record<string, unknown>)['name'], 'unknown-id');
});

test('encodeBody: tools functionDeclarations + schema allowlist 剥除（递归 properties/items/anyOf）', () => {
  const tools = [{
    type: 'function' as const,
    function: {
      name: 'f', description: 'd',
      parameters: { type: 'object', properties: { a: { type: 'string', $schema: 'http://x', additionalProperties: false, items: { type: 'string', default: 'z' } } }, required: ['a'], additionalProperties: false },
    },
  }];
  const decl = (enc([{ role: 'user', content: 'u' }], { tools })['tools'] as Array<{ functionDeclarations: Array<{ parameters: Record<string, unknown> }> }>)[0]['functionDeclarations'][0]['parameters'];
  const json = JSON.stringify(decl);
  assert.equal(json.includes('$schema'), false);
  assert.equal(json.includes('additionalProperties'), false);
  assert.equal(json.includes('default'), false);
  assert.deepEqual(decl['required'], ['a']);
});

test('encodeBody: effort 预算表全档（generationConfig.thinkingConfig）+ maxOutputTokens；none 零键', () => {
  const budgets: Record<string, number> = { minimal: 512, low: 1024, medium: 4096, high: 8192, xhigh: 16384, max: 32768 };
  for (const [e, budget] of Object.entries(budgets)) {
    const body = enc([{ role: 'user', content: 'u' }], { effort: e as never });
    assert.deepEqual((body['generationConfig'] as Record<string, unknown>)['thinkingConfig'], { thinkingBudget: budget });
  }
  const withMax = enc([{ role: 'user', content: 'u' }], { maxOutputTokens: 4096 }) as { generationConfig: Record<string, unknown> };
  assert.equal(withMax['generationConfig']['maxOutputTokens'], 4096);
  assert.equal('thinkingConfig' in withMax['generationConfig'], false);
  const plain = enc([{ role: 'user', content: 'u' }]);
  assert.equal('generationConfig' in plain, false);
});

test('encodeBody: images inline_data（dataURL 解析）；thoughtSignature 回传仅双在场；字节稳定', () => {
  const png = 'data:image/jpeg;base64,YWJj';
  const b1 = JSON.stringify(enc([{ role: 'user', content: 'see', images: [png] }]));
  assert.equal(b1, JSON.stringify(enc([{ role: 'user', content: 'see', images: [png] }])));
  const parts = (JSON.parse(b1) as { contents: Array<{ parts: Array<Record<string, unknown>> }> })['contents'][0]['parts'];
  assert.deepEqual(parts, [{ inline_data: { mime_type: 'image/jpeg', data: 'YWJj' } }, { text: 'see' }]);
  const withSig = enc([
    { role: 'user', content: 'q' },
    { role: 'assistant', content: '', reasoning: 'r', reasoningSignature: 'ts', toolCalls: [{ id: 'call_0', name: 'f', argsJson: '{}' }] },
    { role: 'tool', content: 'ok', toolCallId: 'call_0' },
  ]);
  const modelParts = (withSig['contents'] as Array<{ parts: Array<Record<string, unknown>> }>)[1]['parts'];
  assert.deepEqual(modelParts[0], { text: 'r', thought: true, thoughtSignature: 'ts' });
});

test('parseResponse: parts 聚合（thought/functionCall）+ call_N 确定性；finish 由 functionCall 在场判定', () => {
  const r = profile.parseResponse({
    candidates: [{ content: { parts: [{ text: 'th', thought: true, thoughtSignature: 'ts' }, { text: 'ans' }, { functionCall: { name: 'f', args: { a: 1 } } }] }, finishReason: 'STOP' }],
    usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 4, cachedContentTokenCount: 3 },
  });
  assert.deepEqual(r, { finish: 'tool_calls', content: 'ans', toolCalls: [{ id: 'call_0', name: 'f', argsJson: '{"a":1}' }], reasoning: 'th', reasoningSignature: 'ts' });
  assert.deepEqual(profile.parseResponse({ candidates: [{ content: { parts: [{ text: 'hi' }] }, finishReason: 'STOP' }] }), { finish: 'stop', content: 'hi', toolCalls: [] });
});

test('openStreamParser: 流内 call_N 序号跨帧续计；finish.toolCalls 由累计调用判定；usageMetadata 逐帧', () => {
  const parser = profile.openStreamParser();
  const d1 = parser.parse('data: {"candidates":[{"content":{"parts":[{"text":"a"}]}}]}');
  const d2 = parser.parse('data: {"candidates":[{"content":{"parts":[{"functionCall":{"name":"f","args":{}}}]}}]}');
  const d3 = parser.parse('data: {"candidates":[{"content":{"parts":[{"functionCall":{"name":"g","args":{}}}],"role":"model"},"finishReason":"STOP"}],"usageMetadata":{"promptTokenCount":9,"candidatesTokenCount":2,"cachedContentTokenCount":1}}');
  assert.deepEqual(d1, [{ kind: 'text', text: 'a' }]);
  assert.deepEqual(d2, [{ kind: 'tool', index: 0, id: 'call_0', name: 'f', argsDelta: '{}' }]);
  assert.deepEqual(d3, [
    { kind: 'tool', index: 1, id: 'call_1', name: 'g', argsDelta: '{}' },
    { kind: 'finish', toolCalls: true },
    { kind: 'usage', usage: { usage: 11, prompt: 9, cache: 1, completion: 2 } },
  ]);
});

test('extractUsage: usageMetadata 量纲', () => {
  assert.deepEqual(profile.extractUsage({ usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 4, cachedContentTokenCount: 6 } }), { usage: 14, prompt: 10, cache: 6, completion: 4 });
});

/* ---------- 适配器级往返：HttpChatAdapter + google profile 全链（fetch stub） ---------- */

test('HttpChatAdapter+google: chat 全链（fetch stub）——:generateContent 端点 + x-goog-api-key 头 + systemInstruction 请求体', async () => {
  const calls: Array<{ url: string; init: RequestInit }> = [];
  const original = globalThis.fetch;
  globalThis.fetch = (async (url: string | URL, init?: RequestInit) => {
    calls.push({ url: String(url), init: init ?? {} });
    return new Response(JSON.stringify({
      candidates: [{ content: { parts: [{ text: 'ok' }] }, finishReason: 'STOP' }],
      usageMetadata: { promptTokenCount: 11, candidatesTokenCount: 3, cachedContentTokenCount: 7 },
    }), { status: 200 });
  }) as typeof fetch;
  try {
    const { HttpChatAdapter } = await import('./transport');
    const adapter = new HttpChatAdapter({ provider: 'openai', protocol: 'google', apiKey: 'k', model: 'gemini-x', baseURL: 'https://generativelanguage.googleapis.com' }, resolveProfile('google'));
    let usage = 0; let prompt = 0; let cache = 0; let completion = 0;
    const r = await adapter.chat(
      { messages: [{ role: 'system', content: 's' }, { role: 'user', content: 'hi' }] },
      { onUsage: (n) => { usage = n; }, onPrompt: (n) => { prompt = n; }, onCache: (n) => { cache = n; }, onCompletion: (n) => { completion = n; } },
    );
    assert.equal(r.finish, 'stop');
    assert.equal(r.content, 'ok');
    assert.deepEqual([usage, prompt, cache, completion], [14, 11, 7, 3]);
    const sent = JSON.parse(String(calls[0].init.body)) as Record<string, unknown>;
    assert.equal(calls[0].url, 'https://generativelanguage.googleapis.com/v1beta/models/gemini-x:generateContent');
    assert.equal((calls[0].init.headers as Record<string, string>)['x-goog-api-key'], 'k');
    assert.deepEqual(sent['systemInstruction'], { parts: [{ text: 's' }] });
  } finally {
    globalThis.fetch = original;
  }
});

test('HttpChatAdapter+google: chatStream 全链——:streamGenerateContent?alt=sse 端点 + functionCall 聚合 toolCalls + usage 钩子', async () => {
  const sse = [
    'data: {"candidates":[{"content":{"parts":[{"text":"hi "}]},"role":"model"}]}\n\n',
    'data: {"candidates":[{"content":{"parts":[{"functionCall":{"name":"f","args":{"a":1}}}],"role":"model"},"finishReason":"STOP"}],"usageMetadata":{"promptTokenCount":9,"candidatesTokenCount":2,"cachedContentTokenCount":1}}\n\n',
  ].join('');
  const calls: Array<{ url: string }> = [];
  const original = globalThis.fetch;
  globalThis.fetch = (async (url: string | URL) => {
    calls.push({ url: String(url) });
    return new Response(new ReadableStream({
      start(c) { c.enqueue(new TextEncoder().encode(sse)); c.close(); },
    }));
  }) as typeof fetch;
  try {
    const { HttpChatAdapter } = await import('./transport');
    const adapter = new HttpChatAdapter({ provider: 'openai', protocol: 'google', apiKey: 'k', model: 'gemini-x', baseURL: 'https://generativelanguage.googleapis.com' }, resolveProfile('google'));
    const deltas: string[] = [];
    let usage = 0; let prompt = 0;
    const r = await adapter.chatStream({ messages: [{ role: 'user', content: 'go' }] }, (t) => deltas.push(t), { onUsage: (n) => { usage += n; }, onPrompt: (n) => { prompt += n; } });
    assert.equal(calls[0].url, 'https://generativelanguage.googleapis.com/v1beta/models/gemini-x:streamGenerateContent?alt=sse');
    assert.equal(r.finish, 'tool_calls');
    assert.equal(r.content, 'hi ');
    assert.deepEqual(deltas, ['hi ']);
    assert.deepEqual(r.toolCalls, [{ id: 'call_0', name: 'f', argsJson: '{"a":1}' }]);
    assert.equal(usage, 11);
    assert.equal(prompt, 9);
  } finally {
    globalThis.fetch = original;
  }
});
