/**
 * 外置智能体注册表（GUI 呈现面轻量镜像：id → command 对位，外置产品图标路由键）：
 * 外置 runner 转发事件经 runner 单点盖戳 payload.externalAgent=条目 id——呈现面按 id 查 command、
 * 再经 externalLogoOf(command)（settings/ExternalAgentsPane 预置表单点）出产品 logo svg 原文
 * （custom/表外 command 无预置 logo → undefined → 调用侧 lucide Bot 兜底）。
 * 填充点：ExternalAgentsPane 装载（settings 回读）与 Chat 挂载一次性 effect（daemon 缓存读，廉价）。
 */
let entries: Array<{ id: string; command: string }> = [];

export function setExtAgentEntries(list: Array<{ id: string; command: string }>): void {
  entries = list;
}

export function extAgentCommandOf(id: string | undefined): string | undefined {
  if (id === undefined) return undefined;
  return entries.find((e) => e.id === id)?.command;
}

/** 子智能体/团队成员 label -> 外置条目 id（会话级路由表：runner 事件盖戳 / teammate-created /
 *  spawn 入参回填——实体芯片、消息气泡、通道行等只持 label 的呈现面按此出产品标）。 */
const labelExternal = new Map<string, string>();

export function noteSubagentExternal(label: string, externalAgent: string): void {
  if (label === '' || externalAgent === '') return;
  labelExternal.set(label, externalAgent);
}

export function extAgentIdOfLabel(label: string | undefined): string | undefined {
  if (label === undefined || label === '') return undefined;
  return labelExternal.get(label);
}
