/** Cloudflare 隧道 token 提取单点（GUI 配置面与 CLI `expose config` 同源）：
 *  用户可能粘贴裸 token 或整条安装命令（`cloudflared-…exe service install eyJ…`），
 *  统一从中提取首个 eyJ 段；无匹配则原样返回 trim 后输入（兼容旧式短 token）。 */
export function extractTunnelToken(raw: string): string {
  const trimmed = raw.trim();
  const m = /eyJ[A-Za-z0-9_-]{20,}/.exec(trimmed);
  return m !== null ? m[0] : trimmed;
}
