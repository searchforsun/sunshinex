import { test } from 'node:test';
import assert from 'node:assert/strict';
import { resolveProfile } from './wire-profile';
import { openaiProfile, toWireMessages, toWireTools, parseChatResult } from './wire.openai';
import type { ChatMessage } from '../types';

const profile = resolveProfile('openai');

test('requestTarget: /chat/completions + Bearer，尾斜杠归一', () => {
  const t = profile.requestTarget('https://api.example.com/v1/', 'sk-x', 'm', false);
  assert.equal(t.url, 'https://api.example.com/v1/chat/completions');
  assert.deepEqual(t.headers, { Authorization: 'Bearer sk-x' });
});

test('encodeBody: params 先铺协议字段覆盖；非流式零 stream 键；流式带 include_usage', () => {
  const messages: ChatMessage[] = [{ role: 'system', content: 's' }, { role: 'user', content: 'u' }];
  const plain = profile.encodeBody({ messages, model: 'm', stream: false });
  assert.deepEqual(JSON.parse(JSON.stringify(plain)), { model: 'm', messages: [{ role: 'system', content: 's' }, { role: 'user', content: 'u' }], tool_choice: 'auto' });
  const withStream = profile.encodeBody({ messages, model: 'm', stream: true });
  assert.deepEqual((withStream as Record<string, unknown>)['stream_options'], { include_usage: true });
  const withParams = profile.encodeBody({ messages, model: 'm', stream: false, params: { model: 'OVERRIDE', temperature: 0.5 } });
  assert.equal(withParams['model'], 'm'); // 协议字段后列同名覆盖
  assert.equal(withParams['temperature'], 0.5);
});

test('augmentBody: 首条 system 摘要派生 cache key；params 显式声明不覆盖；拒收位省略', () => {
  const body = { model: 'm', messages: [{ role: 'system', content: 'P' }] };
  const withKey = openaiProfile.augmentBody(body, { cacheKeyRejected: false, model: 'm' }) as Record<string, unknown>;
  const key = withKey['prompt_cache_key'] as string;
  assert.match(key, /^m:[0-9a-f]{32}$/);
  assert.equal(key, openaiProfile.augmentBody(body, { cacheKeyRejected: false, model: 'm' })['prompt_cache_key']); // 确定性
  const explicit = { ...body, prompt_cache_key: 'user-set' };
  assert.equal(openaiProfile.augmentBody(explicit, { cacheKeyRejected: false, model: 'm' })['prompt_cache_key'], 'user-set');
  assert.equal(openaiProfile.augmentBody(body, { cacheKeyRejected: true, model: 'm' })['prompt_cache_key'], undefined);
});

test('encodeEffort: 七档直传 reasoning_effort（含 none——openai 现款语义）', () => {
  for (const e of ['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'] as const) {
    assert.deepEqual(profile.encodeEffort(e), { reasoning_effort: e });
  }
});

test('isUnsupportedEffortError: 400/422 点名参数降级，5xx/网络不降级', () => {
  assert.equal(profile.isUnsupportedEffortError(new Error('OpenAI request failed: 400 {"error":"reasoning_effort unsupported"}')), true);
  assert.equal(profile.isUnsupportedEffortError(new Error('OpenAI request failed: 422 bad reasoning effort')), true);
  assert.equal(profile.isUnsupportedEffortError(new Error('OpenAI request failed: 500 oops')), false);
  assert.equal(profile.isUnsupportedEffortError(new Error('fetch failed')), false);
});

test('isUnsupportedCacheKeyError: 400/422 点名 prompt_cache_key', () => {
  assert.equal(profile.isUnsupportedCacheKeyError?.(400, 'unknown parameter prompt_cache_key'), true);
  assert.equal(profile.isUnsupportedCacheKeyError?.(422, 'prompt cache key not supported'), true);
  assert.equal(profile.isUnsupportedCacheKeyError?.(429, 'rate limited'), false);
});

test('parseOpenAiFrame: reasoning/content/tool/finish/usage 归一事件序；非 JSON data 行忽略', () => {
  const frame = [
    'data: {"choices":[{"delta":{"reasoning_content":"think"}}]}',
    'data: {"choices":[{"delta":{"content":"hello"}}]}',
    'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"id":"c1","function":{"name":"f","arguments":"{\\"a\\":1}"}}]},"finish_reason":"tool_calls"}]}',
    'data: {"choices":[],"usage":{"prompt_tokens":10,"completion_tokens":5,"total_tokens":15,"prompt_tokens_details":{"cached_tokens":4}}}',
    ': keep-alive',
    'data: not-json',
  ].join('\n');
  const deltas = openaiProfile.openStreamParser().parse(frame);
  assert.deepEqual(deltas.filter((d) => d.kind === 'reasoning'), [{ kind: 'reasoning', text: 'think' }]);
  assert.deepEqual(deltas.filter((d) => d.kind === 'text'), [{ kind: 'text', text: 'hello' }]);
  assert.deepEqual(deltas.filter((d) => d.kind === 'tool'), [{ kind: 'tool', index: 0, id: 'c1', name: 'f', argsDelta: '{"a":1}' }]);
  assert.deepEqual(deltas.filter((d) => d.kind === 'finish'), [{ kind: 'finish', toolCalls: true }]);
  assert.deepEqual(deltas.filter((d) => d.kind === 'usage'), [{ kind: 'usage', usage: { usage: 15, prompt: 10, cache: 4, completion: 5 } }]);
});

test('toWireMessages/toWireTools/parseChatResult：平移保真钉（自 wire.ts 直连钉随迁，断言零改动）', () => {
  assert.deepEqual(toWireMessages([{ role: 'user', content: 'hi' }]), [{ role: 'user', content: 'hi' }]);
  const tools = toWireTools([{ type: 'function', function: { name: 'f', description: 'd', parameters: { type: 'object' } } }]);
  assert.equal((tools[0]?.function as { name?: string } | undefined)?.name, 'f');
  const r = parseChatResult({ choices: [{ message: { content: 'ok' }, finish_reason: 'stop' }] });
  assert.equal(r.finish, 'stop');
  assert.equal(r.content, 'ok');
});
