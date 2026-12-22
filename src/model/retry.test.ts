import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  MAX_REQUEST_RETRIES,
  RETRY_AFTER_MAX_MS,
  RETRY_MAX_DELAY_MS,
  isQuotaOrBillingError,
  isRetryableHttpStatus,
  isRetryableNetworkError,
  networkErrorCode,
  parseRetryAfter,
  retryBackoffMs,
} from './retry';

test('重试策略：重连上限 10 次（不含初次）', () => {
  assert.equal(MAX_REQUEST_RETRIES, 10);
});

test('HTTP 可重试判定：网络瞬时 408/409/425、限流 429、全部 5xx（含 529）重试；fatal 4xx 直抛', () => {
  for (const status of [408, 409, 425, 429, 500, 502, 503, 504, 529]) {
    assert.equal(isRetryableHttpStatus(status), true, `${status} 应重试`);
  }
  for (const status of [400, 401, 402, 403, 404, 405, 413, 415, 422]) {
    assert.equal(isRetryableHttpStatus(status), false, `${status} 不应重试`);
  }
});

test('402/429 余额与配额耗尽族直抛：insufficient_balance_error / insufficient_quota / billing 族不重试', () => {
  const bodies = [
    '{"error":{"message":"Insufficient Balance (request_id: a71f5312)","type":"insufficient_balance_error","code":"insufficient_balance_error"}}',
    '{"error":{"message":"You exceeded your current quota","type":"insufficient_quota","code":"insufficient_quota"}}',
    '{"error":{"message":"Billing hard limit reached","code":"billing_hard_limit_reached"}}',
    '{"error":{"message":"account_deactivated"}}',
  ];
  for (const body of bodies) {
    assert.equal(isQuotaOrBillingError(body), true, body);
    assert.equal(isRetryableHttpStatus(429, body), false, `429 配额族直抛：${body}`);
    assert.equal(isRetryableHttpStatus(402, body), false, '402 恒直抛');
  }
  assert.equal(isRetryableHttpStatus(429, '{"error":{"message":"Rate limit reached for gpt-4o"}}'), true, '普通限流 429 重试');
});

test('网络错误判定：连接类可重试，TLS 证书类与 AbortError 直抛', () => {
  assert.equal(isRetryableNetworkError(Object.assign(new Error('socket hang up'), { code: 'ECONNRESET' })), true);
  assert.equal(isRetryableNetworkError(new TypeError('fetch failed', { cause: Object.assign(new Error('connect ECONNREFUSED'), { code: 'ECONNREFUSED' }) })), true);
  assert.equal(isRetryableNetworkError(new TypeError('fetch failed')), true);
  assert.equal(isRetryableNetworkError(Object.assign(new Error('certificate has expired'), { code: 'CERT_HAS_EXPIRED' })), false);
  assert.equal(isRetryableNetworkError(Object.assign(new Error('aborted'), { name: 'AbortError' })), false);
  assert.equal(networkErrorCode(new TypeError('fetch failed', { cause: { code: 'UND_ERR_CONNECT_TIMEOUT' } })), 'UND_ERR_CONNECT_TIMEOUT');
});

test('指数退避：base×2^(attempt-1) 封顶 30s', () => {
  assert.deepEqual([1, 2, 3, 4, 5].map((n) => retryBackoffMs(1000, n)), [1000, 2000, 4000, 8000, 16000]);
  assert.equal(retryBackoffMs(1000, 6), RETRY_MAX_DELAY_MS);
  assert.equal(retryBackoffMs(1000, 10), RETRY_MAX_DELAY_MS);
  assert.equal(retryBackoffMs(0, 10), 0, '测试旋钮 0 为合法零等待');
});

test('Retry-After：秒数与 HTTP date 解析，非法缺席回 undefined，超长钳到上限', () => {
  assert.equal(parseRetryAfter('3'), 3000);
  assert.equal(parseRetryAfter(' 12 '), 12_000);
  assert.equal(parseRetryAfter('999'), RETRY_AFTER_MAX_MS);
  const now = Date.UTC(2026, 0, 1, 0, 0, 0);
  assert.equal(parseRetryAfter(new Date(now + 5000).toUTCString(), now), 5000);
  assert.equal(parseRetryAfter(new Date(now - 5000).toUTCString(), now), 0);
  assert.equal(parseRetryAfter('not-a-date'), undefined);
  assert.equal(parseRetryAfter(''), undefined);
  assert.equal(parseRetryAfter(null), undefined);
});
