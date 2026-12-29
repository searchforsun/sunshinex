import { listMcpServers, setMcpServerEnabled } from '../catalog/mcp';
import type { McpServerEntry } from '../catalog/mcp';
import { approveMcpServer, denyMcpServer } from '../catalog/approvals';
import { msg } from '../i18n';
import { idleGuard, readListing, runCatalogWriteTui } from './commands-common';
import type { SessionController } from './session';

// Task 20（Phase E）拆分件：/mcp 命令族函数体（commands-model/D52 commands-* 先例——handleSlash 骨架
// 只留分发）。读写全走 catalog 单点（listMcpServers/setMcpServerEnabled/approveMcpServer/denyMcpServer），
// TUI 零自管盘上形态；TUI 不做表单（缺省裁定）：add/remove/端点编辑引导 CLI（sunshinex mcp ...），
// 面板只承载清单 + 启停 + 项目批准阀三件高频操作。

/** 生效条目定位单点：entries 排布 global 前 project 后、同名项目遮蔽全局（catalog 视图口径），
 *  倒序取首个同名 = 装载面就近生效条目（CLI test 子命令同款裁定）；shadowed 条目定位到的是其生效同名份 */
function effectiveEntry(entries: McpServerEntry[], name: string): McpServerEntry | undefined {
  return entries.slice().reverse().find((e) => e.name === name);
}

/** 列表卡行（无参清单与带参回执重绘共用单点）：名称/scope/启停状态点/遮蔽标注/审批态；
 *  pending 附待确认徽标 + approve 指引（项目条目未审不装载——安全阀可见性），全局条目恒 none 不标注 */
function mcpRow(e: McpServerEntry): string {
  const state = e.server.enabled === false ? 'off' : 'on';
  const shadowed = e.shadowed ? ` · ${msg('tui.common.shadowed')}` : '';
  const approval = e.approval === 'none'
    ? ''
    : e.approval === 'pending'
      ? ` · ${msg('tui.mcp.approvalPending', { name: e.name })}`
      : ` · ${e.approval === 'approved' ? msg('tui.mcp.approvalApproved') : msg('tui.mcp.approvalDenied')}`;
  return `- ${e.name} [${e.scope}] ${state}${shadowed}${approval}`;
}

/** 读面遏制与 idle 守卫走 commands-common 单点（D87：原本文件手写件退役）；名词注入 */
const NOUN = 'tui.catalog.noun.mcp' as const;

/** 列表卡（无参查看态 + 带参执行后重绘态共用）：两级清单（global 先 project 后）+ 装配告警 + 用法行 */
function mcpListing(ctrl: SessionController): void {
  const listing = readListing(ctrl, NOUN, () => listMcpServers(ctrl.root));
  if (listing === undefined) return; // 读面遏制已出错误行
  const lines = [msg('tui.mcp.listHeader', { count: listing.entries.length })];
  if (listing.entries.length === 0) {
    lines.push(msg('tui.mcp.empty'));
  }
  for (const e of listing.entries) lines.push(mcpRow(e));
  for (const w of listing.warnings) lines.push(msg('tui.common.warningLine', { warning: w }));
  lines.push(msg('tui.mcp.usage'));
  ctrl.pushNotice(lines.join('\n'));
}

/**
 * /mcp [enable|disable|approve|deny <name>]：无参两级列表卡；带参执行后回显结果行并重绘列表。
 * 启停写条目所在作用域 mcp.json（就地手术——列表即事实源）；approve/deny 是项目级批准阀
 * （写全局 settings mcpApprovals/mcpDenied，全局条目不适用——恒不过阀）。
 */
export function mcpPanel(ctrl: SessionController, rest: string): void {
  if (!idleGuard(ctrl, 'mcp')) return;
  if (rest === '') return mcpListing(ctrl);
  const parts = rest.split(/\s+/);
  const action = parts[0]!;
  const name = parts[1] ?? '';
  if ((action !== 'approve' && action !== 'deny' && action !== 'enable' && action !== 'disable') || name === '' || parts.length !== 2) {
    ctrl.pushNotice(msg('tui.mcp.usage'), 'warn');
    return;
  }
  // 读面一次 + 就地定位（同一遏制单点）：读失败 warn 已出即短路，不落写、不误报 not-found
  const listing = readListing(ctrl, NOUN, () => listMcpServers(ctrl.root));
  if (listing === undefined) return;
  const entry = effectiveEntry(listing.entries, name);
  if (entry === undefined) {
    ctrl.pushNotice(msg('tui.mcp.notFound', { name }), 'warn');
    return;
  }
  if (action === 'approve' || action === 'deny') {
    // 批准阀按项目根 slug 记账（approveMcpServer root 必传）；全局条目恒不过阀（用户手配非仓库供给）
    if (entry.scope !== 'project') {
      ctrl.pushNotice(msg('tui.mcp.approvalGlobalOnly', { name }), 'warn');
      return;
    }
    const ok = runCatalogWriteTui(ctrl, NOUN, () => (action === 'approve' ? approveMcpServer(ctrl.root, name) : denyMcpServer(ctrl.root, name)));
    if (!ok) return;
    ctrl.pushNotice(action === 'approve' ? msg('tui.mcp.approved', { name }) : msg('tui.mcp.denied', { name }));
    return mcpListing(ctrl);
  }
  const enabled = action === 'enable';
  const scope = entry.scope;
  const ok = runCatalogWriteTui(ctrl, NOUN, () => setMcpServerEnabled(ctrl.root, scope, name, enabled));
  if (!ok) return;
  ctrl.pushNotice(enabled ? msg('tui.mcp.enabled', { name, scope }) : msg('tui.mcp.disabled', { name, scope }));
  mcpListing(ctrl);
}

/**
 * 项目 MCP 未批准提示（TUI 启动装配后 push 一行，非阻塞——entry.ts 控制器创建后调用）：
 * 项目 mcp.json 有 approval=pending 条目时提示待确认数量与 /mcp 入口；零 pending 静默（零噪声）。
 * 启动路径单独遏制（T20 评审修补）：读面失败降级 console.warn 诊断面——提示面绝不炸启动（不走
 * pushMsg：App 未挂载，诊断归 stderr 外观通道，与 entry.ts providers warnings 透出同面）。
 */
export function pushPendingMcpHint(ctrl: SessionController): void {
  let pending: McpServerEntry[];
  try {
    pending = listMcpServers(ctrl.root).entries.filter((e) => e.scope === 'project' && e.approval === 'pending');
  } catch (e) {
    console.warn(msg('tui.mcp.pendingHintSkipped', { error: e instanceof Error ? e.message : String(e) }));
    return;
  }
  if (pending.length === 0) return;
  const names = pending.map((e) => e.name).join(', ');
  ctrl.pushNotice(msg('tui.mcp.pendingHint', { count: pending.length, names }), 'warn');
}
