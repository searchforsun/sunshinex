/**
 * UTC 紧凑时间戳单点（images-cache 缓存文件名方言之一独用；2026-12-08 统一随机标识单点 ids.ts
 * 落地后,任务 id/会话 id 两方言已退役——标识不再承载可排序契约,列表排序走时间戳列）:形如
 * `20261022T083045Z`——UTC 逐段两位补零、文件名安全、字典序即时间序。
 */
export function utcCompactStamp(now = new Date()): string {
  const p = (n: number): string => String(n).padStart(2, '0');
  return `${now.getUTCFullYear()}${p(now.getUTCMonth() + 1)}${p(now.getUTCDate())}T${p(now.getUTCHours())}${p(now.getUTCMinutes())}${p(now.getUTCSeconds())}Z`;
}
