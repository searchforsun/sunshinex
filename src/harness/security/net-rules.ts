// src/harness/security/net-rules.ts
/**
 * 网络出口策略的域名规则纯函数单点（隔离路线 3）：主机归一、通配匹配、缺省注册表。
 * 纯函数零 process 直读（对齐 resolveShellFor 形态律）——主机与规则都经 normalizeHost 归一后再比对。
 *
 * 规则三形（Codex profiles 同款）：
 *   `*`         全放行；
 *   `**.suffix` suffix 本身（apex）与任意深度子域都放行；
 *   `*.suffix`  仅任意深度子域放行，apex 不放行；
 *   其余        精确等值。
 *
 * LOOPBACK_HOSTS（localhost/127.0.0.1/::1）是复核⑦裁定的缺省**显式 allowlist**，不是恒放行——
 * 放行与否取决于调用方是否把本表拼入规则集（hostAllowed 只对传入的规则表负责）。
 *
 * DEFAULT_ALLOWED_HOSTS 是保守缺省注册表（常用包 registry 与 github 主面），宁缺勿滥；
 * 用户经 additionalHosts 扩展，不在缺省表加码。
 */

/**
 * 主机归一：小写、去尾点、去 `[ ]`、去 `:port`。
 * 端口剥离口径：带方括号的 IPv6 取 `]` 之内原样（其后 `:port` 一并丢弃）；
 * 非方括号形态只在「整串仅一个冒号」时按 `:port` 剥——裸 IPv6（多冒号，如 `::1`）不是端口分隔，不动。
 */
export function normalizeHost(raw: string): string {
  const host = raw.toLowerCase();
  if (host.startsWith('[')) {
    const close = host.indexOf(']');
    // 方括号不成对的残缺形态原样返回，交由精确等值判定自然不命中
    return close === -1 ? host : host.slice(1, close);
  }
  const colon = host.indexOf(':');
  const trimmed = colon !== -1 && host.indexOf(':', colon + 1) === -1 ? host.slice(0, colon) : host;
  return trimmed.replace(/\.+$/, '');
}

/**
 * 单条规则匹配：host 与 rule 双方先 normalizeHost 再比对（大写规则、带端口规则不漏判）。
 */
export function matchDomainRule(host: string, rule: string): boolean {
  const h = normalizeHost(host);
  const r = normalizeHost(rule);
  if (r === '*') return true;
  if (r.startsWith('**.')) {
    const suffix = r.slice(3);
    return h === suffix || h.endsWith('.' + suffix);
  }
  if (r.startsWith('*.')) {
    return h.endsWith('.' + r.slice(2));
  }
  return h === r;
}

/** 任一规则命中即放行。 */
export function hostAllowed(host: string, rules: readonly string[]): boolean {
  return rules.some((rule) => matchDomainRule(host, rule));
}

/** loopback 缺省显式 allowlist（复核⑦裁定）：是否放行由调用方拼表决定，非恒放行。 */
export const LOOPBACK_HOSTS: readonly string[] = ['localhost', '127.0.0.1', '::1'];

/** 缺省注册表（保守集）：常用包 registry 与 github 主面；用户经 additionalHosts 扩。 */
export const DEFAULT_ALLOWED_HOSTS: readonly string[] = [
  'registry.npmjs.org',
  'npmjs.org',
  'registry.yarnpkg.com',
  'pypi.org',
  'files.pythonhosted.org',
  'github.com',
  'api.github.com',
  'objects.githubusercontent.com',
  'raw.githubusercontent.com',
  '*.github.com',
];
