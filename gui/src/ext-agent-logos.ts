/**
 * 外置智能体呈现面单点（设置页与会话呈现面同向消费）：
 * ①七家预置注册表（与主仓 EXTERNAL_AGENT_PRESETS 键序同序）——id→command 对位、
 *   预置 logo svg 原文（assets/agents/*.svg ?raw 内联，fill=currentColor 随主题换色）与预置显示名；
 * ②条目 id/command → logo/名查表（custom/表外 = undefined → 调用侧 lucide Bot 兜底）；
 * ③外置条目注册表（GUI 轻量镜像）：外置 runner 转发事件经 runner 单点盖戳 payload.externalAgent=条目 id，
 *   呈现面按 id 查 command 出产品图标；
 * ④label → 外置条目 id 会话级路由表：runner 事件盖戳 / teammate-created / spawn 入参回填——
 *   实体芯片、消息气泡、通道行等只持 label 的呈现面按此出产品标（会话切换即清，防跨会话同名误标）。
 * 填充点：ExternalAgentsPane 装载（settings 回读）与 Chat 挂载一次性 effect（daemon 缓存读，廉价）。
 */
import codexLogo from './assets/agents/codex.svg?raw';
import claudeCodeLogo from './assets/agents/claude-code.svg?raw';
import opencodeLogo from './assets/agents/opencode.svg?raw';
import dshLogo from './assets/agents/dsh.svg?raw';
import antigravityLogo from './assets/agents/antigravity.svg?raw';
import grokLogo from './assets/agents/grok.svg?raw';
import glmLogo from './assets/agents/glm.svg?raw';

/** 七家预置（id + 显示名 + logo 原文） */
export const PRESET_LOGOS: ReadonlyArray<{ readonly id: string; readonly name: string; readonly svg: string }> = [
  { id: 'codex', name: 'Codex', svg: codexLogo },
  { id: 'claude-code', name: 'Claude Code', svg: claudeCodeLogo },
  { id: 'opencode', name: 'OpenCode', svg: opencodeLogo },
  { id: 'dsh', name: 'DeepSeek Harness', svg: dshLogo },
  { id: 'antigravity', name: 'Antigravity', svg: antigravityLogo },
  { id: 'grok', name: 'Grok Build', svg: grokLogo },
  { id: 'glm', name: 'GLM Agent', svg: glmLogo },
];

/** 预置 id → 特征 command（服务端 EXTERNAL_AGENT_PRESETS 的对位键；仅用于把 presets/条目行映回预置 id） */
const PRESET_COMMANDS: Readonly<Record<string, string>> = {
  codex: 'codex',
  'claude-code': 'claude',
  opencode: 'opencode',
  dsh: 'dsh',
  antigravity: 'antigravity',
  grok: 'grok',
  glm: 'glm-acp-agent',
};

/** command → 预置 id（custom/自填 command = 无预置 → undefined） */
export function presetIdOfCommand(command: string): string | undefined {
  return Object.keys(PRESET_COMMANDS).find((id) => PRESET_COMMANDS[id] === command);
}

/** command → 预置 logo 原文（执行器下拉 leading 消费;custom/表外 = undefined） */
export function externalLogoOf(command: string): string | undefined {
  const presetId = presetIdOfCommand(command);
  return presetId === undefined ? undefined : PRESET_LOGOS.find((p) => p.id === presetId)?.svg;
}

/** command → 预置显示名（类型锁定回显;custom/表外 = undefined → 显示「自定义」） */
export function externalPresetNameOf(command: string): string | undefined {
  const presetId = presetIdOfCommand(command);
  return presetId === undefined ? undefined : PRESET_LOGOS.find((p) => p.id === presetId)?.name;
}

let entries: Array<{ id: string; command: string }> = [];

export function setExtAgentEntries(list: Array<{ id: string; command: string }>): void {
  entries = list;
}

export function extAgentCommandOf(id: string | undefined): string | undefined {
  if (id === undefined) return undefined;
  return entries.find((e) => e.id === id)?.command;
}

/** 外置条目 id -> 预置 logo 原文（会话呈现面产品图标路由单点;custom/未登记/undefined = undefined） */
export function extAgentLogoOf(id: string | undefined): string | undefined {
  const command = extAgentCommandOf(id);
  return command === undefined ? undefined : externalLogoOf(command);
}

/** 子智能体/团队成员 label -> 外置条目 id（会话级路由表）。会话切换经 resetSubagentExternals 清端——
 *  同名 label 在不同会话可指向不同条目（含内置同名），不清端则旧会话映射误标产品图标。 */
const labelExternal = new Map<string, string>();

export function noteSubagentExternal(label: string, externalAgent: string): void {
  if (label === '' || externalAgent === '') return;
  labelExternal.set(label, externalAgent);
}

/** 会话切换清端（App 活动会话变更 effect 调用） */
export function resetSubagentExternals(): void {
  labelExternal.clear();
}

export function extAgentIdOfLabel(label: string | undefined): string | undefined {
  if (label === undefined || label === '') return undefined;
  return labelExternal.get(label);
}

/** 外置条目 id 解析单点（呈现面回退序单源，D142②）：显式盖戳（payload.externalAgent/行字段）优先，
 *  其余候选按序走会话 label 路由表——五呈现面此前各自散写 2-3 级 `??` 链，回退序漂移即产品图标错标。 */
export function extAgentIdOf(external: string | undefined, ...labelCandidates: Array<string | undefined>): string | undefined {
  if (external !== undefined && external !== '') return external;
  for (const candidate of labelCandidates) {
    const hit = extAgentIdOfLabel(candidate);
    if (hit !== undefined) return hit;
  }
  return undefined;
}
