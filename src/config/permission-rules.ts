/** 权限规则词法叶（Q 方向收敛：config/permissions 与 harness/security/rules 同源消费，
 *  消除 config→harness 反向依赖；harness/security/rules 原路径再导出）。 */
import { globToRegex } from '../textmatch';

/** glob 转正则（支持 * 与 ?） */
export function globMatch(pattern: string, s: string): boolean {
  return globToRegex(pattern).test(s);
}

/** 解析 "Tool(specifier)" 规则 */
export function parseRule(rule: string): { tool: string; specifier: string | null } {
  const m = /^(\w+)\((.*)\)$/.exec(rule.trim());
  if (m) return { tool: m[1], specifier: m[2] || null };
  return { tool: rule.trim(), specifier: null };
}
