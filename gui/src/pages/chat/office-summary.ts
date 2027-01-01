/**
 * 办公模式工具行动词头(ui-mode.ts 语境):非跳转工具行不显命令/目标原文,只显类动词——
 * 「查询了文件」「执行了命令」「搜索了网页」;内置电脑/浏览器插件工具显本地化名(截屏/点击...),
 * 接入的第三方 MCP 显「执行了 工具名」;其余(技能/等待等)保留本地化工具名。参数一律不显。
 */
import { msg, type MessageKey } from '../../i18n';
import { MCP_TOOL_NAME_KEYS, mcpToolParts, zhToolName } from '../../tool-names';

const CATEGORY_LABEL: Record<string, MessageKey> = {
  read: 'tool.summary.searchedFiles', grep: 'tool.summary.searchedFiles', glob: 'tool.summary.searchedFiles',
  exec: 'tool.summary.ranCommand', websearch: 'tool.summary.searchedWeb', webfetch: 'tool.summary.fetchedPage',
  task_wait: 'tool.summary.waitedForTasks',
};

export function officeSingleLabel(name: string): string {
  const mcp = mcpToolParts(name);
  if (mcp !== null && MCP_TOOL_NAME_KEYS[mcp.tool] === undefined) return msg('tool.summary.ranMcp', { name: mcp.tool });
  const key = CATEGORY_LABEL[name];
  return key !== undefined ? msg(key) : zhToolName(name);
}
