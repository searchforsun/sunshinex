/** 飞书智能体应用快速创建协议单测（2026-11-29 用户裁定「扫码创建应用,默认快速创建」）:
 *  fetch 注入桩回放各响应形——begin 请求形/字段归一、poll 五态映射（pending/success/denied/
 *  expired/error）与 slow_down/中间态归 pending。纯函数面,无 React/无 io。 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { feishuQuickCreateBegin, feishuQuickCreatePoll } from './quickcreate';
import type { QuickCreatePoll } from './quickcreate';

/** fetch 桩:按序回放 text 响应;记录 (url,init.body) 供请求形断言 */
function stubFetch(responses: Array<{ status: number; body: string }>): { fetch: typeof fetch; calls: Array<string> } {
  const calls: Array<string> = [];
  let i = 0;
  const f = (async (url: string, init?: { method?: string; headers?: Record<string, string>; body?: string }) => {
    calls.push(`${init?.method ?? 'GET'} ${url} ${init?.body ?? ''}`);
    const r = responses[Math.min(i, responses.length - 1)]!;
    i += 1;
    return { ok: r.status < 400, status: r.status, text: async () => r.body };
  }) as unknown as typeof fetch;
  return { fetch: f, calls };
}

test('begin:请求形(action/archetype/auth_method/request_user_info)+字段归一(verification_uri_complete 优先/expire_in→expiresInSeconds)', async () => {
  const { fetch, calls } = stubFetch([
    { status: 200, body: JSON.stringify({ device_code: 'dc1', user_code: 'AB12-CD34', verification_uri: 'https://open.feishu.cn/page/launcher', verification_uri_complete: 'https://open.feishu.cn/page/launcher?user_code=AB12-CD34', expire_in: 3600, interval: 5 }) },
  ]);
  const b = await feishuQuickCreateBegin(fetch);
  assert.match(calls[0]!, /action=begin/);
  assert.match(calls[0]!, /archetype=PersonalAgent/);
  assert.match(calls[0]!, /auth_method=client_secret/);
  assert.match(calls[0]!, /request_user_info=open_id\+tenant_brand/);
  assert.equal(b.deviceCode, 'dc1');
  assert.equal(b.userCode, 'AB12-CD34');
  assert.equal(b.verifyUrl, 'https://open.feishu.cn/page/launcher?user_code=AB12-CD34');
  assert.equal(b.expiresInSeconds, 3600);
  assert.equal(b.intervalSeconds, 5);
});

test('begin:verification_uri_complete 缺席→verification_uri+user_code 拼 URL;缺 device_code 抛错', async () => {
  const { fetch } = stubFetch([{ status: 200, body: JSON.stringify({ device_code: 'dc2', user_code: 'ZZ99', verification_uri: 'https://open.feishu.cn/page/launcher' }) }]);
  const b = await feishuQuickCreateBegin(fetch);
  assert.equal(b.verifyUrl, 'https://open.feishu.cn/page/launcher?user_code=ZZ99');
  const bad = stubFetch([{ status: 200, body: JSON.stringify({ user_code: 'x' }) }]);
  await assert.rejects(() => feishuQuickCreateBegin(bad.fetch), /missing device_code/);
});

test('poll 五态:success(凭证+user_info)/pending/slow_down 归 pending/denied/expired/error', async () => {
  const ok = stubFetch([{ status: 200, body: JSON.stringify({ client_id: 'cli_abc', client_secret: 's3cret', user_info: { open_id: 'ou_1', tenant_brand: 'feishu' } }) }]);
  const r = await feishuQuickCreatePoll('dc', ok.fetch);
  assert.match(ok.calls[0]!, /action=poll/);
  assert.match(ok.calls[0]!, /device_code=dc/);
  assert.equal(r.state, 'success');
  assert.equal((r as { appId: string }).appId, 'cli_abc');
  assert.equal((r as { appSecret: string }).appSecret, 's3cret');
  assert.equal((r as { openId?: string }).openId, 'ou_1');
  assert.equal((r as { tenantBrand?: string }).tenantBrand, 'feishu');

  const pending = await feishuQuickCreatePoll('dc', stubFetch([{ status: 200, body: JSON.stringify({ error: 'authorization_pending' }) }]).fetch);
  assert.deepEqual(pending, { state: 'pending' });
  const slow = await feishuQuickCreatePoll('dc', stubFetch([{ status: 200, body: JSON.stringify({ error: 'slow_down' }) }]).fetch);
  assert.deepEqual(slow, { state: 'pending' });
  const denied = await feishuQuickCreatePoll('dc', stubFetch([{ status: 200, body: JSON.stringify({ error: 'access_denied' }) }]).fetch);
  assert.deepEqual(denied, { state: 'denied' });
  const expired = await feishuQuickCreatePoll('dc', stubFetch([{ status: 200, body: JSON.stringify({ error: 'expired_token' }) }]).fetch);
  assert.deepEqual(expired, { state: 'expired' });
  const weird = await feishuQuickCreatePoll('dc', stubFetch([{ status: 200, body: JSON.stringify({ error: 'weird', error_description: '怪状态' }) }]).fetch);
  assert.deepEqual(weird, { state: 'error', message: '怪状态' });
  // 凭证未齐且无 error 的协议中间态:pending
  const partial: QuickCreatePoll = await feishuQuickCreatePoll('dc', stubFetch([{ status: 200, body: JSON.stringify({ client_id: 'cli_x' }) }]).fetch);
  assert.deepEqual(partial, { state: 'pending' });
});

test('poll:HTTP 失败/非 JSON 归 error(带原文),GUI 决定重试', async () => {
  const bad = stubFetch([{ status: 502, body: 'Bad Gateway' }]);
  const r = await feishuQuickCreatePoll('dc', bad.fetch);
  assert.equal(r.state, 'error');
  assert.match((r as { message: string }).message, /not JSON/);
});
