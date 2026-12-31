import type { McpUiResourceMeta } from '../types';

export const MCP_APP_PROTOCOL_VERSION = '2026-01-26';

/** 域名/源白名单净化：仅允许主机/源表达式，过滤空白、引号、分号等可注入 CSP 的字符。 */
export function sanitizeCspDomains(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const out: string[] = [];
  for (const item of raw) {
    if (typeof item !== 'string') continue;
    const v = item.trim();
    if (v === '' || v.length > 200) continue;
    if (!/^(?:https?:\/\/)?(?:\*\.)?[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)*(?::\d{1,5})?$/i.test(v)) continue;
    if (!out.includes(v)) out.push(v);
  }
  return out;
}

/** 生成 MCP App 初始 CSP（内层 opaque-origin iframe 头部注入；未声明域名默认拒绝）。 */
export function buildMcpAppCsp(csp?: McpUiResourceMeta['csp']): string {
  const resource = sanitizeCspDomains(csp?.resourceDomains);
  const connect = sanitizeCspDomains(csp?.connectDomains);
  const frame = sanitizeCspDomains(csp?.frameDomains);
  const base = sanitizeCspDomains(csp?.baseUriDomains);
  const withDomains = (prefix: string, domains: string[]): string => (domains.length > 0 ? `${prefix} ${domains.join(' ')}` : prefix);
  return [
    "default-src 'none'",
    withDomains("script-src 'unsafe-inline'", resource),
    withDomains("style-src 'unsafe-inline'", resource),
    withDomains('img-src data: blob:', resource),
    withDomains('font-src data:', resource),
    connect.length > 0 ? `connect-src ${connect.join(' ')}` : "connect-src 'none'",
    frame.length > 0 ? `frame-src ${frame.join(' ')}` : "frame-src 'none'",
    base.length > 0 ? `base-uri ${base.join(' ')}` : "base-uri 'none'",
    "form-action 'none'",
  ].join('; ');
}
