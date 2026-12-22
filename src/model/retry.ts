/** 模型请求重试策略单点（对标 Claude Code / OpenAI SDK 的自动重试口径）：
 *  瞬时故障——网络连接类错误、408/409/425、429 限流、5xx（含 529 过载）——最多重连
 *  MAX_REQUEST_RETRIES 次（不含初次），指数退避封顶 30s，遵守 Retry-After；
 *  余额/配额耗尽（含 402 与 429 的 insufficient_quota/billing 族）与其余 fatal 4xx
 *  直接报错。本端整轮硬超时（含生成）与外部中断不在重试面，避免放大最坏延迟。 */

/** 重连上限（不含初次请求）：与成熟 agent 的「retry up to 10 times」同口径 */
export const MAX_REQUEST_RETRIES = 10;
/** 退避基值（毫秒）：attempt=1 起 1s/2s/4s… */
export const RETRY_BASE_DELAY_MS = 1000;
/** 单次退避封顶（毫秒）：10 次重连总等待约 3 分钟（1+2+4+8+16+30×5） */
export const RETRY_MAX_DELAY_MS = 30_000;
/** Retry-After 上限（毫秒）：端点要求的长等待钳到 2 分钟，防异常头阻塞任务 */
export const RETRY_AFTER_MAX_MS = 120_000;

/** 一次重连通知（呈现面旁路）：attempt 为 1-based 第几次重连 */
export interface ModelRetryInfo {
  attempt: number;
  max: number;
  delayMs: number;
  /** 简短原因（HTTP 502 / network ECONNRESET / …），供界面展示 */
  reason: string;
}

/** 余额/配额耗尽类 429：与服务端限流不同，重试再多次也无济于事，直接报错。
 *  覆盖 OpenAI `insufficient_quota`、常见中转站 `insufficient_balance_error` 与 billing 停用族 */
export function isQuotaOrBillingError(body: string): boolean {
  return /insufficient[_\s-]?(?:quota|balance)|exceeded[_\s-]+your[_\s-]+current[_\s-]+quota|billing[_\s-]+(?:hard[_\s-]+limit|not[_\s-]+active)|credit[_\s-]+balance[_\s-]+is[_\s-]+too[_\s-]+low|account[_\s-]+deactivated|quota[_\s-]+exceeded/i.test(body);
}

/** HTTP 状态可重试判定（需传响应体以区分 429 限流与配额耗尽）：
 *  408/409/425 与 5xx 恒重试；429 除配额/余额耗尽外重试；其余 4xx 直接报错 */
export function isRetryableHttpStatus(status: number, body = ''): boolean {
  if (status === 408 || status === 409 || status === 425) return true;
  if (status === 429) return !isQuotaOrBillingError(body);
  return status >= 500 && status <= 599;
}

const RETRYABLE_NET_CODES = new Set([
  'ECONNRESET',
  'ECONNREFUSED',
  'ECONNABORTED',
  'ETIMEDOUT',
  'ESOCKETTIMEDOUT',
  'EPIPE',
  'EAI_AGAIN',
  'ENOTFOUND',
  'EHOSTUNREACH',
  'ENETUNREACH',
  'ERR_SOCKET_CLOSED',
  'UND_ERR_CONNECT_TIMEOUT',
  'UND_ERR_SOCKET',
  'UND_ERR_HEADERS_TIMEOUT',
  'UND_ERR_BODY_TIMEOUT',
  'UND_ERR_CLOSED',
]);

/** TLS/证书类错误重试无益，快速失败 */
const FATAL_NET_CODES = new Set([
  'CERT_HAS_EXPIRED',
  'DEPTH_ZERO_SELF_SIGNED_CERT',
  'SELF_SIGNED_CERT_IN_CHAIN',
  'ERR_TLS_CERT_ALTNAME_INVALID',
  'UNABLE_TO_VERIFY_LEAF_SIGNATURE',
  'ERR_TLS_CERT_REVOKED',
  'ERR_SSL_WRONG_VERSION_NUMBER',
]);

function collectErrorCodes(err: unknown, out: Set<string>, seen: Set<unknown>): void {
  if (err === null || typeof err !== 'object' || seen.has(err)) return;
  seen.add(err);
  const rec = err as { code?: unknown; cause?: unknown; errors?: unknown };
  if (typeof rec.code === 'string' && rec.code !== '') out.add(rec.code);
  if (rec.cause !== undefined) collectErrorCodes(rec.cause, out, seen);
  if (Array.isArray(rec.errors)) {
    for (const child of rec.errors) collectErrorCodes(child, out, seen);
  }
}

/** 网络错误码提取（自身/ cause / AggregateError 子项）：供判定与界面原因复用 */
export function networkErrorCode(err: unknown): string | undefined {
  const codes = new Set<string>();
  collectErrorCodes(err, codes, new Set());
  for (const code of codes) {
    if (RETRYABLE_NET_CODES.has(code) || FATAL_NET_CODES.has(code)) return code;
  }
  return codes.values().next().value;
}

/** fetch 抛错是否为瞬时网络/连接错误：AbortError（本端超时/外部中断）与 TLS 证书类直接报错，
 *  明确的可重试错误码与 fetch failed/socket hang up 等连接族措辞判可重试 */
export function isRetryableNetworkError(err: unknown): boolean {
  if (err instanceof Error && err.name === 'AbortError') return false;
  const codes = new Set<string>();
  collectErrorCodes(err, codes, new Set());
  for (const code of codes) {
    if (FATAL_NET_CODES.has(code)) return false;
  }
  for (const code of codes) {
    if (RETRYABLE_NET_CODES.has(code)) return true;
  }
  const message = err instanceof Error ? err.message : String(err ?? '');
  if (/certificate|self[_\s-]?signed|\b(?:SSL|TLS)\b/i.test(message)) return false;
  return /fetch failed|socket hang up|network|connection (?:reset|refused|closed)|other side closed|terminated|ECONNRESET|ECONNREFUSED|ETIMEDOUT|EPIPE|EAI_AGAIN|ENOTFOUND/i.test(message);
}

/** 界面原因短标签：优先错误码，否则截断原始消息 */
export function networkErrorReason(err: unknown): string {
  const code = networkErrorCode(err);
  if (code !== undefined) return `network ${code}`;
  const message = err instanceof Error ? err.message : String(err ?? '');
  return message === '' ? 'network error' : `network ${message.slice(0, 80)}`;
}

/** 指数退避（1-based attempt）：base × 2^(attempt-1)，封顶 maxMs */
export function retryBackoffMs(baseMs: number, attempt: number, maxMs = RETRY_MAX_DELAY_MS): number {
  const raw = Math.max(0, baseMs) * 2 ** Math.max(0, attempt - 1);
  return Math.min(raw, Math.max(0, maxMs));
}

/** 解析 Retry-After（秒数或 HTTP date）→ 毫秒；非法/缺席 undefined，钳到 RETRY_AFTER_MAX_MS */
export function parseRetryAfter(header: string | null | undefined, now = Date.now()): number | undefined {
  if (header === null || header === undefined) return undefined;
  const trimmed = header.trim();
  if (trimmed === '') return undefined;
  if (/^\d+$/.test(trimmed)) return Math.min(Number(trimmed) * 1000, RETRY_AFTER_MAX_MS);
  const at = Date.parse(trimmed);
  if (Number.isNaN(at)) return undefined;
  return Math.min(Math.max(0, at - now), RETRY_AFTER_MAX_MS);
}
